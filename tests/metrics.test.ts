import { describe, expect, it } from 'vitest';
import {
  calorieGap,
  formatNumber,
  plainNumber,
  habitStreak,
  stepProgress,
  weightDelta,
} from '../src/core/metrics';

describe('plainNumber', () => {
  it('has no answer for a number too big to be one', () => {
    const digits = '9'.repeat(400);
    for (const text of [digits, `1${',000'.repeat(130)}`, `${digits}.5`]) expect(plainNumber(text)).toBeNull();
    expect(plainNumber('12,34,567.5')).toBe(1_234_567.5);
  });
});

describe('formatNumber', () => {
  it('groups thousands and keeps decimals', () => {
    expect(formatNumber(12431)).toBe('12,431');
    expect(formatNumber(71.4)).toBe('71.4');
    expect(formatNumber(0)).toBe('0');
  });
});

describe('weightDelta', () => {
  it('describes the distance to the goal without floating-point noise', () => {
    expect(weightDelta(71.4, 70)).toEqual({ kind: 'above', amount: 1.4, label: '1.4 above goal' });
    expect(weightDelta(69.7, 70)).toEqual({ kind: 'below', amount: 0.3, label: '0.3 below goal' });
    expect(weightDelta(70, 70)).toEqual({ kind: 'at-goal', amount: 0, label: 'At goal' });
  });

  it('is null without a weight or without a goal', () => {
    expect(weightDelta(null, 70)).toBeNull();
    expect(weightDelta(71, null)).toBeNull();
  });
});

describe('stepProgress', () => {
  it('tracks progress and completion', () => {
    expect(stepProgress(5000, 10000)).toEqual({ percent: 50, fill: 0.5, complete: false });
    expect(stepProgress(10000, 10000)).toEqual({ percent: 100, fill: 1, complete: true });
    expect(stepProgress(12500, 10000)).toEqual({ percent: 125, fill: 1, complete: true });
  });

  it('never rounds an unfinished day up to 100%', () => {
    expect(stepProgress(9999, 10000)).toMatchObject({ percent: 99, complete: false });
  });

  it('keeps a logged zero apart from an unlogged day', () => {
    expect(stepProgress(0, 10000)).toMatchObject({ percent: 0, complete: false });
    expect(stepProgress(null, 10000)).toBeNull();
  });

  it('has no percentage without a usable goal', () => {
    expect(stepProgress(5000, null)).toEqual({ percent: null, fill: 0, complete: false });
    expect(stepProgress(5000, 0)).toEqual({ percent: null, fill: 0, complete: false });
  });
});

describe('calorieGap', () => {
  it('says "On target" only when the numbers match', () => {
    expect(calorieGap(2200, 2200)).toEqual({ kind: 'on-target', amount: 0, label: 'On target' });
    expect(calorieGap(1850, 2200)).toEqual({ kind: 'deficit', amount: 350, label: '350 deficit' });
    expect(calorieGap(3400, 2200)).toEqual({
      kind: 'surplus',
      amount: 1200,
      label: '1,200 surplus',
    });
  });

  it('is null when either side is missing, but not when intake is a real zero', () => {
    expect(calorieGap(null, 2200)).toBeNull();
    expect(calorieGap(2000, null)).toBeNull();
    expect(calorieGap(0, 2200)).toMatchObject({ kind: 'deficit', amount: 2200 });
  });
});

describe('habitStreak', () => {
  const from =
    (days: Record<string, boolean | null>) =>
    (day: string): boolean | null | undefined =>
      days[day];

  it('counts consecutive clean days across a year boundary', () => {
    const log = from({ '2026-12-30': true, '2026-12-31': true, '2027-01-01': true });
    expect(habitStreak('2027-01-01', log)).toEqual({ today: true, days: 3, carried: 0 });
  });

  it('starts over after a reset', () => {
    const log = from({ '2027-01-01': true, '2027-01-02': false, '2027-01-03': true });
    expect(habitStreak('2027-01-03', log).days).toBe(1);
    expect(habitStreak('2027-01-02', log)).toEqual({ today: false, days: 0, carried: 0 });
  });

  it('breaks on an unlogged day and on a missing note alike', () => {
    const blank = from({ '2027-01-01': true, '2027-01-02': null, '2027-01-03': true });
    const missing = from({ '2027-01-01': true, '2027-01-03': true });
    expect(habitStreak('2027-01-03', blank).days).toBe(1);
    expect(habitStreak('2027-01-03', missing).days).toBe(1);
  });

  it('does not claim an unlogged today, but reports the streak up to yesterday', () => {
    const log = from({ '2026-12-31': true, '2027-01-01': true, '2027-01-02': null });
    expect(habitStreak('2027-01-02', log)).toEqual({ today: null, days: 0, carried: 2 });
    expect(habitStreak('2027-01-05', log)).toEqual({ today: null, days: 0, carried: 0 });
  });

  it('always stops, even if every day ever was clean', () => {
    expect(habitStreak('2027-01-01', () => true).days).toBe(3660);
  });
});
