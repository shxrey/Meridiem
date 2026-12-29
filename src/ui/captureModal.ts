import { Modal, Notice, type App } from 'obsidian';
import { parseInput } from '../core/daily';
import { formatNumber } from '../core/metrics';
import type { DailyFrontmatter, DailyPatch, MeridiemSettings, NumberField } from '../types';
import { ChoiceRow, nameControl } from './dom';

export interface CaptureHost {
  getSettings(): MeridiemSettings;
  getTodayData(): Promise<DailyFrontmatter>;
  addTodo(item: string): Promise<void>;
  addScratchpad(note: string, timestamp: string): Promise<void>;
  saveTodayPatch(patch: DailyPatch): Promise<void>;
  openMealModal(): void;
  openToday(): Promise<void>;
}

export type CaptureTab = 'todo' | 'note' | 'metrics';

interface NumericMetricDef {
  field: Exclude<NumberField, 'caloriesTarget'>;
  label: string;
  unit?: string;
  decimal: boolean;
  placeholder?: string;
}

const NUMERIC_METRICS: readonly NumericMetricDef[] = [
  { field: 'weight', label: 'Weight', decimal: true },
  { field: 'steps', label: 'Steps', decimal: false },
  { field: 'caloriesIn', label: 'Calories', decimal: false },
  { field: 'proteinG', label: 'Protein', unit: 'g', decimal: false },
  { field: 'waterL', label: 'Water (L)', unit: 'L', decimal: true },
  { field: 'sleepHours', label: 'Sleep (h)', unit: 'h', decimal: true },
  { field: 'deepWorkHours', label: 'Deep work (h)', unit: 'h', decimal: true },
];

const RATINGS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const SAVE_DEBOUNCE_MS = 180;

function formatClock(now: Date): string {
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function collapseLines(text: string): string {
  return text.replace(/\s*\r?\n+\s*/g, ' ').trim();
}

export class QuickCaptureModal extends Modal {
  private activeTab: CaptureTab;
  private bodyEl: HTMLElement | null = null;
  private readonly tabButtons = new Map<CaptureTab, HTMLButtonElement>();
  private closed = false;
  private submitting = false;
  private metricsLoaded = false;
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
    footer.createSpan({
      cls: 'mr-modal-hint',
      text: 'Shift+Enter or Esc to close',
    });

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

    if (this.activeTab === 'todo') {
      this.renderTodoTab(this.bodyEl);
    } else if (this.activeTab === 'note') {
      this.renderNoteTab(this.bodyEl);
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
      attr: { autocomplete: 'off', enterkeyhint: 'done' },
    });
    label.htmlFor = 'mr-capture-todo-input';
    input.id = 'mr-capture-todo-input';

    const actions = form.createDiv({ cls: 'mr-capture-actions' });
    const hint = actions.createSpan({ cls: 'mr-modal-hint', text: 'Enter adds and stays open' });
    const submitBtn = actions.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      text: 'Add',
      attr: { type: 'button' },
    });

    const submit = async (closeAfter: boolean): Promise<void> => {
      if (this.submitting) return;
      const text = collapseLines(input.value);
      if (text === '') {
        if (closeAfter) this.close();
        return;
      }

      this.submitting = true;
      submitBtn.disabled = true;
      hint.setText('Adding…');
      try {
        await this.host.addTodo(text);
        new Notice('Added to today’s to-do list.');
        if (this.closed) return;
        input.value = '';
        if (closeAfter) {
          this.close();
          return;
        }
        hint.setText('Enter adds and stays open');
        input.focus();
      } catch (error) {
        console.error('Meridiem: quick capture to-do failed', error);
        new Notice('Could not add that to-do item. Try again.');
        if (!this.closed) {
          hint.setText('Enter adds and stays open');
          input.focus();
        }
      } finally {
        this.submitting = false;
        if (!this.closed) submitBtn.disabled = false;
      }
    };

    input.addEventListener('keydown', (event) => {
      if (event.isComposing || event.key !== 'Enter') return;
      event.preventDefault();
      void submit(event.shiftKey);
    });
    submitBtn.addEventListener('click', () => {
      void submit(false);
    });

    window.setTimeout(() => {
      if (!this.closed) input.focus();
    }, 0);
  }

  private renderNoteTab(parent: HTMLElement): void {
    const form = parent.createDiv({ cls: 'mr-capture-form' });
    const head = form.createDiv({ cls: 'mr-capture-head' });
    const label = head.createEl('label', { cls: 'mr-label', text: 'Scratchpad note' });
    const stampEl = head.createSpan({ cls: 'mr-capture-stamp', text: formatClock(new Date()) });

    const area = form.createEl('textarea', {
      cls: 'mr-capture-textarea',
      placeholder: 'Quick thought for today’s scratchpad…',
      attr: { rows: '4', enterkeyhint: 'done' },
    });
    label.htmlFor = 'mr-capture-note-input';
    area.id = 'mr-capture-note-input';

    const actions = form.createDiv({ cls: 'mr-capture-actions' });
    const hint = actions.createSpan({
      cls: 'mr-modal-hint',
      text: 'Enter adds with timestamp',
    });
    const submitBtn = actions.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      text: 'Add note',
      attr: { type: 'button' },
    });

    const submit = async (closeAfter: boolean): Promise<void> => {
      if (this.submitting) return;
      const text = collapseLines(area.value);
      if (text === '') {
        if (closeAfter) this.close();
        return;
      }

      const timestamp = formatClock(new Date());
      this.submitting = true;
      submitBtn.disabled = true;
      hint.setText('Adding…');
      try {
        await this.host.addScratchpad(text, timestamp);
        new Notice(`Added note at ${timestamp}.`);
        if (this.closed) return;
        area.value = '';
        stampEl.setText(formatClock(new Date()));
        if (closeAfter) {
          this.close();
          return;
        }
        hint.setText('Enter adds with timestamp');
        area.focus();
      } catch (error) {
        console.error('Meridiem: quick capture note failed', error);
        new Notice('Could not add that note. Try again.');
        if (!this.closed) {
          hint.setText('Enter adds with timestamp');
          area.focus();
        }
      } finally {
        this.submitting = false;
        if (!this.closed) submitBtn.disabled = false;
      }
    };

    area.addEventListener('keydown', (event) => {
      if (event.isComposing || event.key !== 'Enter') return;
      if (event.shiftKey) {
        // Shift+Enter closes only when empty; otherwise inserts a line break naturally.
        if (area.value.trim() === '') {
          event.preventDefault();
          this.close();
        }
        return;
      }
      event.preventDefault();
      void submit(false);
    });
    submitBtn.addEventListener('click', () => {
      void submit(false);
    });

    window.setTimeout(() => {
      if (!this.closed) area.focus();
    }, 0);
  }

  private renderMetricsTab(parent: HTMLElement): void {
    const status = parent.createDiv({ cls: 'mr-modal-hint mr-metrics-status' });
    this.metricsStatusEl = status;

    if (!this.metricsLoaded) {
      status.setText('Loading today’s metrics…');
      void this.loadMetrics(parent);
      return;
    }

    if (this.daily) {
      this.buildMetricsForm(parent, this.daily);
    }
  }

  private async loadMetrics(parent: HTMLElement): Promise<void> {
    try {
      const data = await this.host.getTodayData();
      this.daily = { ...data };
      this.metricsLoaded = true;
      if (this.closed || this.activeTab !== 'metrics' || this.bodyEl !== parent) return;
      parent.empty();
      this.buildMetricsForm(parent, this.daily);
    } catch (error) {
      console.error('Meridiem: failed to load today metrics', error);
      if (this.closed || this.activeTab !== 'metrics') return;
      this.metricsStatusEl?.setText('Could not load today’s metrics. Close and try again.');
    }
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
        placeholder: def.placeholder ?? '—',
        attr: {
          inputmode: def.decimal ? 'decimal' : 'numeric',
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
        await this.host.saveTodayPatch(patch);
        if (!this.closed && Object.keys(this.pendingPatch).length === 0) {
          this.metricsStatusEl?.setText('Saved.');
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
