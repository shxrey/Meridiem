import type { TFile } from 'obsidian';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readJournal } from '../src/core/journal';
import { JournalPanel, type JournalHost } from '../src/ui/journalCard';
import type { Journals } from '../src/ui/journals';
import { FakeDocument, type FakeEl } from './fakes/dom';
import { fakeVault } from './fakes/vault';

const PATH = 'Daily/2027-01-05.md';
const journal = (...lines: string[]): string => `## Journal\n### Evening\n${lines.join('\n')}\n`;
const read = (text: string) => readJournal(text.split('\n')).flatMap(({ parts }) => parts);
const fields = (el: FakeEl): FakeEl[] => el.all('textarea');
const answers = (el: FakeEl): string[] => fields(el).map(({ value }) => value);

let doc: FakeDocument;
beforeEach(() => {
  vi.useFakeTimers();
  doc = new FakeDocument();
  vi.stubGlobal('createDiv', (options: object) => {
    const el = doc.body.createDiv(options);
    el.remove();
    return el;
  });
  vi.stubGlobal('window', {
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (id: number) => clearTimeout(id),
    setInterval: () => 0,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => undefined,
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A note in Reading view, with its journal card. */
async function open(text: string) {
  const vault = fakeVault({});
  await vault.plugin.onload();
  const note = (await vault.add(PATH, text)) as unknown as TFile;
  const { journals } = vault.plugin;
  const part = doc.body.createDiv();
  journals.place(part as unknown as HTMLElement, note, 0, read(text));
  const [card] = part.children;
  return {
    vault,
    note,
    journals,
    card: card!,
    text: () => vault.text(PATH),
    /** Changes the note behind the plugin's back, as a sync service does. */
    sync: (next: string) => vault.plugin.app.vault.process(note, () => next),
    /** Goes past the typing pause, and lets everything that waits for the disk finish. */
    pause: () => vi.advanceTimersByTimeAsync(1000),
    reread: async (which: Journals = journals) => {
      which.refresh();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

describe('an answer written in Reading view', () => {
  it('goes in the note after a pause, however often it changes meanwhile', async () => {
    const { card, text, pause, vault } = await open(journal('- **Win:** a', '- **Lesson:**'));
    const [win, lesson] = fields(card);
    win!.type('ab');
    win!.type('abc');
    lesson!.type('Rest');
    expect(text()).toBe(journal('- **Win:** a', '- **Lesson:**'));
    await pause();
    expect(text()).toBe(journal('- **Win:** abc', '- **Lesson:** Rest'));
    win!.type('');
    await pause();
    expect(text()).toBe(journal('- **Win:** ', '- **Lesson:** Rest'));
    expect(vault.notices).toEqual([]);
  });

  it('that goes on while it is being saved is saved to the end', async () => {
    const { card, text, pause, vault } = await open(journal('- **Win:** a'));
    const [win] = fields(card);
    win!.type('ab');
    win!.blur();
    win!.focus();
    win!.fire('blur'); // Saving has started.
    win!.type('abc');
    await pause();
    expect(text()).toBe(journal('- **Win:** abc'));
    expect(vault.notices).toEqual([]);
  });

  it('never goes over one that came in from elsewhere, and is handed back', async () => {
    const { card, text, sync, pause, vault } = await open(journal('- **Win:** a', '- **Lesson:** '));
    const [win, lesson] = fields(card);
    win!.type('mine');
    lesson!.type('Rest');
    await sync(journal('- **Win:** theirs', '- **Lesson:** '));
    await pause();
    expect(text()).toBe(journal('- **Win:** theirs', '- **Lesson:** Rest'));
    expect(answers(card)).toEqual(['theirs', 'Rest']);
    expect(vault.notices).toEqual([
      "This answer was changed in 2027-01-05 in the meantime, so yours wasn't saved over it: mine",
    ]);
    // From here on it is an answer like any other.
    win!.type('theirs and mine');
    await pause();
    expect(text()).toContain('- **Win:** theirs and mine\n');
  });

  it('never goes in the one below it when its own prompt is deleted', async () => {
    const { card, text, sync, reread, pause, vault } = await open(journal('- **Win:** a', '- **Win:** b'));
    fields(card)[0]!.type('mine');
    await sync(journal('- **Win:** b'));
    await reread();
    expect(answers(card)).toEqual(['b']);
    await pause();
    expect(text()).toBe(journal('- **Win:** b'));
    expect(vault.notices).toEqual(["Its prompt isn't in 2027-01-05 any more, so this wasn't saved: mine"]);
  });

  it('stays with its prompt when the same one above it is deleted', async () => {
    const { card, text, sync, reread, pause, vault } = await open(journal('- **Win:** a', '- **Win:** b'));
    fields(card)[1]!.type('mine');
    await sync(journal('- **Win:** b'));
    await reread();
    expect(answers(card)).toEqual(['mine']);
    fields(card)[0]!.type('mine too');
    await pause();
    expect(text()).toBe(journal('- **Win:** mine too'));
    expect(vault.notices).toEqual([]);
  });
});

describe('an answer that couldn’t be saved', () => {
  const FAILED = "Meridiem couldn't save your journal in 2027-01-05. Edit the answer again to retry.";
  const fail = async () => {
    const all = await open(journal('- **Win:** a', '- **Lesson:** '));
    all.vault.broken.add('notes');
    fields(all.card)[0]!.type('mine');
    await all.pause();
    all.vault.broken.clear();
    expect(all.vault.notices).toEqual([FAILED]);
    expect(answers(all.card)[0]).toBe('mine');
    return all;
  };

  it('is saved with the next one', async () => {
    const { card, text, pause } = await fail();
    fields(card)[1]!.type('Rest');
    await pause();
    expect(text()).toBe(journal('- **Win:** mine', '- **Lesson:** Rest'));
  });

  it('gives way to a correction in the note as soon as that is there', async () => {
    const { card, text, sync, reread, pause, vault } = await fail();
    await reread();
    expect(answers(card)[0]).toBe('mine'); // Nothing new in the note yet.
    await sync(journal('- **Win:** by hand', '- **Lesson:** '));
    await reread();
    expect(answers(card)).toEqual(['by hand', '']);
    expect(vault.notices).toHaveLength(2);
    expect(vault.notices[1]).toMatch(/wasn't saved over it: mine$/);
    fields(card)[1]!.type('Rest');
    await pause();
    expect(text()).toBe(journal('- **Win:** by hand', '- **Lesson:** Rest'));
    expect(vault.notices).toHaveLength(2);
  });

  it('gives way to it also when another answer is saved first', async () => {
    const { card, text, sync, pause, vault } = await fail();
    await sync(journal('- **Win:** by hand', '- **Lesson:** '));
    fields(card)[1]!.type('Rest');
    await pause();
    expect(text()).toBe(journal('- **Win:** by hand', '- **Lesson:** Rest'));
    expect(vault.notices[1]).toMatch(/wasn't saved over it: mine$/);
  });
});

describe('folding', () => {
  it('folds one of two parts with the same title', async () => {
    const { card } = await open('## Journal\n### Evening\n- **Win:** a\n\n### Evening\n- **Win:** b\n');
    const [first, second] = card.all('.mr-journal-head');
    first!.fire('click');
    expect([first, second].map((head) => head!.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
    expect(fields(card).map((field) => field.isShown())).toEqual([false, true]);
  });
});

describe('the card', () => {
  /** A card in the editor, where undoing puts the text before it back. */
  const inEditor = (text: string, undone: string) => {
    const host: JournalHost = {
      change: () => undefined,
      commit: () => undefined,
      undo: () => panel.update(read(undone)),
      isFolded: () => false,
      fold: () => undefined,
      render: (markdown, el) => el.setText(markdown),
    };
    const panel: JournalPanel = new JournalPanel(host, read(text));
    const el = panel.el as unknown as FakeEl;
    doc.body.append(el);
    return { panel, el };
  };

  it('keeps the cursor at the end when a repeated letter is undone', () => {
    const { el } = inEditor(journal('- **Win:** aaa'), journal('- **Win:** aa'));
    const [win] = fields(el);
    win!.focus();
    win!.setSelectionRange(3, 3);
    win!.fire('keydown', { key: 'z', ctrlKey: true });
    expect([win!.value, win!.selectionStart]).toEqual(['aa', 2]);
  });

  it('keeps the cursor with its own prompt when the one above it goes', () => {
    const { panel, el } = inEditor(journal('- **Win:** a', '- **Win:** b'), '');
    fields(el)[1]!.focus();
    panel.update(read(journal('- **Win:** b')));
    expect(doc.activeElement).toBe(fields(el)[0]);
    panel.update(read(journal('- **Win:** b', '- **Win:** c')));
    expect(doc.activeElement).toBe(fields(el)[0]);
    panel.update(read(journal('- **Win:** c')));
    expect(doc.activeElement).toBeNull();
  });

  it('draws an answer again after it was edited, and leaves no old link in it meanwhile', () => {
    const { el } = inEditor(journal('- **Win:** see [[a]]'), '');
    const [win] = fields(el);
    const shown = el.querySelector('.mr-answer-shown')!;
    const [link] = [shown.createEl('a')];
    win!.focus();
    expect(link.isConnected).toBe(true);
    win!.type('see [[b]]');
    expect(link.isConnected).toBe(false);
    win!.blur();
    expect(shown.text).toBe('see [[b]]');
    win!.focus();
    win!.type('plain');
    win!.blur();
    expect(el.querySelector('.mr-answer')!.classes.has('is-rendered')).toBe(false);
  });

  it('neither draws nor counts what is in a comment', () => {
    const image = '![](https://example.com/secret.png)';
    const { el } = inEditor(journal(`- **Win:** <!-- ${image} -->`, `- **Lesson:** %% ${image} %% *Rest*`), '');
    expect(el.all('.mr-answer-shown').map(({ text }) => text)).toEqual(['', '*Rest*']);
    expect(el.querySelector('.mr-journal-count')!.text).toBe('1 / 2');
    expect(answers(el)[0]).toContain(image); // What is written is there to edit.
  });
});
