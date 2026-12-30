import { EditorView } from '@codemirror/view';
import { MarkdownView, Notice, type Editor, type MarkdownFileInfo, type TFile } from 'obsidian';
import {
  claimsPicture,
  findPicture,
  photoCount,
  problemText,
  readPictures,
  type Picture,
} from '../core/pictures';
import type MeridiemPlugin from '../main';
import { PictureFiles } from '../vault/pictures';
import { offerRetry } from './dom';
import { Lightbox } from './lightbox';
import { opens, toJpeg } from './photo';
import { PictureStrip } from './pictureStrip';
import { Thumbnails } from './thumbnails';

interface Mounted {
  strip: PictureStrip;
  note: TFile;
  /** In the editor, which says itself what is in the note. */
  live: boolean;
  /** Counts how often its note was read, because an old answer can come in after a newer one. */
  reads: number;
}

/** The photos of daily notes: their strips on screen, a closer look at one, and new ones. */
export class Photos {
  readonly thumbnails: Thumbnails;
  readonly files: PictureFiles;
  private readonly strips = new Map<HTMLElement, Mounted>();
  /** How many photos are being added to a note. */
  private readonly adding = new Map<TFile, number>();

  constructor(private readonly plugin: MeridiemPlugin) {
    const { app, notes } = plugin;
    this.thumbnails = new Thumbnails(app);
    this.files = new PictureFiles(app, notes, {
      settings: () => plugin.settings,
      opens,
      convert: toJpeg,
      edit: (note, change) => this.edit(note, change),
    });
  }

  destroy(): void {
    this.files.stop();
    for (const el of [...this.strips.keys()]) this.unmount(el);
    this.thumbnails.destroy();
  }

  mount(note: TFile, pictures: readonly Picture[], live: boolean): HTMLElement {
    const strip: PictureStrip = new PictureStrip(
      {
        find: (picture) => this.files.find(picture, note.path),
        versionOf: (file) => this.thumbnails.versionOf(file),
        watch: (scroller) => this.thumbnails.watch(scroller),
        add: (files) => void this.add(note, files),
        open: (index, asFile) => this.open(strip, note, index, asFile),
      },
      pictures,
    );
    strip.setAdding(this.adding.get(note) ?? 0);
    this.strips.set(strip.el, { strip, note, live, reads: 0 });
    return strip.el;
  }

  /** Shows other pictures in a strip that is there already, and says whether that worked. */
  update(el: HTMLElement, note: TFile, pictures: readonly Picture[]): boolean {
    const mounted = this.strips.get(el);
    if (mounted?.note !== note) return false;
    mounted.strip.update(pictures);
    return true;
  }

  unmount(el: HTMLElement): void {
    this.strips.get(el)?.strip.destroy();
    this.strips.delete(el);
  }

  /** A note or a photo changed on disk. */
  refresh(): void {
    for (const [el, mounted] of this.strips) {
      if (mounted.live) mounted.strip.update();
      else void this.reread(el, mounted);
    }
  }

  private async reread(el: HTMLElement, mounted: Mounted): Promise<void> {
    const read = (mounted.reads += 1);
    const pictures = await this.plugin.notes.pictures(mounted.note).catch(() => null);
    const isCurrent = this.strips.get(el) === mounted && mounted.reads === read;
    if (pictures && isCurrent) mounted.strip.update(pictures);
  }

  async add(note: TFile, files: readonly File[]): Promise<void> {
    if (files.length === 0) return;
    this.count(note, files.length);
    const { problems, unlinked } = await this.files.add(note, files);
    this.count(note, -files.length);
    if (problems.length > 0) new Notice(problemText(problems), 8000);
    if (unlinked.length > 0) this.offerLink(note, unlinked);
  }

  /**
   * Takes over files that are pasted or dropped among a note's pictures. Anywhere else, and in
   * Source mode, they are Obsidian's.
   */
  take(event: ClipboardEvent | DragEvent, editor: Editor, info: MarkdownView | MarkdownFileInfo): void {
    const isDrop = 'dataTransfer' in event;
    const data = isDrop ? event.dataTransfer : event.clipboardData;
    const files = [...(data?.files ?? [])];
    const { file: note } = info;
    if (event.defaultPrevented || !note || files.length === 0 || !files.every(claimsPicture)) return;
    // Office apps add a picture of the text they copy.
    if (!isDrop && data!.getData('text/plain').trim()) return;
    if (!(info instanceof MarkdownView) || info.getState().source === true) return;
    if (!this.plugin.settings.sections.pictures || !this.plugin.notes.isDaily(note)) return;
    const at = isDrop ? this.dropLine(event, info) : editor.getCursor().line;
    const { heading, end } = readPictures(editor.getValue().split('\n'));
    if (heading < 0 || at < heading || at >= end) return;
    event.preventDefault();
    void this.add(note, files);
  }

  /** The line a file is dropped on, or beside. */
  private dropLine({ clientX: x, clientY: y }: DragEvent, { contentEl }: MarkdownView): number {
    const editor = EditorView.findFromDOM(contentEl);
    return editor ? editor.state.doc.lineAt(editor.posAtCoords({ x, y }, false)).number - 1 : -1;
  }

  /**
   * Inserts text through the editor a note is open in, where it can be undone and goes by what was
   * typed a moment ago.
   */
  private edit(note: TFile, change: (text: string) => string): boolean {
    const { workspace } = this.plugin.app;
    const views = [
      workspace.getActiveViewOfType(MarkdownView),
      ...workspace.getLeavesOfType('markdown').map(({ view }) => view),
    ];
    const open = views.find(
      (view) => view instanceof MarkdownView && view.file === note && view.getMode() === 'source',
    );
    const editor = open && EditorView.findFromDOM((open as MarkdownView).contentEl);
    if (!editor) return false;
    const { doc, selection } = editor.state;
    const text = doc.toString();
    const next = change(text);
    let from = 0;
    while (from < text.length && text[from] === next[from]) from += 1;
    const insert = next.slice(from, from + next.length - text.length);
    const changes = editor.state.changes({ from, insert });
    // A cursor in the empty line that a link lands in goes behind it. One behind some text stays.
    const side = insert.startsWith('\n') ? -1 : 1;
    editor.dispatch({ changes, selection: selection.map(changes, side), userEvent: 'input.paste' });
    return true;
  }

  private count(note: TFile, change: number): void {
    const adding = (this.adding.get(note) ?? 0) + change;
    if (adding > 0) this.adding.set(note, adding);
    else this.adding.delete(note);
    for (const mounted of this.strips.values()) {
      if (mounted.note === note) mounted.strip.setAdding(adding);
    }
  }

  /** The photos may be the only copy there is, so they stay, and only the link is tried again. */
  private offerLink(note: TFile, photos: readonly TFile[]): void {
    const folder = photos[0]!.parent?.path ?? '';
    offerRetry(
      `${photoCount(photos.length)} saved in “${folder}”, but not linked in ${note.basename}.`,
      () => {
        void this.files.link(note, photos).then((linked) => {
          if (!linked) this.offerLink(note, photos);
        });
      },
    );
  }

  private open(strip: PictureStrip, note: TFile, index: number, asFile: boolean): void {
    const { app } = this.plugin;
    const { pictures } = strip;
    const find = (picture: Picture): TFile | null => this.files.find(picture, note.path);
    const openFile = (picture: Picture): void => {
      const file = find(picture);
      if (file) void app.workspace.getLeaf('tab').openFile(file);
      else if (picture.web) window.open(picture.target);
      else new Notice(`“${picture.target}” isn't in this vault.`);
    };
    if (asFile) {
      openFile(pictures[index]!);
      return;
    }
    const editor = EditorView.findFromDOM(strip.el);
    this.plugin.openModal(
      new Lightbox(
        app,
        {
          find,
          addressOf: (file) => this.thumbnails.addressOf(file),
          openFile,
          // The note can have changed while the photo was open.
          closed: (last) => strip.focus(findPicture(pictures, last, strip.pictures)[0] ?? -1),
          ...(editor && { edit: (last) => this.goToLink(editor, pictures, last) }),
        },
        pictures,
        index,
      ),
    );
  }

  /** Puts the cursor at a picture's link, which also brings the line itself back. */
  private goToLink(view: EditorView, pictures: readonly Picture[], index: number): void {
    const now = readPictures(view.state.doc.toString().split('\n'));
    const places = findPicture(pictures, index, now.pictures);
    if (places.length !== 1) {
      new Notice(
        places.length === 0
          ? "This photo isn't in the note any more."
          : 'This photo is in the note more than once, and a caption changed. Pick its link in the note.',
      );
      return;
    }
    const line = now.at[places[0]!]!;
    view.focus();
    view.dispatch({ selection: { anchor: view.state.doc.line(line + 1).from }, scrollIntoView: true });
  }
}
