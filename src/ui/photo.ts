import { arrayBufferToBase64 } from 'obsidian';
import type { PhotoData } from '../core/estimate';
import { fitWithin, photoProblem } from '../core/photo';

export interface PreparedPhoto extends PhotoData {
  width: number;
  height: number;
  bytes: number;
  /** An address for showing it. Give it back with `URL.revokeObjectURL` when done. */
  preview: string;
}

const UNREADABLE = "This photo can't be opened here. Try a JPEG or PNG.";

async function openImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const image = createEl('img');
    image.src = url;
    // An image element also turns phone photos the right way up.
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function encode(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, 0.82));
}

/**
 * Shrinks a photo in memory; nothing is written to the vault. WebP is smallest. JPEG stands in where
 * the app can't write WebP, and for local servers, because some of them can't read it.
 * Resolves with what to tell someone when the photo can't be used.
 */
export async function preparePhoto(file: Blob, webp: boolean): Promise<PreparedPhoto | string> {
  const problem = photoProblem(file);
  if (problem) return problem;
  try {
    const image = await openImage(file);
    const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight);
    const canvas = createEl('canvas', { attr: { width, height } });
    const context = canvas.getContext('2d');
    if (!context || image.naturalWidth === 0) return UNREADABLE;
    // JPEG has no transparency and would turn it black.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);
    let blob = webp ? await encode(canvas, 'image/webp') : null;
    // An app that can't write WebP quietly hands back a PNG instead.
    if (blob?.type !== 'image/webp') blob = await encode(canvas, 'image/jpeg');
    if (!blob) return UNREADABLE;
    return {
      mime: blob.type,
      base64: arrayBufferToBase64(await blob.arrayBuffer()),
      width,
      height,
      bytes: blob.size,
      preview: URL.createObjectURL(blob),
    };
  } catch {
    return UNREADABLE;
  }
}
