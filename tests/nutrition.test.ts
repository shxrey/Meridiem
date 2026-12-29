import { describe, expect, it } from 'vitest';
import { addMealToDaily, extractMealJson, parseQuickMeal } from '../src/core/nutrition';

describe('parseQuickMeal', () => {
  it('parses valid meal formats', () => {
    expect(parseQuickMeal('450 32')).toEqual({ calories: 450, proteinG: 32 });
    expect(parseQuickMeal('450, 32g')).toEqual({ calories: 450, proteinG: 32 });
    expect(parseQuickMeal('450kcal 32p')).toEqual({ calories: 450, proteinG: 32 });
    expect(parseQuickMeal('450')).toEqual({ calories: 450, proteinG: 0 });
    expect(parseQuickMeal(' 450.4 cal; 32.6 protein ')).toEqual({ calories: 450, proteinG: 33 });
  });

  it('returns null for blank, malformed, negative, or out-of-bounds inputs', () => {
    expect(parseQuickMeal('')).toBeNull();
    expect(parseQuickMeal('   ')).toBeNull();
    expect(parseQuickMeal('abc')).toBeNull();
    expect(parseQuickMeal('-450 32')).toBeNull();
    expect(parseQuickMeal('450 -10')).toBeNull();
    expect(parseQuickMeal('NaN 10')).toBeNull();
    expect(parseQuickMeal('20001 10')).toBeNull();
    expect(parseQuickMeal('450 1001')).toBeNull();
  });
});

describe('addMealToDaily', () => {
  it('adds meal values onto logged or null totals', () => {
    expect(addMealToDaily({ caloriesIn: null, proteinG: null }, { calories: 500, proteinG: 40 })).toEqual({
      caloriesIn: 500,
      proteinG: 40,
    });
    expect(addMealToDaily({ caloriesIn: 1200, proteinG: 90 }, { calories: 450, proteinG: 32 })).toEqual({
      caloriesIn: 1650,
      proteinG: 122,
    });
  });
});

describe('extractMealJson', () => {
  it('parses raw JSON and fenced json blocks and rounds decimals', () => {
    expect(extractMealJson('{"calories": 512.6, "proteinG": 38.2}')).toEqual({
      calories: 513,
      proteinG: 38,
    });
    expect(extractMealJson('```json\n{"calories": 600, "proteinG": 45}\n```')).toEqual({
      calories: 600,
      proteinG: 45,
    });
    expect(extractMealJson('```\n{"calories": 300, "proteinG": 20}\n```')).toEqual({
      calories: 300,
      proteinG: 20,
    });
  });

  it('rejects invalid JSON, non-objects, wrong types, non-finite, negative, or huge values', () => {
    expect(extractMealJson('not json')).toBeNull();
    expect(extractMealJson('null')).toBeNull();
    expect(extractMealJson('[]')).toBeNull();
    expect(extractMealJson('{"calories":"500","proteinG":30}')).toBeNull();
    expect(extractMealJson('{"calories":500,"proteinG":"30"}')).toBeNull();
    expect(extractMealJson('{"calories":1e309,"proteinG":30}')).toBeNull();
    expect(extractMealJson('{"calories":-10,"proteinG":30}')).toBeNull();
    expect(extractMealJson('{"calories":25000,"proteinG":30}')).toBeNull();
    expect(extractMealJson('{"calories":500,"proteinG":1500}')).toBeNull();
  });
});
