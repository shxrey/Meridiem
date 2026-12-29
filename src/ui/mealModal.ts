import { Modal, Notice, requestUrl, type App } from 'obsidian';
import { calorieGap, formatNumber } from '../core/metrics';
import {
  addMealToDaily,
  extractMealJson,
  parseQuickMeal,
  type MealEntry,
} from '../core/nutrition';
import type { DailyFrontmatter, MealPreset, MeridiemSettings } from '../types';
import { nameControl } from './dom';

export interface MealHost {
  getSettings(): MeridiemSettings;
  getCurrent(): Promise<Pick<DailyFrontmatter, 'caloriesIn' | 'caloriesTarget' | 'proteinG'>>;
  applyMeal(meal: MealEntry): Promise<void>;
  savePresets(presets: MealPreset[]): Promise<void>;
}

const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
const MAX_CALORIES = 99_999;
const MAX_PROTEIN_G = 9999;

function extractCandidateText(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  const first: unknown = candidates[0];
  if (typeof first !== 'object' || first === null) return null;
  const content = (first as { content?: unknown }).content;
  if (typeof content !== 'object' || content === null) return null;
  const parts = (content as { parts?: unknown }).parts;
  if (!Array.isArray(parts)) return null;

  const chunks: string[] = [];
  for (const part of parts) {
    if (typeof part === 'object' && part !== null) {
      const text = (part as { text?: unknown }).text;
      if (typeof text === 'string' && text.trim() !== '') {
        chunks.push(text);
      }
    }
  }
  return chunks.length > 0 ? chunks.join('\n') : null;
}

function formatMealDelta(meal: MealEntry): string {
  const calories = `${formatNumber(meal.calories)} kcal`;
  if (meal.proteinG > 0) return `${calories}, ${formatNumber(meal.proteinG)} g protein`;
  return calories;
}

export class MealModal extends Modal {
  private current: Pick<DailyFrontmatter, 'caloriesIn' | 'caloriesTarget' | 'proteinG'> = {
    caloriesIn: null,
    caloriesTarget: null,
    proteinG: null,
  };
  private presets: MealPreset[] = [];
  private quickMeal: MealEntry | null = null;
  private hoveredPreset: MealEntry | null = null;
  private closed = false;
  private savingMeal = false;
  private estimating = false;
  private presetFormOpen = false;

  private kcalReadoutEl: HTMLElement | null = null;
  private proteinReadoutEl: HTMLElement | null = null;
  private previewEl: HTMLElement | null = null;
  private quickInputEl: HTMLInputElement | null = null;
  private quickHintEl: HTMLElement | null = null;
  private addBtnEl: HTMLButtonElement | null = null;
  private presetsListEl: HTMLElement | null = null;
  private presetFormEl: HTMLElement | null = null;
  private presetToggleEl: HTMLButtonElement | null = null;
  private presetNameEl: HTMLInputElement | null = null;
  private presetKcalEl: HTMLInputElement | null = null;
  private presetProteinEl: HTMLInputElement | null = null;
  private presetErrorEl: HTMLElement | null = null;

  constructor(
    app: App,
    private readonly host: MealHost,
  ) {
    super(app);
  }

  override onOpen(): void {
    this.closed = false;
    this.quickMeal = null;
    this.hoveredPreset = null;
    this.presetFormOpen = false;
    this.presets = this.host.getSettings().mealPresets.map((preset) => ({ ...preset }));

    this.modalEl.addClass('mr-modal', 'mr-scope');
    this.setTitle('Add meal');
    this.contentEl.empty();

    this.renderSummary(this.contentEl);
    this.renderQuickAdd(this.contentEl);
    this.renderPresets(this.contentEl);

    if (this.host.getSettings().geminiApiKey.trim() !== '') {
      this.renderEstimator(this.contentEl);
    }

    const footer = this.contentEl.createDiv({ cls: 'mr-modal-footer' });
    const doneBtn = footer.createEl('button', {
      cls: 'mr-btn mr-btn-ghost',
      text: 'Done',
      attr: { type: 'button' },
    });
    doneBtn.addEventListener('click', () => this.close());

    void this.loadCurrent();
    window.setTimeout(() => {
      if (!this.closed) this.quickInputEl?.focus();
    }, 0);
  }

  override onClose(): void {
    this.closed = true;
    this.contentEl.empty();
    this.kcalReadoutEl = null;
    this.proteinReadoutEl = null;
    this.previewEl = null;
    this.quickInputEl = null;
    this.quickHintEl = null;
    this.addBtnEl = null;
    this.presetsListEl = null;
    this.presetFormEl = null;
    this.presetToggleEl = null;
    this.presetNameEl = null;
    this.presetKcalEl = null;
    this.presetProteinEl = null;
    this.presetErrorEl = null;
  }

  private async loadCurrent(): Promise<void> {
    try {
      const data = await this.host.getCurrent();
      if (this.closed) return;
      this.current = {
        caloriesIn: data.caloriesIn,
        caloriesTarget: data.caloriesTarget,
        proteinG: data.proteinG,
      };
      this.renderReadouts();
    } catch (error) {
      console.error('Meridiem: failed to load daily nutrition totals', error);
      new Notice('Could not load today’s nutrition totals.');
    }
  }

  private renderSummary(parent: HTMLElement): void {
    const summary = parent.createDiv({ cls: 'mr-meal-summary' });
    const row = summary.createDiv({ cls: 'mr-meal-totals' });

    const kcalBox = row.createDiv({ cls: 'mr-meal-stat' });
    kcalBox.createSpan({ cls: 'mr-label', text: 'Calories' });
    this.kcalReadoutEl = kcalBox.createSpan({ cls: 'mr-meal-value' });

    const proteinBox = row.createDiv({ cls: 'mr-meal-stat' });
    proteinBox.createSpan({ cls: 'mr-label', text: 'Protein' });
    this.proteinReadoutEl = proteinBox.createSpan({ cls: 'mr-meal-value' });

    this.previewEl = summary.createDiv({ cls: 'mr-meal-preview is-hidden' });
    this.renderReadouts();
  }

  private renderReadouts(): void {
    if (!this.kcalReadoutEl || !this.proteinReadoutEl || !this.previewEl) return;

    const kcalText = this.current.caloriesIn === null ? '—' : formatNumber(this.current.caloriesIn);
    const targetText =
      this.current.caloriesTarget === null ? '' : ` / ${formatNumber(this.current.caloriesTarget)}`;
    this.kcalReadoutEl.setText(`${kcalText}${targetText} kcal`);

    const proteinText = this.current.proteinG === null ? '—' : formatNumber(this.current.proteinG);
    this.proteinReadoutEl.setText(`${proteinText} g`);

    const previewMeal = this.hoveredPreset ?? this.quickMeal;
    if (!previewMeal) {
      this.previewEl.setText('');
      this.previewEl.addClass('is-hidden');
      return;
    }

    const next = addMealToDaily(this.current, previewMeal);
    const nextTarget =
      this.current.caloriesTarget === null ? '' : ` / ${formatNumber(this.current.caloriesTarget)}`;
    const gap = calorieGap(next.caloriesIn, this.current.caloriesTarget);
    const gapSuffix = gap ? ` · ${gap.label}` : '';
    const proteinDelta =
      previewMeal.proteinG > 0 ? ` (+${formatNumber(previewMeal.proteinG)} g)` : '';
    this.previewEl.setText(
      `New total: ${formatNumber(next.caloriesIn)}${nextTarget} kcal (+${formatNumber(previewMeal.calories)}) · ${formatNumber(next.proteinG)} g protein${proteinDelta}${gapSuffix}`,
    );
    this.previewEl.removeClass('is-hidden');
  }

  private renderQuickAdd(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'mr-meal-section' });
    const label = section.createEl('label', { cls: 'mr-label', text: 'Quick add' });
    const row = section.createDiv({ cls: 'mr-meal-quick-row' });

    const input = row.createEl('input', {
      cls: 'mr-capture-input mr-meal-quick-input',
      type: 'text',
      placeholder: '450 32',
      attr: { autocomplete: 'off', enterkeyhint: 'done', spellcheck: 'false' },
    });
    label.htmlFor = 'mr-meal-quick-input';
    input.id = 'mr-meal-quick-input';
    this.quickInputEl = input;

    const addBtn = row.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      text: 'Add meal',
      attr: { type: 'button' },
    });
    addBtn.disabled = true;
    this.addBtnEl = addBtn;

    this.quickHintEl = section.createDiv({
      cls: 'mr-modal-hint',
      text: 'Enter calories and optional protein, e.g. 450 32 or 380.',
    });

    input.addEventListener('input', () => this.syncQuickAdd());
    input.addEventListener('keydown', (event) => {
      if (event.isComposing || event.key !== 'Enter') return;
      event.preventDefault();
      if (this.quickMeal) {
        void this.applyMealAndReset(this.quickMeal, true);
      } else if (input.value.trim() !== '') {
        input.addClass('is-invalid');
        input.setAttribute('aria-invalid', 'true');
        this.quickHintEl?.setText('Try "450 32" or "380".');
      }
    });
    addBtn.addEventListener('click', () => {
      if (this.quickMeal) void this.applyMealAndReset(this.quickMeal, true);
    });
  }

  private syncQuickAdd(): void {
    if (!this.quickInputEl || !this.addBtnEl || !this.quickHintEl) return;
    const raw = this.quickInputEl.value.trim();
    if (raw === '') {
      this.quickMeal = null;
      this.quickInputEl.removeClass('is-invalid');
      this.quickInputEl.removeAttribute('aria-invalid');
      this.addBtnEl.disabled = true;
      this.quickHintEl.setText('Enter calories and optional protein, e.g. 450 32 or 380.');
      this.renderReadouts();
      return;
    }

    const parsed = parseQuickMeal(raw);
    this.quickMeal = parsed;
    this.quickInputEl.toggleClass('is-invalid', parsed === null);
    this.quickInputEl.setAttribute('aria-invalid', String(parsed === null));
    this.addBtnEl.disabled = parsed === null || this.savingMeal;
    this.quickHintEl.setText(
      parsed === null
        ? 'Try "450 32" or "380".'
        : `Ready to add ${formatMealDelta(parsed)}.`,
    );
    this.renderReadouts();
  }

  private async applyMealAndReset(meal: MealEntry, clearQuickInput: boolean): Promise<void> {
    if (this.savingMeal) return;
    this.savingMeal = true;
    if (this.addBtnEl) this.addBtnEl.disabled = true;

    try {
      await this.host.applyMeal(meal);
      const updated = addMealToDaily(this.current, meal);
      this.current = {
        ...this.current,
        caloriesIn: updated.caloriesIn,
        proteinG: updated.proteinG,
      };
      new Notice(`Added ${formatMealDelta(meal)}.`);
      if (this.closed) return;
      if (clearQuickInput && this.quickInputEl) {
        this.quickInputEl.value = '';
        this.quickMeal = null;
        this.syncQuickAdd();
        this.quickInputEl.focus();
      } else {
        this.renderReadouts();
      }
    } catch (error) {
      console.error('Meridiem: failed to log meal', error);
      new Notice('Could not save that meal. Try again.');
    } finally {
      this.savingMeal = false;
      if (!this.closed && this.addBtnEl) {
        this.addBtnEl.disabled = this.quickMeal === null;
      }
    }
  }

  private renderPresets(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'mr-meal-section' });
    const head = section.createDiv({ cls: 'mr-meal-section-head' });
    head.createSpan({ cls: 'mr-label', text: 'Saved meals' });

    const toggle = head.createEl('button', {
      cls: 'mr-btn mr-btn-ghost mr-preset-toggle',
      text: 'Save as preset',
      attr: { type: 'button', 'aria-expanded': 'false' },
    });
    this.presetToggleEl = toggle;

    this.presetFormEl = section.createDiv({ cls: 'mr-preset-form is-hidden' });
    this.buildPresetForm(this.presetFormEl);

    toggle.addEventListener('click', () => {
      this.setPresetFormOpen(!this.presetFormOpen);
    });

    this.presetsListEl = section.createDiv({ cls: 'mr-preset-list' });
    this.renderPresetChips();
  }

  private buildPresetForm(parent: HTMLElement): void {
    const fields = parent.createDiv({ cls: 'mr-preset-fields' });

    const nameInput = fields.createEl('input', {
      cls: 'mr-capture-input mr-preset-name',
      type: 'text',
      placeholder: 'Name, e.g. Whey + oats',
      attr: { autocomplete: 'off' },
    });
    nameControl(nameInput, 'Preset name');
    this.presetNameEl = nameInput;

    const kcalInput = fields.createEl('input', {
      cls: 'mr-capture-input mr-preset-num',
      type: 'text',
      placeholder: 'kcal',
      attr: { inputmode: 'numeric', autocomplete: 'off' },
    });
    nameControl(kcalInput, 'Preset calories');
    this.presetKcalEl = kcalInput;

    const proteinInput = fields.createEl('input', {
      cls: 'mr-capture-input mr-preset-num',
      type: 'text',
      placeholder: 'Protein g',
      attr: { inputmode: 'numeric', autocomplete: 'off' },
    });
    nameControl(proteinInput, 'Preset protein in grams');
    this.presetProteinEl = proteinInput;

    const actions = parent.createDiv({ cls: 'mr-preset-actions' });
    this.presetErrorEl = actions.createSpan({ cls: 'mr-modal-hint mr-preset-error' });

    const cancelBtn = actions.createEl('button', {
      cls: 'mr-btn mr-btn-ghost',
      text: 'Cancel',
      attr: { type: 'button' },
    });
    cancelBtn.addEventListener('click', () => this.setPresetFormOpen(false));

    const saveBtn = actions.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      text: 'Save',
      attr: { type: 'button' },
    });
    saveBtn.addEventListener('click', () => {
      void this.handleSavePreset();
    });

    const onEnter = (event: KeyboardEvent): void => {
      if (event.isComposing || event.key !== 'Enter') return;
      event.preventDefault();
      void this.handleSavePreset();
    };
    nameInput.addEventListener('keydown', onEnter);
    kcalInput.addEventListener('keydown', onEnter);
    proteinInput.addEventListener('keydown', onEnter);
  }

  private setPresetFormOpen(open: boolean): void {
    this.presetFormOpen = open;
    this.presetFormEl?.toggleClass('is-hidden', !open);
    this.presetToggleEl?.setAttribute('aria-expanded', String(open));
    this.presetErrorEl?.setText('');
    if (open) {
      if (this.quickMeal && this.presetKcalEl && this.presetProteinEl) {
        if (this.presetKcalEl.value.trim() === '') {
          this.presetKcalEl.value = String(this.quickMeal.calories);
        }
        if (this.presetProteinEl.value.trim() === '') {
          this.presetProteinEl.value = String(this.quickMeal.proteinG);
        }
      }
      this.presetNameEl?.focus();
    }
  }

  private async handleSavePreset(): Promise<void> {
    if (!this.presetNameEl || !this.presetKcalEl || !this.presetProteinEl) return;
    const name = this.presetNameEl.value.trim();
    const kcalRaw = this.presetKcalEl.value.trim();
    const proteinRaw = this.presetProteinEl.value.trim();

    const calories = Number(kcalRaw);
    const proteinG = proteinRaw === '' ? 0 : Number(proteinRaw);

    if (name === '') {
      this.presetErrorEl?.setText('Add a name for this meal.');
      this.presetNameEl.focus();
      return;
    }
    if (
      kcalRaw === '' ||
      !Number.isFinite(calories) ||
      calories <= 0 ||
      calories > MAX_CALORIES
    ) {
      this.presetErrorEl?.setText('Enter a valid calorie count.');
      this.presetKcalEl.focus();
      return;
    }
    if (!Number.isFinite(proteinG) || proteinG < 0 || proteinG > MAX_PROTEIN_G) {
      this.presetErrorEl?.setText('Enter a valid protein amount.');
      this.presetProteinEl.focus();
      return;
    }

    const nextPresets = [
      ...this.presets,
      { name, calories: Math.round(calories), proteinG: Math.round(proteinG) },
    ];
    try {
      await this.host.savePresets(nextPresets);
      this.presets = nextPresets;
      new Notice(`Saved "${name}".`);
      if (this.closed) return;
      this.presetNameEl.value = '';
      this.presetKcalEl.value = '';
      this.presetProteinEl.value = '';
      this.setPresetFormOpen(false);
      this.renderPresetChips();
    } catch (error) {
      console.error('Meridiem: failed to save meal preset', error);
      new Notice('Could not save that preset. Try again.');
    }
  }

  private renderPresetChips(): void {
    if (!this.presetsListEl) return;
    this.presetsListEl.empty();

    if (this.presets.length === 0) {
      this.presetsListEl.createDiv({
        cls: 'mr-modal-hint mr-preset-empty',
        text: 'No saved meals yet. Add a staple for one-click logging.',
      });
      return;
    }

    this.presets.forEach((preset, index) => {
      const chip = this.presetsListEl!.createDiv({ cls: 'mr-preset-chip' });
      const applyBtn = chip.createEl('button', {
        cls: 'mr-preset-apply',
        text: `${preset.name} · ${formatNumber(preset.calories)} kcal / ${formatNumber(preset.proteinG)} g P`,
        attr: { type: 'button' },
      });
      applyBtn.addEventListener('click', () => {
        void this.applyMealAndReset({ calories: preset.calories, proteinG: preset.proteinG }, false);
      });
      const showPreview = (): void => {
        this.hoveredPreset = { calories: preset.calories, proteinG: preset.proteinG };
        this.renderReadouts();
      };
      const clearPreview = (): void => {
        this.hoveredPreset = null;
        this.renderReadouts();
      };
      applyBtn.addEventListener('mouseenter', showPreview);
      applyBtn.addEventListener('focus', showPreview);
      applyBtn.addEventListener('mouseleave', clearPreview);
      applyBtn.addEventListener('blur', clearPreview);

      const removeBtn = chip.createEl('button', {
        cls: 'mr-preset-remove',
        text: '×',
        attr: { type: 'button' },
      });
      nameControl(removeBtn, `Remove ${preset.name}`);
      removeBtn.addEventListener('click', () => {
        void this.handleRemovePreset(index);
      });
    });
  }

  private async handleRemovePreset(index: number): Promise<void> {
    const previous = this.presets;
    const next = previous.filter((_, i) => i !== index);
    this.presets = next;
    this.hoveredPreset = null;
    this.renderPresetChips();
    this.renderReadouts();
    try {
      await this.host.savePresets(next);
    } catch (error) {
      console.error('Meridiem: failed to remove meal preset', error);
      this.presets = previous;
      if (!this.closed) this.renderPresetChips();
      new Notice('Could not remove that preset. Try again.');
    }
  }

  private renderEstimator(parent: HTMLElement): void {
    const section = parent.createDiv({ cls: 'mr-meal-section mr-meal-estimator' });
    const label = section.createEl('label', { cls: 'mr-label', text: 'Estimate from description' });
    const area = section.createEl('textarea', {
      cls: 'mr-capture-textarea mr-meal-estimate-input',
      placeholder: '3 boiled eggs, 1 scoop whey, dal and 2 rotis',
      attr: { rows: '2' },
    });
    label.htmlFor = 'mr-meal-estimate-input';
    area.id = 'mr-meal-estimate-input';

    const row = section.createDiv({ cls: 'mr-capture-actions' });
    const status = row.createSpan({
      cls: 'mr-modal-hint',
      text: 'Uses your Gemini API key only when you click Estimate.',
    });
    const estimateBtn = row.createEl('button', {
      cls: 'mr-btn mr-btn-ghost',
      text: 'Estimate',
      attr: { type: 'button' },
    });

    estimateBtn.addEventListener('click', () => {
      void this.handleEstimate(area.value, estimateBtn, status);
    });
  }

  private async handleEstimate(
    rawDescription: string,
    button: HTMLButtonElement,
    statusEl: HTMLElement,
  ): Promise<void> {
    if (this.estimating) return;
    const description = rawDescription.trim();
    if (description === '') {
      statusEl.setText('Describe the meal first.');
      return;
    }

    const apiKey = this.host.getSettings().geminiApiKey.trim();
    if (apiKey === '') {
      new Notice('Add a Gemini API key in settings to use meal estimation.');
      return;
    }

    this.estimating = true;
    button.disabled = true;
    button.setText('Estimating…');
    statusEl.setText('Requesting estimate…');

    try {
      const response = await requestUrl({
        url: `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`,
        method: 'POST',
        contentType: 'application/json',
        throw: false,
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Estimate total calories and protein grams for this meal. Reply with JSON only: {"calories": number, "proteinG": number}.\nMeal: ${description}`,
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
      });

      if (this.closed) return;

      if (response.status < 200 || response.status >= 300) {
        console.error(`Meridiem: meal estimate returned HTTP ${response.status}`);
        if (response.status === 400 || response.status === 401 || response.status === 403) {
          new Notice('Meal estimate failed. Check your Gemini API key in settings.');
        } else if (response.status === 429) {
          new Notice('Rate limit reached. Wait a moment and try again.');
        } else {
          new Notice(`Could not estimate that meal (HTTP ${response.status}).`);
        }
        statusEl.setText('Estimate failed. Enter calories manually.');
        return;
      }

      const candidateText = extractCandidateText(response.json) ?? response.text;
      const estimate = extractMealJson(candidateText);
      if (!estimate) {
        new Notice('Could not read a calorie estimate. Enter it manually.');
        statusEl.setText('No valid estimate returned.');
        return;
      }

      if (this.quickInputEl) {
        this.quickInputEl.value =
          estimate.proteinG > 0
            ? `${estimate.calories} ${estimate.proteinG}`
            : String(estimate.calories);
        this.syncQuickAdd();
      }
      statusEl.setText(
        `Estimated ${formatMealDelta(estimate)}. Review above and click Add meal to save.`,
      );
      this.addBtnEl?.focus();
    } catch {
      // Never log the error object here in case it includes the request URL with the API key.
      console.error('Meridiem: meal estimate network error');
      new Notice('Could not reach Gemini. Check your connection and try again.');
      if (!this.closed) {
        statusEl.setText('Network error. Enter calories manually.');
      }
    } finally {
      this.estimating = false;
      if (!this.closed) {
        button.disabled = false;
        button.setText('Estimate');
      }
    }
  }
}
