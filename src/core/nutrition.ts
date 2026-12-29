import type { DailyFrontmatter } from '../types';

export interface MealEntry {
  calories: number;
  proteinG: number;
}

const MAX_CALORIES = 20_000;
const MAX_PROTEIN_G = 1_000;
const QUICK_MEAL =
  /^\s*(\d+(?:\.\d+)?)\s*(?:kcal|cal|cals)?(?:\s*[,;/\s]\s*(\d+(?:\.\d+)?)\s*(?:g|p|pro|protein)?)?\s*$/i;
const JSON_FENCE = /```(?:json)?\s*([\s\S]*?)```/i;

function validateMeal(calories: number, proteinG: number): MealEntry | null {
  if (!Number.isFinite(calories) || !Number.isFinite(proteinG)) return null;
  if (calories < 0 || proteinG < 0) return null;
  if (calories > MAX_CALORIES || proteinG > MAX_PROTEIN_G) return null;
  return { calories: Math.round(calories), proteinG: Math.round(proteinG) };
}

export function parseQuickMeal(input: string): MealEntry | null {
  const match = QUICK_MEAL.exec(input);
  if (!match) return null;
  const calories = Number(match[1]);
  const proteinG = match[2] === undefined ? 0 : Number(match[2]);
  return validateMeal(calories, proteinG);
}

export function addMealToDaily(
  current: Pick<DailyFrontmatter, 'caloriesIn' | 'proteinG'>,
  meal: MealEntry,
): { caloriesIn: number; proteinG: number } {
  return {
    caloriesIn: Math.round((current.caloriesIn ?? 0) + meal.calories),
    proteinG: Math.round((current.proteinG ?? 0) + meal.proteinG),
  };
}

export function extractMealJson(rawText: string): MealEntry | null {
  const trimmed = rawText.trim();
  const fenced = JSON_FENCE.exec(trimmed);
  const candidate = fenced ? (fenced[1] as string).trim() : trimmed;
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (typeof record.calories !== 'number' || typeof record.proteinG !== 'number') return null;
  return validateMeal(record.calories, record.proteinG);
}
