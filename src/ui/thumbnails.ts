import { setIcon, type App, type TFile } from 'obsidian';
import { thumbnail } from './photo';

const AT_ONCE = 2;
const KEEP = 500;

/** Fills in the images it is given, until it is told to stop. */
export interface Loader {
  add(image: HTMLImageElement, file: TFile): void;
  stop(): void;
}

const keyOf = ({ path, stat }: TFile): string => `${path}|${stat.mtime}`;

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
  private readonly made = new Map<string, string>();
  /** Images on screen that have nothing to show yet. */
  private readonly waiting = new Map<HTMLImageElement, TFile>();
  private busy = 0;

  constructor(private readonly app: App) {}

  /** Loads what comes near the visible part of a scrolling element. */
  watch(scroller: HTMLElement): Loader {
    const files = new Map<Element, TFile>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          const image = target as HTMLImageElement;
          if (isIntersecting) this.waiting.set(image, files.get(image)!);
          else this.waiting.delete(image); // Scrolled past before its turn came.
        }
        this.work();
      },
      { root: scroller, rootMargin: '300px' },
    );
    return {
      add: (image, file) => {
        const address = this.made.get(keyOf(file));
        if (address) {
          image.src = address;
          return;
        }
        files.set(image, file);
        observer.observe(image);
      },
      stop: () => observer.disconnect(),
    };
  }

  destroy(): void {
    this.waiting.clear();
    for (const address of this.made.values()) URL.revokeObjectURL(address);
    this.made.clear();
  }

  private work(): void {
    for (const [image, file] of this.waiting) {
      if (this.busy === AT_ONCE) return;
      this.waiting.delete(image);
      if (image.src || !image.isConnected) continue;
      this.busy += 1;
      void this.fill(image, file).finally(() => {
        this.busy -= 1;
        this.work();
      });
    }
  }

  private async fill(image: HTMLImageElement, file: TFile): Promise<void> {
    try {
      image.src = await this.make(file);
    } catch (error) {
      console.error('Meridiem: could not show', file.path, error);
      showIcon(image);
    }
  }

  private async make(file: TFile): Promise<string> {
    const key = keyOf(file);
    let address = this.made.get(key);
    if (!address) {
      const type = file.extension.toLowerCase() === 'svg' ? 'image/svg+xml' : '';
      const small = await thumbnail(new Blob([await this.app.vault.readBinary(file)], { type }));
      if (!small) throw new Error('Not a picture');
      // Another pane can have made the same one in the meantime.
      address = this.made.get(key) ?? URL.createObjectURL(small);
    }
    this.made.delete(key);
    this.made.set(key, address);
    for (const [oldest, unused] of this.made) {
      if (this.made.size <= KEEP) break;
      this.made.delete(oldest);
      URL.revokeObjectURL(unused);
    }
    return address;
  }
}
