import type { IsoDate } from '../types';

export const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const DAY_MS = 86_400_000;
const pad = (value: number, width = 2): string => String(value).padStart(width, '0');

interface DayParts {
  year: number;
  month: number;
  day: number;
}

function toIso(year: number, month: number, day: number): IsoDate | null {
  const time = new Date(Date.UTC(year, month - 1, day));
  const real =
    time.getUTCFullYear() === year && time.getUTCMonth() === month - 1 && time.getUTCDate() === day;
  return real ? `${pad(year, 4)}-${pad(month)}-${pad(day)}` : null;
}

function parts(date: IsoDate): DayParts {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return { year, month, day };
}

/** Days since 1970-01-01, which was a Thursday. */
export function dayNumber(date: IsoDate): number {
  const { year, month, day } = parts(date);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

function fromDayNumber(days: number): IsoDate {
  return new Date(days * DAY_MS).toISOString().slice(0, 10);
}

/** Finds the first real calendar date inside any text, such as a property value or a file name. */
export function findDate(text: unknown): IsoDate | null {
  if (typeof text !== 'string') return null;
  const match = /(?:^|\D)(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(text);
  return match ? toIso(Number(match[1]), Number(match[2]), Number(match[3])) : null;
}

/** Whether something is a day that the calendar has, and nothing else. */
export const isDate = (value: unknown): value is IsoDate => findDate(value) === value && value !== null;

/** The calendar day on the user's own clock. */
export function localDay(now: Date): IsoDate {
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The time on the user's own clock, as `HH:MM`. */
export function clockTime(now: Date): string {
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return fromDayNumber(dayNumber(date) + days);
}

/** 0 is Monday, 6 is Sunday. */
export function weekdayIndex(date: IsoDate): number {
  return (((dayNumber(date) + 3) % 7) + 7) % 7;
}

export function weekdayName(date: IsoDate): (typeof WEEKDAYS)[number] {
  return WEEKDAYS[weekdayIndex(date)]!;
}

export interface WeekInfo {
  /** ISO week id, such as `2026-W53`. */
  id: string;
  year: number;
  week: number;
  /** Monday to Sunday. */
  days: IsoDate[];
}

export function weekOf(date: IsoDate): WeekInfo {
  const monday = addDays(date, -weekdayIndex(date));
  const { year } = parts(addDays(monday, 3)); // ISO: a week belongs to the year of its Thursday.
  const first = `${pad(year, 4)}-01-04`; // ISO: January 4 is always in week 1.
  const firstMonday = addDays(first, -weekdayIndex(first));
  const week = (dayNumber(monday) - dayNumber(firstMonday)) / 7 + 1;
  const days = WEEKDAYS.map((_, offset) => addDays(monday, offset));
  return { id: `${year}-W${pad(week)}`, year, week, days };
}

const TOKENS = /\[([^\]]*)\]|YYYY|YY|GGGG|MMMM|MMM|MM|M|DD|D|dddd|ddd|WW|W/g;

/** Formats a day with the Moment-style tokens people already use for daily notes. */
export function formatDate(date: IsoDate, pattern: string): string {
  const { year, month, day } = parts(date);
  const monthName = MONTHS[month - 1]!;
  const weekday = weekdayName(date);
  const { year: weekYear, week } = weekOf(date);
  return pattern.replace(TOKENS, (token: string, literal: string | undefined) => {
    if (literal !== undefined) return literal;
    const values: Record<string, string> = {
      YYYY: pad(year, 4),
      YY: pad(year % 100),
      GGGG: pad(weekYear, 4),
      MMMM: monthName,
      MMM: monthName.slice(0, 3),
      MM: pad(month),
      M: String(month),
      DD: pad(day),
      D: String(day),
      dddd: weekday,
      ddd: weekday.slice(0, 3),
      WW: pad(week),
      W: String(week),
    };
    return values[token]!;
  });
}

export function longTitle(date: IsoDate): string {
  return formatDate(date, 'dddd, MMMM D, YYYY');
}

/** Vault path of the note for a day. */
export function dailyNotePath(date: IsoDate, folder: string, pattern: string): string {
  const path = `${folder}/${formatDate(date, pattern)}`
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '')
    .join('/');
  return path.toLowerCase().endsWith('.md') ? path : `${path}.md`;
}

/** Explains why a path pattern can't be used, or returns `null` when it is fine. */
export function patternProblem(pattern: string): string | null {
  const bare = pattern.replace(/\[[^\]]*\]/g, '');
  if (!/YYYY/.test(bare) || !/M/.test(bare) || !/D/.test(bare)) {
    return 'Include a year (YYYY), a month (MM) and a day (DD) so every day gets its own note.';
  }
  if (/[\\:*?"<>|#^]/.test(pattern)) {
    return 'Remove characters that file names can’t contain: \\ : * ? " < > | # ^';
  }
  return null;
}

export interface NavDates {
  previous: IsoDate;
  next: IsoDate;
  week: WeekInfo;
}

export function navDates(date: IsoDate): NavDates {
  return { previous: addDays(date, -1), next: addDays(date, 1), week: weekOf(date) };
}

export interface Throwback {
  date: IsoDate;
  label: string;
}

/**
 * Earlier dates that share this day of the month: one month back, then each previous year.
 * Dates that never existed (February 30, or February 29 in a common year) are skipped.
 */
export function throwbackDates(date: IsoDate, years = 10): Throwback[] {
  const { year, month, day } = parts(date);
  const found: Throwback[] = [];
  const add = (candidate: IsoDate | null, label: string): void => {
    if (candidate) found.push({ date: candidate, label });
  };
  add(month === 1 ? toIso(year - 1, 12, day) : toIso(year, month - 1, day), '1 month ago');
  for (let back = 1; back <= years; back += 1) {
    add(toIso(year - back, month, day), back === 1 ? '1 year ago' : `${back} years ago`);
  }
  return found;
}
