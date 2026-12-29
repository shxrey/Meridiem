import { normalizePath, requestUrl, type App } from 'obsidian';
import { accentPalette } from '../core/color';
import { WEEKDAYS } from '../core/dates';
import { pickWallpaper } from '../core/wallpaper';
import type { AccentPalette, IsoDate, MeridiemSettings } from '../types';

const SAMPLE_WIDTH = 64;
const SAMPLE_HEIGHT = 36;
const PACK_FILES = WEEKDAYS.map((day) => `${day.toLowerCase()}.webp`);

export interface Wallpaper {
  /** `null` shows the built-in gradient instead. */
  url: string | null;
  palette: AccentPalette;
}

/** Finds the image for a day and works out its accent colour. */
export class Wallpapers {
  private readonly samples = new Map<string, Promise<Uint8ClampedArray | null>>();
  private readonly packFolder: string;

  constructor(
    private readonly app: App,
    private readonly settings: () => MeridiemSettings,
    private readonly version: string,
    pluginDir: string,
  ) {
    this.packFolder = normalizePath(`${pluginDir}/assets/wallpapers`);
  }

  async forDay(date: IsoDate): Promise<Wallpaper> {
    const { autoAccent, fallbackAccent, wallpaperMode } = this.settings();
    const path = pickWallpaper(await this.list(), date, wallpaperMode);
    const pixels = path && autoAccent ? await this.sample(path) : null;
    return {
      url: path ? this.app.vault.adapter.getResourcePath(path) : null,
      palette: accentPalette(pixels, fallbackAccent),
    };
  }

  /** Whether the built-in images are on disk. BRAT and the plugin directory don't install them. */
  async hasPack(): Promise<boolean> {
    const { adapter } = this.app.vault;
    const found = await Promise.all(
      PACK_FILES.map((name) => adapter.exists(`${this.packFolder}/${name}`)),
    );
    return found.every(Boolean);
  }

  /** Fetches the built-in images from this version's tag. Only ever runs from a button press. */
  async downloadPack(): Promise<void> {
    const { adapter } = this.app.vault;
    const base = `https://raw.githubusercontent.com/shxrey/meridiem/${this.version}/assets/wallpapers`;
    const images = await Promise.all(
      PACK_FILES.map(async (name) => {
        const { arrayBuffer } = await requestUrl(`${base}/${name}`);
        const tag = new TextDecoder().decode(arrayBuffer.slice(8, 12));
        if (tag !== 'WEBP') throw new Error(`${name} is not a WebP image`);
        return { name, arrayBuffer };
      }),
    );
    // Nothing is written until all seven have arrived.
    const parent = this.packFolder.slice(0, this.packFolder.lastIndexOf('/'));
    for (const folder of [parent, this.packFolder]) {
      if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
    }
    for (const { name, arrayBuffer } of images) {
      await adapter.writeBinary(`${this.packFolder}/${name}`, arrayBuffer);
    }
    this.samples.clear();
  }

  private async list(): Promise<string[]> {
    const chosen = this.settings().wallpaperFolder.trim();
    try {
      const folder = chosen ? normalizePath(chosen) : this.packFolder;
      return (await this.app.vault.adapter.list(folder)).files;
    } catch {
      return []; // A missing folder simply means the gradient.
    }
  }

  private async sample(path: string): Promise<Uint8ClampedArray | null> {
    const stat = await this.app.vault.adapter.stat(path);
    const key = `${path}|${stat?.mtime ?? 0}`;
    let pixels = this.samples.get(key);
    if (!pixels) {
      pixels = this.readPixels(path);
      this.samples.set(key, pixels);
    }
    return pixels;
  }

  /** Decodes the file's own bytes: a canvas can refuse to read pixels from an `app://` address. */
  private async readPixels(path: string): Promise<Uint8ClampedArray | null> {
    try {
      const bytes = await this.app.vault.adapter.readBinary(path);
      const bitmap = await createImageBitmap(new Blob([bytes]));
      const canvas = createEl('canvas');
      canvas.width = SAMPLE_WIDTH;
      canvas.height = SAMPLE_HEIGHT;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return null;
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
      bitmap.close();
      return context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data;
    } catch {
      return null; // A format this device can't decode keeps the fallback accent.
    }
  }
}

/** The faded image at the top of a daily note. */
export class Banner {
  private readonly image: HTMLImageElement;
  private url: string | null = null;

  constructor(parent: HTMLElement) {
    const el = parent.createDiv({ cls: 'mr-banner', attr: { 'aria-hidden': 'true' } });
    this.image = el.createEl('img', { attr: { alt: '', draggable: 'false', decoding: 'async' } });
    this.image.addEventListener('load', () => this.image.addClass('is-ready'));
    this.image.addEventListener('error', () => this.image.removeClass('is-ready'));
  }

  show(url: string | null): void {
    if (url === this.url) return;
    this.url = url;
    this.image.removeClass('is-ready');
    if (url) this.image.src = url;
    else this.image.removeAttribute('src');
  }
}
