import { describe, expect, it } from 'vitest';
import {
  addDays,
  clockTime,
  dailyNotePath,
  dayNumber,
  findDate,
  formatDate,
  localDay,
  longTitle,
  navDates,
  patternProblem,
  throwbackDates,
  weekOf,
  weekdayIndex,
  weekdayName,
} from '../src/core/dates';

const PATTERN = 'YYYY/MM-MMMM/YYYY-MM-DD-dddd';

describe('clockTime', () => {
  it('gives the local time with two digits on each side', () => {
    expect(clockTime(new Date(2026, 11, 29, 8, 5, 59))).toBe('08:05');
    expect(clockTime(new Date(2026, 11, 29, 0, 0))).toBe('00:00');
    expect(clockTime(new Date(2026, 11, 29, 23, 59))).toBe('23:59');
  });
});

describe('findDate', () => {
  it('reads a date from a property or a file name', () => {
    expect(findDate('2027-01-01')).toBe('2027-01-01');
    expect(findDate('Daily/2027/2027-01-01-Friday.md')).toBe('2027-01-01');
  });

  it('rejects impossible dates, longer numbers and other types', () => {
    expect(findDate('2027-02-30')).toBeNull();
    expect(findDate('2027-13-01')).toBeNull();
    expect(findDate('12027-01-011')).toBeNull();
    expect(findDate('no date')).toBeNull();
    expect(findDate(20270101)).toBeNull();
    expect(findDate(undefined)).toBeNull();
  });
});

describe('day math', () => {
  it('uses the local calendar day', () => {
    expect(localDay(new Date(2027, 0, 1, 0, 5))).toBe('2027-01-01');
    expect(localDay(new Date(2026, 11, 31, 23, 55))).toBe('2026-12-31');
  });

  it('crosses months, years and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('never skips or repeats a day across a whole year, daylight saving included', () => {
    let day = '2027-01-01';
    for (let i = 0; i < 365; i += 1) {
      expect(dayNumber(addDays(day, 1)) - dayNumber(day)).toBe(1);
      day = addDays(day, 1);
    }
    expect(day).toBe('2028-01-01');
  });

  it('knows weekdays, before and after 1970', () => {
    expect(weekdayName('2027-01-01')).toBe('Friday');
    expect(weekdayName('2026-12-29')).toBe('Tuesday');
    expect(weekdayIndex('2027-01-04')).toBe(0);
    expect(weekdayName('1969-07-20')).toBe('Sunday');
  });
});

describe('weekOf', () => {
  it('uses ISO weeks, where early January can belong to the year before', () => {
    const week = weekOf('2027-01-01');
    expect(week.id).toBe('2026-W53');
    expect(week.days).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
    expect(weekOf('2027-01-04').id).toBe('2027-W01');
    expect(weekOf('2024-12-30').id).toBe('2025-W01');
  });
});

describe('formatDate', () => {
  it('formats the default path pattern and the note title', () => {
    expect(formatDate('2027-01-01', PATTERN)).toBe('2027/01-January/2027-01-01-Friday');
    expect(longTitle('2027-01-01')).toBe('Friday, January 1, 2027');
  });

  it('supports every token and [literal] text', () => {
    expect(formatDate('2027-01-01', 'YY MMM M D ddd GGGG-[W]WW W [Day]')).toBe(
      '27 Jan 1 1 Fri 2026-W53 53 Day',
    );
  });
});

describe('dailyNotePath', () => {
  it('joins folder and pattern into one clean path', () => {
    expect(dailyNotePath('2027-01-01', 'Daily', PATTERN)).toBe(
      'Daily/2027/01-January/2027-01-01-Friday.md',
    );
    expect(dailyNotePath('2027-01-01', '/ Journal //Days/ ', 'YYYY-MM-DD')).toBe(
      'Journal/Days/2027-01-01.md',
    );
  });

  it('allows the vault root and an explicit extension', () => {
    expect(dailyNotePath('2027-01-01', '', 'YYYY-MM-DD')).toBe('2027-01-01.md');
    expect(dailyNotePath('2027-01-01', '', 'YYYY-MM-DD.[md]')).toBe('2027-01-01.md');
  });
});

describe('patternProblem', () => {
  it('accepts patterns that give every day its own file', () => {
    expect(patternProblem(PATTERN)).toBeNull();
    expect(patternProblem('YYYY-M-D')).toBeNull();
  });

  it('explains missing parts, even when they only appear as literal text', () => {
    expect(patternProblem('MM-DD')).toContain('year');
    expect(patternProblem('YYYY-DD')).toContain('month');
    expect(patternProblem('YYYY-MM')).toContain('day');
    expect(patternProblem('YYYY-MM-[DD]')).toContain('day');
  });

  it('refuses characters that file names cannot hold', () => {
    expect(patternProblem('YYYY:MM:DD')).toContain('file names');
  });
});

describe('navDates', () => {
  it('links the day before, the day after and the week', () => {
    const nav = navDates('2027-01-01');
    expect(nav.previous).toBe('2026-12-31');
    expect(nav.next).toBe('2027-01-02');
    expect(nav.week.id).toBe('2026-W53');
  });
});

describe('throwbackDates', () => {
  it('looks back one month, then year by year', () => {
    expect(throwbackDates('2027-01-15', 2)).toEqual([
      { date: '2026-12-15', label: '1 month ago' },
      { date: '2026-01-15', label: '1 year ago' },
      { date: '2025-01-15', label: '2 years ago' },
    ]);
    expect(throwbackDates('2027-06-15')).toHaveLength(11);
  });

  it('skips dates that never existed instead of moving them', () => {
    expect(throwbackDates('2027-03-31', 1)).toEqual([{ date: '2026-03-31', label: '1 year ago' }]);
    expect(throwbackDates('2028-02-29', 4).map((item) => item.date)).toEqual([
      '2028-01-29',
      '2024-02-29',
    ]);
  });
});
