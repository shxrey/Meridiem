import { describe, expect, it } from 'vitest';
import {
  buildHabitPatch,
  habitValue,
  MAX_EXTRA_HABITS,
  MOOD_VALUES,
  moodLabel,
  nextHabitState,
  PRIMARY_HABIT_ID,
  readHabitDefs,
  readHabitMap,
  readMood,
  sanitizeHabitId,
} from '../src/core/habits';

describe('sanitizeHabitId', () => {
  it('slugifies labels and strips leading/trailing dashes', () => {
    expect(sanitizeHabitId('Read 20 pages!')).toBe('read-20-pages');
    expect(sanitizeHabitId('  ---Gym---  ')).toBe('gym');
    expect(sanitizeHabitId('a'.repeat(50))).toHaveLength(32);
  });

  it('rejects empty and reserved keys', () => {
    expect(sanitizeHabitId('   ')).toBe('');
    expect(sanitizeHabitId('!!!')).toBe('');
    expect(sanitizeHabitId('__proto__')).toBe('');
    expect(sanitizeHabitId('constructor')).toBe('');
    expect(sanitizeHabitId('prototype')).toBe('');
    expect(sanitizeHabitId(PRIMARY_HABIT_ID)).toBe('');
    expect(sanitizeHabitId('__primary__')).toBe('');
  });
});

describe('readHabitDefs', () => {
  it('returns empty list for non-arrays', () => {
    expect(readHabitDefs(null)).toEqual([]);
    expect(readHabitDefs('bad')).toEqual([]);
  });

  it('filters invalid, duplicate, and reserved entries and caps at MAX_EXTRA_HABITS', () => {
    const raw = [
      null,
      { label: 123 },
      { label: '' },
      { label: 'Primary' },
      { label: 'Read', id: '  ' },
      { label: 'Read duplicate', id: 'read' },
      { label: 'Run', id: 'Morning Run' },
      { label: 'Code' },
      { label: 'Stretch' },
      { label: 'Journal' },
      { label: 'Sixth habit' },
    ];
    const parsed = readHabitDefs(raw);
    expect(parsed).toHaveLength(MAX_EXTRA_HABITS);
    expect(parsed).toEqual([
      { id: 'read', label: 'Read' },
      { id: 'morning-run', label: 'Run' },
      { id: 'code', label: 'Code' },
      { id: 'stretch', label: 'Stretch' },
      { id: 'journal', label: 'Journal' },
    ]);
  });

  it('skips entries whose label or id sanitizes to empty', () => {
    expect(readHabitDefs([{ label: '???' }])).toEqual([]);
  });
});

describe('readHabitMap', () => {
  it('reads only valid boolean entries with safe keys', () => {
    expect(readHabitMap(null)).toEqual({});
    expect(readHabitMap([])).toEqual({});
    expect(
      readHabitMap({
        Read: true,
        run: false,
        primary: true,
        __proto__: true,
        walk: 'yes',
        '!!!': true,
      }),
    ).toEqual({
      read: true,
      run: false,
    });
  });
});

describe('mood helpers', () => {
  it('reads known moods case-insensitively and rejects others', () => {
    for (const mood of MOOD_VALUES) {
      expect(readMood(`  ${mood.toUpperCase()}  `)).toBe(mood);
      expect(moodLabel(mood)).toBeTruthy();
    }
    expect(readMood('ecstatic')).toBeNull();
    expect(readMood(42)).toBeNull();
    expect(readMood(null)).toBeNull();
  });
});

describe('habitValue, nextHabitState, buildHabitPatch', () => {
  it('reads primary and extra habits without prototype leakage', () => {
    const data = { habit: true, habits: { read: false } };
    expect(habitValue(data, PRIMARY_HABIT_ID)).toBe(true);
    expect(habitValue(data, 'read')).toBe(false);
    expect(habitValue(data, 'missing')).toBeNull();
    expect(habitValue(data, 'toString')).toBeNull();
  });

  it('cycles null -> true -> false -> null', () => {
    expect(nextHabitState(null)).toBe(true);
    expect(nextHabitState(true)).toBe(false);
    expect(nextHabitState(false)).toBeNull();
  });

  it('builds isolated patches for primary, extra, clearing, and invalid ids', () => {
    expect(buildHabitPatch({}, PRIMARY_HABIT_ID, true)).toEqual({ habit: true });
    expect(buildHabitPatch({}, PRIMARY_HABIT_ID, null)).toEqual({ habit: null });
    expect(buildHabitPatch({}, '!!!', true)).toEqual({});
    expect(buildHabitPatch({ habits: { read: true } }, 'run', false)).toEqual({
      habits: { read: true, run: false },
    });
    expect(buildHabitPatch({ habits: { read: true, run: false } }, 'read', null)).toEqual({
      habits: { run: false },
    });
    expect(buildHabitPatch({ habits: { read: true } }, 'read', null)).toEqual({
      habits: null,
    });
  });
});
