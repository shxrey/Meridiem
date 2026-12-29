import { addDays } from './dates';
import type { IsoDate } from '../types';

const round1 = (value: number): number => Math.round(value * 10) / 10;

/** `12431` becomes `12,431`; decimals are kept as typed. */
export function formatNumber(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export interface WeightDelta {
  kind: 'at-goal' | 'above' | 'below';
  amount: number;
  label: string;
}

export function weightDelta(weight: number | null, goal: number | null): WeightDelta | null {
  if (weight === null || goal === null) return null;
  const difference = round1(weight - goal);
  if (difference === 0) return { kind: 'at-goal', amount: 0, label: 'At goal' };
  const kind = difference > 0 ? 'above' : 'below';
  const amount = Math.abs(difference);
  return { kind, amount, label: `${formatNumber(amount)} ${kind} goal` };
}

export interface StepProgress {
  /** Whole percent, rounded down so 99.9% never reads as done. `null` without a goal. */
  percent: number | null;
  /** 0 to 1, for the progress line. */
  fill: number;
  complete: boolean;
}

export function stepProgress(steps: number | null, goal: number | null): StepProgress | null {
  if (steps === null) return null;
  if (goal === null || goal <= 0) return { percent: null, fill: 0, complete: false };
  return {
    percent: Math.floor((steps / goal) * 100),
    fill: Math.min(1, steps / goal),
    complete: steps >= goal,
  };
}

export interface CalorieGap {
  kind: 'on-target' | 'deficit' | 'surplus';
  amount: number;
  label: string;
}

/** The real gap between what was eaten and the target, or `null` when either is missing. */
export function calorieGap(intake: number | null, target: number | null): CalorieGap | null {
  if (intake === null || target === null) return null;
  const difference = Math.round(intake - target);
  if (difference === 0) return { kind: 'on-target', amount: 0, label: 'On target' };
  const kind = difference < 0 ? 'deficit' : 'surplus';
  const amount = Math.abs(difference);
  return { kind, amount, label: `${formatNumber(amount)} ${kind}` };
}

export interface HabitStreak {
  /** What this day's note says. */
  today: boolean | null;
  /** Consecutive clean days ending on this day. An unlogged day counts as a break, so this is 0. */
  days: number;
  /** The streak up to the day before, shown while this day is still unlogged. */
  carried: number;
}

const LONGEST_LOOKBACK = 3660;

/**
 * Counts consecutive clean days across daily files. `true` extends the streak; `false`, a blank
 * value and a missing note all end it.
 */
export function habitStreak(
  date: IsoDate,
  lookup: (day: IsoDate) => boolean | null | undefined,
): HabitStreak {
  const countBack = (from: IsoDate): number => {
    let days = 0;
    while (days < LONGEST_LOOKBACK && lookup(addDays(from, -days)) === true) days += 1;
    return days;
  };
  const today = lookup(date) ?? null;
  if (today === true) return { today, days: countBack(date), carried: 0 };
  return { today, days: 0, carried: today === null ? countBack(addDays(date, -1)) : 0 };
}
