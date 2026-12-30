import { addDays, dayNumber, formatDate, weekOf, weekdayIndex } from './dates';
import { formatMoney, sumMoney } from './expenses';
import { habitValue } from './habits';
import type { Picture } from './pictures';
import { DAY, plannedMinutes, type TimeBlock } from './schedule';
import { sumSubjects, toHours, type SubjectTime } from './study';
import type { JournalEntry } from './tasks';
import type {
  DailyFrontmatter,
  HeatmapMetric,
  IsoDate,
  MeridiemSettings,
  ReviewPeriod,
} from '../types';

export interface DayRecord {
  date: IsoDate;
  data: DailyFrontmatter;
  win: string;
  tomorrow: string;
  big3Done: number;
  big3Total: number;
  /** What the optional sections say, also while they are turned off: see `shownRecord`. */
  schedule: TimeBlock[];
  spent: number | null;
  study: SubjectTime[];
  journal: JournalEntry[];
  pictures: Picture[];
}

export interface LinearTrend {
  slopePerDay: number;
  slopePerWeek: number;
  intercept: number;
  projectedGoalDate: IsoDate | null;
}

export interface PeriodSummary {
  period: ReviewPeriod;
  start: IsoDate;
  end: IsoDate;
  label: string;
  totalDays: number;
  loggedDays: number;
  /** Whether an export would have anything in it. It keeps the sections that are turned off. */
  canExport: boolean;
  avgWeight: number | null;
  startWeight: number | null;
  endWeight: number | null;
  weightDelta: number | null;
  weightTrend: LinearTrend | null;
  totalSteps: number;
  avgSteps: number | null;
  stepGoalDays: number;
  habitCleanDays: number;
  habitResetDays: number;
  habitLoggedDays: number;
  habitRate: number | null;
  longestStreak: number;
  avgCaloriesIn: number | null;
  avgCaloriesGap: number | null;
  totalCaloriesGap: number | null;
  avgProteinG: number | null;
  totalDeepWork: number;
  avgDeepWork: number | null;
  workoutDays: number;
  avgRating: number | null;
  avgWaterL: number | null;
  avgSleepH: number | null;
  big3Done: number;
  big3Total: number;
  /** `null` when no day has an expense. */
  spent: number | null;
  spendingDays: number;
  /** Blocks in the schedule, and the time they take. */
  planned: { blocks: number; minutes: number };
  study: SubjectTime[];
  days: DayRecord[];
}

const DEFAULT_STEP_GOAL = 10_000;
const MIN_GOAL_SLOPE = 0.005;
const MAX_GOAL_HORIZON_DAYS = 1825;

const pad2 = (value: number): string => String(value).padStart(2, '0');
const pad4 = (value: number): string => String(value).padStart(4, '0');
const round1 = (value: number): number => Math.round(value * 10) / 10;
const round2 = (value: number): number => Math.round(value * 100) / 100;

function dateParts(date: IsoDate): { year: number; month: number; day: number } {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return { year, month, day };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

function weekLabel(start: IsoDate, end: IsoDate): string {
  const startParts = dateParts(start);
  const endParts = dateParts(end);
  if (startParts.year !== endParts.year) {
    return `Week ${formatDate(start, 'WW · MMM D, YYYY')}–${formatDate(end, 'MMM D, YYYY')}`;
  }
  if (startParts.month !== endParts.month) {
    return `Week ${formatDate(start, 'WW · MMM D')}–${formatDate(end, 'MMM D, YYYY')}`;
  }
  return `Week ${formatDate(start, 'WW · MMM D')}–${formatDate(end, 'D, YYYY')}`;
}

export function periodRange(
  anchor: IsoDate,
  period: ReviewPeriod,
): { start: IsoDate; end: IsoDate; label: string; dates: IsoDate[] } {
  if (period === 'week') {
    const dates = weekOf(anchor).days;
    const start = dates[0] as IsoDate;
    const end = dates[6] as IsoDate;
    return { start, end, label: weekLabel(start, end), dates };
  }
  const { year } = dateParts(anchor);
  if (period === 'month') {
    const { month } = dateParts(anchor);
    const last = daysInMonth(year, month);
    const prefix = `${pad4(year)}-${pad2(month)}`;
    const dates = Array.from({ length: last }, (_, index) => `${prefix}-${pad2(index + 1)}`);
    const start = `${prefix}-01`;
    const end = `${prefix}-${pad2(last)}`;
    return { start, end, label: formatDate(start, 'MMMM YYYY'), dates };
  }
  const start = `${pad4(year)}-01-01`;
  const end = `${pad4(year)}-12-31`;
  const count = dayNumber(end) - dayNumber(start) + 1;
  const dates = Array.from({ length: count }, (_, index) => addDays(start, index));
  return { start, end, label: pad4(year), dates };
}

export function shiftPeriod(anchor: IsoDate, period: ReviewPeriod, delta: number): IsoDate {
  if (period === 'week') return addDays(anchor, delta * 7);
  const { year, month, day } = dateParts(anchor);
  if (period === 'month') {
    const totalMonths = year * 12 + (month - 1) + delta;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
    const clampedDay = Math.min(day, daysInMonth(targetYear, targetMonth));
    return `${pad4(targetYear)}-${pad2(targetMonth)}-${pad2(clampedDay)}`;
  }
  const targetYear = year + delta;
  const clampedDay = Math.min(day, daysInMonth(targetYear, month));
  return `${pad4(targetYear)}-${pad2(month)}-${pad2(clampedDay)}`;
}

export function linearWeightTrend(
  points: readonly { date: IsoDate; weight: number }[],
  goal: number | null,
): LinearTrend | null {
  if (points.length < 2) return null;
  const sorted = points
    .map((point) => ({ date: point.date, day: dayNumber(point.date), weight: point.weight }))
    .sort((left, right) => left.day - right.day);

  const distinctDays = new Set(sorted.map((point) => point.day));
  if (distinctDays.size < 2) return null;

  const first = sorted[0] as { date: IsoDate; day: number; weight: number };
  const last = sorted[sorted.length - 1] as { date: IsoDate; day: number; weight: number };
  const x0 = first.day;

  let sumX = 0;
  let sumY = 0;
  for (const point of sorted) {
    sumX += point.day - x0;
    sumY += point.weight;
  }
  const meanX = sumX / sorted.length;
  const meanY = sumY / sorted.length;

  let numerator = 0;
  let denominator = 0;
  for (const point of sorted) {
    const dx = point.day - x0 - meanX;
    numerator += dx * (point.weight - meanY);
    denominator += dx * dx;
  }

  const slopePerDay = numerator / denominator;
  const intercept = meanY - slopePerDay * meanX;
  const slopePerWeek = slopePerDay * 7;

  let projectedGoalDate: IsoDate | null = null;
  if (goal !== null && Math.abs(slopePerDay) >= MIN_GOAL_SLOPE) {
    const lastProjected = intercept + slopePerDay * (last.day - x0);
    const remaining = goal - lastProjected;
    if (remaining * slopePerDay > 0) {
      const daysToGoal = Math.round(remaining / slopePerDay);
      if (daysToGoal >= 1 && daysToGoal <= MAX_GOAL_HORIZON_DAYS) {
        projectedGoalDate = addDays(last.date, daysToGoal);
      }
    }
  }

  return { slopePerDay, slopePerWeek, intercept, projectedGoalDate };
}

/** A day without the sections that are turned off. The note, and an export of it, keep them. */
export function shownRecord(
  record: DayRecord,
  { schedule, study, expenses, journal, pictures }: MeridiemSettings['sections'],
): DayRecord {
  return {
    ...record,
    schedule: schedule ? record.schedule : [],
    study: study ? record.study : [],
    spent: expenses ? record.spent : null,
    journal: journal ? record.journal : [],
    pictures: pictures ? record.pictures : [],
  };
}

/** Whether a day says anything. A new note doesn't, even with its default calorie target. */
export function hasEntry(record: DayRecord): boolean {
  const { data, win, tomorrow, big3Total, schedule, spent, study, journal, pictures } = record;
  const { date: _date, caloriesTarget: _target, alias, habits, ...logged } = data;
  const text = [win, tomorrow, alias].some((value) => value !== '');
  return (
    text ||
    big3Total > 0 ||
    spent !== null ||
    schedule.length > 0 ||
    study.length > 0 ||
    journal.length > 0 ||
    pictures.length > 0 ||
    Object.keys(habits).length > 0 ||
    Object.values(logged).some((value) => value !== null)
  );
}

export function computeRollup(
  anchor: IsoDate,
  period: ReviewPeriod,
  lookup: (date: IsoDate) => DayRecord | null,
  settings: Pick<MeridiemSettings, 'weightGoal' | 'stepGoal' | 'sections'>,
): PeriodSummary {
  const range = periodRange(anchor, period);
  const days: DayRecord[] = [];
  const weights: number[] = [];
  const weightPoints: { date: IsoDate; weight: number }[] = [];
  const stepsValues: number[] = [];
  const caloriesValues: number[] = [];
  const calorieGaps: number[] = [];
  const proteinValues: number[] = [];
  const deepWorkValues: number[] = [];
  const ratingValues: number[] = [];
  const waterValues: number[] = [];
  const sleepValues: number[] = [];

  let totalSteps = 0;
  let stepGoalDays = 0;
  let habitCleanDays = 0;
  let habitResetDays = 0;
  let currentStreak = 0;
  let longestStreak = 0;
  let totalDeepWork = 0;
  let workoutDays = 0;
  let big3Done = 0;
  let big3Total = 0;
  let canExport = false;

  for (const date of range.dates) {
    const found = lookup(date);
    canExport ||= found !== null && hasEntry(found);
    const record = found && shownRecord(found, settings.sections);
    if (!record || !hasEntry(record)) {
      currentStreak = 0;
      continue;
    }
    days.push(record);
    const { data } = record;

    if (data.weight !== null) {
      weights.push(data.weight);
      weightPoints.push({ date, weight: data.weight });
    }
    if (data.steps !== null) {
      stepsValues.push(data.steps);
      totalSteps += data.steps;
      if (settings.stepGoal !== null && settings.stepGoal > 0 && data.steps >= settings.stepGoal) {
        stepGoalDays += 1;
      }
    }
    if (data.habit === true) {
      habitCleanDays += 1;
      currentStreak += 1;
      if (currentStreak > longestStreak) longestStreak = currentStreak;
    } else {
      currentStreak = 0;
      if (data.habit === false) habitResetDays += 1;
    }
    if (data.caloriesIn !== null) {
      caloriesValues.push(data.caloriesIn);
      if (data.caloriesTarget !== null) {
        calorieGaps.push(Math.round(data.caloriesIn - data.caloriesTarget));
      }
    }
    if (data.proteinG !== null) proteinValues.push(data.proteinG);
    if (data.deepWorkHours !== null) {
      deepWorkValues.push(data.deepWorkHours);
      totalDeepWork += data.deepWorkHours;
    }
    if (data.workoutDone === true) workoutDays += 1;
    if (data.dayRating !== null) ratingValues.push(data.dayRating);
    if (data.waterL !== null) waterValues.push(data.waterL);
    if (data.sleepHours !== null) sleepValues.push(data.sleepHours);
    big3Done += record.big3Done;
    big3Total += record.big3Total;
  }

  const startWeight = weights.length > 0 ? (weights[0] as number) : null;
  const endWeight = weights.length > 0 ? (weights[weights.length - 1] as number) : null;
  const weightDelta =
    startWeight !== null && endWeight !== null ? round2(endWeight - startWeight) : null;
  const avgWeightRaw = mean(weights);
  const avgStepsRaw = mean(stepsValues);
  const habitLoggedDays = habitCleanDays + habitResetDays;
  const avgCaloriesInRaw = mean(caloriesValues);
  const totalCaloriesGap =
    calorieGaps.length === 0 ? null : calorieGaps.reduce((sum, gap) => sum + gap, 0);
  const avgCaloriesGap =
    totalCaloriesGap === null ? null : Math.round(totalCaloriesGap / calorieGaps.length);
  const avgProteinRaw = mean(proteinValues);
  const roundedDeepWork = round2(totalDeepWork);
  const avgDeepWork =
    deepWorkValues.length === 0 ? null : round2(roundedDeepWork / deepWorkValues.length);
  const avgRatingRaw = mean(ratingValues);
  const avgWaterRaw = mean(waterValues);
  const avgSleepRaw = mean(sleepValues);

  const spending = days.flatMap(({ spent }) => spent ?? []);
  // All on one line, because a block that runs past midnight can overlap one on the next day.
  const blocks = days.flatMap(({ date, schedule }) =>
    schedule.map(({ start, end }) => {
      const midnight = dayNumber(date) * DAY;
      return { start: start + midnight, end: end + midnight };
    }),
  );

  return {
    period,
    start: range.start,
    end: range.end,
    label: range.label,
    totalDays: range.dates.length,
    loggedDays: days.length,
    canExport,
    avgWeight: avgWeightRaw === null ? null : round2(avgWeightRaw),
    startWeight,
    endWeight,
    weightDelta,
    weightTrend: linearWeightTrend(weightPoints, settings.weightGoal),
    totalSteps,
    avgSteps: avgStepsRaw === null ? null : Math.round(avgStepsRaw),
    stepGoalDays,
    habitCleanDays,
    habitResetDays,
    habitLoggedDays,
    habitRate: habitLoggedDays === 0 ? null : Math.round((habitCleanDays / habitLoggedDays) * 100),
    longestStreak,
    avgCaloriesIn: avgCaloriesInRaw === null ? null : Math.round(avgCaloriesInRaw),
    avgCaloriesGap,
    totalCaloriesGap,
    avgProteinG: avgProteinRaw === null ? null : Math.round(avgProteinRaw),
    totalDeepWork: roundedDeepWork,
    avgDeepWork,
    workoutDays,
    avgRating: avgRatingRaw === null ? null : round1(avgRatingRaw),
    avgWaterL: avgWaterRaw === null ? null : round2(avgWaterRaw),
    avgSleepH: avgSleepRaw === null ? null : round2(avgSleepRaw),
    big3Done,
    big3Total,
    spent: spending.length > 0 ? sumMoney(spending) : null,
    spendingDays: spending.length,
    planned: { blocks: blocks.length, minutes: plannedMinutes(blocks) },
    study: sumSubjects(days.flatMap(({ study }) => study)),
    days,
  };
}

export function heatmapLevel(
  record: DayRecord | null,
  metric: HeatmapMetric,
  settings: Pick<MeridiemSettings, 'stepGoal'>,
): number {
  if (!record) return 0;
  const { data } = record;
  switch (metric) {
    case 'rating':
      if (data.dayRating === null) return 0;
      if (data.dayRating <= 3) return 1;
      if (data.dayRating <= 6) return 2;
      if (data.dayRating <= 8) return 3;
      return 4;
    case 'steps': {
      if (data.steps === null) return 0;
      const goal =
        settings.stepGoal !== null && settings.stepGoal > 0 ? settings.stepGoal : DEFAULT_STEP_GOAL;
      const ratio = data.steps / goal;
      if (ratio >= 1) return 4;
      if (ratio >= 0.8) return 3;
      if (ratio >= 0.5) return 2;
      return 1;
    }
    case 'habit':
      if (data.habit === true) return 4;
      if (data.habit === false) return -1;
      return 0;
    case 'workout':
      if (data.workoutDone === true) return 4;
      if (data.workoutDone === false) return -1;
      return 0;
    case 'deepWork':
      if (data.deepWorkHours === null || data.deepWorkHours <= 0) return 0;
      if (data.deepWorkHours < 2) return 1;
      if (data.deepWorkHours < 4) return 2;
      if (data.deepWorkHours < 6) return 3;
      return 4;
    case 'calories': {
      if (data.caloriesIn === null || data.caloriesTarget === null) return 0;
      const gap = Math.abs(data.caloriesIn - data.caloriesTarget);
      if (gap <= 50) return 4;
      if (gap <= 250) return 3;
      if (gap <= 500) return 2;
      return 1;
    }
    default: {
      const val = habitValue(data, metric.slice('habit:'.length));
      if (val === true) return 4;
      if (val === false) return -1;
      return 0;
    }
  }
}

export function monthGrid(year: number, month: number): (IsoDate | null)[][] {
  const prefix = `${pad4(year)}-${pad2(month)}`;
  const startOffset = weekdayIndex(`${prefix}-01`);
  const total = daysInMonth(year, month);
  const cells: (IsoDate | null)[] = Array.from({ length: startOffset }, () => null);
  for (let day = 1; day <= total; day += 1) {
    cells.push(`${prefix}-${pad2(day)}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);

  const rows: (IsoDate | null)[][] = [];
  for (let index = 0; index < cells.length; index += 7) {
    rows.push(cells.slice(index, index + 7));
  }
  return rows;
}

const fmt = (value: number | null, suffix = ''): string =>
  value === null ? '—' : `${value}${suffix}`;

const fmtSigned = (value: number | null, suffix = ''): string => {
  if (value === null) return '—';
  return `${value > 0 ? '+' : ''}${value}${suffix}`;
};

/** Text for a table: a bare `|` would start another column. */
const cell = (text: string): string => text.replace(/\|/g, '\\|');

/** `3 blocks, 4.5 h` */
export const planText = (blocks: number, minutes: number): string =>
  `${blocks} ${blocks === 1 ? 'block' : 'blocks'}, ${toHours(minutes)} h`;

/** Names a period in file names: `week-2026-12-28-to-2027-01-03`, `month-2026-12-01`. */
export function periodSlug({ period, start, end }: PeriodSummary): string {
  return `${period}-${start}${period === 'week' ? `-to-${end}` : ''}`;
}

/**
 * The saved form of a review. A section that is turned on always has its place here, even when it
 * is empty, so `updateReview` can tell that from one that is turned off.
 */
export function renderReviewMarkdown(
  summary: PeriodSummary,
  settings: Pick<MeridiemSettings, 'habitLabel' | 'currency' | 'monthlyBudget' | 'sections'>,
): string {
  const weightRange =
    summary.startWeight !== null && summary.endWeight !== null
      ? `${summary.startWeight} → ${summary.endWeight} (${fmtSigned(summary.weightDelta)})`
      : '—';
  const trendText = summary.weightTrend
    ? `${fmtSigned(round2(summary.weightTrend.slopePerWeek))}/wk${
        summary.weightTrend.projectedGoalDate
          ? ` (goal projected ${summary.weightTrend.projectedGoalDate})`
          : ''
      }`
    : '—';
  const habitText =
    summary.habitLoggedDays === 0
      ? '—'
      : `${summary.habitCleanDays}/${summary.habitLoggedDays} (${summary.habitRate}% · best streak ${summary.longestStreak})`;

  const lines: string[] = [
    '---',
    'type: meridiem-review',
    `period: ${summary.period}`,
    `start: ${summary.start}`,
    `end: ${summary.end}`,
    '---',
    '',
    `# ${summary.label}`,
    '',
    '| Metric | Value |',
    '| :--- | :--- |',
    `| Logged days | ${summary.loggedDays}/${summary.totalDays} |`,
    `| Avg weight | ${fmt(summary.avgWeight)} |`,
    `| Weight range | ${weightRange} |`,
    `| Weight trend | ${trendText} |`,
    `| Avg steps | ${fmt(summary.avgSteps)} (total ${summary.totalSteps}, goal days ${summary.stepGoalDays}) |`,
    `| ${cell(settings.habitLabel)} | ${habitText} |`,
    `| Avg calories | ${fmt(summary.avgCaloriesIn)} |`,
    `| Calorie gap | avg ${fmtSigned(summary.avgCaloriesGap)} · total ${fmtSigned(summary.totalCaloriesGap)} |`,
    `| Avg protein | ${fmt(summary.avgProteinG, 'g')} |`,
    `| Deep work | ${summary.totalDeepWork}h total (avg ${fmt(summary.avgDeepWork, 'h')}) |`,
    `| Workouts | ${summary.workoutDays} days |`,
    `| Avg rating | ${fmt(summary.avgRating, '/10')} |`,
    `| Avg water | ${fmt(summary.avgWaterL, 'L')} |`,
    `| Avg sleep | ${fmt(summary.avgSleepH, 'h')} |`,
    `| Big 3 | ${summary.big3Done}/${summary.big3Total} |`,
  ];
  const { sections } = settings;
  if (sections.schedule) {
    const { blocks, minutes } = summary.planned;
    lines.push(`| Schedule | ${blocks === 0 ? '—' : planText(blocks, minutes)} |`);
  }
  if (sections.expenses) {
    const { spent, spendingDays, period } = summary;
    const { currency, monthlyBudget } = settings;
    const budget =
      period === 'month' && monthlyBudget !== null ? ` / ${formatMoney(monthlyBudget, currency)}` : '';
    const days = `${spendingDays} ${spendingDays === 1 ? 'day' : 'days'}`;
    const text = spent === null ? '—' : `${formatMoney(spent, currency)}${budget} (${days})`;
    lines.push(`| Spending | ${cell(text)} |`);
  }
  if (sections.study) {
    const total = summary.study.reduce((sum, { minutes }) => sum + minutes, 0);
    const parts = summary.study.map(({ subject, minutes }) => `${subject} ${toHours(minutes)}h`);
    lines.push(`| Study | ${total === 0 ? '—' : `${toHours(total)}h total (${parts.join(', ')})`} |`);
  }
  lines.push('', '## Wins');

  const wins = summary.days
    .map((day) => ({ date: day.date, text: day.win.trim() }))
    .filter((item) => item.text !== '');
  if (wins.length === 0) lines.push('_No wins logged._');
  else for (const win of wins) lines.push(`- **${win.date}:** ${win.text}`);

  lines.push('', '## Tomorrow notes');
  const tomorrows = summary.days
    .map((day) => ({ date: day.date, text: day.tomorrow.trim() }))
    .filter((item) => item.text !== '');
  if (tomorrows.length === 0) lines.push('_No notes logged._');
  else for (const note of tomorrows) lines.push(`- **${note.date}:** ${note.text}`);

  if (sections.journal) {
    const journals = summary.days.filter((day) => day.journal.length > 0);
    lines.push('', JOURNAL);
    if (journals.length === 0) lines.push('_No answers logged._');
    for (const { date, journal } of journals) {
      const text = journal.map((entry) => `**${entry.prompt}:** ${entry.text}`).join(' · ');
      lines.push(`- **${date}:** ${text}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

const JOURNAL = '## Journal';

interface ReviewBlock {
  heading: string | null;
  lines: string[];
}

const TABLE_START = /^\|\s*Metric\s*\|\s*Value\s*\|\s*$/;
const DATED_ITEM = /^- \*\*(\d{4}-\d{2}-\d{2}):\*\* /;
/** People keep a journal of their own under the same heading; ours name the prompt in bold. */
const DATED_ANSWER = /^- \*\*(\d{4}-\d{2}-\d{2}):\*\* \*\*[^*]+:\*\* /;
const EMPTY_LIST = /^_No \w+ logged\._$/;

/** What a dated line says, part by part and without the bold: `2027-01-05 Lesson: Rest`. */
function datedParts(line: string): string[] {
  const [start, date] = DATED_ITEM.exec(line) ?? [];
  if (start === undefined) return [];
  const parts = line.slice(start.length).replace(/\*\*/g, '').split(' · ');
  return parts.map((part) => `${date} ${part.trim()}`);
}
const LAST_FIXED_ROW = /^\|\s*Big 3\s*\|/;
/** Rows that are only written while their section is turned on. */
const OPTIONAL_ROW = /^\|\s*(Schedule|Spending|Study)\s*\|/;

/**
 * The optional rows of a table, by name. They come after the ones that are always there, so a habit
 * that is called `Study`, which has its row further up, isn't taken for the section.
 */
function optionalRows(table: readonly string[]): Map<string, string> {
  const fixed = table.map((line) => LAST_FIXED_ROW.test(line)).lastIndexOf(true);
  return new Map(
    table.slice(fixed + 1).flatMap((line): [string, string][] => {
      const name = OPTIONAL_ROW.exec(line)?.[1];
      return name ? [[name, line]] : [];
    }),
  );
}

/** Splits a review at its `##` headings. The first block holds everything above them. */
function reviewBlocks(text: string): ReviewBlock[] {
  let block: ReviewBlock = { heading: null, lines: [] };
  const blocks = [block];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      block = { heading: line.trim(), lines: [] };
      blocks.push(block);
    } else {
      block.lines.push(line);
    }
  }
  return blocks;
}

function trimBlank(lines: readonly string[]): string[] {
  const filled = lines.map((line) => line.trim() !== '');
  return lines.slice(Math.max(0, filled.indexOf(true)), filled.lastIndexOf(true) + 1);
}

/**
 * Swaps in the new table and leaves the lines around it alone. A row for a section that has been
 * turned off since stays: the days it adds up are still there.
 */
function updateTable(lines: readonly string[], fresh: readonly string[]): string[] {
  const table = fresh.slice(fresh.findIndex((line) => TABLE_START.test(line)));
  const start = lines.findIndex((line) => TABLE_START.test(line));
  if (start < 0) return [...trimBlank(lines), '', ...table];
  const after = lines.slice(start);
  const end = after.findIndex((line) => !line.startsWith('|'));
  const written = optionalRows(table);
  const kept = [...optionalRows(end < 0 ? after : after.slice(0, end))].flatMap(([name, line]) =>
    written.has(name) ? [] : line,
  );
  return [...lines.slice(0, start), ...table, ...kept, ...(end < 0 ? [] : after.slice(end))];
}

/**
 * Swaps in the new list. A line nested under a day stays with that day; other text follows.
 *
 * Reviews saved before prompts were bold have answers like `- **2027-01-05:** Lesson: Rest`, which
 * someone could also have written themselves. The rule: such a line is an old one of ours, and makes
 * way, if at least one of its ` · ` parts is word for word an answer in our own line for that day,
 * new or saved before. Any other line stays, because losing someone's words is worse than an old
 * answer they have to delete by hand.
 */
function updateList(
  lines: readonly string[],
  fresh: readonly string[],
  heading: string,
): string[] {
  const isJournal = heading === JOURNAL;
  const isNew = (line: string): boolean => (isJournal ? DATED_ANSWER : DATED_ITEM).test(line);
  const said = new Set([...lines.filter(isNew), ...fresh].flatMap(datedParts));
  const isOld = (line: string): boolean => isJournal && datedParts(line).some((part) => said.has(part));
  const nested = new Map<string, string[]>();
  const rest: string[] = [];
  let day = '';
  for (const line of lines) {
    const dated = isNew(line) || isOld(line) ? DATED_ITEM.exec(line) : null;
    if (dated) {
      day = dated[1]!;
    } else if (day !== '' && /^\s+\S/.test(line)) {
      nested.set(day, [...(nested.get(day) ?? []), line]);
    } else if (!EMPTY_LIST.test(line)) {
      rest.push(line);
      if (line.trim() !== '') day = ''; // What is nested under someone's own line stays there.
    }
  }
  const list = fresh.flatMap((line) => {
    const date = DATED_ITEM.exec(line)?.[1] ?? '';
    const own = nested.get(date) ?? [];
    nested.delete(date);
    return [line, ...own];
  });
  const own = trimBlank([...[...nested.values()].flat(), ...rest]);
  if (own.length === 0) return list;
  // A journal that someone only writes by hand isn't empty.
  return isJournal && EMPTY_LIST.test(list[0]!) ? own : [...list, '', ...own];
}

/**
 * Brings a saved review up to date: its numbers and lists are replaced, and everything someone
 * added (properties, text, whole sections) is kept.
 */
export function updateReview(existing: string, fresh: string): string {
  const next = new Map(reviewBlocks(fresh).map(({ heading, lines }) => [heading, trimBlank(lines)]));
  const blocks = reviewBlocks(existing).map(({ heading, lines }): ReviewBlock => {
    const generated = next.get(heading);
    next.delete(heading);
    if (!generated) return { heading, lines };
    if (heading === null) return { heading, lines: updateTable(lines, generated) };
    return { heading, lines: updateList(lines, generated, heading) };
  });
  for (const [heading, lines] of next) blocks.push({ heading, lines });
  const text = blocks.map(({ heading, lines }) =>
    [...(heading === null ? [] : [heading]), ...trimBlank(lines)].join('\n'),
  );
  return `${text.join('\n\n')}\n`;
}
