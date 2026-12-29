import type { DailyFrontmatter, MealPreset } from '../types';

export interface MealEntry {
  calories: number;
  proteinG: number;
}

export type MealTotals = Pick<DailyFrontmatter, 'caloriesIn' | 'proteinG'>;

const MAX_CALORIES = 20_000;
const MAX_PROTEIN_G = 1_000;
const QUICK_MEAL =
  /^\s*(\d+(?:\.\d+)?)\s*(?:kcal|cal|cals)?(?:\s*[,;/\s]\s*(\d+(?:\.\d+)?)\s*(?:g|p|pro|protein)?)?\s*$/i;
/** `1,200` is a number with a separator; `450,32` is a meal with its protein. */
const THOUSANDS = /^(\s*\d{1,2}),(\d{3})(?!\d)/;
const JSON_FENCE = /```(?:json)?\s*([\s\S]*?)```/i;

/** Rounds a meal to whole numbers, or returns `null` when it is empty or can't be right. */
export function checkMeal(calories: number, proteinG: number): MealEntry | null {
  if (!Number.isFinite(calories) || !Number.isFinite(proteinG)) return null;
  if (calories < 0 || proteinG < 0) return null;
  if (calories > MAX_CALORIES || proteinG > MAX_PROTEIN_G) return null;
  const meal = { calories: Math.round(calories), proteinG: Math.round(proteinG) };
  return meal.calories === 0 && meal.proteinG === 0 ? null : meal;
}

export function parseQuickMeal(input: string): MealEntry | null {
  const match = QUICK_MEAL.exec(input.replace(THOUSANDS, '$1$2'));
  if (!match) return null;
  return checkMeal(Number(match[1]), match[2] === undefined ? 0 : Number(match[2]));
}

/** Keeps the saved meals that are still usable; a hand-edited or damaged entry is left out. */
export function readPresets(saved: unknown): MealPreset[] {
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((item: unknown) => {
    const { name, calories, proteinG } = (item ?? {}) as Partial<Record<keyof MealPreset, unknown>>;
    if (typeof name !== 'string' || name.trim() === '') return [];
    const meal = checkMeal(Number(calories), Number(proteinG));
    return meal ? [{ name: name.trim(), ...meal }] : [];
  });
}

/** Adds a meal to the day. A total that wasn't logged and gains nothing stays "not logged". */
export function addMealToDaily(current: MealTotals, meal: MealEntry): MealTotals {
  const add = (total: number | null, amount: number): number | null =>
    total === null && amount === 0 ? null : Math.round((total ?? 0) + amount);
  return {
    caloriesIn: add(current.caloriesIn, meal.calories),
    proteinG: add(current.proteinG, meal.proteinG),
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function extractMealJson(rawText: string): MealEntry | null {
  const trimmed = rawText.trim();
  const fenced = JSON_FENCE.exec(trimmed);
  const parsed = parseJson(fenced ? fenced[1]! : trimmed);
  if (parsed === null || typeof parsed !== 'object') return null;
  const { calories, proteinG } = parsed as Partial<Record<keyof MealEntry, unknown>>;
  if (typeof calories !== 'number' || typeof proteinG !== 'number') return null;
  return checkMeal(calories, proteinG);
}

interface GeminiReply {
  candidates?: { content?: { parts?: { text?: unknown }[] } }[];
}

/** Reads the estimate out of a Gemini response body, or `null` when there isn't one. */
export function readGeminiMeal(body: string): MealEntry | null {
  const reply = parseJson(body) as GeminiReply | null;
  const parts = reply?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  const text = parts.map((part) => (typeof part.text === 'string' ? part.text : '')).join('');
  return extractMealJson(text);
}
