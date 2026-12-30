import { Keymap, Platform, setIcon, type TFile } from 'obsidian';
import { photoCount, type Picture } from '../core/pictures';
import { acceptDrops } from './dom';
import { showIcon, type Loader } from './thumbnails';

export interface StripHost {
  /** The file a picture is in, or `null`. */
  find(picture: Picture): TFile | null;
  /** Another number means that there is something else in the file. */
  versionOf(file: TFile): number;
  watch(scroller: HTMLElement): Loader;
  add(files: File[]): void;
  /** Shows a photo large, or opens its file in a tab. */
  open(index: number, asFile: boolean): void;
}

/** A note's pictures in a row, with a place to add more. */
export class PictureStrip {
  /** Hidden, so a day shown inside another note keeps its pictures as they are. */
  readonly el = createDiv({ cls: 'mr-strip', attr: { hidden: true } });
  private readonly row: HTMLElement;
  private readonly status: HTMLElement;
  private readonly loader: Loader;
  /** What each tile shows, so the ones that stay the same aren't built again. */
  private keys: string[] = [];

  constructor(
    private readonly host: StripHost,
    public pictures: readonly Picture[],
  ) {
    const body = this.el.createDiv({ cls: 'mr-strip-body' });
    this.row = body.createDiv({ cls: 'mr-strip-row' });
    this.loader = host.watch(this.row);
    const adder = body.createDiv({ cls: 'mr-strip-add' });
    if (Platform.isMobile) {
      // A phone's camera opens straight away with `capture`, so its gallery needs its own button.
      this.addButton(adder, 'camera', 'Take photo', { capture: 'environment' });
      this.addButton(adder, 'images', 'Choose photos', { multiple: 'true' });
    } else {
      const button = this.addButton(adder, 'image-plus', 'Add photos', { multiple: 'true' });
      button.createSpan({ cls: 'mr-strip-hint', text: 'or drop them here' });
    }
    this.status = this.el.createDiv({ cls: 'mr-strip-status', attr: { role: 'status' } });
    acceptDrops(this.el, (files) => host.add(files));
    this.el.addEventListener('paste', (event) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      host.add(files);
    });
    this.update();
  }

  /** Brings the row in line with the note, and with which files are in the vault. */
  update(pictures = this.pictures): void {
    this.pictures = pictures;
    this.el.toggleClass('is-empty', pictures.length === 0);
    const { row } = this;
    const before = this.keys;
    this.keys = pictures.map((picture, index) => {
      const file = this.host.find(picture);
      const key = JSON.stringify([picture, file?.path, file && this.host.versionOf(file)]);
      if (key === before[index]) return key;
      const tile = this.tile(picture, file, index);
      const old = row.children[index];
      if (old) {
        this.drop(old);
        old.replaceWith(tile);
      } else {
        row.append(tile);
      }
      return key;
    });
    while (row.children.length > pictures.length) {
      this.drop(row.lastElementChild!);
      row.lastElementChild!.remove();
    }
    // The new ones are at the end.
    if (before.length > 0 && pictures.length > before.length) row.scrollLeft = row.scrollWidth;
  }

  /** Says how many photos are on their way into the note. */
  setAdding(count: number): void {
    this.el.toggleClass('is-busy', count > 0);
    this.status.setText(count > 0 ? `Adding ${photoCount(count)}…` : '');
  }

  focus(index: number): void {
    (this.row.children[index] as HTMLElement | undefined)?.focus();
  }

  destroy(): void {
    this.loader.stop();
  }

  private drop(tile: Element): void {
    const image = tile.querySelector('img');
    if (image) this.loader.drop(image);
  }

  private tile(picture: Picture, file: TFile | null, index: number): HTMLElement {
    const { target, caption, web } = picture;
    const tile = createEl('button', { cls: 'mr-thumb', attr: { type: 'button' } });
    const image = tile.createEl('img', { attr: { alt: '', draggable: 'false' } });
    tile.createSpan({ cls: 'mr-hidden', text: `Open photo ${index + 1}. ` });
    if (caption) tile.createSpan({ cls: 'mr-thumb-caption', text: caption });
    if (file) {
      this.loader.add(image, file);
    } else if (web) {
      // Loaded the way Obsidian would, without telling the site which page asked.
      image.referrerPolicy = 'no-referrer';
      image.loading = 'lazy';
      image.addEventListener('error', () => showIcon(image));
      image.src = target;
    } else {
      showIcon(image);
      if (!caption) tile.createSpan({ cls: 'mr-thumb-caption', text: target.replace(/^.*\//, '') });
    }
    tile.addEventListener('click', (event) => {
      event.stopPropagation(); // Obsidian opens a viewer of its own for any image in a note.
      this.host.open(index, Boolean(Keymap.isModEvent(event)));
    });
    return tile;
  }

  private addButton(
    parent: HTMLElement,
    icon: string,
    text: string,
    attr: Record<string, string>,
  ): HTMLElement {
    const input = parent.createEl('input', {
      cls: 'mr-file-input',
      type: 'file',
      attr: { accept: 'image/*', tabindex: '-1', 'aria-hidden': 'true', ...attr },
    });
    input.addEventListener('change', () => {
      this.host.add([...(input.files ?? [])]);
      input.value = ''; // The same photo can be picked again.
    });
    const button = parent.createEl('button', { cls: 'mr-strip-button', attr: { type: 'button' } });
    setIcon(button.createSpan({ cls: 'mr-icon' }), icon);
    button.createSpan({ cls: 'mr-strip-label', text });
    button.addEventListener('click', () => input.click());
    return button;
  }
}
