import { describe, expect, it } from 'vitest';
import {
  addDeepWork,
  createTimerState,
  elapsedToHours,
  formatCountdown,
} from '../src/core/timer';

describe('createTimerState', () => {
  it('creates an idle snapshot clamped to 1..240 minutes', () => {
    expect(createTimerState(25)).toEqual({
      status: 'idle',
      durationSeconds: 1500,
      remainingSeconds: 1500,
      elapsedSeconds: 0,
    });
    expect(createTimerState(0).durationSeconds).toBe(60);
    expect(createTimerState(500).durationSeconds).toBe(14_400);
    expect(createTimerState(Number.NaN).durationSeconds).toBe(1500);
  });
});

describe('formatCountdown', () => {
  it('formats MM:SS, H:MM:SS, and clamps negative values to 00:00', () => {
    expect(formatCountdown(-5)).toBe('00:00');
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(65.9)).toBe('01:05');
    expect(formatCountdown(3599)).toBe('59:59');
    expect(formatCountdown(3600)).toBe('1:00:00');
    expect(formatCountdown(7325)).toBe('2:02:05');
  });
});

describe('elapsedToHours', () => {
  it('returns 0 below 60 seconds and rounds to nearest 0.05h with a 0.05h floor', () => {
    expect(elapsedToHours(0)).toBe(0);
    expect(elapsedToHours(59)).toBe(0);
    expect(elapsedToHours(60)).toBe(0.05);
    expect(elapsedToHours(1500)).toBe(0.4);
    expect(elapsedToHours(3000)).toBe(0.85);
    expect(elapsedToHours(3600)).toBe(1);
  });
});

describe('addDeepWork', () => {
  it('adds onto current or null hours, clamps to 0..24, and rounds to 2 decimals', () => {
    expect(addDeepWork(null, 0.4)).toBe(0.4);
    expect(addDeepWork(1.25, 0.85)).toBe(2.1);
    expect(addDeepWork(23.5, 2)).toBe(24);
    expect(addDeepWork(0.5, -2)).toBe(0);
  });
});
