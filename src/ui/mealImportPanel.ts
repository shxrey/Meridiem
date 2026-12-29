import { longTitle } from '../core/dates';
import { readImport, type ImportField, type ImportResult } from '../core/importer';
import { formatNumber } from '../core/metrics';
import type { DailyFrontmatter, IsoDate } from '../types';

export interface ImportPanelHost {
  /** The day the numbers go to. */
  day: IsoDate;
  getCurrent(): DailyFrontmatter;
  /** Resolves with whether the values were saved. */
  save(values: ImportResult['values']): Promise<boolean>;
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const HINT =
  'Reads exports from Cronometer, MyFitnessPal, HealthifyMe, Health Connect and Apple Health. Nothing leaves this device.';

const CHIPS: readonly [ImportField, string, string][] = [
  ['caloriesIn', 'Calories', ' kcal'],
  ['proteinG', 'Protein', ' g'],
  ['carbsG', 'Carbs', ' g'],
  ['fatG', 'Fat', ' g'],
  ['steps', 'Steps', ''],
  ['weight', 'Weight', ''],
  ['sleepHours', 'Sleep', ' h'],
  ['waterL', 'Water', ' L'],
];

/** Brings a day's numbers over from another app, showing them before anything is written. */
export class ImportPanel {
  /** A chosen file's text. It stays out of the text box, which would choke on a long export. */
  private file: { name: string; text: string } | null = null;
  private found: ImportResult | null = null;

  private readonly area: HTMLTextAreaElement;
  private readonly source: HTMLElement;
  private readonly chips: HTMLElement;
  private readonly button: HTMLButtonElement;

  constructor(
    el: HTMLElement,
    private readonly host: ImportPanelHost,
  ) {
    const section = el.createDiv({ cls: 'mr-meal-section' });
    const label = section.createEl('label', {
      cls: 'mr-label',
      text: 'Paste a CSV export, or lines like “protein: 120”',
    });
    this.area = section.createEl('textarea', {
      cls: 'mr-capture-textarea mr-import-input',
      attr: {
        id: 'mr-meal-import-input',
        rows: '5',
        spellcheck: 'false',
        wrap: 'off',
        placeholder: 'Date,Calories,Protein (g)\n2026-12-28,1850,120',
      },
    });
    label.htmlFor = this.area.id;
    this.area.addEventListener('input', () => {
      this.file = null;
      this.read();
    });

    const preview = el.createDiv({ cls: 'mr-import-preview' });
    this.source = preview.createDiv({ cls: 'mr-modal-hint', attr: { role: 'status' } });
    this.chips = preview.createEl('ul', { cls: 'mr-import-chips' });

    const actions = el.createDiv({ cls: 'mr-capture-actions' });
    const input = actions.createEl('input', {
      cls: 'mr-file-input',
      type: 'file',
      attr: {
        accept: '.csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain',
        tabindex: '-1',
        'aria-hidden': 'true',
      },
    });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      // Cleared so that choosing the same file again, after a fresh export, still counts.
      input.value = '';
      if (file) void this.attach(file);
    });
    const choose = actions.createEl('button', {
      cls: 'mr-btn',
      text: 'Choose file',
      attr: { type: 'button' },
    });
    choose.addEventListener('click', () => input.click());
    this.button = actions.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      text: 'Import to day',
      attr: { type: 'button' },
    });
    this.button.addEventListener('click', () => void this.save());
    this.read();
  }

  async attach(file: File): Promise<void> {
    this.area.value = '';
    this.file = null;
    if (file.size > MAX_FILE_BYTES) {
      this.read(`${file.name} is over 5 MB. Export a shorter time range.`);
      return;
    }
    try {
      this.file = { name: file.name, text: await file.text() };
      this.read();
    } catch {
      this.read(`${file.name} couldn't be opened. Try again.`);
    }
  }

  private read(message = ''): void {
    const { day } = this.host;
    const text = this.file?.text ?? this.area.value;
    this.found = text.trim() === '' ? null : readImport(text, day);
    this.button.disabled = this.found === null;
    this.chips.empty();
    this.source.toggleClass('is-warning', false);
    if (!this.found) {
      const name = this.file ? this.file.name : 'that text';
      this.source.setText(message || (text.trim() === '' ? HINT : `No numbers found in ${name}.`));
      return;
    }

    const { values, date, dateText } = this.found;
    const from = [
      ...(this.file ? [this.file.name] : []),
      ...(date ? [longTitle(date)] : dateText === '' ? [] : [dateText]),
    ].join(', ');
    const other = date !== null && date !== day;
    const target = `Goes into ${longTitle(day)}.`;
    this.source.setText(from === '' ? target : `From ${from}. ${target}`);
    // The numbers are another day's, which is easy to miss and hard to notice later.
    this.source.toggleClass('is-warning', other);

    const now = this.host.getCurrent();
    for (const [field, name, unit] of CHIPS) {
      const value = values[field];
      if (value === undefined) continue;
      const chip = this.chips.createEl('li', { cls: 'mr-import-chip' });
      chip.createSpan({ cls: 'mr-label', text: name });
      chip.createSpan({ cls: 'mr-import-value', text: `${formatNumber(value)}${unit}` });
      const before = now[field];
      if (before !== null && before !== value) {
        chip.createSpan({ cls: 'mr-import-before', text: `replaces ${formatNumber(before)}` });
      }
    }
  }

  private async save(): Promise<void> {
    if (!this.found) return;
    this.button.disabled = true;
    const saved = await this.host.save(this.found.values);
    if (!saved) {
      this.button.disabled = false;
      return;
    }
    this.file = null;
    this.area.value = '';
    this.read('Imported. The rest of the day is as it was.');
  }
}
