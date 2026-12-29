import { fitField } from './daily';
import { findDate } from './dates';
import type { IsoDate, NumberField } from '../types';

export type ImportField = Extract<
  NumberField,
  'caloriesIn' | 'proteinG' | 'carbsG' | 'fatG' | 'waterL' | 'steps' | 'weight' | 'sleepHours'
>;

export interface ImportResult {
  values: Partial<Record<ImportField, number>>;
  /** The day the numbers belong to, or `null` when the text doesn't clearly say. */
  date: IsoDate | null;
  /** The date as the export wrote it, for when it can't be read for certain. */
  dateText: string;
}

const GRAMS = { g: 1, gm: 1, gram: 1, grams: 1 };

/** How to turn each unit into the one a note stores. A unit that isn't listed isn't that field. */
const UNITS: Record<ImportField, Record<string, number>> = {
  caloriesIn: { kcal: 1, cal: 1, cals: 1, calories: 1, kj: 1 / 4.184 },
  proteinG: GRAMS,
  carbsG: GRAMS,
  fatG: GRAMS,
  steps: { steps: 1, count: 1 },
  // Notes keep weight in whichever unit someone thinks in, so the number is taken as it is.
  weight: { kg: 1, kgs: 1, lb: 1, lbs: 1 },
  waterL: { l: 1, liters: 1, litres: 1, ml: 0.001, g: 0.001, floz: 0.0295735, oz: 0.0295735 },
  sleepHours: { h: 1, hr: 1, hrs: 1, hours: 1, min: 1 / 60, mins: 1 / 60, minutes: 1 / 60, s: 1 / 3600 },
};

/** Names used by Cronometer, MyFitnessPal, HealthifyMe, Health Connect and Apple Health exports. */
const NAMES: Record<ImportField, readonly string[]> = {
  caloriesIn: [
    'calories', 'calories in', 'calories consumed', 'calories eaten', 'calorie intake',
    'total calories', 'food calories', 'kcal', 'energy', 'dietary energy', 'dietary energy consumed',
    'energy consumed', 'energy intake',
  ],
  proteinG: ['protein', 'proteins', 'total protein', 'dietary protein'],
  carbsG: [
    'carbs', 'carbohydrates', 'carbohydrate', 'total carbs', 'total carbohydrates',
    'total carbohydrate', 'dietary carbohydrates',
  ],
  fatG: ['fat', 'fats', 'total fat', 'total fats', 'dietary fat', 'dietary fat total'],
  waterL: ['water', 'dietary water', 'water intake', 'water consumed', 'hydration', 'hydration volume'],
  steps: ['steps', 'step count', 'steps count', 'total steps', 'daily steps'],
  weight: ['weight', 'body weight', 'body mass'],
  sleepHours: [
    'sleep', 'total sleep', 'sleep duration', 'sleep time', 'time asleep', 'hours slept',
    'sleep analysis asleep', 'sleep analysis total', 'sleep analysis total sleep',
  ],
};

/** Best first: a `Day` says more than the `Time` next to it. */
const DATE_NAMES = ['date', 'day', 'date time', 'datetime', 'start date', 'start time', 'timestamp', 'time'];
/** With one of these columns, a day is spread over several rows that belong together. */
const ITEM_NAMES = ['meal', 'meal type', 'meal name', 'food', 'food name', 'food item', 'group'];
/** What adds up over a day's meals. The rest is one reading per day. */
const SUMMED: ReadonlySet<ImportField> = new Set(['caloriesIn', 'proteinG', 'carbsG', 'fatG', 'waterL']);

const FIELDS = Object.keys(NAMES) as ImportField[];
const DELIMITERS = ['\t', ';', ','] as const;
/** Some exports put a title or two above the header. */
const HEADER_SEARCH = 10;

/** `proteinG`, `total_fat (g)` and `Sleep Analysis [Asleep] (hr)` as plain lowercase words. */
const toWords = (name: string): string =>
  name
    // Two letters first, so `mL` and `kJ` stay whole.
    .replace(/([a-z]{2})([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9%]+/g, ' ')
    .replace(/\bfl oz( us)?\b/, 'floz')
    .trim();

interface NamedField {
  field: ImportField;
  unit: string;
}

/** Which field a name stands for, with the unit at its end. `Protein (%)` is not grams. */
function readName(name: string): NamedField | null {
  const words = toWords(name);
  const split = words.lastIndexOf(' ');
  const [stem, unit] = [words.slice(0, Math.max(split, 0)), words.slice(split + 1)];
  for (const field of FIELDS) {
    if (NAMES[field].includes(words)) return { field, unit: '' };
    if (NAMES[field].includes(stem) && unit in UNITS[field]) return { field, unit };
  }
  return null;
}

/** `1,850`, `71.4`, and `71,4` or `1.850,5` from places that write decimals with a comma. */
function readNumber(text: string, commaDecimals: boolean): number | null {
  let digits = text.replace(/\s/g, '');
  if (/^\d{1,3}(\.\d{3})+,\d+$/.test(digits)) digits = digits.replace(/\./g, '').replace(',', '.');
  else if (!commaDecimals && /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(digits)) digits = digits.replace(/,/g, '');
  else digits = digits.replace(',', '.');
  return /^\d+(\.\d+)?$/.test(digits) ? Number(digits) : null;
}

/** One value, with the unit written beside it or, failing that, the unit from its name. */
function readValue(cell: string, { field, unit }: NamedField, commaDecimals: boolean): number | null {
  const text = cell.trim();
  if (field === 'sleepHours') {
    const clock = /^(\d{1,2}) ?(?:h|hrs?|hours?|:) ?(\d{1,2}) ?(?:m|mins?|minutes?)?$/i.exec(text);
    if (clock) return Number(clock[1]) + Number(clock[2]) / 60;
  }
  const match = /^([\d.,\s]+)(.*)$/.exec(text);
  const amount = match ? readNumber(match[1]!, commaDecimals) : null;
  if (!match || amount === null) return null;
  const written = toWords(match[2]!) || unit;
  if (written !== '') {
    const factor = UNITS[field][written];
    return factor === undefined ? null : amount * factor;
  }
  // Without a unit, 2500 can't be liters and 450 can't be hours.
  if (field === 'waterL' && amount > 25) return amount / 1000;
  if (field === 'sleepHours' && amount > 24) return amount / 60;
  return amount;
}

/** The values a note can hold, rounded only now so a day's meals add up exactly. */
function fitValues(result: ImportResult): ImportResult | null {
  const values: ImportResult['values'] = {};
  for (const field of FIELDS) {
    const value = fitField(result.values[field] ?? 0, field);
    if (value !== null) values[field] = value;
  }
  return Object.keys(values).length > 0 ? { ...result, values } : null;
}

/** Splits delimited text into rows, honoring quoted cells with separators or line breaks in them. */
function splitTable(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = (): void => {
    row.push(cell.trim());
    cell = '';
  };
  const endRow = (): void => {
    endCell();
    if (row.some((value) => value !== '')) rows.push(row);
    row = [];
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text.charAt(index + 1) === '"') cell += text.charAt((index += 1));
      else quoted = false;
    } else if (char === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (char === delimiter) endCell();
    else if (char === '\n') endRow();
    else cell += char;
  }
  endRow();
  return rows;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const toDate = (year: string, month: number | string, day: string): IsoDate | null =>
  findDate(`${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`);

/**
 * Reads a column of dates. `03/04/2026` could be either order, so another row has to settle it;
 * when none does, the dates stay unknown rather than guessed.
 */
function readDates(cells: readonly string[]): (IsoDate | null)[] {
  const slashed = cells.map((cell) => /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(cell));
  const dayFirst = slashed.some((match) => Number(match?.[1]) > 12);
  const monthFirst = slashed.some((match) => Number(match?.[2]) > 12);
  return cells.map((cell, index) => {
    const match = slashed[index];
    if (match) {
      if (dayFirst === monthFirst) return null;
      const [, first, second, year] = match as unknown as [string, string, string, string];
      return dayFirst ? toDate(year, second, first) : toDate(year, first, second);
    }
    const named =
      /^(?<day>\d{1,2})[ -](?<month>[a-z]{3})[a-z]*[ ,-]+(?<year>\d{4})/i.exec(cell) ??
      /(?<month>[a-z]{3})[a-z]* (?<day>\d{1,2}),? (?<year>\d{4})/i.exec(cell);
    if (!named) return findDate(cell.replace(/^(\d{4})[/.](\d{2})[/.](\d{2})/, '$1-$2-$3'));
    const { day, month, year } = named.groups as { day: string; month: string; year: string };
    return toDate(year, MONTHS.indexOf(month.toLowerCase()) + 1, day);
  });
}

function readTable(text: string, delimiter: string, day: IsoDate): ImportResult | null {
  const table = splitTable(text, delimiter);
  const headerAt = table
    .slice(0, HEADER_SEARCH)
    .findIndex((row) => row.length > 1 && row.some((name) => readName(name)));
  if (headerAt < 0) return null;

  const header = table[headerAt]!;
  const columns = header.map(readName);
  const names = header.map(toWords);
  const findColumn = (wanted: readonly string[]): number =>
    wanted.map((name) => names.indexOf(name)).find((index) => index >= 0) ?? -1;
  const dateColumn = findColumn(DATE_NAMES);
  const itemColumn = findColumn(ITEM_NAMES);

  const body = table.slice(headerAt + 1);
  const dates = readDates(body.map((row) => row[dateColumn] ?? ''));
  const rows = body.flatMap((row, index) => {
    // A totals line would count every meal twice.
    if (/^(daily |grand )?totals?$/i.test(row[itemColumn] ?? '')) return [];
    const values: ImportResult['values'] = {};
    columns.forEach((column, cell) => {
      if (!column || column.field in values) return;
      const value = readValue(row[cell] ?? '', column, delimiter === ';');
      // Apps write 0 for whatever wasn't logged.
      if (value) values[column.field] = value;
    });
    if (Object.keys(values).length === 0) return [];
    return [{ values, date: dates[index]!, dateText: row[dateColumn] ?? '' }];
  });

  const last = rows.at(-1);
  if (!last) return null;
  const known = rows.flatMap((row) => row.date ?? []);
  const latest = known.includes(day) ? day : (known.sort().at(-1) ?? null);
  const sameDay = rows.filter((row) => row.date === latest);
  if (itemColumn < 0) return fitValues(sameDay.at(-1)!);

  // Rows whose date can't be read still belong together only if it is written the same way.
  const together = latest ? sameDay : rows.filter((row) => row.dateText === last.dateText);
  const values: ImportResult['values'] = {};
  for (const row of together) {
    for (const [name, value] of Object.entries(row.values)) {
      const field = name as ImportField;
      values[field] = SUMMED.has(field) ? (values[field] ?? 0) + value : value;
    }
  }
  return fitValues({ ...together.at(-1)!, values });
}

/** Reads `caloriesIn: 1850` lines, several on one line, or the same thing copied as JSON or YAML. */
function readPairs(text: string): ImportResult | null {
  const result: ImportResult = { values: {}, date: null, dateText: '' };
  const pairs = text.replace(/["'{}*]/g, '').split(/\n|[,;](?=\s*[a-z][\w ()%[\]]*[:=])/i);
  for (const pair of pairs) {
    const match = /^[\s+-]*([a-z][^:=,\t]*)[:=,\t](.+)$/i.exec(pair);
    if (!match) continue;
    const [, name, value] = match as unknown as [string, string, string];
    if (['date', 'day'].includes(toWords(name))) {
      result.dateText = value.trim().replace(/,$/, '');
      result.date = readDates([result.dateText])[0]!;
      continue;
    }
    const named = readName(name);
    const amount = named && readValue(value.replace(/,\s*$/, ''), named, false);
    if (named && amount !== null) result.values[named.field] = amount;
  }
  return fitValues(result);
}

/**
 * Reads the numbers for `day` out of a CSV or TSV export, or its latest day when it has no row for
 * that one. Also takes `Key: value` lines. Blank and zero cells are left out: an app writes those
 * for things nobody logged.
 */
export function readImport(input: string, day: IsoDate): ImportResult | null {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (const delimiter of DELIMITERS) {
    const found = readTable(text, delimiter, day);
    if (found) return found;
  }
  return readPairs(text);
}
