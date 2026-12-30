import { findDate, longTitle } from './dates';
import { readHabitMap, readMood } from './habits';
import { addSections, type NotePlan } from './sections';
import type { DailyFrontmatter, IsoDate, NumberField } from '../types';

export const NOTE_TYPE = 'meridiem-daily';

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const PLAIN = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
/** Thousands in threes, set apart by commas or spaces, or by commas the Indian way: `12,34,567`. */
const GROUPED =
  /^(?:[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d{0,2}(?:[ \u00A0\u202F]\d{3})+|[1-9]\d?(?:,\d{2})+,\d{3})(?:\.\d+)?$/;

/**
 * A number somebody finished writing, or `null`. Commas in places nobody puts them are a slip, and
 * reading `1,5` as 15 would turn a small slip into a wrong total.
 */
export function plainNumber(text: string): number | null {
  const typed = text.trim();
  return PLAIN.test(typed) || GROUPED.test(typed) ? Number(typed.replace(/[,\s]/g, '')) : null;
}

/** Numbers someone typed as text (`"71.4"`, `"8,000"`) still count; anything else is not logged. */
const readNumber = (value: unknown): number | null =>
  typeof value === 'string' && value.trim() !== ''
    ? (finite(Number(value)) ?? plainNumber(value))
    : finite(value);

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

const NO_SECTIONS: NotePlan = {
  sections: { schedule: false, study: false, expenses: false, journal: false },
  morningPrompts: [],
  eveningPrompts: [],
};

/** The whole file for a new day. Plain Markdown, nothing hidden, every metric blank. */
export function noteContent(
  date: IsoDate,
  caloriesTarget: number | null = null,
  plan: NotePlan = NO_SECTIONS,
): string {
  const inJournal = plan.sections.journal
    ? [...plan.morningPrompts, ...plan.eveningPrompts].map((prompt) => prompt.toLowerCase())
    : [];
  // A prompt that moved to the journal isn't asked twice.
  const checkin = ['Win', 'Tomorrow']
    .filter((prompt) => !inJournal.includes(prompt.toLowerCase()))
    .map((prompt) => `- **${prompt}:** \n`);
  const note = `---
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
${checkin.join('')}
## Pictures
`;
  return addSections(note, plan).text;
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

/** Reads a number that arrives finished, such as one in a link, or `null` when a field can't hold it. */
export function readFinished(text: string, field: NumberField): number | null {
  const { decimal, max } = FIELD_RULES[field];
  const typed = text.trim();
  const value = plainNumber(decimal ? typed.replace(/^(\d+),(\d{1,2})$/, '$1.$2') : typed);
  if (value === null || value > max || (!decimal && !Number.isInteger(value))) return null;
  return value;
}
