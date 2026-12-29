import { Platform } from 'obsidian';
import {
  PORTIONS,
  backendName,
  estimateToMeal,
  estimateTotals,
  scaleEstimate,
  type Backend,
  type MealEstimate,
} from '../core/estimate';
import { formatNumber } from '../core/metrics';
import type { MealEntry } from '../core/nutrition';
import { estimateMeal } from '../vault/estimator';
import { nameControl } from './dom';
import { preparePhoto, type PreparedPhoto } from './photo';

export interface PhotoPanelHost {
  /** `null` until a key or a server is set up. */
  backend: Backend | null;
  /** The meal on screen changed, so the day's preview should too. */
  onChange(): void;
  /** Resolves with whether the meal was saved. */
  log(meal: MealEntry): Promise<boolean>;
}

const orDash = (value: number | null): string => (value === null ? '—' : formatNumber(value));

/** Estimates a meal from a photo, a description, or both, and lets someone correct it first. */
export class PhotoPanel {
  private photo: PreparedPhoto | null = null;
  private estimate: MealEstimate | null = null;
  private portion = 1;
  /** Counts photos and requests, so an answer that arrives too late is recognized and dropped. */
  private turn = 0;
  private closed = false;

  private dropEl!: HTMLElement;
  private area!: HTMLTextAreaElement;
  private status!: HTMLElement;
  private askButton!: HTMLButtonElement;
  private resultEl!: HTMLElement;
  private nameInput!: HTMLInputElement;
  private totalEl!: HTMLElement;
  private confidenceEl!: HTMLElement;
  private macrosEl!: HTMLElement;
  private itemsEl!: HTMLTableElement;
  private noteEl!: HTMLElement;
  private logButton!: HTMLButtonElement;
  private readonly pills = new Map<number, HTMLButtonElement>();

  constructor(
    private readonly el: HTMLElement,
    private readonly host: PhotoPanelHost,
  ) {
    if (!host.backend) {
      el.createDiv({
        cls: 'mr-meal-setup',
        text: 'Estimates are off. To turn them on, add a Gemini API key or a local vision server in Settings, Meridiem, under “Focus timer and meals”.',
      });
      return;
    }
    this.renderPhoto();
    this.renderQuestion();
    this.renderResult();
    this.sync();
  }

  /** The meal as it would be logged now. */
  get meal(): MealEntry | null {
    return this.estimate && estimateToMeal(this.scaled(this.estimate), this.nameInput.value);
  }

  async attach(file: Blob): Promise<void> {
    if (!this.host.backend) return;
    const turn = this.reset();
    this.drawPhoto('Opening the photo…');
    const photo = await preparePhoto(file, this.host.backend.provider === 'gemini');
    if (turn !== this.turn || this.closed) {
      if (typeof photo !== 'string') URL.revokeObjectURL(photo.preview);
      return;
    }
    this.photo = typeof photo === 'string' ? null : photo;
    this.drawPhoto(typeof photo === 'string' ? photo : '');
    this.sync();
  }

  destroy(): void {
    this.closed = true;
    this.dropPhoto();
  }

  private dropPhoto(): void {
    if (this.photo) URL.revokeObjectURL(this.photo.preview);
    this.photo = null;
  }

  /** Forgets the photo and its estimate. What was typed stays. */
  private reset(): number {
    this.dropPhoto();
    this.setEstimate(null);
    this.askButton.disabled = false;
    return (this.turn += 1);
  }

  private renderPhoto(): void {
    this.dropEl = this.el.createDiv({ cls: 'mr-photo-drop' });
    this.drawPhoto('');
  }

  private drawPhoto(message: string): void {
    const box = this.dropEl;
    box.empty();
    if (this.photo) {
      const { preview, width, height, bytes } = this.photo;
      box.createEl('img', {
        cls: 'mr-photo-thumb',
        attr: { src: preview, alt: 'The meal photo to analyze' },
      });
      const side = box.createDiv({ cls: 'mr-photo-side' });
      const size = `${width} × ${height}, ${formatNumber(Math.ceil(bytes / 1024))} KB`;
      side.createDiv({ cls: 'mr-photo-size', text: size });
      side.createDiv({ cls: 'mr-modal-hint', text: 'Only kept until you close this.' });
      const remove = side.createEl('button', {
        cls: 'mr-btn mr-btn-ghost mr-photo-remove',
        text: 'Remove photo',
        attr: { type: 'button' },
      });
      remove.addEventListener('click', () => {
        this.reset();
        this.drawPhoto('');
        this.sync();
        this.dropEl.find('button')?.focus();
      });
      return;
    }
    const idle = Platform.isMobile ? 'Add a photo of your meal.' : 'Paste or drop a photo here.';
    box.createDiv({ cls: 'mr-photo-message', text: message || idle, attr: { role: 'status' } });
    const buttons = box.createDiv({ cls: 'mr-photo-buttons' });
    // A phone's camera opens straight away with `capture`, so its gallery needs a button of its own.
    if (Platform.isMobile) this.pickButton(buttons, 'Take photo', { capture: 'environment' });
    this.pickButton(buttons, 'Choose photo', {});
  }

  private pickButton(parent: HTMLElement, text: string, attr: Record<string, string>): void {
    const input = parent.createEl('input', {
      cls: 'mr-file-input',
      type: 'file',
      attr: { accept: 'image/*', tabindex: '-1', 'aria-hidden': 'true', ...attr },
    });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) void this.attach(file);
    });
    const button = parent.createEl('button', { cls: 'mr-btn', text, attr: { type: 'button' } });
    button.addEventListener('click', () => input.click());
  }

  private renderQuestion(): void {
    const section = this.el.createDiv({ cls: 'mr-meal-section' });
    const label = section.createEl('label', { cls: 'mr-label', text: 'Description' });
    this.area = section.createEl('textarea', {
      cls: 'mr-capture-textarea mr-meal-caption',
      attr: {
        id: 'mr-meal-estimate-input',
        rows: '2',
        placeholder: 'hostel dal + 2 rotis, extra ghee',
      },
    });
    label.htmlFor = this.area.id;
    const row = section.createDiv({ cls: 'mr-capture-actions' });
    this.status = row.createSpan({ cls: 'mr-modal-hint mr-meal-status', attr: { role: 'status' } });
    this.askButton = row.createEl('button', { cls: 'mr-btn', attr: { type: 'button' } });
    this.askButton.addEventListener('click', () => void this.ask());
  }

  private renderResult(): void {
    this.resultEl = this.el.createDiv({ cls: 'mr-estimate' });
    const head = this.resultEl.createDiv({ cls: 'mr-meal-section' });
    const label = head.createEl('label', { cls: 'mr-label', text: 'Meal name' });
    this.nameInput = head.createEl('input', {
      cls: 'mr-capture-input',
      type: 'text',
      attr: { id: 'mr-meal-estimate-name', autocomplete: 'off', maxlength: '80' },
    });
    label.htmlFor = this.nameInput.id;

    const totals = this.resultEl.createDiv({ cls: 'mr-estimate-head' });
    this.totalEl = totals.createDiv({ cls: 'mr-estimate-total' });
    this.confidenceEl = totals.createDiv({ cls: 'mr-estimate-confidence' });
    this.macrosEl = totals.createDiv({ cls: 'mr-estimate-macros' });

    const pills = this.resultEl.createDiv({ cls: 'mr-portions', attr: { role: 'group' } });
    nameControl(pills, 'Portion size');
    for (const portion of PORTIONS) {
      const pill = pills.createEl('button', {
        cls: 'mr-pill-btn',
        text: `${portion}×`,
        attr: { type: 'button' },
      });
      pill.addEventListener('click', () => {
        this.portion = portion;
        this.drawEstimate();
      });
      this.pills.set(portion, pill);
    }

    this.itemsEl = this.resultEl.createEl('table', { cls: 'mr-estimate-items' });
    this.noteEl = this.resultEl.createDiv({ cls: 'mr-modal-hint mr-estimate-note' });
    const actions = this.resultEl.createDiv({ cls: 'mr-capture-actions' });
    this.logButton = actions.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      text: 'Log meal',
      attr: { type: 'button' },
    });
    this.logButton.addEventListener('click', () => void this.log());
    this.setEstimate(null);
  }

  /** Puts the resting text back: what the button does, and who will get to see the meal. */
  private sync(message?: string): void {
    const what = this.photo ? 'the photo and description' : 'the description';
    const verb = this.photo ? 'Analyze' : 'Estimate';
    this.askButton.setText(verb);
    this.askButton.toggleClass('mr-btn-primary', this.estimate === null);
    this.status.setText(message ?? `${verb} sends ${what} to ${backendName(this.host.backend!)}.`);
  }

  private async ask(): Promise<void> {
    const description = this.area.value.trim();
    if (!this.photo && description === '') {
      this.sync('Add a photo or describe the meal first.');
      this.area.focus();
      return;
    }
    const turn = (this.turn += 1);
    this.setEstimate(null);
    this.askButton.disabled = true;
    this.sync(this.photo ? 'Analyzing…' : 'Estimating…');
    const result = await estimateMeal(this.host.backend!, description, this.photo);
    if (turn !== this.turn || this.closed) return;
    this.askButton.disabled = false;
    if (typeof result === 'string') {
      this.sync(result);
      return;
    }
    this.setEstimate(result);
    this.sync('Check the numbers, then log the meal.');
    this.resultEl.scrollIntoView({ block: 'nearest' });
    // Only when nobody has started typing elsewhere in the meantime.
    if (this.el.doc.activeElement === this.el.doc.body) this.logButton.focus({ preventScroll: true });
  }

  private setEstimate(estimate: MealEstimate | null): void {
    this.estimate = estimate;
    this.portion = 1;
    this.resultEl.toggle(estimate !== null);
    if (estimate) {
      this.nameInput.value = estimate.label || estimate.items.map(({ name }) => name).join(', ');
    }
    this.drawEstimate();
  }

  private scaled(estimate: MealEstimate): MealEstimate {
    return scaleEstimate(estimate, this.portion);
  }

  private drawEstimate(): void {
    this.host.onChange();
    if (!this.estimate) return;
    const { items, rangeKcal, confidence, note } = this.scaled(this.estimate);
    const totals = estimateTotals({ ...this.estimate, items });
    const range = rangeKcal === null ? '' : ` ± ${formatNumber(rangeKcal)}`;
    this.totalEl.setText(`${formatNumber(totals.calories)}${range} kcal`);
    this.confidenceEl.setText(`${confidence[0]!.toUpperCase()}${confidence.slice(1)} confidence`);
    this.confidenceEl.dataset.confidence = confidence;
    this.macrosEl.setText(
      `${orDash(totals.proteinG)} g protein, ${orDash(totals.carbsG)} g carbs, ${orDash(totals.fatG)} g fat`,
    );
    for (const [portion, pill] of this.pills) {
      pill.setAttribute('aria-pressed', String(portion === this.portion));
    }
    this.noteEl.setText(note);
    this.noteEl.toggle(note !== '');

    this.itemsEl.empty();
    const head = this.itemsEl.createEl('thead').createEl('tr');
    for (const name of ['Food', 'kcal', 'P', 'C', 'F']) {
      head.createEl('th', { text: name, attr: { scope: 'col' } });
    }
    const body = this.itemsEl.createEl('tbody');
    for (const item of items) {
      const row = body.createEl('tr');
      const food = row.createEl('td');
      food.createSpan({ cls: 'mr-estimate-food', text: item.name });
      if (item.portion !== '') {
        // The portion the model saw, next to how much of it is being logged.
        const scale = this.portion === 1 ? '' : `${this.portion}× `;
        food.createSpan({ cls: 'mr-estimate-portion', text: `${scale}${item.portion}` });
      }
      for (const amount of [item.calories, item.proteinG, item.carbsG, item.fatG]) {
        row.createEl('td', { text: orDash(amount) });
      }
    }
    this.logButton.disabled = this.meal === null;
  }

  private async log(): Promise<void> {
    const { meal } = this;
    if (!meal) return;
    this.logButton.disabled = true;
    const saved = await this.host.log(meal);
    if (this.closed) return;
    if (!saved) {
      this.logButton.disabled = false;
      return;
    }
    this.reset();
    this.area.value = '';
    this.drawPhoto('');
    this.sync('Logged. Add another photo or description any time.');
    this.area.focus({ preventScroll: true });
  }
}
