import { Modal, Notice, type App } from 'obsidian';
import { parseInput } from '../core/daily';
import type { Backend } from '../core/estimate';
import type { ImportResult } from '../core/importer';
import type { MealRow } from '../core/mealTable';
import { calorieGap, formatNumber } from '../core/metrics';
import {
  addMealToDaily,
  checkMeal,
  cleanLabel,
  parseQuickMeal,
  type MealEntry,
  type MealTotals,
} from '../core/nutrition';
import type { DailyFrontmatter, IsoDate, MealPreset, MeridiemSettings } from '../types';
import { nameControl } from './dom';
import { ImportPanel } from './mealImportPanel';
import { PhotoPanel } from './mealPhotoPanel';

export interface MealHost {
  /** Says which day the meal goes to when that isn't today. */
  title: string;
  day: IsoDate;
  getSettings(): MeridiemSettings;
  /** Who can estimate a meal, or `null` when nothing is set up. */
  getBackend(): Backend | null;
  getCurrent(): DailyFrontmatter;
  /** The meals written in the day's note so far. */
  readMeals(): Promise<MealRow[]>;
  /** Resolves with the totals that changed, once the meal is saved. */
  applyMeal(meal: MealEntry): Promise<Partial<MealTotals>>;
  applyImport(values: ImportResult['values']): Promise<ImportResult['values']>;
  savePresets(presets: MealPreset[]): Promise<void>;
}

type MealTab = 'log' | 'photo' | 'import';

const TABS: readonly { id: MealTab; label: string; idle: string }[] = [
  { id: 'log', label: 'Log', idle: 'Type or pick a meal to preview.' },
  { id: 'photo', label: 'Photo / AI', idle: 'Estimate a meal to preview it.' },
  { id: 'import', label: 'Import', idle: 'Imports replace these numbers.' },
];
const STATS = [
  ['caloriesIn', 'Calories', ''],
  ['proteinG', 'Protein', ' g'],
  ['carbsG', 'Carbs', ' g'],
  ['fatG', 'Fat', ' g'],
] as const;
const QUICK_HINT = 'Calories, then protein, carbs and fat if you know them: 450 32 45 14, or just 380.';

type Macros = Pick<MealEntry, 'proteinG' | 'carbsG' | 'fatG'>;

/** The macros someone entered. A protein of 0 is one nobody typed. */
function listMacros({ proteinG, carbsG, fatG }: Macros): string[] {
  const grams = (value: number | null, name: string): string[] =>
    value === null ? [] : [`${formatNumber(value)} g ${name}`];
  return [...grams(proteinG || null, 'protein'), ...grams(carbsG, 'carbs'), ...grams(fatG, 'fat')];
}

const describeMeal = (meal: MealEntry): string =>
  [`${formatNumber(meal.calories)} kcal`, ...listMacros(meal)].join(', ');

/** Its name if it has one, for messages that only need to say which meal. */
const nameMeal = (meal: MealEntry): string =>
  meal.label === '' ? describeMeal(meal) : `${meal.label}, ${formatNumber(meal.calories)} kcal`;

const orBlank = (value: number | null): string => (value === null ? '—' : formatNumber(value));

export class MealModal extends Modal {
  private current: DailyFrontmatter;
  private tab: MealTab = 'log';
  private presets: MealPreset[];
  private hovered: MealEntry | null = null;
  private saves: Promise<unknown> = Promise.resolve();

  private readonly tabs = new Map<MealTab, { button: HTMLButtonElement; panel: HTMLElement }>();
  private readonly stats = new Map<keyof MealTotals, { value: HTMLElement; added: HTMLElement }>();
  private photoPanel: PhotoPanel | null = null;
  private importPanel: ImportPanel | null = null;
  private previewEl!: HTMLElement;
  private quickInput!: HTMLInputElement;
  private labelInput!: HTMLInputElement;
  private quickHint!: HTMLElement;
  private addButton!: HTMLButtonElement;
  private presetList!: HTMLElement;
  private historyEl!: HTMLElement;

  constructor(
    app: App,
    private readonly host: MealHost,
  ) {
    super(app);
    this.current = host.getCurrent();
    this.presets = [...host.getSettings().mealPresets];
  }

  override onOpen(): void {
    this.modalEl.addClass('mr-modal', 'mr-meal-modal', 'mr-scope');
    this.setTitle(this.host.title);
    this.renderSummary(this.contentEl);
    this.renderTabs(this.contentEl);

    const log = this.renderPanel('log');
    this.renderQuickAdd(log);
    this.renderPresets(log);
    this.historyEl = log.createDiv({ cls: 'mr-meal-section' });

    this.photoPanel = new PhotoPanel(this.renderPanel('photo'), {
      backend: this.host.getBackend(),
      onChange: () => this.renderTotals(),
      log: (meal) => this.addMeal(meal),
    });
    this.importPanel = new ImportPanel(this.renderPanel('import'), {
      day: this.host.day,
      getCurrent: () => this.current,
      save: (values) => this.importValues(values),
    });

    const footer = this.contentEl.createDiv({ cls: 'mr-modal-footer' });
    const done = footer.createEl('button', {
      cls: 'mr-btn mr-btn-ghost',
      text: 'Done',
      attr: { type: 'button' },
    });
    done.addEventListener('click', () => this.close());

    this.showTab('log');
    void this.renderHistory();
    this.listenForFiles();
    window.setTimeout(() => this.quickInput.focus(), 0);
  }

  override onClose(): void {
    this.modalEl.doc.removeEventListener('paste', this.onPaste, true);
    this.photoPanel?.destroy();
    this.photoPanel = null;
    this.importPanel = null;
    this.contentEl.empty();
  }

  private renderSummary(parent: HTMLElement): void {
    const summary = parent.createDiv({ cls: 'mr-meal-summary' });
    const row = summary.createDiv({ cls: 'mr-meal-totals' });
    for (const [field, label] of STATS) {
      const box = row.createDiv({ cls: 'mr-meal-stat' });
      box.createSpan({ cls: 'mr-label', text: label });
      const value = box.createSpan({ cls: 'mr-meal-value' });
      this.stats.set(field, { value, added: box.createSpan({ cls: 'mr-meal-added' }) });
    }
    this.previewEl = summary.createDiv({ cls: 'mr-meal-preview' });
  }

  private renderTabs(parent: HTMLElement): void {
    const bar = parent.createDiv({ cls: 'mr-modal-bar' });
    const list = bar.createDiv({ cls: 'mr-modal-tabs', attr: { role: 'tablist' } });
    nameControl(list, 'Ways to add a meal');
    for (const { id, label } of TABS) {
      const button = list.createEl('button', {
        cls: 'mr-tab',
        text: label,
        attr: { type: 'button', role: 'tab', 'aria-controls': `mr-meal-panel-${id}` },
      });
      button.addEventListener('click', () => this.showTab(id));
      const panel = createDiv({
        cls: 'mr-modal-body',
        attr: { id: `mr-meal-panel-${id}`, role: 'tabpanel' },
      });
      this.tabs.set(id, { button, panel });
    }
  }

  private renderPanel(id: MealTab): HTMLElement {
    const { panel } = this.tabs.get(id)!;
    this.contentEl.append(panel);
    nameControl(panel, TABS.find((tab) => tab.id === id)!.label);
    return panel;
  }

  /** Every tab stays built, so whatever is half done in one is still there on the way back. */
  private showTab(id: MealTab): void {
    this.tab = id;
    for (const [other, { button, panel }] of this.tabs) {
      const active = other === id;
      button.toggleClass('is-active', active);
      button.setAttribute('aria-selected', String(active));
      panel.toggle(active);
    }
    this.renderTotals();
  }

  private readonly onPaste = (event: ClipboardEvent): void => {
    const data = event.clipboardData;
    const photo = [...(data?.files ?? [])].find((file) => file.type.startsWith('image/'));
    if (!photo) return;
    // Office apps add a picture of copied text; a text box should still get the text.
    const typing = (event.target as Element | null)?.closest('input, textarea');
    if (typing && data?.getData('text/plain').trim()) return;
    event.preventDefault();
    event.stopPropagation();
    this.takeFile(photo);
  };

  /** Files can be pasted or dropped anywhere while the dialog is open. */
  private listenForFiles(): void {
    this.modalEl.doc.addEventListener('paste', this.onPaste, true);
    const area = this.containerEl;
    const highlight = (on: boolean): void => {
      this.modalEl.toggleClass('is-dropping', on);
    };
    area.addEventListener('dragover', (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      highlight(true);
    });
    area.addEventListener('dragleave', (event) => {
      const to = event.relatedTarget as Node | null;
      if (!to || !area.contains(to)) highlight(false);
    });
    area.addEventListener('drop', (event) => {
      highlight(false);
      const file = event.dataTransfer?.files[0];
      if (!file) return;
      // Kept from the note underneath, which would save the photo into the vault.
      event.preventDefault();
      event.stopPropagation();
      this.takeFile(file);
    });
  }

  private takeFile(file: File): void {
    const isTable = /\.(csv|tsv|txt)$/i.test(file.name) || file.type.startsWith('text/');
    this.showTab(isTable ? 'import' : 'photo');
    if (isTable) void this.importPanel?.attach(file);
    else void this.photoPanel?.attach(file);
  }

  /** The meal that is about to be added, if the open tab has one. */
  private upcoming(): MealEntry | null {
    if (this.tab === 'photo') return this.photoPanel?.meal ?? null;
    if (this.tab === 'import') return null;
    return this.hovered ?? parseQuickMeal(this.quickInput.value);
  }

  private renderTotals(): void {
    const { current } = this;
    const { caloriesTarget } = current;
    const target = caloriesTarget === null ? '' : ` / ${formatNumber(caloriesTarget)}`;
    const meal = this.upcoming();
    const next = meal && addMealToDaily(current, meal);
    for (const [field, , unit] of STATS) {
      const { value, added } = this.stats.get(field)!;
      const total = current[field] === null ? '—' : `${formatNumber(current[field])}${unit}`;
      value.setText(field === 'caloriesIn' ? total + target : total);
      const more = (next?.[field] ?? 0) - (current[field] ?? 0);
      // Always a line, even an empty one: if lines came and went, the dialog would jump.
      added.setText(more > 0 ? `+${formatNumber(more)}` : '\u00a0');
    }

    this.previewEl.toggleClass('is-idle', next === null);
    if (!next) {
      this.previewEl.setText(TABS.find(({ id }) => id === this.tab)!.idle);
      return;
    }
    const gap = calorieGap(next.caloriesIn, caloriesTarget);
    // Short enough for one line on a small phone; the target is right above it.
    const total = `After: ${orBlank(next.caloriesIn)} kcal`;
    this.previewEl.setText(gap ? `${total} · ${gap.label}` : total);
  }

  /** Lists the meals in the note. Nothing is shown while the list is off and there isn't one. */
  private async renderHistory(): Promise<void> {
    let meals: MealRow[] = [];
    try {
      meals = await this.host.readMeals();
    } catch (error) {
      console.error('Meridiem: could not read the meals table', error);
    }
    const section = this.historyEl;
    section.empty();
    const { logMealHistory } = this.host.getSettings();
    section.toggle(meals.length > 0 || logMealHistory);
    section.createSpan({ cls: 'mr-label', text: 'Logged meals' });
    if (meals.length === 0) {
      section.createDiv({
        cls: 'mr-modal-hint',
        text: 'Each meal you add is listed here and in the note, under Meals.',
      });
      return;
    }
    const list = section.createEl('ul', { cls: 'mr-meal-list' });
    for (const { time, meal, calories, proteinG, carbsG, fatG } of meals) {
      const row = list.createEl('li', { cls: 'mr-meal-row' });
      row.createSpan({ cls: 'mr-meal-time', text: time || '—' });
      row.createSpan({ cls: 'mr-meal-name', text: meal || 'Meal' });
      row.createSpan({ cls: 'mr-meal-kcal', text: `${orBlank(calories)} kcal` });
      const macros = listMacros({ proteinG: proteinG ?? 0, carbsG, fatG }).join(', ');
      if (macros !== '') row.createSpan({ cls: 'mr-meal-macros', text: macros });
    }
  }

  private renderQuickAdd(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'mr-meal-section' });
    const label = section.createEl('label', { cls: 'mr-label', text: 'Quick add' });
    const row = section.createDiv({ cls: 'mr-meal-quick-row' });
    this.quickInput = row.createEl('input', {
      cls: 'mr-capture-input mr-meal-quick-input',
      type: 'text',
      placeholder: '450 32 45 14',
      attr: {
        id: 'mr-meal-quick-input',
        autocomplete: 'off',
        enterkeyhint: 'done',
        spellcheck: 'false',
      },
    });
    label.htmlFor = this.quickInput.id;
    this.labelInput = row.createEl('input', {
      cls: 'mr-capture-input mr-meal-label-input',
      type: 'text',
      placeholder: 'Name (optional)',
      attr: { id: 'mr-meal-label-input', autocomplete: 'off', enterkeyhint: 'done', maxlength: '80' },
    });
    nameControl(this.labelInput, 'Meal name, optional');
    this.addButton = row.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      text: 'Add meal',
      attr: { type: 'button' },
    });
    this.quickHint = section.createDiv({ cls: 'mr-modal-hint' });

    this.quickInput.addEventListener('input', () => this.syncQuickAdd());
    for (const input of [this.quickInput, this.labelInput]) {
      input.addEventListener('keydown', (event) => {
        if (event.isComposing || event.key !== 'Enter') return;
        event.preventDefault();
        this.addTyped();
      });
    }
    this.addButton.addEventListener('click', () => this.addTyped());
    this.syncQuickAdd();
  }

  private syncQuickAdd(): void {
    const text = this.quickInput.value;
    const meal = parseQuickMeal(text);
    const invalid = meal === null && text.trim() !== '';
    this.quickInput.toggleClass('is-invalid', invalid);
    this.quickInput.setAttribute('aria-invalid', String(invalid));
    this.addButton.disabled = meal === null;
    this.quickHint.setText(meal ? `Adds ${describeMeal(meal)}.` : QUICK_HINT);
    this.renderTotals();
  }

  private setQuickText(text: string, label: string): void {
    this.quickInput.value = text;
    this.labelInput.value = label;
    this.syncQuickAdd();
  }

  private addTyped(): void {
    const text = this.quickInput.value;
    const label = this.labelInput.value;
    const meal = parseQuickMeal(text, label);
    if (!meal) {
      this.quickInput.focus();
      return;
    }
    // Cleared now rather than after the save, so the next meal can be typed right away.
    this.setQuickText('', '');
    this.quickInput.focus();
    void this.addMeal(meal).then((saved) => {
      if (!saved && this.quickInput.value === '') this.setQuickText(text, label);
    });
  }

  /** Runs saves one after another, in the order they were asked for. */
  private queue(save: () => Promise<void>, failure: string): Promise<boolean> {
    const result = this.saves.then(async () => {
      try {
        await save();
        return true;
      } catch (error) {
        console.error('Meridiem: could not save to the day', error);
        new Notice(failure);
        return false;
      } finally {
        this.renderTotals();
      }
    });
    this.saves = result;
    return result;
  }

  private addMeal(meal: MealEntry): Promise<boolean> {
    return this.queue(async () => {
      Object.assign(this.current, await this.host.applyMeal(meal));
      new Notice(`Added ${nameMeal(meal)}.`);
      await this.renderHistory();
    }, `Meridiem couldn't save ${nameMeal(meal)}. Try again.`);
  }

  private importValues(values: ImportResult['values']): Promise<boolean> {
    return this.queue(async () => {
      Object.assign(this.current, await this.host.applyImport(values));
      const count = Object.keys(values).length;
      new Notice(`Imported ${count} ${count === 1 ? 'number' : 'numbers'}.`);
    }, "Meridiem couldn't save the import. Try again.");
  }

  private renderPresets(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'mr-meal-section' });
    const head = section.createDiv({ cls: 'mr-meal-section-head' });
    head.createSpan({ cls: 'mr-label', text: 'Saved meals' });
    const toggle = head.createEl('button', {
      cls: 'mr-btn mr-btn-ghost',
      text: 'New saved meal',
      attr: { type: 'button' },
    });
    const form = section.createDiv({ cls: 'mr-preset-form' });
    this.presetList = section.createDiv({ cls: 'mr-preset-list' });

    const field = (label: string, cls: string, placeholder: string): HTMLInputElement => {
      const input = form.createEl('input', {
        cls: `mr-capture-input ${cls}`,
        type: 'text',
        placeholder,
        attr: { autocomplete: 'off' },
      });
      nameControl(input, label);
      input.addEventListener('keydown', (event) => {
        if (event.isComposing || event.key !== 'Enter') return;
        event.preventDefault();
        save();
      });
      return input;
    };
    const name = field('Meal name', 'mr-preset-name', 'Name, like Whey + oats');
    const kcal = field('Calories', 'mr-preset-num', 'kcal');
    const protein = field('Protein in grams', 'mr-preset-num', 'Protein g');
    const carbs = field('Carbs in grams', 'mr-preset-num', 'Carbs g');
    const fat = field('Fat in grams', 'mr-preset-num', 'Fat g');
    const numbers = [kcal, protein, carbs, fat];
    for (const input of numbers) input.inputMode = 'numeric';

    const actions = form.createDiv({ cls: 'mr-preset-actions' });
    const problem = actions.createSpan({ cls: 'mr-preset-error', attr: { role: 'alert' } });
    const cancelButton = actions.createEl('button', {
      cls: 'mr-btn mr-btn-ghost',
      text: 'Cancel',
      attr: { type: 'button' },
    });
    const saveButton = actions.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      text: 'Save',
      attr: { type: 'button' },
    });

    const setOpen = (open: boolean): void => {
      form.toggle(open);
      toggle.setAttribute('aria-expanded', String(open));
      problem.setText('');
      if (!open) return;
      const typed = parseQuickMeal(this.quickInput.value);
      if (typed && numbers.every((input) => input.value === '')) {
        kcal.value = String(typed.calories);
        protein.value = String(typed.proteinG || '');
        carbs.value = String(typed.carbsG ?? '');
        fat.value = String(typed.fatG ?? '');
      }
      if (name.value === '') name.value = this.labelInput.value.trim();
      name.focus();
    };
    const save = (): void => {
      const calories = parseInput(kcal.value, 'caloriesIn');
      const reject = (input: HTMLInputElement, text: string): void => {
        problem.setText(text);
        input.focus();
      };
      if (name.value.trim() === '') return reject(name, 'Give this meal a name.');
      if (!calories.valid || !calories.value || !checkMeal({ calories: calories.value, proteinG: 0 })) {
        return reject(kcal, 'Enter its calories, like 450.');
      }
      const grams: Record<'proteinG' | 'carbsG' | 'fatG', number | null> = {
        proteinG: null,
        carbsG: null,
        fatG: null,
      };
      const inputs = [['proteinG', protein], ['carbsG', carbs], ['fatG', fat]] as const;
      for (const [macro, input] of inputs) {
        const typed = parseInput(input.value, macro);
        if (!typed.valid || !checkMeal({ calories: 1, proteinG: typed.value ?? 0 })) {
          return reject(input, 'Enter whole grams, like 32, or leave it blank.');
        }
        grams[macro] = typed.value;
      }
      const { proteinG, carbsG, fatG } = grams;
      const preset: MealPreset = {
        name: name.value.trim(),
        calories: calories.value,
        proteinG: proteinG ?? 0,
        carbsG,
        fatG,
      };
      void this.storePresets([...this.presets, preset]);
      for (const input of [name, ...numbers]) input.value = '';
      setOpen(false);
      toggle.focus();
    };
    toggle.addEventListener('click', () => setOpen(!form.isShown()));
    cancelButton.addEventListener('click', () => {
      setOpen(false);
      toggle.focus();
    });
    saveButton.addEventListener('click', save);
    setOpen(false);
    this.renderPresetList();
  }

  private async storePresets(presets: MealPreset[]): Promise<void> {
    const before = this.presets;
    this.presets = presets;
    this.renderPresetList();
    try {
      await this.host.savePresets(presets);
    } catch (error) {
      console.error('Meridiem: could not save the meal list', error);
      new Notice("Meridiem couldn't save your meal list. Try again.");
      this.presets = before;
      this.renderPresetList();
    }
  }

  private renderPresetList(): void {
    this.presetList.empty();
    if (this.presets.length === 0) {
      this.presetList.createDiv({
        cls: 'mr-modal-hint',
        text: 'Save a meal you eat often and log it with one tap.',
      });
    }
    for (const preset of this.presets) {
      const { name, calories, proteinG, carbsG, fatG } = preset;
      const meal: MealEntry = { label: cleanLabel(name), calories, proteinG, carbsG, fatG };
      const chip = this.presetList.createDiv({ cls: 'mr-preset-chip' });
      const apply = chip.createEl('button', { cls: 'mr-preset-apply', attr: { type: 'button' } });
      apply.createSpan({ cls: 'mr-preset-title', text: name });
      apply.createSpan({
        cls: 'mr-preset-numbers',
        text: describeMeal(meal),
      });
      const preview = (hovered: MealEntry | null): void => {
        this.hovered = hovered;
        this.renderTotals();
      };
      apply.addEventListener('click', () => {
        preview(null);
        void this.addMeal(meal);
      });
      // A tap also "hovers", and nothing would ever end that preview.
      apply.addEventListener('pointerenter', (event) => {
        if (event.pointerType === 'mouse') preview(meal);
      });
      apply.addEventListener('pointerleave', () => preview(null));
      apply.addEventListener('focus', () => {
        if (apply.matches(':focus-visible')) preview(meal);
      });
      apply.addEventListener('blur', () => preview(null));

      const remove = chip.createEl('button', {
        cls: 'mr-preset-remove',
        text: '×',
        attr: { type: 'button', 'aria-label': `Remove ${name}` },
      });
      remove.addEventListener('click', () => {
        this.hovered = null;
        this.renderTotals();
        void this.storePresets(this.presets.filter((other) => other !== preset));
      });
    }
  }
}
