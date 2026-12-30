import { EditorState, type TransactionSpec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { TFile } from 'obsidian';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPictures, type Picture } from '../src/core/pictures';
import type { LightboxHost } from '../src/ui/lightbox';
import type { StripHost } from '../src/ui/pictureStrip';
import { fakeVault } from './fakes/vault';

const screen = vi.hoisted(() => ({
  strips: [] as { host: StripHost; pictures: readonly Picture[]; shown: string[][]; focused: number[] }[],
  viewers: [] as { host: LightboxHost; index: number }[],
}));

vi.mock('../src/ui/pictureStrip', () => ({
  PictureStrip: class {
    readonly el = {};
    readonly shown: string[][] = [];
    readonly focused: number[] = [];
    constructor(readonly host: StripHost, public pictures: readonly Picture[]) {
      screen.strips.push(this);
    }
    update(pictures = this.pictures): void {
      this.pictures = pictures;
      this.shown.push(pictures.map(({ target }) => target));
    }
    focus(index: number): void {
      this.focused.push(index);
    }
    setAdding(): void {}
    destroy(): void {}
  },
}));
vi.mock('../src/ui/lightbox', () => ({
  Lightbox: class {
    constructor(_app: unknown, readonly host: LightboxHost, _pictures: unknown, readonly index: number) {
      screen.viewers.push(this);
    }
  },
}));

const NOTE = 'Daily/2027-01-05.md';
const settle = (): Promise<unknown> => new Promise((resolve) => setTimeout(resolve));
const read = (text: string): Picture[] => readPictures(text.split('\n')).pictures;

beforeEach(() => {
  screen.strips.length = screen.viewers.length = 0;
  vi.stubGlobal('window', { setInterval: () => 0, clearInterval: () => undefined });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function open(text: string) {
  const vault = fakeVault({ notePathPattern: 'YYYY-MM-DD', dailyFolder: 'Daily' });
  await vault.plugin.onload();
  const { photos } = vault.plugin;
  const note = (await vault.add(NOTE, text)) as unknown as TFile;
  return { vault, photos, note };
}

describe('a strip in Reading view', () => {
  const [old, now] = ['## Pictures\n![[old.png]]', '## Pictures\n![[old.png]]\n![[new.png]]'];

  it('keeps what a newer read says when an older one comes in after it', async () => {
    const { vault, photos, note } = await open(old);
    photos.mount(note, read(old), false);
    const answers: ((text: string) => void)[] = [];
    vi.spyOn(vault.plugin.app.vault, 'cachedRead').mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    photos.refresh();
    photos.refresh();
    answers[1]!(now);
    await settle();
    answers[0]!(old);
    await settle();
    expect(screen.strips[0]!.shown).toEqual([['old.png', 'new.png']]);
    expect(answers).toHaveLength(2);
  });

  it('gives everyone the newest answer, also who asked before it', async () => {
    const { vault, note } = await open(old);
    const answers: ((text: string) => void)[] = [];
    vi.spyOn(vault.plugin.app.vault, 'cachedRead').mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const first = vault.plugin.notes.pictures(note);
    const second = vault.plugin.notes.pictures(note);
    answers[1]!(now);
    answers[0]!(old);
    expect([await first, await second].map((pictures) => pictures.length)).toEqual([2, 2]);
  });

  it('sees that a note was replaced, also when its time and size are the same', async () => {
    const { vault, note } = await open(old);
    const { notes } = vault.plugin;
    const before = await notes.pictures(note);
    expect(await notes.pictures(note)).toBe(before); // The same text isn't gone through twice.
    vi.spyOn(vault.plugin.app.vault, 'cachedRead').mockResolvedValue(old.replace('old', 'new'));
    expect((await notes.pictures(note)).map(({ target }) => target)).toEqual(['new.png']);
  });

  it('goes by the newest read, also when an older one failed', async () => {
    const { vault, note } = await open(old);
    const { notes } = vault.plugin;
    const answers: ((text: string | Promise<string>) => void)[] = [];
    vi.spyOn(vault.plugin.app.vault, 'cachedRead').mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const both = [notes.pictures(note), notes.pictures(note)];
    answers[0]!(Promise.reject(new Error('Busy')));
    await settle();
    answers[1]!(now);
    expect((await Promise.all(both)).map((pictures) => pictures.length)).toEqual([2, 2]);
  });

  it('is left alone once it is gone, and when the note cannot be read', async () => {
    const { vault, photos, note } = await open(old);
    const el = photos.mount(note, read(old), false);
    const cachedRead = vi.spyOn(vault.plugin.app.vault, 'cachedRead');
    cachedRead.mockRejectedValueOnce(new Error('Gone'));
    photos.refresh();
    await settle();
    expect(screen.strips[0]!.shown).toEqual([]);
    photos.refresh(); // Tried again, and then the page is closed.
    photos.unmount(el);
    await settle();
    expect(cachedRead).toHaveBeenCalledTimes(2);
    expect(screen.strips[0]!.shown).toEqual([]);
  });
});

describe('a photo that is open while its note changes', () => {
  /** An editor with the note in it, that says where its cursor is put. */
  async function look(before: string, index: number) {
    const { vault, photos, note } = await open(before);
    let state = EditorState.create({ doc: before });
    const editor = {
      get state() {
        return state;
      },
      focus: vi.fn(),
      dispatch: (spec: TransactionSpec) => void (state = state.update(spec).state),
    };
    vi.spyOn(EditorView, 'findFromDOM').mockReturnValue(editor as unknown as EditorView);
    vi.spyOn(vault.plugin, 'openModal').mockImplementation(() => undefined);
    photos.mount(note, read(before), true);
    const strip = screen.strips[0]!;
    strip.host.open(index, false);
    const change = (text: string): void => {
      editor.dispatch({ changes: { from: 0, to: state.doc.length, insert: text } });
      strip.pictures = read(text);
    };
    const line = (): string => state.doc.lineAt(state.selection.main.head).text;
    return { vault, strip, viewer: screen.viewers[0]!, change, line };
  }

  it('is still the one whose link is edited, and that is gone back to', async () => {
    const { strip, viewer, change, line } = await look('## Pictures\n![[a.png]]\n![[b.png]]', 1);
    change('## Pictures\n![[new.png]]\n![[a.png]]\n![[b.png]]');
    viewer.host.edit!(1);
    expect(line()).toBe('![[b.png]]');
    viewer.host.closed(1);
    expect(strip.focused).toEqual([2]);
  });

  it('says so when its link is gone', async () => {
    const { vault, viewer, change, line } = await look('## Pictures\n![[a.png]]\n![[b.png]]', 1);
    change('## Pictures\n![[a.png]]');
    viewer.host.edit!(1);
    expect(line()).toBe('## Pictures');
    expect(vault.notices).toEqual(["This photo isn't in the note any more."]);
  });

  it('picks none of them when it is there more than once and nothing tells them apart', async () => {
    const { vault, viewer, strip, change, line } = await look(
      '## Pictures\n![[a.png|One]]\n![[a.png|Two]]',
      1,
    );
    change('## Pictures\n![[a.png|Second]]\n![[a.png|First]]');
    viewer.host.edit!(1);
    expect(line()).toBe('## Pictures');
    expect(vault.notices).toEqual([
      'This photo is in the note more than once, and a caption changed. Pick its link in the note.',
    ]);
    viewer.host.closed(1);
    expect(strip.focused).toEqual([0]);
    // Its caption changed and it was moved, but the other one still has its own.
    change('## Pictures\n![[a.png|Second]]\n![[a.png|One]]');
    viewer.host.edit!(1);
    expect(line()).toBe('![[a.png|Second]]');
  });
});
