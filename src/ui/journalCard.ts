import { setIcon } from 'obsidian';
import {
  answerMarkdown,
  cursorAfter,
  findAnswer,
  shownAnswer,
  toOneLine,
  type JournalPart,
} from '../core/journal';

export interface JournalHost {
  /** What someone typed, as they type it. */
  change: (key: string, answer: string) => void;
  /** Leaving an answer: save without waiting for the typing pause. */
  commit: () => void;
  /** Takes over undoing, or leaves it to the text field. */
  undo?: (redo: boolean) => void;
  /** Parts go by their key, because two of them can have the same title. */
  isFolded: (part: string) => boolean;
  fold: (part: string, folded: boolean) => void;
  /** Draws an answer with links or styling in it. */
  render: (markdown: string, el: HTMLElement) => void;
}

/** One answer: a text field that grows with what is in it, and shows its Markdown at rest. */
class Answer {
  readonly input: HTMLTextAreaElement;
  private readonly box: HTMLElement;
  private readonly shown: HTMLElement;
  private drawn: string | null | undefined = null;

  constructor(
    parent: HTMLElement,
    prompt: string,
    private readonly host: JournalHost,
    change: (answer: string) => void,
  ) {
    const row = parent.createEl('label', { cls: 'mr-journal-field' });
    row.createSpan({ cls: 'mr-label', text: prompt });
    this.box = row.createDiv({ cls: 'mr-answer' });
    this.input = this.box.createEl('textarea', {
      cls: 'mr-answer-input',
      attr: { placeholder: 'Add a line', rows: '1', autocomplete: 'off' },
    });
    this.shown = this.box.createDiv({ cls: 'mr-answer-shown' });
    this.input.addEventListener('input', () => {
      const { value, selectionStart } = this.input;
      const answer = toOneLine(value);
      if (answer !== value) {
        this.input.value = answer;
        const at = toOneLine(value.slice(0, selectionStart)).length;
        this.input.setSelectionRange(at, at);
      }
      this.fit();
      // Drawn again on the way out. Until then, Tab goes on to the next field and not to an old link.
      this.shown.empty();
      this.drawn = undefined;
      change(answer);
    });
    this.input.addEventListener('blur', () => {
      this.draw();
      host.commit();
    });
  }

  set(answer: string): void {
    const { input } = this;
    if (input.value !== answer) {
      // Undone, or changed on another device: the cursor stays where it was in the text around it.
      const { value, selectionStart: at } = input;
      let same = 0;
      while (same < value.length - at && value.at(-1 - same) === answer.at(-1 - same)) same += 1;
      const isBehind = value.slice(0, at) !== answer.slice(0, at);
      input.value = answer;
      const cursor = isBehind ? Math.max(0, answer.length - same) : at;
      if (this.isFocused) input.setSelectionRange(cursor, cursor);
      this.fit();
    }
    if (!this.isFocused) this.draw();
  }

  /** Puts the cursor behind what an undone or repeated change left, like the editor does. */
  followChange(before: string, at: number): void {
    const { value } = this.input;
    const cursor = cursorAfter(before, at, value);
    if (value !== before) this.input.setSelectionRange(cursor, cursor);
  }

  private get isFocused(): boolean {
    return this.input.doc.activeElement === this.input;
  }

  /** A hidden copy of the text gives the field its height. */
  private fit(): void {
    this.box.dataset.text = this.input.value;
  }

  private draw(): void {
    const markdown = answerMarkdown(this.input.value);
    if (markdown === this.drawn) return;
    this.drawn = markdown;
    this.shown.empty();
    this.box.toggleClass('is-rendered', markdown !== null);
    if (markdown !== null) this.host.render(markdown, this.shown);
  }
}

const shapeOf = (parts: readonly JournalPart[]): string =>
  JSON.stringify(parts.map(({ key: part, title, fields }) => [part, title, fields.map(({ key, prompt }) => [key, prompt])]));

/**
 * The morning and evening prompts as fields to write in. The note keeps its plain list: this only
 * stands in front of it. `hidden` until our styles show it, like the timeline.
 */
export class JournalPanel {
  readonly el: HTMLElement;
  private shape = '';
  private readonly answers = new Map<string, Answer>();
  private readonly counts: HTMLElement[] = [];
  private folds: (() => void)[] = [];

  constructor(
    private readonly host: JournalHost,
    parts: readonly JournalPart[],
  ) {
    this.el = createDiv({ cls: 'mr-journal', attr: { contenteditable: 'false', hidden: true } });
    this.el.addEventListener('keydown', (event) => this.press(event));
    this.el.addEventListener('beforeinput', (event) => {
      // From the menu, or by shaking a phone.
      if (!host.undo || !/^history(Undo|Redo)$/.test(event.inputType)) return;
      event.preventDefault();
      this.undo(event.inputType === 'historyRedo');
    });
    this.update(parts);
  }

  /** Shows newer answers. A field someone is writing in stays the same element, with its cursor. */
  update(parts: readonly JournalPart[]): void {
    const shape = shapeOf(parts);
    if (shape !== this.shape) {
      this.shape = shape;
      this.build(parts);
    }
    parts.forEach(({ fields }, index) => {
      for (const { key, text } of fields) this.answers.get(key)!.set(text);
      const done = fields.filter(({ text }) => shownAnswer(text) !== '').length;
      this.counts[index]!.setText(`${done} / ${fields.length}`);
      this.counts[index]!.toggleClass('is-good', done === fields.length);
    });
  }

  /** Folds and opens the parts the way they are in the note's other view. */
  refold(): void {
    for (const show of this.folds) show();
  }

  private build(parts: readonly JournalPart[]): void {
    const { activeElement } = this.el.doc;
    const focused = [...this.answers].find(([, { input }]) => input === activeElement);
    this.answers.clear();
    this.counts.length = 0;
    this.folds = [];
    this.el.empty();
    const grid = this.el.createDiv({ cls: 'mr-journal-grid' });
    for (const part of parts) this.part(grid, part);
    if (!focused) return;
    const [key, { input }] = focused;
    const fields = parts.flatMap((part) => part.fields);
    const same = findAnswer(fields, key, input.value);
    const now = same && this.answers.get(same.key)?.input;
    if (!now) return;
    now.value = input.value;
    now.focus({ preventScroll: true });
    now.setSelectionRange(input.selectionStart, input.selectionEnd);
  }

  private part(grid: HTMLElement, { key: part, title, fields }: JournalPart): void {
    const { host } = this;
    const el = grid.createDiv({ cls: 'mr-group mr-journal-part' });
    const head = el.createEl('button', { cls: 'mr-journal-head', attr: { type: 'button' } });
    setIcon(head.createSpan({ cls: 'mr-chevron' }), 'chevron-right');
    head.createSpan({ cls: 'mr-journal-title', text: title });
    this.counts.push(head.createSpan({ cls: 'mr-journal-count' }));
    const list = el.createDiv({ cls: 'mr-journal-fields' });
    const show = (): void => {
      const folded = host.isFolded(part);
      list.toggle(!folded);
      head.setAttribute('aria-expanded', String(!folded));
    };
    show();
    this.folds.push(show);
    head.addEventListener('click', () => host.fold(part, !host.isFolded(part)));
    for (const { key, prompt } of fields) {
      this.answers.set(key, new Answer(list, prompt, host, (answer) => host.change(key, answer)));
    }
  }

  private press(event: KeyboardEvent): void {
    const { target } = event;
    const inputs = [...this.answers.values()].map(({ input }) => input);
    const at = inputs.indexOf(target as HTMLTextAreaElement);
    if (at < 0 || event.isComposing) return;
    const take = (): void => {
      event.preventDefault();
      event.stopPropagation();
    };
    const key = event.key.toLowerCase();
    if (key === 'enter' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      take();
      // Down the card like Enter in the Big 3, past anything folded away.
      const next = inputs.slice(at + 1).find((input) => input.isShown());
      if (next) next.focus();
      else inputs[at]!.blur();
    } else if (key === 'escape') {
      take();
      inputs[at]!.blur();
    } else if (this.host.undo && (event.ctrlKey || event.metaKey) && !event.altKey) {
      if (key !== 'z' && key !== 'y') return;
      take();
      this.undo(key === 'y' || event.shiftKey);
    }
  }

  private undo(redo: boolean): void {
    const answer = [...this.answers.values()].find(({ input }) => input === this.el.doc.activeElement);
    const { value = '', selectionEnd = 0 } = answer?.input ?? {};
    this.host.undo?.(redo);
    if (answer?.input.isConnected) answer.followChange(value, selectionEnd);
  }
}
