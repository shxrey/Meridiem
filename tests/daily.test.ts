import { describe, expect, it } from 'vitest';
import {
  isDailyFrontmatter,
  isDecimalField,
  noteContent,
  parseInput,
  readDaily,
} from '../src/core/daily';

describe('noteContent', () => {
  it('writes exactly the documented note', () => {
    expect(noteContent('2027-01-01')).toBe(
      [
        '---',
        'date: 2027-01-01',
        'type: meridiem-daily',
        'cssclasses:',
        '  - meridiem-daily',
        'alias: ""',
        'weight:',
        'steps:',
        'habit:',
        'caloriesIn:',
        'caloriesTarget:',
        'proteinG:',
        'deepWorkHours:',
        'workoutDone:',
        'dayRating:',
        '---',
        '',
        '# Friday, January 1, 2027',
        '',
        '## Big 3',
        '- [ ] **01** ',
        '- [ ] **02** ',
        '- [ ] **03** ',
        '',
        '## To-Do',
        '- [ ] ',
        '',
        '## Scratchpad',
        '- ',
        '',
        '## Check-in',
        '- **Win:** ',
        '- **Tomorrow:** ',
        '',
        '## Pictures',
        '',
      ].join('\n'),
    );
  });

  it('holds no HTML, scripts or highlight hacks', () => {
    expect(noteContent('2027-01-01')).not.toMatch(/<[a-z]|```|==|%%|dataview/i);
  });

  it('records the default calorie target in the note, so later changes keep history true', () => {
    expect(noteContent('2027-01-01', 2200)).toContain('\ncaloriesTarget: 2200\n');
  });
});

describe('readDaily', () => {
  it('reports a new note as entirely unlogged', () => {
    const blank = {
      alias: '',
      weight: null,
      steps: null,
      habit: null,
      habits: {},
      mood: null,
      caloriesIn: null,
      caloriesTarget: null,
      proteinG: null,
      carbsG: null,
      fatG: null,
      waterL: null,
      sleepHours: null,
      deepWorkHours: null,
      workoutDone: null,
      dayRating: null,
    };
    expect(readDaily({ date: '2027-01-01', alias: '' })).toEqual({ date: '2027-01-01', ...blank });
    expect(readDaily(null)).toEqual({ date: null, ...blank });
    expect(readDaily(undefined)).toEqual({ date: null, ...blank });
  });

  it('keeps real zeros and false apart from blanks', () => {
    const daily = readDaily({ steps: 0, habit: false, deepWorkHours: 0, workoutDone: false });
    expect(daily).toMatchObject({ steps: 0, habit: false, deepWorkHours: 0, workoutDone: false });
  });

  it('accepts numbers saved as text and refuses nonsense', () => {
    expect(readDaily({ weight: '71.4', steps: 'lots', alias: 7 })).toMatchObject({
      weight: 71.4,
      steps: null,
      alias: '',
    });
    expect(readDaily({ weight: ' ', steps: Infinity })).toMatchObject({ weight: null, steps: null });
  });

  it('only accepts ratings from 1 to 10', () => {
    expect(readDaily({ dayRating: 7 }).dayRating).toBe(7);
    expect(readDaily({ dayRating: 0 }).dayRating).toBeNull();
    expect(readDaily({ dayRating: 11 }).dayRating).toBeNull();
  });

  it('reads waterL and sleepHours faithfully', () => {
    expect(readDaily({ waterL: 4.5, sleepHours: '7.25' })).toMatchObject({
      waterL: 4.5,
      sleepHours: 7.25,
    });
    expect(readDaily({ waterL: 0, sleepHours: 'bad' })).toMatchObject({
      waterL: 0,
      sleepHours: null,
    });
  });

  it('reads habits map and mood faithfully', () => {
    expect(readDaily({ habits: { read: true, bad: 'x' }, mood: 'locked-in' })).toMatchObject({
      habits: { read: true },
      mood: 'locked-in',
    });
    expect(readDaily({ habits: 'invalid', mood: 'hyper' })).toMatchObject({
      habits: {},
      mood: null,
    });
  });
});

describe('isDailyFrontmatter', () => {
  it('accepts the type or the css class', () => {
    expect(isDailyFrontmatter({ type: 'meridiem-daily' })).toBe(true);
    expect(isDailyFrontmatter({ cssclasses: ['wide', 'meridiem-daily'] })).toBe(true);
    expect(isDailyFrontmatter({ cssclasses: 'meridiem-daily' })).toBe(true);
    expect(isDailyFrontmatter({ type: 'note' })).toBe(false);
    expect(isDailyFrontmatter(undefined)).toBe(false);
  });
});

describe('isDecimalField', () => {
  it('asks for a keypad with a decimal key wherever halves make sense', () => {
    for (const field of ['weight', 'waterL', 'sleepHours', 'deepWorkHours'] as const) {
      expect(isDecimalField(field)).toBe(true);
    }
    expect(isDecimalField('steps')).toBe(false);
  });
});

describe('parseInput', () => {
  const value = (text: string, field: Parameters<typeof parseInput>[1]): unknown => {
    const parsed = parseInput(text, field);
    return parsed.valid ? parsed.value : 'invalid';
  };

  it('reads numbers as they are typed', () => {
    expect(['7', '72', '72.', '72.5'].map((text) => value(text, 'weight'))).toEqual([
      7, 72, 72, 72.5,
    ]);
    expect(value('.5', 'deepWorkHours')).toBe(0.5);
    expect(value('0', 'steps')).toBe(0);
  });

  it('clears the field when blank', () => {
    expect(value('', 'steps')).toBeNull();
    expect(value('  ', 'steps')).toBeNull();
  });

  it('understands grouping and decimal commas', () => {
    expect(value('12,431', 'steps')).toBe(12431);
    expect(value('12 431', 'steps')).toBe(12431);
    expect(value('71,4', 'weight')).toBe(71.4);
    expect(value('1,234', 'weight')).toBe(1234);
  });

  it('rejects text, signs, stray points and impossible sizes', () => {
    expect(value('abc', 'weight')).toBe('invalid');
    expect(value('-5', 'weight')).toBe('invalid');
    expect(value('.', 'weight')).toBe('invalid');
    expect(value('1e9', 'steps')).toBe('invalid');
    expect(value('12.5', 'steps')).toBe('invalid');
    expect(value('25', 'deepWorkHours')).toBe('invalid');
    expect(value('4.5', 'waterL')).toBe(4.5);
    expect(value('4,5', 'waterL')).toBe(4.5);
    expect(value('25.1', 'waterL')).toBe('invalid');
    expect(value('7.5', 'sleepHours')).toBe(7.5);
    expect(value('24.1', 'sleepHours')).toBe('invalid');
  });
});
