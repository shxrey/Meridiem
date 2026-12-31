import { redo, undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { Component, Keymap, MarkdownRenderer, MarkdownView, Notice, type TFile } from 'obsidian';
import {
  answerEdit,
  findAnswer,
  readJournal,
  refusal,
  toOneLine,
  writeAnswer,
  type JournalPart,
  type Refusal,
  type Written,
} from '../core/journal';
import type MeridiemPlugin from '../main';
import { JournalPanel, type JournalHost } from './journalCard';

const TYPING_PAUSE_MS = 400;

interface Mounted {
  panel: JournalPanel;
  note: TFile;
  /** What the note says, as far as this card knows. */
  parts: readonly JournalPart[];
  /** Which of the note's cards this is in Reading view. The editor updates its own. */
  index: number | null;
  rendered: Component;
}

/** Answers written in Reading view that are not in the note yet. */
interface Waiting {
  answers: Set<Written>;
  timer: number;
  saving: Promise<void> | null;
  /** They couldn't be saved, and nobody has written anything since. */
  failed: boolean;
}

/** The journal cards on screen, and what is written in them. */
export class Journals {
  private readonly cards = new Map<HTMLElement, Mounted>();
  private readonly waiting = new Map<TFile, Waiting>();
  /** Parts someone folded, until Obsidian restarts: tomorrow's morning starts open. */
  private readonly folded = new Set<string>();
  /** Counts what happens to a note, because an old read can come in after something newer. */
  private readonly turns = new WeakMap<TFile, number>();

  constructor(private readonly plugin: MeridiemPlugin) {}

  /** `index` is the card's place in a note that is shown in Reading view. */
  mount(note: TFile, parts: readonly JournalPart[], index: number | null = null): HTMLElement {
    const rendered = new Component();
    rendered.load();
    const find = (): HTMLElement => panel.el;
    const edits = index === null ? this.editorHost(find) : this.readingHost(note, find);
    const panel: JournalPanel = new JournalPanel(
      {
        ...edits,
        isFolded: (part) => this.folded.has(`${note.path}\n${part}`),
        fold: (part, folded) => {
          const key = `${note.path}\n${part}`;
          if (folded) this.folded.add(key);
          else this.folded.delete(key);
          for (const card of this.cards.values()) if (card.note === note) card.panel.refold();
          EditorView.findFromDOM(panel.el)?.requestMeasure();
        },
        render: (markdown, el) => {
          void MarkdownRenderer.render(this.plugin.app, markdown, el, note.path, rendered);
        },
      },
      index === null ? parts : this.withWaiting(note, parts),
    );
    // Links in the note are Obsidian's to follow. Ours are outside of it.
    panel.el.addEventListener('click', (event) => {
      const link = (event.target as HTMLElement).closest<HTMLElement>('a.internal-link');
      if (!link) return;
      event.preventDefault();
      event.stopPropagation();
      const target = link.dataset.href ?? link.getAttribute('href') ?? '';
      void this.plugin.app.workspace.openLinkText(target, note.path, Keymap.isModEvent(event));
    });
    this.cards.set(panel.el, { panel, note, parts, index, rendered });
    return panel.el;
  }

  /** Shows other answers in a card that is there already, and says whether that worked. */
  update(el: HTMLElement, note: TFile, parts: readonly JournalPart[]): boolean {
    const mounted = this.cards.get(el);
    if (mounted?.note !== note) return false;
    mounted.panel.update(parts);
    return true;
  }

  unmount(el: HTMLElement): void {
    const mounted = this.cards.get(el);
    if (!mounted) return;
    this.cards.delete(el);
    mounted.rendered.unload();
    if (mounted.index !== null) void this.flush(mounted.note);
  }

  destroy(): void {
    void this.flushAll();
    for (const el of [...this.cards.keys()]) this.unmount(el);
  }

  /** Puts a card in a rendered part of a note, moves the one there along, or takes it away. */
  place(part: HTMLElement, note: TFile, index: number | null, parts: readonly JournalPart[] = []): void {
    const [el, mounted] = [...this.cards].find(([card]) => card.parentElement === part) ?? [];
    if (index === null) {
      if (!el) return;
      this.unmount(el);
      el.remove();
    } else if (mounted) mounted.index = index;
    else part.append(this.mount(note, parts, index));
  }

  /** A note changed on disk. */
  refresh(): void {
    const inReading = [...this.cards.values()].filter(({ index }) => index !== null);
    for (const note of new Set(inReading.map((card) => card.note))) void this.reread(note);
  }

  /** Drops what still waits for a deleted note, so a late save can't fail on it. */
  forget(note: TFile): void {
    window.clearTimeout(this.waiting.get(note)?.timer);
    this.waiting.delete(note);
  }

  async flushAll(): Promise<void> {
    await Promise.all([...this.waiting.keys()].map((note) => this.flush(note)));
  }

  private async reread(note: TFile): Promise<void> {
    const turn = this.turn(note);
    const text = await this.plugin.app.vault.cachedRead(note).catch(() => null);
    if (text !== null && this.turns.get(note) === turn) this.show(note, text);
  }

  private turn(note: TFile): number {
    const turn = (this.turns.get(note) ?? 0) + 1;
    this.turns.set(note, turn);
    return turn;
  }

  private show(note: TFile, text: string): void {
    const cards = readJournal(text.split(/\r?\n/));
    this.recheck(note, cards.flatMap(({ parts }) => parts));
    for (const card of this.cards.values()) {
      const parts = card.note === note && card.index !== null ? cards[card.index]?.parts : undefined;
      if (!parts) continue;
      card.parts = parts;
      card.panel.update(this.withWaiting(note, parts));
    }
  }

  /** Goes through what still waits for a note once the note says something new. */
  private recheck(note: TFile, parts: readonly JournalPart[]): void {
    const waiting = this.waiting.get(note);
    if (!waiting) return;
    const fields = parts.flatMap((part) => part.fields);
    for (const written of waiting.answers) {
      const field = findAnswer(fields, written.key, written.was);
      if (field) written.key = field.key;
      const refused = refusal(field, written);
      // One that couldn't be saved gives way to what someone wrote in the note since.
      if (!waiting.failed || !refused) continue;
      waiting.answers.delete(written);
      this.refuse(note, refused, written.answer);
    }
    if (waiting.answers.size === 0) this.waiting.delete(note);
  }

  /** What someone just wrote counts more than what the note says so far. */
  private withWaiting(note: TFile, parts: readonly JournalPart[]): JournalPart[] {
    const answers = [...(this.waiting.get(note)?.answers ?? [])];
    return parts.map((part) => ({
      ...part,
      fields: part.fields.map((field) => ({
        ...field,
        text: answers.find(({ key }) => key === field.key)?.answer ?? field.text,
      })),
    }));
  }

  /** In the editor an answer is typed into the note itself, so undoing works as for any other text. */
  private editorHost(find: () => HTMLElement): Pick<JournalHost, 'change' | 'commit' | 'undo'> {
    return {
      change: (key, answer) => {
        const view = EditorView.findFromDOM(find());
        const edit = view && answerEdit(view.state.doc.toString().split('\n'), key, answer);
        if (!edit) return;
        const start = view.state.doc.line(edit.line + 1).from;
        view.dispatch({
          changes: { from: start + edit.from, to: start + edit.to, insert: edit.insert },
          userEvent: 'input.type',
        });
      },
      commit: () => undefined,
      undo: (isRedo) => {
        const view = EditorView.findFromDOM(find());
        if (!view) return;
        (isRedo ? redo : undo)(view);
        // The cursor went back into the list, which then stands there instead of the card.
        if (!find().isConnected) view.focus();
      },
    };
  }

  private readingHost(note: TFile, find: () => HTMLElement): Pick<JournalHost, 'change' | 'commit'> {
    return {
      change: (key, answer) => {
        const waiting = this.waiting.get(note) ?? { answers: new Set(), timer: 0, saving: null, failed: false };
        this.waiting.set(note, waiting);
        const written = [...waiting.answers].find((item) => item.key === key);
        if (written) written.answer = answer;
        else {
          const fields = this.cards.get(find())?.parts.flatMap((part) => part.fields);
          const was = fields?.find((field) => field.key === key)?.text ?? '';
          waiting.answers.add({ key, was, answer });
        }
        waiting.failed = false;
        window.clearTimeout(waiting.timer);
        waiting.timer = window.setTimeout(() => void this.flush(note), TYPING_PAUSE_MS);
        this.turn(note); // What is being read now is older than this.
      },
      commit: () => void this.flush(note),
    };
  }

  /** Resolves once everything written so far is in the note, or someone was told that it isn't. */
  private async flush(note: TFile): Promise<void> {
    const waiting = this.waiting.get(note);
    if (!waiting) return;
    window.clearTimeout(waiting.timer);
    waiting.saving ??= this.save(note, waiting).finally(() => (waiting.saving = null));
    await waiting.saving;
  }

  private async save(note: TFile, waiting: Waiting): Promise<void> {
    const { app } = this.plugin;
    const { answers } = waiting;
    while (answers.size > 0) {
      waiting.failed = false;
      const now = [...answers].map((written) => ({ written, answer: written.answer }));
      let refusals: (Refusal | null)[] = [];
      let text: string;
      try {
        // What was typed in an editor a moment ago may not be in the file yet.
        for (const { view } of app.workspace.getLeavesOfType('markdown')) {
          if (view instanceof MarkdownView && view.file === note) await view.save();
        }
        text = await app.vault.process(note, (before) => {
          let next = before;
          refusals = now.map(({ written: { key, was }, answer }) => {
            const { text: after, refused } = writeAnswer(next, { key, was, answer });
            next = after;
            return refused;
          });
          return next;
        });
      } catch (error) {
        console.error('Meridiem: could not save the journal', note.path, error);
        new Notice(`Meridiem couldn't save your journal in ${note.basename}. Edit the answer again to retry.`);
        waiting.failed = true;
        return; // Still waiting, so the next edit or a closing note tries again.
      }
      now.forEach(({ written, answer }, index) => {
        const refused = refusals[index]!;
        if (!refused) written.was = toOneLine(answer);
        if (written.answer !== answer) return; // Someone went on writing, so it is up next.
        answers.delete(written);
        if (refused) this.refuse(note, refused, answer);
      });
      this.turn(note);
      if (answers.size === 0) this.waiting.delete(note);
      this.show(note, text);
    }
  }

  /** Leaves the note as it is, and hands someone their words back. */
  private refuse({ basename }: TFile, refused: Refusal, answer: string): void {
    if (answer.trim() === '') return;
    const why =
      refused === 'gone'
        ? `Its prompt isn't in ${basename} any more, so this wasn't saved`
        : `This answer was changed in ${basename} in the meantime, so yours wasn't saved over it`;
    new Notice(`${why}: ${answer}`, 0);
  }
}
