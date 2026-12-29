import { describe, expect, it } from 'vitest';
import {
  addMealToDaily,
  extractMealJson,
  parseQuickMeal,
  readGeminiMeal,
  readPresets,
} from '../src/core/nutrition';

describe('parseQuickMeal', () => {
  it('parses valid meal formats', () => {
    expect(parseQuickMeal('450 32')).toEqual({ calories: 450, proteinG: 32 });
    expect(parseQuickMeal('450, 32g')).toEqual({ calories: 450, proteinG: 32 });
    expect(parseQuickMeal('450kcal 32p')).toEqual({ calories: 450, proteinG: 32 });
    expect(parseQuickMeal('450')).toEqual({ calories: 450, proteinG: 0 });
    expect(parseQuickMeal(' 450.4 cal; 32.6 protein ')).toEqual({ calories: 450, proteinG: 33 });
  });

  it('tells a thousands separator from a comma between two numbers', () => {
    expect(parseQuickMeal('1,200')).toEqual({ calories: 1200, proteinG: 0 });
    expect(parseQuickMeal('1,200 45')).toEqual({ calories: 1200, proteinG: 45 });
    expect(parseQuickMeal('12,500, 300')).toEqual({ calories: 12_500, proteinG: 300 });
    expect(parseQuickMeal('450,32')).toEqual({ calories: 450, proteinG: 32 });
    expect(parseQuickMeal('800,120')).toEqual({ calories: 800, proteinG: 120 });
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
    expect(parseQuickMeal('0')).toBeNull();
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

describe('honest blanks', () => {
  it('leaves a total that was never logged blank when a meal adds nothing to it', () => {
    const blank = { caloriesIn: null, proteinG: null };
    expect(addMealToDaily(blank, { calories: 380, proteinG: 0 })).toEqual({
      caloriesIn: 380,
      proteinG: null,
    });
    expect(addMealToDaily(blank, { calories: 0, proteinG: 30 })).toEqual({
      caloriesIn: null,
      proteinG: 30,
    });
  });
});

describe('readPresets', () => {
  it('keeps usable presets and drops damaged ones', () => {
    expect(readPresets(undefined)).toEqual([]);
    expect(
      readPresets([
        { name: ' Whey ', calories: 120, proteinG: 24 },
        { name: 'Text', calories: '300', proteinG: 10.4 },
        { name: '', calories: 1, proteinG: 1 },
        { name: 'No numbers' },
        { calories: 1, proteinG: 1 },
        null,
      ]),
    ).toEqual([
      { name: 'Whey', calories: 120, proteinG: 24 },
      { name: 'Text', calories: 300, proteinG: 10 },
    ]);
  });
});

describe('readGeminiMeal', () => {
  const reply = (...parts: unknown[]): string =>
    JSON.stringify({ candidates: [{ content: { parts } }] });

  it('joins the text parts of the first candidate', () => {
    expect(readGeminiMeal(reply({ text: '{"calories": 520,' }, {}, { text: '"proteinG": 31}' }))).toEqual({
      calories: 520,
      proteinG: 31,
    });
  });

  it('returns null for error pages, blocked replies and prose', () => {
    expect(readGeminiMeal('<html>502</html>')).toBeNull();
    expect(readGeminiMeal('{}')).toBeNull();
    expect(readGeminiMeal('{"candidates":[]}')).toBeNull();
    expect(readGeminiMeal('{"candidates":[{"finishReason":"SAFETY"}]}')).toBeNull();
    expect(readGeminiMeal('{"candidates":[{"content":{}}]}')).toBeNull();
    expect(readGeminiMeal(reply({ text: 'About 500.' }))).toBeNull();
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
