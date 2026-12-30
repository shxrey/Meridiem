import { Modal, Notice, type App } from 'obsidian';
import { CaptureQueue, putBack } from '../core/capture';
import { isDecimalField, parseInput } from '../core/daily';
import { clockTime, formatDate, localDay } from '../core/dates';
import { formatMoney, readExpense } from '../core/expenses';
import { oneLine } from '../core/markdown';
import { formatNumber } from '../core/metrics';
import type {
  DailyFrontmatter,
  DailyPatch,
  IsoDate,
  MeridiemSettings,
  NumberField,
} from '../types';
import { ChoiceRow, nameControl } from './dom';

export interface CaptureHost {
  getSettings(): MeridiemSettings;
  getTodayData(): DailyFrontmatter;
  addTodo(item: string, day: IsoDate): Promise<void>;
  addScratchpad(note: string, timestamp: string, day: IsoDate): Promise<void>;
  /** Resolves with what the day comes to now. */
  addExpense(line: string, day: IsoDate): Promise<number | null>;
  /** Resolves with `false` when the values are kept but could not be written yet. */
  saveTodayPatch(patch: DailyPatch): Promise<boolean>;
  openMealModal(): void;
  openToday(): Promise<void>;
}

export type CaptureTab = 'todo' | 'note' | 'expense' | 'metrics';

interface NumericMetricDef {
  field: Exclude<NumberField, 'caloriesTarget'>;
  label: string;
  unit?: string;
}

const NUMERIC_METRICS: readonly NumericMetricDef[] = [
  { field: 'weight', label: 'Weight' },
  { field: 'steps', label: 'Steps' },
  { field: 'caloriesIn', label: 'Calories', unit: 'kcal' },
  { field: 'proteinG', label: 'Protein', unit: 'g' },
  { field: 'waterL', label: 'Water', unit: 'L' },
  { field: 'sleepHours', label: 'Sleep', unit: 'h' },
  { field: 'deepWorkHours', label: 'Deep work', unit: 'h' },
];

const RATINGS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const SAVE_DEBOUNCE_MS = 180;

/** Something that is tried again after midnight still goes to the day it was sent on. */
const dayName = (day: IsoDate, today: string): string =>
  day === localDay(new Date()) ? today : formatDate(day, 'dddd');

export class QuickCaptureModal extends Modal {
  private activeTab: CaptureTab;
  private bodyEl: HTMLElement | null = null;
  private readonly tabButtons = new Map<CaptureTab, HTMLButtonElement>();
  private closed = false;
  private readonly captures = new CaptureQueue();
  private keyHint: HTMLElement | null = null;
  private daily: DailyFrontmatter | null = null;
  private pendingPatch: DailyPatch = {};
  private flushTimer: number | null = null;
  private saveChain: Promise<void> = Promise.resolve();
  private metricsStatusEl: HTMLElement | null = null;

  constructor(
    app: App,
    private readonly host: CaptureHost,
    initialTab: CaptureTab = 'todo',
  ) {
    super(app);
    this.activeTab = initialTab;
  }

  override onOpen(): void {
    this.closed = false;
    this.modalEl.addClass('mr-modal', 'mr-scope');
    this.setTitle('Quick capture');
    this.contentEl.empty();
    this.tabButtons.clear();

    const header = this.contentEl.createDiv({ cls: 'mr-modal-bar' });
    const tabs = header.createDiv({ cls: 'mr-modal-tabs', attr: { role: 'tablist' } });
    nameControl(tabs, 'Capture type');

    const tabDefs: ReadonlyArray<{ id: CaptureTab; label: string }> = [
      { id: 'todo', label: 'To-do' },
      { id: 'note', label: 'Note' },
      ...(this.host.getSettings().sections.expenses
        ? [{ id: 'expense' as const, label: 'Expense' }]
        : []),
      { id: 'metrics', label: 'Metrics' },
    ];
    for (const def of tabDefs) {
      const button = tabs.createEl('button', {
        cls: 'mr-tab',
        text: def.label,
        attr: {
          type: 'button',
          role: 'tab',
          'aria-selected': String(def.id === this.activeTab),
        },
      });
      button.toggleClass('is-active', def.id === this.activeTab);
      button.addEventListener('click', () => {
        if (def.id === this.activeTab) return;
        this.flushPendingPatch();
        this.activeTab = def.id;
        this.renderTabs();
        this.renderBody();
      });
      this.tabButtons.set(def.id, button);
    }

    const mealButton = header.createEl('button', {
      cls: 'mr-btn mr-btn-ghost mr-capture-meal-shortcut',
      text: 'Add meal',
      attr: { type: 'button' },
    });
    mealButton.addEventListener('click', () => {
      this.close();
      this.host.openMealModal();
    });

    this.bodyEl = this.contentEl.createDiv({ cls: 'mr-modal-body', attr: { role: 'tabpanel' } });

    const footer = this.contentEl.createDiv({ cls: 'mr-modal-footer' });
    const openTodayBtn = footer.createEl('button', {
      cls: 'mr-btn mr-btn-ghost',
      text: 'Open today',
      attr: { type: 'button' },
    });
    openTodayBtn.addEventListener('click', () => {
      void this.handleOpenToday();
    });
    this.keyHint = footer.createSpan({ cls: 'mr-modal-hint mr-key-hint' });

    this.renderBody();
  }

  override onClose(): void {
    this.closed = true;
    this.flushPendingPatch();
    this.contentEl.empty();
    this.bodyEl = null;
    this.metricsStatusEl = null;
    this.tabButtons.clear();
  }

  private renderTabs(): void {
    for (const [id, button] of this.tabButtons) {
      const active = id === this.activeTab;
      button.toggleClass('is-active', active);
      button.setAttribute('aria-selected', String(active));
    }
  }

  private renderBody(): void {
    if (!this.bodyEl) return;
    this.bodyEl.empty();
    this.metricsStatusEl = null;
    this.keyHint?.setText(this.activeTab === 'todo' ? 'Shift+Enter adds and closes' : 'Esc closes');

    if (this.activeTab === 'todo') {
      this.renderTodoTab(this.bodyEl);
    } else if (this.activeTab === 'note') {
      this.renderNoteTab(this.bodyEl);
    } else if (this.activeTab === 'expense') {
      this.renderExpenseTab(this.bodyEl);
    } else {
      this.renderMetricsTab(this.bodyEl);
    }
  }

  private renderTodoTab(parent: HTMLElement): void {
    const form = parent.createDiv({ cls: 'mr-capture-form' });
    const label = form.createEl('label', { cls: 'mr-label', text: 'Task for today' });
    const input = form.createEl('input', {
      cls: 'mr-capture-input',
      type: 'text',
      placeholder: 'Add a to-do item…',
      attr: { id: 'mr-capture-todo-input', autocomplete: 'off', enterkeyhint: 'done' },
    });
    label.htmlFor = input.id;
    const submit = (): Promise<boolean> =>
      this.submit(input, async (text, day) => {
        await this.host.addTodo(text, day);
        return `Added to ${dayName(day, 'today')}’s to-do list.`;
      });
    input.addEventListener('keydown', (event) => {
      if (event.isComposing || event.key !== 'Enter') return;
      event.preventDefault();
      if (event.shiftKey) void submit().then((added) => added && this.close());
      else void submit();
    });
    this.renderSubmit(form, 'Enter adds and stays open', 'Add', () => void submit());
    window.setTimeout(() => input.focus(), 0);
  }

  private renderNoteTab(parent: HTMLElement): void {
    const form = parent.createDiv({ cls: 'mr-capture-form' });
    const head = form.createDiv({ cls: 'mr-capture-head' });
    const label = head.createEl('label', { cls: 'mr-label', text: 'Scratchpad note' });
    const stamp = head.createSpan({ cls: 'mr-capture-stamp', text: clockTime(new Date()) });
    const area = form.createEl('textarea', {
      cls: 'mr-capture-textarea',
      attr: {
        id: 'mr-capture-note-input',
        rows: '4',
        enterkeyhint: 'done',
        placeholder: 'Quick thought for today’s scratchpad…',
      },
    });
    label.htmlFor = area.id;
    const submit = (): Promise<boolean> => {
      const time = clockTime(new Date());
      return this.submit(area, async (text, day) => {
        await this.host.addScratchpad(text, time, day);
        return `Added note at ${time}.`;
      });
    };
    area.addEventListener('input', () => stamp.setText(clockTime(new Date())));
    area.addEventListener('keydown', (event) => {
      if (event.isComposing || event.key !== 'Enter' || event.shiftKey) return;
      event.preventDefault();
      void submit();
    });
    this.renderSubmit(form, 'Enter adds it with the time', 'Add note', () => void submit());
    window.setTimeout(() => area.focus(), 0);
  }

  private renderExpenseTab(parent: HTMLElement): void {
    const form = parent.createDiv({ cls: 'mr-capture-form' });
    const label = form.createEl('label', { cls: 'mr-label', text: 'Spent today' });
    const input = form.createEl('input', {
      cls: 'mr-capture-input',
      type: 'text',
      placeholder: '120 eggs + chai',
      attr: { id: 'mr-capture-expense-input', autocomplete: 'off', enterkeyhint: 'done' },
    });
    label.htmlFor = input.id;
    const submit = (): void => {
      const line = oneLine(input.value);
      const amount = readExpense(`- ${line}`);
      if (line !== '' && amount === null) {
        new Notice('Start with the amount, like “120 eggs + chai”.');
        input.focus();
        return;
      }
      void this.submit(input, async (text, day) => {
        const { currency } = this.host.getSettings();
        const total = await this.host.addExpense(text, day);
        return `Added ${formatMoney(amount ?? 0, currency)}. ${dayName(day, 'Today')} comes to ${formatMoney(total ?? 0, currency)}.`;
      });
    };
    input.addEventListener('keydown', (event) => {
      if (event.isComposing || event.key !== 'Enter') return;
      event.preventDefault();
      submit();
    });
    this.renderSubmit(form, 'Amount first, then what it was for', 'Add', submit);
    window.setTimeout(() => input.focus(), 0);
  }

  private renderSubmit(form: HTMLElement, hint: string, text: string, submit: () => void): void {
    const actions = form.createDiv({ cls: 'mr-capture-actions' });
    actions.createSpan({ cls: 'mr-modal-hint mr-key-hint', text: hint });
    const button = actions.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      text,
      attr: { type: 'button' },
    });
    button.addEventListener('click', submit);
  }

  /**
   * Clears the field at once, so the next thought can be typed while this one is saved. If saving
   * fails the text goes back, or stays in a notice when there is something new in the field.
   * Resolves with whether it was saved.
   */
  private submit(
    field: HTMLInputElement | HTMLTextAreaElement,
    add: (text: string, day: IsoDate) => Promise<string>,
  ): Promise<boolean> {
    const text = oneLine(field.value);
    field.value = '';
    field.focus();
    if (text === '') return Promise.resolve(true);
    return this.captures.send(
      localDay(new Date()),
      async (day) => void new Notice(await add(text, day)),
      (error, retry) => {
        console.error('Meridiem: quick capture failed', error);
        const problem = `Meridiem couldn't add “${text}”.`;
        if (putBack(field, text)) new Notice(`${problem} Try again.`, 0);
        else this.offerRetry(problem, retry);
      },
    );
  }

  private offerRetry(problem: string, retry: () => void): void {
    const message = createFragment((el) => {
      el.createDiv({ text: problem });
      const button = el.createEl('button', {
        cls: 'mr-notice-retry',
        text: 'Try again',
        attr: { type: 'button' },
      });
      button.addEventListener('click', retry); // Any click on a notice also closes it.
    });
    new Notice(message, 0);
  }

  private renderMetricsTab(parent: HTMLElement): void {
    this.daily ??= { ...this.host.getTodayData() };
    this.buildMetricsForm(parent, this.daily);
  }

  private buildMetricsForm(parent: HTMLElement, daily: DailyFrontmatter): void {
    const settings = this.host.getSettings();
    const grid = parent.createDiv({ cls: 'mr-metrics-grid' });
    let firstInput: HTMLInputElement | null = null;

    for (const def of NUMERIC_METRICS) {
      const fieldWrap = grid.createEl('label', { cls: 'mr-metric-field' });
      fieldWrap.createSpan({ cls: 'mr-label', text: def.label });
      const row = fieldWrap.createDiv({ cls: 'mr-metric-input-row' });
      const initial = daily[def.field];

      const input = row.createEl('input', {
        cls: 'mr-capture-input mr-metric-input',
        type: 'text',
        placeholder: '—',
        attr: {
          inputmode: isDecimalField(def.field) ? 'decimal' : 'numeric',
          autocomplete: 'off',
          enterkeyhint: 'done',
          spellcheck: 'false',
        },
      });
      input.value = initial === null ? '' : formatNumber(initial);
      if (!firstInput) firstInput = input;

      if (def.unit) {
        row.createSpan({ cls: 'mr-unit', text: def.unit });
      }

      input.addEventListener('focus', () => {
        const current = this.daily ? this.daily[def.field] : null;
        input.value = current === null ? '' : String(current);
        input.select();
      });

      input.addEventListener('input', () => {
        const parsed = parseInput(input.value, def.field);
        input.toggleClass('is-invalid', !parsed.valid);
        input.setAttribute('aria-invalid', String(!parsed.valid));
        if (!parsed.valid) return;
        this.queuePatch({ [def.field]: parsed.value });
      });

      input.addEventListener('keydown', (event) => {
        if (event.isComposing || event.key !== 'Enter') return;
        event.preventDefault();
        this.flushPendingPatch();
        if (event.shiftKey) {
          this.close();
        } else {
          input.blur();
        }
      });

      input.addEventListener('blur', () => {
        input.removeClass('is-invalid');
        input.removeAttribute('aria-invalid');
        this.flushPendingPatch();
        const latest = this.daily ? this.daily[def.field] : null;
        input.value = latest === null ? '' : formatNumber(latest);
      });
    }

    const toggles = parent.createDiv({ cls: 'mr-metrics-toggles' });

    const habitGroup = toggles.createDiv({ cls: 'mr-metric-toggle' });
    const habitLabel = settings.habitLabel.trim() || 'Habit';
    habitGroup.createSpan({ cls: 'mr-label', text: habitLabel });
    const habitChoices = new ChoiceRow<boolean>(
      habitGroup,
      `${habitLabel} status`,
      'mr-choices',
      [
        { value: true, label: 'Clean', tone: 'good' },
        { value: false, label: 'Reset', tone: 'reset' },
      ],
      (value) => {
        habitChoices.set(value);
        this.saveImmediately({ habit: value });
      },
    );
    habitChoices.set(daily.habit);

    const workoutGroup = toggles.createDiv({ cls: 'mr-metric-toggle' });
    workoutGroup.createSpan({ cls: 'mr-label', text: 'Workout' });
    const workoutChoices = new ChoiceRow<boolean>(
      workoutGroup,
      'Workout status',
      'mr-choices',
      [
        { value: true, label: 'Done', tone: 'good' },
        { value: false, label: 'Not yet' },
      ],
      (value) => {
        workoutChoices.set(value);
        this.saveImmediately({ workoutDone: value });
      },
    );
    workoutChoices.set(daily.workoutDone);

    const ratingGroup = toggles.createDiv({ cls: 'mr-metric-rating' });
    const ratingHead = ratingGroup.createDiv({ cls: 'mr-group-head' });
    ratingHead.createSpan({ cls: 'mr-label', text: 'Rating (1–10)' });
    const ratingReadout = ratingHead.createSpan({ cls: 'mr-rating-text' });
    const updateRatingReadout = (rating: number | null): void => {
      ratingReadout.setText(rating === null ? '— not rated' : `${rating} / 10`);
      ratingReadout.toggleClass('is-blank', rating === null);
    };
    const ratingChoices = new ChoiceRow<number>(
      ratingGroup,
      'Day rating from 1 to 10',
      'mr-scale',
      RATINGS.map((value) => ({ value, label: String(value) })),
      (value) => {
        ratingChoices.set(value, (option) => value !== null && option <= value);
        updateRatingReadout(value);
        this.saveImmediately({ dayRating: value });
      },
    );
    ratingChoices.set(daily.dayRating, (option) => daily.dayRating !== null && option <= daily.dayRating);
    updateRatingReadout(daily.dayRating);

    this.metricsStatusEl = parent.createDiv({
      cls: 'mr-modal-hint mr-metrics-status',
      text: 'Changes save automatically.',
    });

    if (firstInput) {
      const target = firstInput;
      window.setTimeout(() => {
        if (!this.closed && this.activeTab === 'metrics') target.focus();
      }, 0);
    }
  }

  private queuePatch(patch: DailyPatch): void {
    if (!this.daily) return;
    let changed = false;
    for (const [key, value] of Object.entries(patch) as Array<
      [keyof DailyPatch, DailyPatch[keyof DailyPatch]]
    >) {
      if (this.daily[key] === value) continue;
      (this.daily as Record<keyof DailyPatch, DailyPatch[keyof DailyPatch]>)[key] = value;
      (this.pendingPatch as Record<keyof DailyPatch, DailyPatch[keyof DailyPatch]>)[key] = value;
      changed = true;
    }
    if (!changed) return;

    this.metricsStatusEl?.setText('Saving…');
    if (this.flushTimer !== null) window.clearTimeout(this.flushTimer);
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = null;
      this.flushPendingPatch();
    }, SAVE_DEBOUNCE_MS);
  }

  private saveImmediately(patch: DailyPatch): void {
    if (!this.daily) return;
    Object.assign(this.daily, patch);
    Object.assign(this.pendingPatch, patch);
    this.flushPendingPatch();
  }

  private flushPendingPatch(): void {
    if (this.flushTimer !== null) {
      window.clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (Object.keys(this.pendingPatch).length === 0) return;

    const patch = { ...this.pendingPatch };
    this.pendingPatch = {};
    this.metricsStatusEl?.setText('Saving…');

    this.saveChain = this.saveChain
      .then(async () => {
        const saved = await this.host.saveTodayPatch(patch);
        if (!this.closed && Object.keys(this.pendingPatch).length === 0) {
          this.metricsStatusEl?.setText(saved ? 'Saved.' : 'Not saved yet. Change a value to retry.');
        }
      })
      .catch((error: unknown) => {
        console.error('Meridiem: quick capture metrics save failed', error);
        new Notice('Could not save today’s metrics. Try again.');
        if (!this.closed) {
          this.metricsStatusEl?.setText('Save failed.');
        }
      });
  }

  private async handleOpenToday(): Promise<void> {
    this.flushPendingPatch();
    await this.saveChain;
    try {
      await this.host.openToday();
      this.close();
    } catch (error) {
      console.error('Meridiem: failed to open today note', error);
      new Notice('Could not open today’s note.');
    }
  }
}
