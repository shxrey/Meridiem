import { describe, expect, it } from 'vitest';
import { noteContent } from '../src/core/daily';
import {
  readRecurringTasks,
  recurringTasksForDate,
  scheduleLabel,
  seedTasks,
  taskMatchesDate,
} from '../src/core/recurring';

describe('readRecurringTasks', () => {
  it('returns empty list for non-arrays', () => {
    expect(readRecurringTasks(null)).toEqual([]);
    expect(readRecurringTasks({})).toEqual([]);
  });

  it('accepts valid schedules, sorts/dedupes numeric days, and drops bad or duplicate items', () => {
    expect(
      readRecurringTasks([
        null,
        { text: 42, days: 'daily' },
        { text: '   ', days: 'daily' },
        { text: 'Bad schedule', days: 'monthly' },
        { text: 'Empty array', days: [] },
        { text: 'Out of range', days: [-1, 7, 1.5, '0'] },
        { text: 'Daily walk', days: 'daily' },
        { text: 'Daily walk', days: 'weekends' },
        { text: 'Standup', days: 'weekdays' },
        { text: 'Laundry', days: 'weekends' },
        { text: 'Gym', days: [4, 0, 2, 0] },
      ]),
    ).toEqual([
      { text: 'Daily walk', days: 'daily' },
      { text: 'Standup', days: 'weekdays' },
      { text: 'Laundry', days: 'weekends' },
      { text: 'Gym', days: [0, 2, 4] },
    ]);
  });
});

describe('the same task written twice', () => {
  it('counts once, whatever its case or spacing', () => {
    expect(
      readRecurringTasks([
        { text: '  Review \n flashcards ', days: 'daily' },
        { text: 'review flashcards', days: 'weekends' },
        { text: 'Review   Flashcards', days: [1] },
      ]),
    ).toEqual([{ text: 'Review flashcards', days: 'daily' }]);
  });
});

describe('seedTasks', () => {
  const todo = (...rows: string[]) => `## To-Do\n${rows.join('\n')}\n\n## Scratchpad\n- \n`;

  it('adds only what is missing, above the blank rows', () => {
    // The Tasks plugin hides the text of any task that comes after a blank one.
    expect(seedTasks(todo('- [x] Gym', '- [ ] '), ['Gym', 'Read'])).toEqual({
      text: todo('- [x] Gym', '- [ ] Read', '- [ ] '),
      added: 1,
    });
  });

  it('changes nothing the second time, or once the Tasks plugin has dated a ticked task', () => {
    const once = seedTasks(noteContent('2027-01-04'), ['Gym', 'Read']);
    expect(once.added).toBe(2);
    expect(seedTasks(once.text, ['Gym', 'Read'])).toEqual({ text: once.text, added: 0 });
    const ticked = once.text.replace('- [ ] Gym', '- [x] Gym ✅ 2027-01-04');
    expect(seedTasks(ticked, ['Gym', 'Read'])).toEqual({ text: ticked, added: 0 });
  });

  it('counts a Big 3 row as already there', () => {
    const note = noteContent('2027-01-04').replace('**01** ', '**01** Gym');
    expect(seedTasks(note, ['Gym'])).toEqual({ text: note, added: 0 });
  });
});

describe('taskMatchesDate and recurringTasksForDate', () => {
  // 2027-01-04 is Monday (0), 2027-01-08 is Friday (4), 2027-01-09 is Saturday (5).
  const tasks = [
    { text: 'Water plants', days: 'daily' as const },
    { text: 'DSA practice', days: 'weekdays' as const },
    { text: 'Call home', days: 'weekends' as const },
    { text: 'Leg day', days: [0, 4] },
  ];

  it('matches daily, weekdays, weekends, and specific weekday indexes', () => {
    expect(taskMatchesDate(tasks[0]!, '2027-01-04')).toBe(true);
    expect(taskMatchesDate(tasks[1]!, '2027-01-08')).toBe(true);
    expect(taskMatchesDate(tasks[1]!, '2027-01-09')).toBe(false);
    expect(taskMatchesDate(tasks[2]!, '2027-01-08')).toBe(false);
    expect(taskMatchesDate(tasks[2]!, '2027-01-09')).toBe(true);
    expect(taskMatchesDate(tasks[3]!, '2027-01-04')).toBe(true);
    expect(taskMatchesDate(tasks[3]!, '2027-01-05')).toBe(false);
  });

  it('returns the text of the matching tasks', () => {
    expect(recurringTasksForDate(tasks, '2027-01-04')).toEqual([
      'Water plants',
      'DSA practice',
      'Leg day',
    ]);
    expect(recurringTasksForDate(tasks, '2027-01-09')).toEqual(['Water plants', 'Call home']);
  });
});

describe('scheduleLabel', () => {
  it('formats presets and custom day lists', () => {
    expect(scheduleLabel('daily')).toBe('Daily');
    expect(scheduleLabel('weekdays')).toBe('Weekdays');
    expect(scheduleLabel('weekends')).toBe('Weekends');
    expect(scheduleLabel([0, 2, 6])).toBe('Mon, Wed, Sun');
  });
});

describe('seedTasks around code', () => {
  it('adds a task once, even in a note with a fence nobody closed', () => {
    const notes = [
      '## To-Do\n- [ ] \n\n~~~\ncode\n',
      '# Day\n~~~\n## To-Do\n- [ ] \n',
      '## To-Do\n```\ncode\n```js\n- [ ] Gym\n',
      '# Day\n```one line of code```\n\n## To-Do\n- [ ] \n',
    ];
    for (const note of notes) {
      const once = seedTasks(note, ['Gym']);
      expect(once.added).toBe(1);
      expect(seedTasks(once.text, ['Gym'])).toEqual({ text: once.text, added: 0 });
    }
  });
});
