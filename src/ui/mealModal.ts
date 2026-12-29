import { Modal, Notice, requestUrl, type App } from 'obsidian';
import { parseInput } from '../core/daily';
import { calorieGap, formatNumber } from '../core/metrics';
import {
  addMealToDaily,
  checkMeal,
  parseQuickMeal,
  readGeminiMeal,
  type MealEntry,
  type MealTotals,
} from '../core/nutrition';
import type { DailyFrontmatter, MealPreset, MeridiemSettings } from '../types';
import { nameControl } from './dom';

export interface MealHost {
  /** Says which day the meal goes to when that isn't today. */
  title: string;
  getSettings(): MeridiemSettings;
  getGeminiKey(): string;
  getCurrent(): MealTotals & Pick<DailyFrontmatter, 'caloriesTarget'>;
  /** Resolves with the day's real totals once the meal is saved. */
  applyMeal(meal: MealEntry): Promise<MealTotals>;
  savePresets(presets: MealPreset[]): Promise<void>;
}

const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent';
const QUICK_HINT = 'Calories, then protein if you know it: 450 32 or 380.';

function describeMeal({ calories, proteinG }: MealEntry): string {
  const kcal = `${formatNumber(calories)} kcal`;
  return proteinG > 0 ? `${kcal}, ${formatNumber(proteinG)} g protein` : kcal;
}

const orBlank = (value: number | null): string => (value === null ? '—' : formatNumber(value));

export class MealModal extends Modal {
  private current: ReturnType<MealHost['getCurrent']>;
  private presets: MealPreset[];
  private hovered: MealEntry | null = null;
  private saves: Promise<void> = Promise.resolve();

  private kcalEl!: HTMLElement;
  private proteinEl!: HTMLElement;
  private previewEl!: HTMLElement;
  private quickInput!: HTMLInputElement;
  private quickHint!: HTMLElement;
  private addButton!: HTMLButtonElement;
  private presetList!: HTMLElement;

  constructor(
    app: App,
    private readonly host: MealHost,
  ) {
    super(app);
    this.current = host.getCurrent();
    this.presets = [...host.getSettings().mealPresets];
  }

  override onOpen(): void {
    this.modalEl.addClass('mr-modal', 'mr-scope');
    this.setTitle(this.host.title);
    this.renderSummary(this.contentEl);
    this.renderQuickAdd(this.contentEl);
    this.renderPresets(this.contentEl);
    if (this.host.getGeminiKey() !== '') this.renderEstimator(this.contentEl);

    const footer = this.contentEl.createDiv({ cls: 'mr-modal-footer' });
    const done = footer.createEl('button', {
      cls: 'mr-btn mr-btn-ghost',
      text: 'Done',
      attr: { type: 'button' },
    });
    done.addEventListener('click', () => this.close());

    this.renderTotals();
    window.setTimeout(() => this.quickInput.focus(), 0);
  }

  override onClose(): void {
    this.contentEl.empty();
  }

  private renderSummary(parent: HTMLElement): void {
    const summary = parent.createDiv({ cls: 'mr-meal-summary' });
    const row = summary.createDiv({ cls: 'mr-meal-totals' });
    const stat = (label: string): HTMLElement => {
      const box = row.createDiv({ cls: 'mr-meal-stat' });
      box.createSpan({ cls: 'mr-label', text: label });
      return box.createSpan({ cls: 'mr-meal-value' });
    };
    this.kcalEl = stat('Calories');
    this.proteinEl = stat('Protein');
    this.previewEl = summary.createDiv({ cls: 'mr-meal-preview' });
  }

  private renderTotals(): void {
    const { caloriesIn, caloriesTarget, proteinG } = this.current;
    const target = caloriesTarget === null ? '' : ` / ${formatNumber(caloriesTarget)}`;
    this.kcalEl.setText(`${orBlank(caloriesIn)}${target}`);
    this.proteinEl.setText(`${orBlank(proteinG)} g`);

    const meal = this.hovered ?? parseQuickMeal(this.quickInput.value);
    // Always one line: if it came and went, the dialog would jump from under the pointer.
    this.previewEl.toggleClass('is-idle', meal === null);
    if (!meal) {
      this.previewEl.setText('Type or pick a meal to see the new total.');
      return;
    }
    const next = addMealToDaily(this.current, meal);
    const gap = calorieGap(next.caloriesIn, caloriesTarget);
    this.previewEl.setText(
      [
        `After this: ${orBlank(next.caloriesIn)}${target} kcal`,
        ...(next.proteinG === null ? [] : [`${formatNumber(next.proteinG)} g protein`]),
        ...(gap ? [gap.label] : []),
      ].join(' · '),
    );
  }

  private renderQuickAdd(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'mr-meal-section' });
    const label = section.createEl('label', { cls: 'mr-label', text: 'Quick add' });
    const row = section.createDiv({ cls: 'mr-meal-quick-row' });
    this.quickInput = row.createEl('input', {
      cls: 'mr-capture-input mr-meal-quick-input',
      type: 'text',
      placeholder: '450 32',
      attr: {
        id: 'mr-meal-quick-input',
        autocomplete: 'off',
        enterkeyhint: 'done',
        spellcheck: 'false',
      },
    });
    label.htmlFor = this.quickInput.id;
    this.addButton = row.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      text: 'Add meal',
      attr: { type: 'button' },
    });
    this.quickHint = section.createDiv({ cls: 'mr-modal-hint' });

    this.quickInput.addEventListener('input', () => this.syncQuickAdd());
    this.quickInput.addEventListener('keydown', (event) => {
      if (event.isComposing || event.key !== 'Enter') return;
      event.preventDefault();
      this.addTyped();
    });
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

  private setQuickText(text: string): void {
    this.quickInput.value = text;
    this.syncQuickAdd();
  }

  private addTyped(): void {
    const text = this.quickInput.value;
    const meal = parseQuickMeal(text);
    if (!meal) return;
    // Cleared now rather than after the save, so the next meal can be typed right away.
    this.setQuickText('');
    this.quickInput.focus();
    this.addMeal(meal, () => {
      if (this.quickInput.value === '') this.setQuickText(text);
    });
  }

  /** Saves meals one after another, in the order they were added. */
  private addMeal(meal: MealEntry, onFailure?: () => void): void {
    this.saves = this.saves.then(async () => {
      try {
        const totals = await this.host.applyMeal(meal);
        this.current = { ...this.current, ...totals };
        new Notice(`Added ${describeMeal(meal)}.`);
      } catch (error) {
        console.error('Meridiem: could not log a meal', error);
        new Notice(`Meridiem couldn't save ${describeMeal(meal)}. Try again.`);
        onFailure?.();
      }
      this.renderTotals();
    });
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
    for (const input of [kcal, protein]) input.inputMode = 'numeric';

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
      if (typed && kcal.value === '' && protein.value === '') {
        kcal.value = String(typed.calories);
        protein.value = String(typed.proteinG);
      }
      name.focus();
    };
    const save = (): void => {
      const calories = parseInput(kcal.value, 'caloriesIn');
      const grams = parseInput(protein.value, 'proteinG');
      const reject = (input: HTMLInputElement, text: string): void => {
        problem.setText(text);
        input.focus();
      };
      if (name.value.trim() === '') return reject(name, 'Give this meal a name.');
      if (!calories.valid || !calories.value || !checkMeal(calories.value, 0)) {
        return reject(kcal, 'Enter its calories, like 450.');
      }
      const meal = grams.valid ? checkMeal(calories.value, grams.value ?? 0) : null;
      if (!meal) return reject(protein, 'Enter grams of protein, like 32, or leave it blank.');
      void this.storePresets([...this.presets, { name: name.value.trim(), ...meal }]);
      for (const input of [name, kcal, protein]) input.value = '';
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
      const { name, calories, proteinG } = preset;
      const chip = this.presetList.createDiv({ cls: 'mr-preset-chip' });
      const apply = chip.createEl('button', { cls: 'mr-preset-apply', attr: { type: 'button' } });
      apply.createSpan({ cls: 'mr-preset-title', text: name });
      apply.createSpan({
        cls: 'mr-preset-numbers',
        text: `${formatNumber(calories)} kcal, ${formatNumber(proteinG)} g`,
      });
      const preview = (meal: MealEntry | null): void => {
        this.hovered = meal;
        this.renderTotals();
      };
      apply.addEventListener('click', () => {
        preview(null);
        this.addMeal({ calories, proteinG });
      });
      // A tap also "hovers", and nothing would ever end that preview.
      apply.addEventListener('pointerenter', (event) => {
        if (event.pointerType === 'mouse') preview(preset);
      });
      apply.addEventListener('pointerleave', () => preview(null));
      apply.addEventListener('focus', () => {
        if (apply.matches(':focus-visible')) preview(preset);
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

  private renderEstimator(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'mr-meal-section mr-meal-estimator' });
    const label = section.createEl('label', { cls: 'mr-label', text: 'Estimate from a description' });
    const area = section.createEl('textarea', {
      cls: 'mr-capture-textarea',
      placeholder: '3 boiled eggs, 1 scoop whey, dal and 2 rotis',
      attr: { id: 'mr-meal-estimate-input', rows: '2' },
    });
    label.htmlFor = area.id;
    const row = section.createDiv({ cls: 'mr-capture-actions' });
    const status = row.createSpan({
      cls: 'mr-modal-hint',
      text: 'Estimate sends this description to Google Gemini.',
      attr: { role: 'status' },
    });
    const button = row.createEl('button', {
      cls: 'mr-btn mr-btn-ghost',
      text: 'Estimate',
      attr: { type: 'button' },
    });
    button.addEventListener('click', () => {
      const description = area.value.trim();
      if (description === '') {
        status.setText('Describe the meal first.');
        area.focus();
        return;
      }
      button.disabled = true;
      status.setText('Estimating…');
      void this.estimate(description).then((result) => {
        button.disabled = false;
        if (typeof result === 'string') {
          status.setText(result);
          return;
        }
        this.setQuickText(`${result.calories} ${result.proteinG}`);
        status.setText(`Estimated ${describeMeal(result)}. Check it above, then add it.`);
        this.addButton.focus();
      });
    });
  }

  /** Asks Gemini for a meal's numbers. Resolves with what to tell someone when that fails. */
  private async estimate(description: string): Promise<MealEntry | string> {
    const prompt = `Estimate total calories and protein grams for this meal. Reply with JSON only: {"calories": number, "proteinG": number}.\nMeal: ${description}`;
    try {
      const { status, text } = await requestUrl({
        url: GEMINI_ENDPOINT,
        method: 'POST',
        contentType: 'application/json',
        // In a header, because addresses end up in logs and error messages.
        headers: { 'x-goog-api-key': this.host.getGeminiKey() },
        throw: false,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      });
      if (status === 429) return 'Gemini is busy or over its limit. Wait a minute and try again.';
      if (status === 400 || status === 401 || status === 403) {
        return 'Gemini refused the request. Check the API key in settings.';
      }
      if (status < 200 || status >= 300) return `Gemini had a problem (${status}). Try again later.`;
      return readGeminiMeal(text) ?? 'Gemini had no estimate. Add more detail or type the numbers.';
    } catch {
      return "Couldn't reach Gemini. Check your connection and try again.";
    }
  }
}
