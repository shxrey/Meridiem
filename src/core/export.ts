import type { DayRecord } from './rollups';
import { formatClock } from './schedule';
import { toHours } from './study';

const CSV_HEADERS = [
  'date',
  'alias',
  'weight',
  'steps',
  'habit',
  'caloriesIn',
  'caloriesTarget',
  'proteinG',
  'carbsG',
  'fatG',
  'waterL',
  'sleepHours',
  'deepWorkHours',
  'workoutDone',
  'dayRating',
  'big3Done',
  'big3Total',
  'win',
  'tomorrow',
  'mood',
  'habits',
  'spent',
  'studyHours',
  'journal',
  'schedule',
  'photos',
] as const;

/** Excel guesses an old encoding without this mark, which garbles dashes and accents. */
const UTF8_MARK = '\uFEFF';
/**
 * Text that starts like this runs as a formula when a spreadsheet opens the file. Some skip the
 * spaces in front first, and some read the full-width signs the same way.
 */
const FORMULA = /^(?:[\t\r]|\s*[=+\-@＝＋－＠])/;

type Values = Record<string, string | number | boolean>;
type Cell = string | number | boolean | Values | Values[] | null;

const filled = (values: Values | Values[]): Cell => (Object.keys(values).length > 0 ? values : null);

function csvCell(value: Cell): string {
  if (value === null) return '';
  if (typeof value === 'object') return csvCell(JSON.stringify(value));
  const text = typeof value === 'string' && FORMULA.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toExportRow(record: DayRecord): Record<(typeof CSV_HEADERS)[number], Cell> {
  return {
    date: record.date,
    alias: record.data.alias,
    weight: record.data.weight,
    steps: record.data.steps,
    habit: record.data.habit,
    caloriesIn: record.data.caloriesIn,
    caloriesTarget: record.data.caloriesTarget,
    proteinG: record.data.proteinG,
    carbsG: record.data.carbsG,
    fatG: record.data.fatG,
    waterL: record.data.waterL,
    sleepHours: record.data.sleepHours,
    deepWorkHours: record.data.deepWorkHours,
    workoutDone: record.data.workoutDone,
    dayRating: record.data.dayRating,
    big3Done: record.big3Done,
    big3Total: record.big3Total,
    win: record.win,
    tomorrow: record.tomorrow,
    mood: record.data.mood,
    habits: filled(record.data.habits),
    spent: record.spent,
    studyHours: filled(
      Object.fromEntries(record.study.map(({ subject, minutes }) => [subject, toHours(minutes)])),
    ),
    // Lists, because the morning and the evening can ask the same thing.
    journal: filled(record.journal.map(({ prompt, text }) => ({ prompt, text }))),
    schedule: filled(
      record.schedule.map(({ start, end, text }) => ({
        start: formatClock(start),
        end: formatClock(end),
        text,
      })),
    ),
    photos: filled(record.pictures.map(({ target, caption }) => ({ file: target, caption }))),
  };
}

export function toCsv(records: readonly DayRecord[]): string {
  const lines: string[] = [CSV_HEADERS.join(',')];
  for (const record of records) {
    const row = toExportRow(record);
    lines.push(CSV_HEADERS.map((header) => csvCell(row[header])).join(','));
  }
  return UTF8_MARK + lines.join('\r\n');
}

export function toJson(records: readonly DayRecord[]): string {
  return JSON.stringify(records.map(toExportRow), null, 2);
}
