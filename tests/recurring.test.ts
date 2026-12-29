import { describe, expect, it } from 'vitest';
import {
  readRecurringTasks,
  recurringTasksForDate,
  scheduleLabel,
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

describe('taskMatchesDate and recurringTasksForDate', () => {
  // 2027-01-04 is Monday (0), 2027-01-08 is Friday (4), 2027-01-09 is Saturday (5).
  const tasks = [
    { text: 'Water plants', days: 'daily' as const },
    { text: 'DSA practice', days: 'weekdays' as const },
    { text: 'Call home', days: 'weekends' as const },
    { text: 'Leg day', days: [0, 4] },
    { text: '  ', days: 'daily' as const },
    { text: 'Water plants', days: 'daily' as const },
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

  it('returns deduplicated matching task text', () => {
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
