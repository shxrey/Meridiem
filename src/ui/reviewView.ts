import { Keymap, setIcon, type ViewStateResult } from 'obsidian';
import { findDate, formatDate, localDay } from '../core/dates';
import {
  budgetBurn,
  budgetMonths,
  eachDay,
  formatMoney,
  sumMoney,
  type BudgetBurn,
} from '../core/expenses';
import { moodLabel, sanitizeHabitId } from '../core/habits';
import { formatNumber } from '../core/metrics';
import { photoDays } from '../core/photoWall';
import { photoCount } from '../core/pictures';
import {
  computeRollup,
  periodRange,
  planText,
  shiftPeriod,
  type DayRecord,
  type PeriodSummary,
} from '../core/rollups';
import { plannedMinutes } from '../core/schedule';
import { toHours } from '../core/study';
import type { HeatmapMetric, IsoDate, MeridiemSettings, ReviewPeriod } from '../types';
import { AlmanacView, type Page } from './almanacView';
import {
  createBudgetBar,
  createHeatmapGrid,
  createSparkline,
  createStepsChart,
  createSubjectChart,
  createWeightChart,
} from './charts';
import { createPhotoWall } from './photoWall';
import type { Loader } from './thumbnails';

export const REVIEW_VIEW_TYPE = 'meridiem-review';

const PERIOD_TABS: readonly { value: ReviewPeriod; label: string }[] = [
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

type ReviewTab = 'overview' | 'photos';

const VIEW_TABS: readonly { value: ReviewTab; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'photos', label: 'Photos' },
];

const METRIC_TABS: readonly { value: HeatmapMetric; label: string }[] = [
  { value: 'rating', label: 'Rating' },
  { value: 'steps', label: 'Steps' },
  { value: 'habit', label: 'Habit' },
  { value: 'deepWork', label: 'Deep work' },
  { value: 'workout', label: 'Workout' },
  { value: 'calories', label: 'Calories' },
];

/** A month's spending against its budget. */
interface MonthBudget extends BudgetBurn {
  name: string;
  spent: number;
  budget: number;
}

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
  tab?: ReviewTab;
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
  /** What a month and a year show. A week has no photo wall. */
  private tab: ReviewTab = 'overview';
  private loader: Loader | null = null;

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

  override onClose(): Promise<void> {
    this.stopLoading();
    return super.onClose();
  }

  private stopLoading(): void {
    this.loader?.stop();
    this.loader = null;
  }

  override getState(): Record<string, unknown> {
    const { period, metric, tab, anchor } = this;
    return { ...super.getState(), period, metric, tab, anchor };
  }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const { period, metric, tab, anchor } = (state ?? {}) as ReviewState;
    if (PERIOD_TABS.some(({ value }) => value === period)) this.period = period!;
    if (VIEW_TABS.some(({ value }) => value === tab)) this.tab = tab!;
    const validHabitMetric =
      typeof metric === 'string' &&
      metric.startsWith('habit:') &&
      sanitizeHabitId(metric.slice('habit:'.length)) !== '';
    if (METRIC_TABS.some(({ value }) => value === metric) || validHabitMetric) {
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
    const budget = await this.monthBudget(dates, today, settings);
    const hasWall = settings.sections.pictures && this.period !== 'week';
    const wall =
      hasWall && this.tab === 'photos'
        ? photoDays(summary.days, (picture, date) => this.host.findPicture(picture, date))
        : null;
    // A photo can be moved, replaced or deleted without its note changing.
    const covers = wall?.map(({ cover }) => cover && [cover.path, this.host.photoVersion(cover)]);
    return {
      day,
      content: [today, this.period, day, this.metric, settings, summary, budget, covers],
      draw: () => {
        this.stopLoading();
        this.renderTopBar(summary);
        if (hasWall) {
          this.renderTabs(this.contentEl, VIEW_TABS, this.tab, (tab) => {
            this.tab = tab;
            this.show(this.period, this.anchor);
          }).addClass('mr-review-tabs');
        }
        if (wall) {
          if (wall.length === 0) {
            this.renderEmptyState(
              'images',
              `No photos in ${summary.label}`,
              'Photos under Pictures in a daily note show up here, one tile for each day.',
            );
            return;
          }
          this.loader = this.host.watchThumbnails(this.contentEl);
          createPhotoWall(this.contentEl, {
            days: wall,
            isYear: this.period === 'year',
            loader: this.loader,
            openDay: (date, newTab) => void this.host.openDay(date, newTab),
          });
          return;
        }
        if (summary.loggedDays === 0) {
          this.renderEmptyState(
            'calendar-range',
            'No days logged yet',
            `Nothing has been recorded for ${summary.label}. Open a daily note to start tracking metrics, habits, and reflections.`,
          );
          return;
        }
        this.renderKpiGrid(summary, settings);
        this.renderCharts(summary, settings, dates, records, budget);
        this.renderFeed(summary, settings);
      },
    };
  }

  /** The budget is for a month, so a week shows the month it is in, or the one it ends in. */
  private async monthBudget(
    dates: readonly IsoDate[],
    today: IsoDate,
    { sections, monthlyBudget: budget }: MeridiemSettings,
  ): Promise<MonthBudget | null> {
    if (!sections.expenses || budget === null || this.period === 'year') return null;
    const month = periodRange(dates.includes(today) ? today : dates.at(-1)!, 'month');
    const records = await this.host.loadRange(month.dates);
    const spent = sumMoney([...records.values()].map((record) => record.spent ?? 0));
    const name = formatDate(month.start, 'MMMM');
    return { name, spent, budget, ...budgetBurn(spent, budget, month.dates, today) };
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

  private renderTabs<Value>(
    parent: HTMLElement,
    tabs: readonly { value: Value; label: string }[],
    current: Value,
    pick: (value: Value) => void,
  ): HTMLElement {
    const group = parent.createDiv({ cls: 'mr-segmented', attr: { role: 'group' } });
    for (const { value, label } of tabs) {
      const isActive = value === current;
      const button = group.createEl('button', {
        cls: `mr-segment${isActive ? ' is-active' : ''}`,
        text: label,
        attr: { type: 'button', 'aria-pressed': String(isActive) },
      });
      button.addEventListener('click', () => {
        if (!isActive) pick(value);
      });
    }
    return group;
  }

  private renderTopBar(summary: PeriodSummary): void {
    const bar = this.contentEl.createDiv({ cls: 'mr-review-topbar' });
    this.renderTabs(bar, PERIOD_TABS, this.period, (period) => this.show(period, this.anchor));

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
    csvBtn.disabled = !summary.canExport;
    csvBtn.addEventListener('click', () => {
      void this.host.exportData('csv', summary);
    });

    const jsonBtn = actions.createEl('button', {
      cls: 'mr-btn',
      text: 'JSON',
      attr: { type: 'button' },
    });
    jsonBtn.disabled = !summary.canExport;
    jsonBtn.addEventListener('click', () => {
      void this.host.exportData('json', summary);
    });
  }

  private renderEmptyState(icon: string, title: string, text: string): void {
    const empty = this.contentEl.createDiv({ cls: 'mr-review-empty' });
    setIcon(empty.createDiv({ cls: 'mr-review-empty-icon' }), icon);
    empty.createEl('h3', { cls: 'mr-review-empty-title', text: title });
    empty.createEl('p', { cls: 'mr-muted', text });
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
    budget: MonthBudget | null,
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

    const { expenses, study } = settings.sections;
    if (expenses) this.renderSpending(section, summary, settings, budget, !study);
    if (study) this.renderStudy(section, summary, !expenses);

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

  private chartCard(parent: HTMLElement, title: string, note: string, wide: boolean): HTMLElement {
    const card = parent.createDiv({ cls: 'mr-chart-card' });
    card.toggleClass('mr-chart-card-wide', wide);
    const head = card.createDiv({ cls: 'mr-chart-head' });
    head.createEl('h3', { cls: 'mr-chart-title', text: title });
    if (note) head.createSpan({ cls: 'mr-muted mr-mono', text: note });
    return card;
  }

  private renderSpending(
    parent: HTMLElement,
    summary: PeriodSummary,
    { currency, monthlyBudget }: MeridiemSettings,
    month: MonthBudget | null,
    wide: boolean,
  ): void {
    const { spent, spendingDays: count } = summary;
    const money = (amount: number): string => formatMoney(amount, currency);
    const card = this.chartCard(
      parent,
      'Spending',
      count === 0 ? '' : `${count} ${count === 1 ? 'day' : 'days'} logged`,
      wide,
    );
    if (spent === null && !month?.spent) {
      card.createDiv({
        cls: 'mr-chart-empty',
        text: 'Nothing logged. Write lines like “120 eggs + chai” under Expenses in a daily note.',
      });
      return;
    }
    if (month && this.period === 'month') {
      const figure = card.createDiv({ cls: 'mr-kpi-value', text: money(month.spent) });
      figure.createSpan({ cls: 'mr-muted', text: ` / ${money(month.budget)}` });
    } else {
      card.createDiv({ cls: 'mr-kpi-value', text: money(spent ?? 0) });
    }
    if (month) {
      if (this.period === 'week') {
        const line = card.createDiv({ cls: 'mr-budget-line' });
        line.createSpan({ text: `${month.name} budget` });
        line.createSpan({ cls: 'mr-mono', text: `${money(month.spent)} / ${money(month.budget)}` });
      }
      createBudgetBar(card, month);
      const over = month.left < 0;
      const caption = card.createDiv({ cls: 'mr-budget-line' });
      const left = `${money(Math.abs(month.left))} ${over ? 'over budget' : 'left'}`;
      caption.createSpan({ cls: over ? 'is-over' : '', text: `${left} (${formatNumber(month.percent)}% used)` });
      if (month.pace && !over) {
        const { daysLeft, perDay } = month.pace;
        caption.createSpan({
          text: daysLeft === 1 ? 'Last day of the month' : `${money(perDay)} a day for ${daysLeft} days`,
        });
      }
      return;
    }
    const lines =
      count === 0 ? [] : [`${money(eachDay(spent ?? 0, count))} on average per day logged`];
    if (monthlyBudget === null) {
      lines.push('Set a monthly budget in settings to see how much is left.');
    } else {
      const { within, total } = budgetMonths(summary.days, monthlyBudget);
      lines.push(`${within} of ${total} ${total === 1 ? 'month' : 'months'} within ${money(monthlyBudget)}`);
    }
    for (const text of lines) card.createDiv({ cls: 'mr-kpi-sub', text });
  }

  private renderStudy(parent: HTMLElement, { study }: PeriodSummary, wide: boolean): void {
    const total = study.reduce((sum, { minutes }) => sum + minutes, 0);
    const note = total > 0 ? `${formatNumber(toHours(total))} h total` : '';
    createSubjectChart(this.chartCard(parent, 'Hours by subject', note, wide), study);
  }

  private renderFeed(summary: PeriodSummary, { currency }: MeridiemSettings): void {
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
      if (record.spent !== null) {
        badges.createSpan({ cls: 'mr-badge', text: formatMoney(record.spent, currency) });
      }
      const photos = record.pictures.length;
      if (photos > 0) badges.createSpan({ cls: 'mr-badge', text: photoCount(photos) });

      const { schedule } = record;
      const plan = schedule.length === 0 ? '' : planText(schedule.length, plannedMinutes(schedule));
      const lines = [
        { prompt: 'Schedule', text: plan },
        { prompt: 'Win', text: record.win },
        ...record.journal,
        { prompt: 'Tomorrow', text: record.tomorrow },
      ].filter(({ text }) => text !== '');
      for (const { prompt, text } of lines) {
        const row = item.createDiv({ cls: 'mr-feed-line' });
        row.createSpan({ cls: 'mr-feed-key', text: prompt });
        row.createSpan({ cls: 'mr-feed-val', text });
      }
      if (lines.length === 0) {
        const bits: string[] = [];
        if (record.data.weight !== null) bits.push(`${formatNumber(record.data.weight)} wt`);
        if (record.data.steps !== null) bits.push(`${formatNumber(record.data.steps)} steps`);
        if (record.data.habit !== null) bits.push(record.data.habit ? 'Clean' : 'Reset');
        // A day with only photos has said so already.
        if (bits.length === 0 && photos === 0) bits.push('Metrics logged');
        if (bits.length > 0) {
          item.createDiv({ cls: 'mr-feed-line mr-muted', text: bits.join(' · ') });
        }
      }

      item.addEventListener('click', (event) => {
        void this.host.openDay(record.date, Boolean(Keymap.isModEvent(event)));
      });
    }
  }
}
