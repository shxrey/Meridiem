import { ItemView, Keymap, setIcon, type WorkspaceLeaf } from 'obsidian';
import { dayNumber, formatDate, localDay } from '../core/dates';
import { formatNumber, type HabitStreak } from '../core/metrics';
import {
  computeRollup,
  periodRange,
  shiftPeriod,
  type DayRecord,
  type PeriodSummary,
} from '../core/rollups';
import type { HeatmapMetric, IsoDate, MeridiemSettings, ReviewPeriod } from '../types';
import { createHeatmapGrid, createSparkline, createStepsChart, createWeightChart } from './charts';

export const REVIEW_VIEW_TYPE = 'meridiem-review';

export interface AlmanacHost {
  getSettings(): MeridiemSettings;
  openDay(date: IsoDate, newTab?: boolean): Promise<void>;
  readRecord(date: IsoDate): Promise<DayRecord | null>;
  loadRange(dates: readonly IsoDate[]): Promise<Map<IsoDate, DayRecord>>;
  getStreak(date: IsoDate): HabitStreak;
  openCapture(): void;
  openReview(period?: ReviewPeriod, anchor?: IsoDate): Promise<void>;
  saveSnapshot(summary: PeriodSummary): Promise<void>;
  exportData(format: 'csv' | 'json', records: readonly DayRecord[]): Promise<void>;
  getAccentFor(date: IsoDate): Promise<{ accent: string; glow: string }>;
}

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

function hasAnyEntry(record: DayRecord): boolean {
  const { data } = record;
  return (
    record.win !== '' ||
    record.tomorrow !== '' ||
    record.big3Total > 0 ||
    record.big3Done > 0 ||
    data.alias !== '' ||
    data.weight !== null ||
    data.steps !== null ||
    data.habit !== null ||
    data.caloriesIn !== null ||
    data.caloriesTarget !== null ||
    data.proteinG !== null ||
    data.waterL !== null ||
    data.sleepHours !== null ||
    data.deepWorkHours !== null ||
    data.workoutDone !== null ||
    data.dayRating !== null
  );
}

/**
 * Almanac review view across Week, Month, and Year periods with KPI cards,
 * inline SVG trajectory/bar charts, interactive heatmap, and chronological journal feed.
 */
export class MeridiemReviewView extends ItemView {
  private period: ReviewPeriod = 'month';
  private anchor: IsoDate = localDay(new Date());
  private metric: HeatmapMetric = 'rating';
  private dates: IsoDate[] = [];
  private records: Map<IsoDate, DayRecord> = new Map();
  private refreshSeq = 0;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly host: AlmanacHost,
  ) {
    super(leaf);
  }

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
    this.contentEl.addClass('mr-scope', 'mr-review-view');
    await this.refresh();
  }

  override onClose(): Promise<void> {
    this.refreshSeq += 1;
    this.contentEl.empty();
    return Promise.resolve();
  }

  setPeriod(period: ReviewPeriod, anchor?: IsoDate): void {
    this.period = period;
    if (anchor) this.anchor = anchor;
    void this.refresh();
  }

  async refresh(): Promise<void> {
    const seq = (this.refreshSeq += 1);
    const settings = this.host.getSettings();
    const range = periodRange(this.anchor, this.period);
    const [records, palette] = await Promise.all([
      this.host.loadRange(range.dates),
      this.host.getAccentFor(this.anchor),
    ]);
    if (seq !== this.refreshSeq) return;

    this.dates = range.dates;
    this.records = records;
    const summary = computeRollup(
      this.anchor,
      this.period,
      (date) => records.get(date) ?? null,
      { weightGoal: settings.weightGoal, stepGoal: settings.stepGoal },
    );

    this.contentEl.setCssProps({
      '--mr-accent': palette.accent,
      '--mr-accent-glow': palette.glow,
    });
    this.render(summary, settings);
  }

  private render(summary: PeriodSummary, settings: MeridiemSettings): void {
    this.contentEl.empty();
    this.renderTopBar(summary);

    if (summary.loggedDays === 0) {
      this.renderEmptyState(summary);
      return;
    }

    this.renderKpiGrid(summary, settings);
    this.renderCharts(summary, settings);
    this.renderFeed(summary);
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
        if (this.period === tab.value) return;
        this.period = tab.value;
        void this.refresh();
      });
    }

    const nav = bar.createDiv({ cls: 'mr-review-nav' });
    const prevBtn = nav.createEl('button', { cls: 'mr-btn mr-btn-ghost', attr: { type: 'button' } });
    setIcon(prevBtn.createSpan({ cls: 'mr-icon' }), 'arrow-left');
    prevBtn.createSpan({ text: 'Prev' });
    prevBtn.addEventListener('click', () => {
      this.anchor = shiftPeriod(this.anchor, this.period, -1);
      void this.refresh();
    });

    nav.createSpan({ cls: 'mr-review-period-label', text: summary.label });

    const todayBtn = nav.createEl('button', {
      cls: 'mr-btn mr-btn-ghost',
      text: 'Today',
      attr: { type: 'button' },
    });
    todayBtn.addEventListener('click', () => {
      this.anchor = localDay(new Date());
      void this.refresh();
    });

    const nextBtn = nav.createEl('button', { cls: 'mr-btn mr-btn-ghost', attr: { type: 'button' } });
    nextBtn.createSpan({ text: 'Next' });
    setIcon(nextBtn.createSpan({ cls: 'mr-icon' }), 'arrow-right');
    nextBtn.addEventListener('click', () => {
      this.anchor = shiftPeriod(this.anchor, this.period, 1);
      void this.refresh();
    });

    const actions = bar.createDiv({ cls: 'mr-review-actions' });
    const snapshotBtn = actions.createEl('button', {
      cls: 'mr-btn mr-btn-primary',
      attr: { type: 'button' },
    });
    setIcon(snapshotBtn.createSpan({ cls: 'mr-icon' }), 'bookmark-plus');
    snapshotBtn.createSpan({ text: 'Save snapshot' });
    snapshotBtn.addEventListener('click', () => {
      void this.host.saveSnapshot(summary);
    });

    const csvBtn = actions.createEl('button', {
      cls: 'mr-btn',
      text: 'CSV',
      attr: { type: 'button' },
    });
    csvBtn.disabled = summary.days.length === 0;
    csvBtn.addEventListener('click', () => {
      void this.host.exportData('csv', summary.days);
    });

    const jsonBtn = actions.createEl('button', {
      cls: 'mr-btn',
      text: 'JSON',
      attr: { type: 'button' },
    });
    jsonBtn.disabled = summary.days.length === 0;
    jsonBtn.addEventListener('click', () => {
      void this.host.exportData('json', summary.days);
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
    const sorted = [...summary.days].sort((a, b) => dayNumber(a.date) - dayNumber(b.date));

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
      slopeLine.setText(`${formatSigned(summary.weightTrend.slopePerWeek)} kg/wk`);
      if (summary.weightTrend.projectedGoalDate !== null) {
        weightCard.meta.createDiv({
          cls: 'mr-kpi-meta-line is-accent',
          text: `Goal ~${formatDate(summary.weightTrend.projectedGoalDate, 'MMM D, YYYY')}`,
        });
      }
    }
    createSparkline(
      weightCard.head,
      sorted.map((d) => d.data.weight),
      'var(--mr-accent)',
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
      sorted.map((d) => d.data.steps),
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
      summary.totalDeepWork > 0 ? `${formatRounded(summary.totalDeepWork, 1)} h` : '—',
    );
    focusCard.value.toggleClass('is-blank', summary.totalDeepWork === 0);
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
      sorted.map((d) => d.data.dayRating),
      'var(--mr-accent)',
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

  private renderCharts(summary: PeriodSummary, settings: MeridiemSettings): void {
    const section = this.contentEl.createDiv({ cls: 'mr-review-charts' });
    const openDay = (date: IsoDate): void => {
      void this.host.openDay(date);
    };

    const weightPanel = section.createDiv({ cls: 'mr-chart-card' });
    const weightHead = weightPanel.createDiv({ cls: 'mr-chart-head' });
    weightHead.createEl('h3', { cls: 'mr-chart-title', text: 'Weight trajectory' });
    if (summary.weightTrend !== null) {
      weightHead.createSpan({
        cls: 'mr-muted mr-mono',
        text: `${formatSigned(summary.weightTrend.slopePerWeek)} kg/wk`,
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
      createStepsChart(stepsPanel, summary.days, settings.stepGoal, this.dates, openDay);
    }

    const heatPanel = section.createDiv({ cls: 'mr-chart-card mr-chart-card-wide' });
    const heatHead = heatPanel.createDiv({ cls: 'mr-chart-head' });
    heatHead.createEl('h3', { cls: 'mr-chart-title', text: 'Consistency heatmap' });

    const switcher = heatHead.createDiv({ cls: 'mr-metric-switcher', attr: { role: 'group' } });
    const heatBody = heatPanel.createDiv({ cls: 'mr-heatmap-slot' });

    const paintHeatmap = (): void => {
      heatBody.empty();
      createHeatmapGrid(
        heatBody,
        this.dates,
        this.records,
        this.metric,
        { stepGoal: settings.stepGoal },
        this.period === 'year' ? 'year' : 'month',
        openDay,
      );
    };

    for (const option of METRIC_TABS) {
      const btn = switcher.createEl('button', {
        cls: `mr-pill-btn${this.metric === option.value ? ' is-active' : ''}`,
        text: option.value === 'habit' ? settings.habitLabel : option.label,
        attr: {
          type: 'button',
          'aria-pressed': String(this.metric === option.value),
        },
      });
      btn.addEventListener('click', () => {
        if (this.metric === option.value) return;
        this.metric = option.value;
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
    const entries = [...summary.days]
      .filter(hasAnyEntry)
      .sort((a, b) => dayNumber(a.date) - dayNumber(b.date));

    const section = this.contentEl.createEl('section', { cls: 'mr-feed' });
    const head = section.createDiv({ cls: 'mr-feed-head' });
    head.createEl('h3', { cls: 'mr-chart-title', text: 'Highlights & journal feed' });
    head.createSpan({
      cls: 'mr-muted mr-mono',
      text: `${entries.length} day${entries.length === 1 ? '' : 's'}`,
    });

    if (entries.length === 0) {
      section.createDiv({ cls: 'mr-muted', text: 'No logged entries in this period.' });
      return;
    }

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
