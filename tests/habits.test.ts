import { describe, expect, it } from 'vitest';
import {
  buildHabitPatch,
  cycleHabit,
  habitValue,
  MAX_EXTRA_HABITS,
  MOOD_VALUES,
  moodLabel,
  nextHabitState,
  PRIMARY_HABIT_ID,
  readHabitDefs,
  readHabitMap,
  readMood,
  renameHabit,
  sanitizeHabitId,
} from '../src/core/habits';

describe('sanitizeHabitId', () => {
  it('slugifies labels and strips leading/trailing dashes', () => {
    expect(sanitizeHabitId('Read 20 pages!')).toBe('read-20-pages');
    expect(sanitizeHabitId('  ---Gym---  ')).toBe('gym');
    expect(sanitizeHabitId('a'.repeat(50))).toHaveLength(32);
  });

  it('gives back a clean id unchanged, even one cut off at the length limit', () => {
    const long = sanitizeHabitId('Drink three litres of water per day and stretch');
    expect(long).toBe('drink-three-litres-of-water-per');
    for (const name of [long, 'İstanbul ™ run', 'Méditation', '-a-', `${'é'.repeat(40)}`]) {
      const id = sanitizeHabitId(name);
      expect(sanitizeHabitId(id)).toBe(id);
    }
  });

  it('accepts letters of any alphabet', () => {
    expect(sanitizeHabitId('Méditation 15m')).toBe('meditation-15m');
    expect(sanitizeHabitId('पानी पीना')).toBe('पानी-पीना');
    expect(sanitizeHabitId('読書')).toBe('読書');
    expect(sanitizeHabitId('💧')).toBe('');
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
    expect(readMood('Locked in')).toBe('locked-in');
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

  it('leaves everything else in the map as it was written, in the same order', () => {
    const habits = { Read: true, water: 3, 'Cold shower': true, note: 'mine' };
    const patch = buildHabitPatch({ habits }, 'read', false);
    expect(JSON.stringify(patch)).toBe(
      '{"habits":{"read":false,"water":3,"Cold shower":true,"note":"mine"}}',
    );
    expect(habits.Read).toBe(true);
    expect(buildHabitPatch({ habits: { Read: true, read: false } }, 'read', null)).toEqual({ habits: null });
  });

  it('never replaces a habits property that holds something else', () => {
    for (const habits of [['gym', 'read'], 'gym', 3]) {
      expect(() => buildHabitPatch({ habits }, 'read', true)).toThrow();
    }
    for (const habits of [undefined, null, '', []]) {
      expect(buildHabitPatch({ habits }, 'read', true)).toEqual({ habits: { read: true } });
    }
  });

  it('works out each press from the note, so quick presses all count', () => {
    let raw: Record<string, unknown> = { habits: { run: true } };
    const seen = [1, 2, 3].map(() => {
      raw = { ...raw, ...cycleHabit(raw, 'read') };
      return raw.habits;
    });
    expect(seen).toEqual([{ run: true, read: true }, { run: true, read: false }, { run: true }]);
  });
});

describe('names made of emoji', () => {
  it('gives no id to one with nothing else in it, so two of them cannot clash', () => {
    for (const name of ['❤️', '☀️', '👨‍👩‍👧', '#️⃣', '\u0301']) expect(sanitizeHabitId(name)).toBe('');
  });

  it('uses the letters and numbers around them', () => {
    expect(sanitizeHabitId('❤️ Water')).toBe('water');
    expect(sanitizeHabitId('Gym ☀️ early')).toBe('gym-early');
    expect(sanitizeHabitId('2️⃣ walks')).toBe('2\u20e3-walks');
    expect(sanitizeHabitId('2\u20e3-walks')).toBe('2\u20e3-walks');
  });
});

describe('a habits property that says false or 0', () => {
  it('is left as it is', () => {
    for (const habits of [false, 0, true]) {
      expect(() => buildHabitPatch({ habits }, 'read', true)).toThrow('not a map');
    }
  });
});

describe('renameHabit', () => {
  const habits = [
    { id: 'read', label: 'Read' },
    { id: 'run', label: 'Run' },
  ];

  it('changes the name and keeps the id', () => {
    expect(renameHabit(habits, 'run', ' Jog ')).toEqual({
      habits: [habits[0], { id: 'run', label: 'Jog' }],
      label: 'Jog',
    });
    expect(renameHabit(habits, 'run', '  ')).toEqual({ habits, label: 'Run' });
  });

  it('says when another device removed the habit meanwhile', () => {
    expect(renameHabit(habits, 'gone', 'Jog')).toBeNull();
    expect(renameHabit([], 'run', '')).toBeNull();
  });
});
