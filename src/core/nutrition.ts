import type { DailyFrontmatter, MealPreset } from '../types';

export interface MealEntry {
  /** What it was, when someone said. */
  label: string;
  calories: number;
  /** Zero when it wasn't entered. */
  proteinG: number;
  carbsG: number | null;
  fatG: number | null;
}

export type MealTotals = Pick<DailyFrontmatter, 'caloriesIn' | 'proteinG' | 'carbsG' | 'fatG'>;

const MAX_CALORIES = 20_000;
const MAX_GRAMS = 1_000;
const MAX_LABEL = 80;

const NUMBER = String.raw`(\d+(?:\.\d+)?)`;
/** One more number, after a space, comma, semicolon or slash, with its unit if it was typed. */
const macro = (names: string): string => String.raw`(?: ?[ ,;/] ?${NUMBER} ?(?:g ?)?(?:${names})?`;
const QUICK_MEAL = new RegExp(
  `^${NUMBER} ?(?:kcal|cals?)?${macro('p|pro|protein')}${macro('c|carbs?')}${macro('f|fat')})?)?)?$`,
  'i',
);
/** `1,200` is a number with a separator; `450,32` is a meal with its protein. */
const THOUSANDS = /^(\d{1,2}),(\d{3})(?!\d)/;

/** One line, and short enough for a table. */
export const cleanLabel = (text: string): string =>
  [...text.replace(/\s+/g, ' ').trim()].slice(0, MAX_LABEL).join('').trim();

type MealNumbers = Pick<MealEntry, 'calories' | 'proteinG'> &
  Partial<Pick<MealEntry, 'carbsG' | 'fatG' | 'label'>>;

/** Rounds a meal to whole numbers, or returns `null` when it is empty or can't be right. */
export function checkMeal(input: MealNumbers): MealEntry | null {
  const { calories, proteinG, carbsG = null, fatG = null, label = '' } = input;
  const fits = (value: number | null, max: number): boolean =>
    value === null || (Number.isFinite(value) && value >= 0 && value <= max);
  if (!fits(calories, MAX_CALORIES)) return null;
  if (![proteinG, carbsG, fatG].every((grams) => fits(grams, MAX_GRAMS))) return null;
  const round = (value: number | null): number | null => (value === null ? null : Math.round(value));
  const meal: MealEntry = {
    label: cleanLabel(label),
    calories: Math.round(calories),
    proteinG: Math.round(proteinG),
    carbsG: round(carbsG),
    fatG: round(fatG),
  };
  return meal.calories || meal.proteinG || meal.carbsG || meal.fatG ? meal : null;
}

/** Reads `380`, `450 32` or `450 32 45 14`: calories, protein, carbs, fat. */
export function parseQuickMeal(input: string, label = ''): MealEntry | null {
  const text = input.replace(/\s+/g, ' ').trim().replace(THOUSANDS, '$1$2');
  const match = QUICK_MEAL.exec(text);
  if (!match) return null;
  const grams = (value: string | undefined): number | null =>
    value === undefined ? null : Number(value);
  return checkMeal({
    calories: Number(match[1]),
    proteinG: grams(match[2]) ?? 0,
    carbsG: grams(match[3]),
    fatG: grams(match[4]),
    label,
  });
}

/** Keeps the saved meals that are still usable; a hand-edited or damaged entry is left out. */
export function readPresets(saved: unknown): MealPreset[] {
  if (!Array.isArray(saved)) return [];
  // Older saved meals have no carbs or fat, and that stays "not entered".
  const optional = (value: unknown): number | null => (typeof value === 'number' ? value : null);
  return saved.flatMap((item: unknown) => {
    const preset = (item ?? {}) as Partial<Record<keyof MealPreset, unknown>>;
    if (typeof preset.name !== 'string' || preset.name.trim() === '') return [];
    const meal = checkMeal({
      calories: Number(preset.calories),
      proteinG: Number(preset.proteinG),
      carbsG: optional(preset.carbsG),
      fatG: optional(preset.fatG),
    });
    if (!meal) return [];
    const { calories, proteinG, carbsG, fatG } = meal;
    return [{ name: preset.name.trim(), calories, proteinG, carbsG, fatG }];
  });
}

/** Adds a meal to the day. A total that wasn't logged and gains nothing stays "not logged". */
export function addMealToDaily(current: MealTotals, meal: MealEntry): MealTotals {
  const add = (total: number | null, amount: number | null): number | null =>
    total === null && !amount ? null : Math.round((total ?? 0) + (amount ?? 0));
  return {
    caloriesIn: add(current.caloriesIn, meal.calories),
    proteinG: add(current.proteinG, meal.proteinG),
    carbsG: add(current.carbsG, meal.carbsG),
    fatG: add(current.fatG, meal.fatG),
  };
}

/** The totals worth writing: a property that is still "not logged" is neither touched nor added. */
export function loggedTotals(totals: MealTotals): Partial<MealTotals> {
  return Object.fromEntries(Object.entries(totals).filter(([, value]) => value !== null));
}
