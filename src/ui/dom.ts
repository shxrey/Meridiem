import { Notice } from 'obsidian';
import { putBack, type CaptureQueue } from '../core/capture';
import { isDecimalField, parseInput } from '../core/daily';
import { localDay } from '../core/dates';
import { oneLine } from '../core/markdown';
import { formatNumber } from '../core/metrics';
import type { AccentPalette, IsoDate, NumberField } from '../types';

let names = 0;

/**
 * Names a control for screen readers through hidden text. Obsidian turns every `aria-label` into a
 * hover tooltip, which would only repeat what is already on screen.
 */
export function nameControl(control: HTMLElement, name: string): HTMLElement {
  const id = `mr-name-${(names += 1)}`;
  const text = createSpan({ cls: 'mr-hidden', text: name, attr: { id } });
  control.setAttribute('aria-labelledby', id);
  control.before(text);
  return text;
}

const PALETTE = ['--mr-accent', '--mr-accent-glow', '--mr-accent-rgb', '--mr-paper-rgb'] as const;

/** Gives everything inside an element the day's accent. */
export function applyPalette(el: HTMLElement, palette: AccentPalette): void {
  const { accent, glow, rgb, paperRgb } = palette;
  const values = [accent, glow, rgb, paperRgb];
  el.setCssProps(Object.fromEntries(PALETTE.map((name, index) => [name, values[index]!])));
}

export function clearPalette(el: HTMLElement): void {
  for (const name of PALETTE) el.style.removeProperty(name);
}

/** Rebuilds an element's contents, keeping the keyboard on the same button and the page in place. */
export function redraw(el: HTMLElement, draw: () => void): void {
  const { scrollTop, doc } = el;
  const buttons = (): HTMLElement[] => el.findAll('button');
  const focused = buttons().findIndex((button) => button === doc.activeElement);
  el.empty();
  draw();
  const now = buttons();
  // The last one stands in when the pressed button is gone, such as a removed row's.
  if (focused >= 0) (now[focused] ?? now.at(-1))?.focus({ preventScroll: true });
  el.scrollTop = scrollTop;
}

/**
 * Takes files that are dropped on an element, which has the class `is-dropping` while they hover.
 * They are kept from the note underneath, which would save them by itself.
 */
export function acceptDrops(
  area: HTMLElement,
  take: (files: File[]) => void,
  lit: HTMLElement = area,
): void {
  area.addEventListener('dragover', (event) => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    lit.addClass('is-dropping');
  });
  area.addEventListener('dragleave', (event) => {
    const to = event.relatedTarget as Node | null;
    if (!to || !area.contains(to)) lit.removeClass('is-dropping');
  });
  area.addEventListener('drop', (event) => {
    lit.removeClass('is-dropping');
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    take(files);
  });
}

/** A notice that stays until it is dealt with, with ways to do that. */
export function offer(problem: string, choices: readonly [name: string, run: () => void][]): Notice {
  const message = createFragment((el) => {
    el.createDiv({ text: problem });
    for (const [text, run] of choices) {
      const button = el.createEl('button', { cls: 'mr-notice-retry', text, attr: { type: 'button' } });
      button.addEventListener('click', run); // Any click on a notice also closes it.
    }
  });
  return new Notice(message, 0);
}

export const offerRetry = (problem: string, retry: () => void): Notice =>
  offer(problem, [['Try again', retry]]);

/**
 * Clears a field at once, so the next thought can be typed while this one is saved. If saving fails
 * the text goes back, or stays in a notice when there is something new in the field. Resolves with
 * whether it was saved.
 */
export function sendField(
  queue: CaptureQueue,
  field: HTMLInputElement | HTMLTextAreaElement,
  add: (text: string, day: IsoDate) => Promise<void>,
): Promise<boolean> {
  const text = oneLine(field.value);
  field.value = '';
  field.focus();
  if (text === '') return Promise.resolve(true);
  return queue.send(
    localDay(new Date()),
    (day) => add(text, day),
    (error, retry) => {
      console.error('Meridiem: could not add', error);
      const problem = `Meridiem couldn't add “${text}”.`;
      if (putBack(field, text)) new Notice(`${problem} Try again.`, 0);
      else offerRetry(problem, retry);
    },
  );
}

interface NumberInputOptions {
  field: NumberField;
  label: string;
  className: string;
  placeholder?: string;
  onChange: (value: number | null) => void;
  /** Leaving the field, or pressing Enter: save without waiting for the typing pause. */
  onCommit: () => void;
}

/**
 * A number you click and type over. At rest it shows a formatted value; while focused it belongs to
 * the person typing, and no update from disk may touch it.
 */
export class NumberInput {
  readonly el: HTMLInputElement;
  private value: number | null = null;

  constructor(parent: HTMLElement, options: NumberInputOptions) {
    const { field, label, className, placeholder = '—', onChange, onCommit } = options;
    this.el = parent.createEl('input', {
      cls: `mr-input ${className}`,
      type: 'text',
      placeholder,
      attr: {
        inputmode: isDecimalField(field) ? 'decimal' : 'numeric',
        autocomplete: 'off',
        enterkeyhint: 'done',
        spellcheck: 'false',
      },
    });
    nameControl(this.el, label);
    this.el.addEventListener('focus', () => {
      this.el.value = this.value === null ? '' : String(this.value);
      this.fit();
      this.el.select();
    });
    this.el.addEventListener('input', () => {
      const parsed = parseInput(this.el.value, field);
      this.el.toggleClass('is-invalid', !parsed.valid);
      this.el.setAttribute('aria-invalid', String(!parsed.valid));
      this.fit();
      if (!parsed.valid || parsed.value === this.value) return;
      this.value = parsed.value;
      onChange(parsed.value);
    });
    this.el.addEventListener('keydown', (event) => {
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      event.stopPropagation();
      this.el.blur();
    });
    this.el.addEventListener('blur', () => {
      this.el.removeClass('is-invalid');
      this.el.removeAttribute('aria-invalid');
      this.render();
      onCommit();
    });
  }

  set(value: number | null): void {
    if (this.el.doc.activeElement === this.el) return;
    this.value = value;
    this.render();
  }

  private render(): void {
    this.el.value = this.value === null ? '' : formatNumber(this.value);
    this.fit();
  }

  /** The field is only as wide as its digits, so units and captions sit right beside it. */
  private fit(): void {
    const length = (this.el.value || this.el.placeholder).length;
    this.el.setCssProps({ '--mr-digits': String(Math.max(1, length)) });
  }
}

interface ToggleOption<T> {
  value: T;
  label: string;
  tone?: 'good' | 'reset';
}

/** A row of choices where pressing the active one again clears it back to "not logged". */
export class ChoiceRow<T extends string | number | boolean> {
  readonly el: HTMLElement;
  /** The hidden text that names this group. */
  readonly name: HTMLElement;
  private readonly buttons = new Map<T, HTMLButtonElement>();
  private value: T | null = null;

  constructor(
    parent: HTMLElement,
    label: string,
    className: string,
    options: ToggleOption<T>[],
    onChange: (value: T | null) => void,
  ) {
    this.el = parent.createDiv({ cls: className, attr: { role: 'group' } });
    this.name = nameControl(this.el, label);
    for (const { value, label: text, tone } of options) {
      const button = this.el.createEl('button', {
        cls: 'mr-choice',
        text,
        attr: { type: 'button', 'aria-pressed': 'false', ...(tone && { 'data-tone': tone }) },
      });
      button.addEventListener('click', () => onChange(this.value === value ? null : value));
      this.buttons.set(value, button);
    }
  }

  set(value: T | null, isLit = (option: T): boolean => option === value): void {
    this.value = value;
    for (const [option, button] of this.buttons) {
      button.toggleClass('is-lit', isLit(option));
      button.setAttribute('aria-pressed', String(option === value));
    }
  }
}
