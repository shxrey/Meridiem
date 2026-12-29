import { Keymap, setIcon, type ViewStateResult } from 'obsidian';
import { findDate, formatDate, localDay } from '../core/dates';
import { moodLabel, sanitizeHabitId } from '../core/habits';
import { formatNumber } from '../core/metrics';
import {
  computeRollup,
  periodRange,
  shiftPeriod,
  type DayRecord,
  type PeriodSummary,
} from '../core/rollups';
import type { HeatmapMetric, IsoDate, MeridiemSettings, ReviewPeriod } from '../types';
import { AlmanacView, type Page } from './almanacView';
import { createHeatmapGrid, createSparkline, createStepsChart, createWeightChart } from './charts';

export const REVIEW_VIEW_TYPE = 'meridiem-review';

const PERIOD_TABS: readonly { value: ReviewPeriod; label: string }[] = [
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

const METRIC_TABS: readonly { value: HeatmapMetric; label: string }[] = [
  { value: 'rating', label: 'Rating' },
  { value: 'steps', label: 'Steps' },
  { value: 'habit', label: 'Habit' },
  { value: 'deepWork', label: 'Deep work' },
  { value: 'workout', label: 'Workout' },
  { value: 'calories', label: 'Calories' },
];

function formatSigned(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  if (rounded === 0) return '0';
  return `${rounded > 0 ? '+' : '−'}${formatNumber(Math.abs(rounded))}`;
}

function formatRounded(value: number, decimals = 1): string {
  const factor = 10 ** decimals;
  return formatNumber(Math.round(value * factor) / factor);
}

/** What a review tab remembers across restarts, and what a command asks it to show. */
export interface ReviewState extends Record<string, unknown> {
  period?: ReviewPeriod;
  metric?: HeatmapMetric;
  anchor?: IsoDate | null;
}

/**
 * Almanac review view across Week, Month, and Year periods with KPI cards,
 * inline SVG trajectory/bar charts, interactive heatmap, and chronological journal feed.
 */
export class MeridiemReviewView extends AlmanacView {
  private period: ReviewPeriod = 'month';
  /** A day in the period on screen, or `null` to follow today. */
  private anchor: IsoDate | null = null;
  private metric: HeatmapMetric = 'rating';

  override getViewType(): string {
    return REVIEW_VIEW_TYPE;
  }

  override getDisplayText(): string {
    return 'Meridiem review';
  }

  override getIcon(): string {
    return 'calendar-range';
  }

  override async onOpen(): Promise<void> {
    this.contentEl.addClass('mr-review-view');
    await super.onOpen();
  }

  override getState(): Record<string, unknown> {
    const { period, metric, anchor } = this;
    return { ...super.getState(), period, metric, anchor };
  }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const { period, metric, anchor } = (state ?? {}) as ReviewState;
    if (PERIOD_TABS.some((tab) => tab.value === period)) this.period = period!;
    const validHabitMetric =
      typeof metric === 'string' &&
      metric.startsWith('habit:') &&
      sanitizeHabitId(metric.slice('habit:'.length)) !== '';
    if (METRIC_TABS.some((tab) => tab.value === metric) || validHabitMetric) {
      this.metric = metric!;
    }
    if (anchor !== undefined) this.anchor = this.pin(findDate(anchor));
    await super.setState(state, result);
    await this.refresh(true);
  }

  protected override async page(): Promise<Page> {
    const settings = this.host.getSettings();
    const today = localDay(new Date());
    const day = this.anchor ?? today;
    const { dates } = periodRange(day, this.period);
    const records = await this.host.loadRange(dates);
    const summary = computeRollup(day, this.period, (date) => records.get(date) ?? null, settings);
    return {
      day,
      content: [today, this.period, day, this.metric, settings, summary],
      draw: () => {
        this.renderTopBar(summary);
        if (summary.loggedDays === 0) {
          this.renderEmptyState(summary);
          return;
        }
        this.renderKpiGrid(summary, settings);
        this.renderCharts(summary, settings, dates, records);
        this.renderFeed(summary);
      },
    };
  }

  /** The current period follows today, so a tab left open turns the page by itself. */
  private pin(date: IsoDate | null): IsoDate | null {
    const start = (day: IsoDate): IsoDate => periodRange(day, this.period).start;
    return date && start(date) !== start(localDay(new Date())) ? date : null;
  }

  private show(period: ReviewPeriod, date: IsoDate | null): void {
    this.period = period;
    this.anchor = this.pin(date);
    this.app.workspace.requestSaveLayout();
    void this.refresh();
  }

  private renderTopBar(summary: PeriodSummary): void {
    const bar = this.contentEl.createDiv({ cls: 'mr-review-topbar' });

    const tabs = bar.createDiv({ cls: 'mr-segmented', attr: { role: 'group' } });
    for (const tab of PERIOD_TABS) {
      const btn = tabs.createEl('button', {
        cls: `mr-segment${this.period === tab.value ? ' is-active' : ''}`,
        text: tab.label,
        attr: {
          type: 'button',
          'aria-pressed': String(this.period === tab.value),
        },
      });
      btn.addEventListener('click', () => {
        if (this.period !== tab.value) this.show(tab.value, this.anchor);
      });
    }

    const nav = bar.createDiv({ cls: 'mr-review-nav' });
    const prevBtn = nav.createEl('button', { cls: 'mr-btn mr-btn-ghost', attr: { type: 'button' } });
    setIcon(prevBtn.createSpan({ cls: 'mr-icon' }), 'arrow-left');
    prevBtn.createSpan({ text: 'Prev' });
    prevBtn.addEventListener('click', () => {
      this.show(this.period, shiftPeriod(summary.start, this.period, -1));
    });

    nav.createSpan({ cls: 'mr-review-period-label', text: summary.label });

    const todayBtn = nav.createEl('button', {
      cls: 'mr-btn mr-btn-ghost',
      text: 'Today',
      attr: { type: 'button' },
    });
    todayBtn.addEventListener('click', () => {
      this.show(this.period, null);
    });

    const nextBtn = nav.createEl('button', { cls: 'mr-btn mr-btn-ghost', attr: { type: 'button' } });
    nextBtn.createSpan({ text: 'Next' });
    setIcon(nextBtn.createSpan({ cls: 'mr-icon' }), 'arrow-right');
    nextBtn.addEventListener('click', () => {
      this.show(this.period, shiftPeriod(summary.start, this.period, 1));
    });

    const actions = bar.createDiv({ cls: 'mr-review-actions' });
    const snapshotBtn = actions.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      attr: { type: 'button' },
    });
    setIcon(snapshotBtn.createSpan({ cls: 'mr-icon' }), 'bookmark-plus');
    snapshotBtn.createSpan({ text: 'Save snapshot' });
    snapshotBtn.addEventListener('click', () => {
      snapshotBtn.disabled = true; // A second click would race the first for the same file.
      void this.host.saveSnapshot(summary).finally(() => (snapshotBtn.disabled = false));
    });

    const csvBtn = actions.createEl('button', {
      cls: 'mr-btn',
      text: 'CSV',
      attr: { type: 'button' },
    });
    csvBtn.disabled = summary.days.length === 0;
    csvBtn.addEventListener('click', () => {
      void this.host.exportData('csv', summary);
    });

    const jsonBtn = actions.createEl('button', {
      cls: 'mr-btn',
      text: 'JSON',
      attr: { type: 'button' },
    });
    jsonBtn.disabled = summary.days.length === 0;
    jsonBtn.addEventListener('click', () => {
      void this.host.exportData('json', summary);
    });
  }

  private renderEmptyState(summary: PeriodSummary): void {
    const empty = this.contentEl.createDiv({ cls: 'mr-review-empty' });
    const icon = empty.createDiv({ cls: 'mr-review-empty-icon' });
    setIcon(icon, 'calendar-range');
    empty.createEl('h3', { cls: 'mr-review-empty-title', text: 'No days logged yet' });
    empty.createEl('p', {
      cls: 'mr-muted',
      text: `Nothing has been recorded for ${summary.label}. Open a daily note to start tracking metrics, habits, and reflections.`,
    });
    const openBtn = empty.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      text: 'Open today',
      attr: { type: 'button' },
    });
    openBtn.addEventListener('click', (event) => {
      void this.host.openDay(localDay(new Date()), Boolean(Keymap.isModEvent(event)));
    });
  }

  private renderKpiGrid(summary: PeriodSummary, settings: MeridiemSettings): void {
    const grid = this.contentEl.createDiv({ cls: 'mr-kpi-grid' });
    const { days } = summary; // Oldest first.

    // 1. Weight
    const weightCard = this.kpiCard(grid, 'Weight');
    weightCard.value.setText(summary.avgWeight !== null ? formatRounded(summary.avgWeight, 1) : '—');
    weightCard.value.toggleClass('is-blank', summary.avgWeight === null);
    if (summary.weightDelta !== null) {
      weightCard.sub.createSpan({ text: `${formatSigned(summary.weightDelta)} delta` });
    } else if (summary.avgWeight !== null) {
      weightCard.sub.createSpan({ text: 'Average logged' });
    } else {
      weightCard.sub.createSpan({ text: 'Not logged' });
    }
    if (summary.weightTrend !== null) {
      const slopeLine = weightCard.meta.createDiv({ cls: 'mr-kpi-meta-line' });
      slopeLine.setText(`${formatSigned(summary.weightTrend.slopePerWeek)} a week`);
      const goalDate = summary.weightTrend.projectedGoalDate;
      // Looking back, a projection that has already passed says nothing useful.
      if (goalDate !== null && goalDate >= localDay(new Date())) {
        weightCard.meta.createDiv({
          cls: 'mr-kpi-meta-line is-accent',
          text: `Goal ~${formatDate(goalDate, 'MMM D, YYYY')}`,
        });
      }
    }
    createSparkline(
      weightCard.head,
      days.map((d) => d.data.weight),
      'var(--mr-accent-ink)',
    );

    // 2. Steps
    const stepsCard = this.kpiCard(grid, 'Steps');
    stepsCard.value.setText(summary.avgSteps !== null ? formatNumber(Math.round(summary.avgSteps)) : '—');
    stepsCard.value.toggleClass('is-blank', summary.avgSteps === null);
    stepsCard.sub.createSpan({
      text: summary.totalSteps > 0 ? `${formatNumber(summary.totalSteps)} total` : 'Not logged',
    });
    if (settings.stepGoal !== null) {
      stepsCard.meta.createDiv({
        cls: `mr-kpi-meta-line${summary.stepGoalDays > 0 ? ' is-good' : ''}`,
        text: `${summary.stepGoalDays} goal day${summary.stepGoalDays === 1 ? '' : 's'}`,
      });
    }
    createSparkline(
      stepsCard.head,
      days.map((d) => d.data.steps),
      'var(--mr-moss)',
    );

    // 3. Habit
    const habitCard = this.kpiCard(grid, settings.habitLabel);
    habitCard.value.setText(summary.habitRate !== null ? `${summary.habitRate}%` : '—');
    habitCard.value.toggleClass('is-blank', summary.habitRate === null);
    if (summary.habitRate !== null && summary.habitRate >= 80) habitCard.el.dataset.tone = 'good';
    habitCard.sub.createSpan({
      text:
        summary.habitLoggedDays > 0
          ? `${summary.habitCleanDays} / ${summary.habitLoggedDays} clean`
          : 'Not logged',
    });
    const streakLine = habitCard.meta.createDiv({ cls: 'mr-kpi-meta-line' });
    streakLine.setText(`Longest streak: ${summary.longestStreak} d`);
    if (summary.habitResetDays > 0) {
      habitCard.meta.createDiv({
        cls: 'mr-kpi-meta-line is-reset',
        text: `${summary.habitResetDays} reset${summary.habitResetDays === 1 ? '' : 's'}`,
      });
    }

    // 4. Calories
    const calCard = this.kpiCard(grid, 'Calories');
    calCard.value.setText(
      summary.avgCaloriesIn !== null ? formatNumber(Math.round(summary.avgCaloriesIn)) : '—',
    );
    calCard.value.toggleClass('is-blank', summary.avgCaloriesIn === null);
    if (summary.avgCaloriesGap !== null) {
      const gapRounded = Math.round(summary.avgCaloriesGap);
      if (gapRounded === 0) {
        calCard.sub.createSpan({ text: 'On target' });
        calCard.el.dataset.tone = 'good';
      } else {
        const kind = gapRounded < 0 ? 'deficit' : 'surplus';
        calCard.sub.createSpan({ text: `${formatNumber(Math.abs(gapRounded))} avg ${kind}` });
      }
    } else {
      calCard.sub.createSpan({
        text: summary.avgCaloriesIn !== null ? 'No target set' : 'Not logged',
      });
    }
    if (summary.avgProteinG !== null) {
      calCard.meta.createDiv({
        cls: 'mr-kpi-meta-line',
        text: `${formatNumber(Math.round(summary.avgProteinG))} g avg protein`,
      });
    }

    // 5. Focus & body
    const focusCard = this.kpiCard(grid, 'Focus & body');
    focusCard.value.setText(
      summary.avgDeepWork !== null ? `${formatRounded(summary.totalDeepWork, 1)} h` : '—',
    );
    focusCard.value.toggleClass('is-blank', summary.avgDeepWork === null);
    focusCard.sub.createSpan({
      text: `${summary.workoutDays} workout day${summary.workoutDays === 1 ? '' : 's'}`,
    });
    const bodyParts: string[] = [];
    if (summary.avgSleepH !== null) bodyParts.push(`${formatRounded(summary.avgSleepH, 1)} h sleep`);
    if (summary.avgWaterL !== null) bodyParts.push(`${formatRounded(summary.avgWaterL, 1)} L water`);
    if (bodyParts.length > 0) {
      focusCard.meta.createDiv({ cls: 'mr-kpi-meta-line', text: bodyParts.join(' · ') });
    }

    // 6. Rating & Big 3
    const ratingCard = this.kpiCard(grid, 'Rating & Big 3');
    ratingCard.value.setText(
      summary.avgRating !== null ? `${formatRounded(summary.avgRating, 1)} / 10` : '—',
    );
    ratingCard.value.toggleClass('is-blank', summary.avgRating === null);
    if (summary.big3Total > 0) {
      const pct = Math.round((summary.big3Done / summary.big3Total) * 100);
      ratingCard.sub.createSpan({
        text: `Big 3: ${summary.big3Done} / ${summary.big3Total} (${pct}%)`,
      });
    } else {
      ratingCard.sub.createSpan({ text: 'No Big 3 tasks logged' });
    }
    createSparkline(
      ratingCard.head,
      days.map((d) => d.data.dayRating),
      'var(--mr-accent-ink)',
    );
  }

  private kpiCard(
    parent: HTMLElement,
    label: string,
  ): {
    el: HTMLElement;
    head: HTMLElement;
    value: HTMLElement;
    sub: HTMLElement;
    meta: HTMLElement;
  } {
    const el = parent.createDiv({ cls: 'mr-kpi-card' });
    const head = el.createDiv({ cls: 'mr-kpi-head' });
    head.createSpan({ cls: 'mr-label', text: label });
    const value = el.createDiv({ cls: 'mr-kpi-value' });
    const sub = el.createDiv({ cls: 'mr-kpi-sub' });
    const meta = el.createDiv({ cls: 'mr-kpi-meta' });
    return { el, head, value, sub, meta };
  }

  private renderCharts(
    summary: PeriodSummary,
    settings: MeridiemSettings,
    dates: readonly IsoDate[],
    records: ReadonlyMap<IsoDate, DayRecord>,
  ): void {
    const section = this.contentEl.createDiv({ cls: 'mr-review-charts' });
    const openDay = (date: IsoDate): void => {
      void this.host.openDay(date);
    };

    const weightPanel = section.createDiv({ cls: 'mr-chart-card' });
    // The year has no steps chart beside it.
    weightPanel.toggleClass('mr-chart-card-wide', this.period === 'year');
    const weightHead = weightPanel.createDiv({ cls: 'mr-chart-head' });
    weightHead.createEl('h3', { cls: 'mr-chart-title', text: 'Weight trajectory' });
    if (summary.weightTrend !== null) {
      weightHead.createSpan({
        cls: 'mr-muted mr-mono',
        text: `${formatSigned(summary.weightTrend.slopePerWeek)} a week`,
      });
    }
    createWeightChart(weightPanel, summary.days, settings.weightGoal, summary.weightTrend);

    if (this.period === 'week' || this.period === 'month') {
      const stepsPanel = section.createDiv({ cls: 'mr-chart-card' });
      const stepsHead = stepsPanel.createDiv({ cls: 'mr-chart-head' });
      stepsHead.createEl('h3', { cls: 'mr-chart-title', text: 'Daily steps' });
      if (settings.stepGoal !== null) {
        stepsHead.createSpan({
          cls: 'mr-muted mr-mono',
          text: `Goal ${formatNumber(settings.stepGoal)}`,
        });
      }
      createStepsChart(stepsPanel, summary.days, settings.stepGoal, dates, openDay);
    }

    const heatPanel = section.createDiv({ cls: 'mr-chart-card mr-chart-card-wide' });
    const heatHead = heatPanel.createDiv({ cls: 'mr-chart-head' });
    heatHead.createEl('h3', { cls: 'mr-chart-title', text: 'Consistency heatmap' });

    const switcher = heatHead.createDiv({ cls: 'mr-metric-switcher', attr: { role: 'group' } });
    const heatBody = heatPanel.createDiv({ cls: 'mr-heatmap-slot' });

    const metricTabs: { value: HeatmapMetric; label: string }[] = [
      ...METRIC_TABS.map((option) => ({
        value: option.value,
        label: option.value === 'habit' ? settings.habitLabel : option.label,
      })),
      ...settings.extraHabits.map((habit) => ({
        value: `habit:${habit.id}` as HeatmapMetric,
        label: habit.label,
      })),
    ];
    if (!metricTabs.some((tab) => tab.value === this.metric)) {
      this.metric = 'rating';
    }

    const paintHeatmap = (): void => {
      heatBody.empty();
      createHeatmapGrid(
        heatBody,
        dates,
        records,
        this.metric,
        { stepGoal: settings.stepGoal },
        this.period === 'year' ? 'year' : 'month',
        openDay,
      );
    };

    for (const option of metricTabs) {
      const btn = switcher.createEl('button', {
        cls: `mr-pill-btn${this.metric === option.value ? ' is-active' : ''}`,
        text: option.label,
        attr: {
          type: 'button',
          'aria-pressed': String(this.metric === option.value),
        },
      });
      btn.addEventListener('click', () => {
        if (this.metric === option.value) return;
        this.metric = option.value;
        this.app.workspace.requestSaveLayout();
        for (const sibling of Array.from(switcher.querySelectorAll('button'))) {
          const active = sibling === btn;
          sibling.toggleClass('is-active', active);
          sibling.setAttribute('aria-pressed', String(active));
        }
        paintHeatmap();
      });
    }

    paintHeatmap();
  }

  private renderFeed(summary: PeriodSummary): void {
    const entries = summary.days;
    const section = this.contentEl.createEl('section', { cls: 'mr-feed' });
    const head = section.createDiv({ cls: 'mr-feed-head' });
    head.createEl('h3', { cls: 'mr-chart-title', text: 'Highlights & journal feed' });
    head.createSpan({
      cls: 'mr-muted mr-mono',
      text: `${entries.length} day${entries.length === 1 ? '' : 's'}`,
    });

    const list = section.createDiv({ cls: 'mr-feed-list' });
    for (const record of entries) {
      const item = list.createEl('button', {
        cls: 'mr-feed-item',
        attr: { type: 'button' },
      });
      const top = item.createDiv({ cls: 'mr-feed-item-top' });
      top.createSpan({ cls: 'mr-feed-date', text: formatDate(record.date, 'ddd, MMM D') });
      if (record.data.alias) {
        top.createSpan({ cls: 'mr-feed-alias', text: record.data.alias });
      }
      const badges = top.createDiv({ cls: 'mr-feed-badges' });
      if (record.data.mood !== null) {
        badges.createSpan({
          cls: 'mr-badge is-mood',
          text: moodLabel(record.data.mood),
        });
      }
      if (record.big3Total > 0) {
        badges.createSpan({
          cls: `mr-badge${record.big3Done === record.big3Total ? ' is-good' : ''}`,
          text: `Big 3 ${record.big3Done}/${record.big3Total}`,
        });
      }
      if (record.data.dayRating !== null) {
        badges.createSpan({
          cls: 'mr-badge is-rating',
          text: `${record.data.dayRating}/10`,
        });
      }

      if (record.win) {
        const winRow = item.createDiv({ cls: 'mr-feed-line' });
        winRow.createSpan({ cls: 'mr-feed-key', text: 'Win' });
        winRow.createSpan({ cls: 'mr-feed-val', text: record.win });
      }
      if (record.tomorrow) {
        const nextRow = item.createDiv({ cls: 'mr-feed-line' });
        nextRow.createSpan({ cls: 'mr-feed-key', text: 'Tomorrow' });
        nextRow.createSpan({ cls: 'mr-feed-val', text: record.tomorrow });
      }
      if (!record.win && !record.tomorrow) {
        const bits: string[] = [];
        if (record.data.weight !== null) bits.push(`${formatNumber(record.data.weight)} wt`);
        if (record.data.steps !== null) bits.push(`${formatNumber(record.data.steps)} steps`);
        if (record.data.habit !== null) bits.push(record.data.habit ? 'Clean' : 'Reset');
        item.createDiv({
          cls: 'mr-feed-line mr-muted',
          text: bits.length > 0 ? bits.join(' · ') : 'Metrics logged',
        });
      }

      item.addEventListener('click', (event) => {
        void this.host.openDay(record.date, Boolean(Keymap.isModEvent(event)));
      });
    }
  }
}
