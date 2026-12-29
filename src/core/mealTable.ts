import { findLevel2Heading, findSectionEnd, insertLines } from './markdown';
import type { MealEntry } from './nutrition';

/** One line of a day's `## Meals` table. A blank cell is `null`: nobody said, which isn't zero. */
export interface MealRow {
  time: string;
  meal: string;
  calories: number | null;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
}

type Column = keyof MealRow;

const HEADER = '| Time | Meal | kcal | P | C | F |';
const DIVIDER = '| --- | --- | ---: | ---: | ---: | ---: |';

/** Columns are found by name, so someone can reorder them, add their own, or spell them out. */
const COLUMNS: Record<string, Column> = {
  time: 'time',
  meal: 'meal',
  food: 'meal',
  kcal: 'calories',
  calories: 'calories',
  p: 'proteinG',
  protein: 'proteinG',
  c: 'carbsG',
  carbs: 'carbsG',
  f: 'fatG',
  fat: 'fatG',
};

/** Splits a table row at its real pipes; `\|` belongs to the text. */
function splitRow(line: string): string[] {
  const cells: string[] = [''];
  const inner = line.trim().replace(/^\|/, '');
  for (let index = 0; index < inner.length; index += 1) {
    const char = inner.charAt(index);
    if (char === '|') {
      cells.push('');
      continue;
    }
    cells[cells.length - 1] += char === '\\' ? char + inner.charAt((index += 1)) : char;
  }
  if (cells.at(-1)!.trim() === '') cells.pop();
  return cells.map((cell) => cell.trim());
}

/** Text that can't end its cell, start a new row or turn into HTML. */
const escapeCell = (text: string): string =>
  text.replace(/\s+/g, ' ').trim().replace(/[\\|<]/g, '\\$&');

const unescapeCell = (cell: string): string => cell.replace(/\\([\\|<])/g, '$1');

function readAmount(cell: string): number | null {
  const match = /^\d+(?:\.\d+)?/.exec(cell.replace(/,/g, ''));
  return match ? Number(match[0]) : null;
}

interface MealTable {
  columns: (Column | null)[];
  /** The first line after the header, and the line after the last row. */
  start: number;
  end: number;
}

function findTable(lines: readonly string[], heading: number): MealTable | null {
  const sectionEnd = findSectionEnd(lines, heading);
  for (let index = heading + 1; index + 1 < sectionEnd; index += 1) {
    const divider = splitRow(lines[index + 1]!);
    if (divider.length < 2 || !divider.every((cell) => /^:?-+:?$/.test(cell))) continue;
    const columns = splitRow(lines[index]!).map((name) => COLUMNS[name.toLowerCase()] ?? null);
    if (!columns.includes('calories')) continue;
    let end = index + 2;
    while (end < sectionEnd && lines[end]!.includes('|')) end += 1;
    return { columns, start: index + 2, end };
  }
  return null;
}

function rowCells(meal: MealEntry, time: string): Record<Column, string> {
  const grams = (value: number | null): string => (value === null ? '' : String(value));
  return {
    time,
    meal: escapeCell(meal.label),
    calories: String(meal.calories),
    // A meal without protein is one where nobody entered it.
    proteinG: grams(meal.proteinG || null),
    carbsG: grams(meal.carbsG),
    fatG: grams(meal.fatG),
  };
}

const toRow = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;

/** Adds a meal to a note's `## Meals` table, writing the section first if the note has none. */
export function addMealRow(text: string, meal: MealEntry, time: string): string {
  const cells = rowCells(meal, time);
  const { time: at, meal: name, calories, proteinG, carbsG, fatG } = cells;
  const table = [HEADER, DIVIDER, toRow([at, name, calories, proteinG, carbsG, fatG])];
  const lines = text.split(/\r?\n/);
  const isBlank = (index: number): boolean => (lines[index] ?? '').trim() === '';

  const heading = findLevel2Heading(lines, 'meals');
  if (heading >= 0) {
    const found = findTable(lines, heading);
    if (found) {
      const row = toRow(found.columns.map((column) => (column ? cells[column] : '')));
      return insertLines(text, found.end, [row]);
    }
    const sectionEnd = findSectionEnd(lines, heading);
    let index = sectionEnd;
    while (index > heading + 1 && isBlank(index - 1)) index -= 1;
    // Straight under the heading, or a blank line away from whatever else is written there.
    const before = index === heading + 1 ? [] : [''];
    return insertLines(text, index, [...before, ...table, ...(isBlank(index) ? [] : [''])]);
  }

  const section = ['## Meals', ...table];
  const pictures = findLevel2Heading(lines, 'pictures');
  if (pictures >= 0) {
    const gap = pictures > 0 && !isBlank(pictures - 1) ? [''] : [];
    return insertLines(text, pictures, [...gap, ...section, '']);
  }
  if (text === '') return `${section.join('\n')}\n`;
  const end = lines.at(-1) === '' ? lines.length - 1 : lines.length;
  return insertLines(text, end, [...(isBlank(end - 1) ? [] : ['']), ...section]);
}

/** The meals listed in a note, in the order they were written. */
export function readMealRows(text: string): MealRow[] {
  const lines = text.split(/\r?\n/);
  const heading = findLevel2Heading(lines, 'meals');
  const table = heading < 0 ? null : findTable(lines, heading);
  if (!table) return [];
  return lines.slice(table.start, table.end).flatMap((line) => {
    const cells = splitRow(line);
    const cell = (column: Column): string => cells[table.columns.indexOf(column)] ?? '';
    const row: MealRow = {
      time: cell('time'),
      meal: unescapeCell(cell('meal')),
      calories: readAmount(cell('calories')),
      proteinG: readAmount(cell('proteinG')),
      carbsG: readAmount(cell('carbsG')),
      fatG: readAmount(cell('fatG')),
    };
    return row.meal === '' && row.calories === null ? [] : [row];
  });
}
