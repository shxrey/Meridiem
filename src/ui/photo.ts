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

/** Turns a file into an image, or rejects when this device can't read it. */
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

/** Whether a picture can be drawn on this device. */
export async function opens(file: Blob): Promise<boolean> {
  try {
    const { naturalWidth, naturalHeight } = await openImage(file);
    return naturalWidth > 0 && naturalHeight > 0;
  } catch {
    return false;
  }
}

function encode(canvas: HTMLCanvasElement, type: string, quality = 0.82): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** WebP is smallest, and is written at once where a JPEG waits up to a second for a quiet moment. */
async function compress(canvas: HTMLCanvasElement, webp = true): Promise<Blob | null> {
  const blob = webp ? await encode(canvas, 'image/webp') : null;
  // An app that can't write WebP quietly hands back a PNG instead.
  return blob?.type === 'image/webp' ? blob : encode(canvas, 'image/jpeg');
}

/** Draws an image, or only the square of `side` in its middle. */
function paint(
  image: HTMLImageElement,
  width: number,
  height: number,
  side?: number,
): HTMLCanvasElement | null {
  const { naturalWidth, naturalHeight } = image;
  const canvas = createEl('canvas', { attr: { width, height } });
  const context = canvas.getContext('2d');
  if (!context || naturalWidth === 0) return null;
  // JPEG has no transparency and would turn it black.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  if (side === undefined) {
    context.drawImage(image, 0, 0, width, height);
  } else {
    const [left, top] = [(naturalWidth - side) / 2, (naturalHeight - side) / 2];
    context.drawImage(image, left, top, side, side, 0, 0, width, height);
  }
  return canvas;
}

/** Sharp on a tile of 130 points on any phone, and of 200 on a computer. */
const THUMBNAIL_EDGE = 400;

/** A small square copy of a picture. */
export async function thumbnail(file: Blob): Promise<Blob | null> {
  const image = await openImage(file);
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  // A drawing is as sharp as it is drawn, whatever size it says it is.
  const edge = file.type === 'image/svg+xml' ? THUMBNAIL_EDGE : Math.min(THUMBNAIL_EDGE, side);
  const canvas = paint(image, edge, edge, side);
  return canvas && compress(canvas);
}

/** Older iPhones can't draw anything larger. */
const MAX_CANVAS_EDGE = 4096;

/** A JPEG of a photo that this device can open but Obsidian can't show, such as an iPhone's HEIC. */
export async function toJpeg(file: Blob): Promise<Blob | null> {
  try {
    const image = await openImage(file);
    const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, MAX_CANVAS_EDGE);
    const canvas = paint(image, width, height);
    return canvas && (await encode(canvas, 'image/jpeg', 0.92));
  } catch {
    return null;
  }
}

/**
 * Shrinks a photo in memory; nothing is written to the vault. Some local servers can't read WebP.
 * Resolves with what to tell someone when the photo can't be used.
 */
export async function preparePhoto(file: Blob, webp: boolean): Promise<PreparedPhoto | string> {
  const problem = photoProblem(file);
  if (problem) return problem;
  try {
    const image = await openImage(file);
    const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight);
    const canvas = paint(image, width, height);
    if (!canvas) return UNREADABLE;
    const blob = await compress(canvas, webp);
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
