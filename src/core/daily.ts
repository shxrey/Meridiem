import { findDate, longTitle } from './dates';
import { readHabitMap, readMood } from './habits';
import type { DailyFrontmatter, IsoDate, NumberField } from '../types';

export const NOTE_TYPE = 'meridiem-daily';

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Numbers someone typed as text (`"71.4"`) still count; anything else is not logged. */
const readNumber = (value: unknown): number | null =>
  typeof value === 'string' && value.trim() !== '' ? finite(Number(value)) : finite(value);

const readBoolean = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);

/** Reads a note's properties, turning everything blank or malformed into an honest `null`. */
export function readDaily(raw: Record<string, unknown> | null | undefined): DailyFrontmatter {
  const source = raw ?? {};
  const rating = readNumber(source.dayRating);
  return {
    date: findDate(source.date),
    alias: typeof source.alias === 'string' ? source.alias : '',
    weight: readNumber(source.weight),
    steps: readNumber(source.steps),
    habit: readBoolean(source.habit),
    habits: readHabitMap(source.habits),
    mood: readMood(source.mood),
    caloriesIn: readNumber(source.caloriesIn),
    caloriesTarget: readNumber(source.caloriesTarget),
    proteinG: readNumber(source.proteinG),
    carbsG: readNumber(source.carbsG),
    fatG: readNumber(source.fatG),
    waterL: readNumber(source.waterL),
    sleepHours: readNumber(source.sleepHours),
    deepWorkHours: readNumber(source.deepWorkHours),
    workoutDone: readBoolean(source.workoutDone),
    dayRating: rating !== null && rating >= 1 && rating <= 10 ? Math.round(rating) : null,
  };
}

/** Whether cached properties mark a Meridiem daily note. */
export function isDailyFrontmatter(raw: Record<string, unknown> | null | undefined): boolean {
  if (!raw) return false;
  const classes = Array.isArray(raw.cssclasses) ? raw.cssclasses : [raw.cssclasses];
  return raw.type === NOTE_TYPE || classes.includes(NOTE_TYPE);
}

/** The whole file for a new day. Plain Markdown, nothing hidden, every metric blank. */
export function noteContent(date: IsoDate, caloriesTarget: number | null = null): string {
  return `---
date: ${date}
type: ${NOTE_TYPE}
cssclasses:
  - ${NOTE_TYPE}
alias: ""
weight:
steps:
habit:
caloriesIn:
caloriesTarget:${caloriesTarget === null ? '' : ` ${caloriesTarget}`}
proteinG:
deepWorkHours:
workoutDone:
dayRating:
---

# ${longTitle(date)}

## Big 3
- [ ] **01** 
- [ ] **02** 
- [ ] **03** 

## To-Do
- [ ] 

## Scratchpad
- 

## Check-in
- **Win:** 
- **Tomorrow:** 

## Pictures
`;
}

const FIELD_RULES: Record<NumberField, { decimal: boolean; max: number }> = {
  weight: { decimal: true, max: 9999 },
  steps: { decimal: false, max: 999_999 },
  caloriesIn: { decimal: false, max: 99_999 },
  caloriesTarget: { decimal: false, max: 99_999 },
  proteinG: { decimal: false, max: 9999 },
  carbsG: { decimal: false, max: 9999 },
  fatG: { decimal: false, max: 9999 },
  waterL: { decimal: true, max: 25 },
  sleepHours: { decimal: true, max: 24 },
  deepWorkHours: { decimal: true, max: 24 },
};

/** Whether a field takes decimals, which also decides the keypad a phone shows. */
export const isDecimalField = (field: NumberField): boolean => FIELD_RULES[field].decimal;

/** Rounds a number from outside to what a field can hold, or `null` when it says nothing. */
export function fitField(value: number, field: NumberField): number | null {
  const { decimal, max } = FIELD_RULES[field];
  const rounded = decimal ? Math.round(value * 100) / 100 : Math.round(value);
  return rounded > 0 && rounded <= max ? rounded : null;
}

export type ParsedInput = { valid: true; value: number | null } | { valid: false };

/**
 * Reads what someone has typed so far. Blank clears the field, `72.` is already 72, and `12,431`
 * keeps its digits. In decimal fields `71,4` also works, because some phone keyboards only offer a
 * comma.
 */
export function parseInput(text: string, field: NumberField): ParsedInput {
  const { decimal, max } = FIELD_RULES[field];
  let digits = text.replace(/\s/g, '');
  if (digits === '') return { valid: true, value: null };
  if (decimal && /^\d+,\d{0,2}$/.test(digits)) digits = digits.replace(',', '.');
  else digits = digits.replace(/,/g, '');
  const shape = decimal ? /^(\d+\.?\d*|\.\d+)$/ : /^\d+$/;
  if (!shape.test(digits)) return { valid: false };
  const value = Number(digits);
  return value <= max ? { valid: true, value } : { valid: false };
}
