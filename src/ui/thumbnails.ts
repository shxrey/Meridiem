import { setIcon, type App, type TFile } from 'obsidian';
import { thumbnail } from './photo';

const AT_ONCE = 2;
const KEEP = 500;

/** Fills in the images it is given, until it is told to stop. */
export interface Loader {
  add(image: HTMLImageElement, file: TFile): void;
  /** Lets go of an image that is taken off the page. */
  drop(image: HTMLImageElement): void;
  stop(): void;
}

/** Puts an icon where a photo can't be. */
export function showIcon(image: HTMLElement, icon = 'image-off'): void {
  image.parentElement?.addClass('is-broken');
  const stand = createSpan({ cls: 'mr-icon' });
  setIcon(stand, icon);
  image.replaceWith(stand);
}

/** Small copies of photos, made in memory when one comes near the screen. The vault stays as it is. */
export class Thumbnails {
  /** The address of each copy, with the one that was used last at the end. */
  private readonly made = new Map<number, string>();
  /** Images on screen that have nothing to show yet, and what to do when their turn comes. */
  private readonly waiting = new Map<HTMLImageElement, () => Promise<void>>();
  /** A number for what is in each file now. Its time and size can stay the same when it is replaced. */
  private readonly versions = new WeakMap<TFile, number>();
  private version = 0;
  private busy = 0;
  private stopped = false;

  constructor(private readonly app: App) {}

  /** Another number means that there is something else in the file. */
  versionOf(file: TFile): number {
    let version = this.versions.get(file);
    if (version === undefined) this.versions.set(file, (version = this.version += 1));
    return version;
  }

  /** The address of the photo itself. Without its version, the app can show what was there before. */
  addressOf(file: TFile): string {
    const address = this.app.vault.getResourcePath(file);
    return `${address}${address.includes('?') ? '&' : '?'}v=${this.versionOf(file)}`;
  }

  /** A file was replaced, edited or deleted. */
  forget(file: TFile): void {
    const version = this.versions.get(file);
    if (version === undefined) return;
    this.versions.delete(file);
    this.discard(version);
  }

  /** Loads what comes near the visible part of a scrolling element. */
  watch(scroller: HTMLElement): Loader {
    /** Only what has no copy yet, so nothing that is off the page is held on to. */
    const files = new Map<Element, TFile>();
    let isOver = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (isOver || this.stopped) return;
        for (const { isIntersecting, target } of entries) {
          const image = target as HTMLImageElement;
          const file = files.get(image);
          if (!file) continue; // Dropped a moment ago.
          if (!isIntersecting) this.waiting.delete(image); // Scrolled past before its turn came.
          else {
            this.waiting.set(image, () => {
              drop(image);
              return this.fill(image, file);
            });
          }
        }
        this.work();
      },
      { root: scroller, rootMargin: '300px' },
    );
    const drop = (image: Element): void => {
      observer.unobserve(image);
      files.delete(image);
      this.waiting.delete(image as HTMLImageElement);
    };
    return {
      add: (image, file) => {
        if (isOver || this.stopped) return;
        const address = this.made.get(this.versionOf(file));
        if (address) {
          image.src = address;
          return;
        }
        files.set(image, file);
        observer.observe(image);
      },
      drop,
      stop: () => {
        isOver = true;
        for (const image of [...files.keys()]) drop(image);
        observer.disconnect();
      },
    };
  }

  destroy(): void {
    this.stopped = true;
    this.waiting.clear();
    for (const version of [...this.made.keys()]) this.discard(version);
  }

  private discard(version: number): void {
    const address = this.made.get(version);
    if (address) URL.revokeObjectURL(address);
    this.made.delete(version);
  }

  private work(): void {
    for (const [image, start] of this.waiting) {
      if (this.busy === AT_ONCE) return;
      this.waiting.delete(image);
      if (!image.isConnected) continue;
      this.busy += 1;
      void start().finally(() => {
        this.busy -= 1;
        this.work();
      });
    }
  }

  private async fill(image: HTMLImageElement, file: TFile): Promise<void> {
    try {
      const address = await this.make(file);
      if (address) image.src = address;
    } catch (error) {
      if (this.stopped) return;
      console.error('Meridiem: could not show', file.path, error);
      showIcon(image);
    }
  }

  /** The address of a copy, or `null` when it is of no use any more once it is made. */
  private async make(file: TFile): Promise<string | null> {
    const version = this.versionOf(file);
    if (!this.made.has(version)) {
      const type = file.extension.toLowerCase() === 'svg' ? 'image/svg+xml' : '';
      const small = await thumbnail(new Blob([await this.app.vault.readBinary(file)], { type }));
      // Turned off, or replaced by another photo that is drawn in a tile of its own.
      if (this.stopped || this.versions.get(file) !== version) return null;
      if (!small) throw new Error('Not a picture');
      // Another pane can have made the same one in the meantime.
      if (!this.made.has(version)) this.made.set(version, URL.createObjectURL(small));
    }
    const address = this.made.get(version)!;
    this.made.delete(version);
    this.made.set(version, address);
    for (const oldest of this.made.keys()) {
      if (this.made.size <= KEEP) break;
      this.discard(oldest);
    }
    return address;
  }
}
