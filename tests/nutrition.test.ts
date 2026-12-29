import { describe, expect, it } from 'vitest';
import {
  addMealToDaily,
  checkMeal,
  cleanLabel,
  loggedTotals,
  parseQuickMeal,
  readPresets,
  type MealEntry,
  type MealTotals,
} from '../src/core/nutrition';

const meal = (
  calories: number,
  proteinG = 0,
  carbsG: number | null = null,
  fatG: number | null = null,
  label = '',
): MealEntry => ({ label, calories, proteinG, carbsG, fatG });

const BLANK: MealTotals = { caloriesIn: null, proteinG: null, carbsG: null, fatG: null };

describe('parseQuickMeal', () => {
  it('parses calories with optional protein, as before', () => {
    expect(parseQuickMeal('450 32')).toEqual(meal(450, 32));
    expect(parseQuickMeal('450, 32g')).toEqual(meal(450, 32));
    expect(parseQuickMeal('450kcal 32p')).toEqual(meal(450, 32));
    expect(parseQuickMeal('450')).toEqual(meal(450));
    expect(parseQuickMeal('380')).toEqual(meal(380));
    expect(parseQuickMeal(' 450.4 cal; 32.6 protein ')).toEqual(meal(450, 33));
  });

  it('parses carbs and fat after protein', () => {
    expect(parseQuickMeal('450 32 45 14')).toEqual(meal(450, 32, 45, 14));
    expect(parseQuickMeal('450/32/45/14')).toEqual(meal(450, 32, 45, 14));
    expect(parseQuickMeal('450 kcal, 32 g protein, 45 g carbs, 14 g fat')).toEqual(
      meal(450, 32, 45, 14),
    );
    expect(parseQuickMeal('450 32p 45c 14f')).toEqual(meal(450, 32, 45, 14));
    expect(parseQuickMeal('450 32 45')).toEqual(meal(450, 32, 45));
    expect(parseQuickMeal('450 32 0 14')).toEqual(meal(450, 32, 0, 14));
  });

  it('tells a thousands separator from a comma between two numbers', () => {
    expect(parseQuickMeal('1,200')).toEqual(meal(1200));
    expect(parseQuickMeal('1,200 45')).toEqual(meal(1200, 45));
    expect(parseQuickMeal('12,500, 300')).toEqual(meal(12_500, 300));
    expect(parseQuickMeal('450,32')).toEqual(meal(450, 32));
    expect(parseQuickMeal('800,120')).toEqual(meal(800, 120));
    expect(parseQuickMeal('1,200, 45, 130, 40')).toEqual(meal(1200, 45, 130, 40));
  });

  it('keeps an optional name', () => {
    expect(parseQuickMeal('380', '  Poha \n and chai ')).toEqual(
      meal(380, 0, null, null, 'Poha and chai'),
    );
  });

  it('returns null for blank, malformed, negative, or out-of-bounds inputs', () => {
    const bad = [
      '', '   ', 'abc', '-450 32', '450 -10', 'NaN 10', '20001 10', '450 1001', '0', '0 0 0 0',
      '450 32 1001', '450 32 45 1001', '450 32 45 14 9', '450 32 45g fat 14',
    ];
    for (const text of bad) expect(parseQuickMeal(text), text).toBeNull();
  });
});

describe('cleanLabel', () => {
  it('makes one short line without cutting a character in half', () => {
    expect(cleanLabel(' a\r\n\tb ')).toBe('a b');
    expect(cleanLabel('🍛'.repeat(100))).toBe('🍛'.repeat(80));
    expect(cleanLabel(`${'x'.repeat(79)} yz`)).toBe('x'.repeat(79));
  });
});

describe('checkMeal', () => {
  it('rounds, and accepts a meal known only by its macros', () => {
    expect(checkMeal({ calories: 100.5, proteinG: 1.4, carbsG: 2.5, fatG: 0 })).toEqual(
      meal(101, 1, 3, 0),
    );
    expect(checkMeal({ calories: 0, proteinG: 0, carbsG: 20 })).toEqual(meal(0, 0, 20));
    expect(checkMeal({ calories: 0, proteinG: 0, fatG: 20 })).toEqual(meal(0, 0, null, 20));
    expect(checkMeal({ calories: NaN, proteinG: 5 })).toBeNull();
  });
});

describe('addMealToDaily', () => {
  it('adds meal values onto logged or null totals', () => {
    expect(addMealToDaily(BLANK, meal(500, 40, 60, 12))).toEqual({
      caloriesIn: 500,
      proteinG: 40,
      carbsG: 60,
      fatG: 12,
    });
    const day = { caloriesIn: 1200, proteinG: 90, carbsG: 100, fatG: 40 };
    expect(addMealToDaily(day, meal(450, 32, 45, 14))).toEqual({
      caloriesIn: 1650,
      proteinG: 122,
      carbsG: 145,
      fatG: 54,
    });
  });

  it('leaves a total that was never logged blank when a meal adds nothing to it', () => {
    expect(addMealToDaily(BLANK, meal(380))).toEqual({ ...BLANK, caloriesIn: 380 });
    expect(addMealToDaily(BLANK, meal(0, 30, 0, 0))).toEqual({ ...BLANK, proteinG: 30 });
  });

  it('keeps a total that a meal says nothing about', () => {
    const day = { caloriesIn: 100, proteinG: null, carbsG: 20, fatG: 0 };
    expect(addMealToDaily(day, meal(50))).toEqual({ ...day, caloriesIn: 150 });
  });
});

describe('loggedTotals', () => {
  it('names only the properties that hold something, so older notes gain no blank lines', () => {
    expect(loggedTotals({ ...BLANK, caloriesIn: 380 })).toEqual({ caloriesIn: 380 });
    expect(loggedTotals({ ...BLANK, fatG: 0 })).toEqual({ fatG: 0 });
    expect(loggedTotals(BLANK)).toEqual({});
  });
});

describe('readPresets', () => {
  it('keeps usable presets, drops damaged ones, and leaves missing macros unknown', () => {
    expect(readPresets(undefined)).toEqual([]);
    expect(
      readPresets([
        { name: ' Whey ', calories: 120, proteinG: 24 },
        { name: 'Text', calories: '300', proteinG: 10.4 },
        { name: 'Full', calories: 450, proteinG: 32, carbsG: 45.2, fatG: 14 },
        { name: 'Odd', calories: 450, proteinG: 32, carbsG: 'x', fatG: null },
        { name: '', calories: 1, proteinG: 1 },
        { name: 'No numbers' },
        { calories: 1, proteinG: 1 },
        null,
      ]),
    ).toEqual([
      { name: 'Whey', calories: 120, proteinG: 24, carbsG: null, fatG: null },
      { name: 'Text', calories: 300, proteinG: 10, carbsG: null, fatG: null },
      { name: 'Full', calories: 450, proteinG: 32, carbsG: 45, fatG: 14 },
      { name: 'Odd', calories: 450, proteinG: 32, carbsG: null, fatG: null },
    ]);
  });
});
