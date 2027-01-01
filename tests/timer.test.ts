import { describe, expect, it } from 'vitest';
import {
  addDeepWork,
  createTimerState,
  elapsedToHours,
  focusedMs,
  formatCountdown,
  pauseSession,
  readSession,
  resetClock,
  resumeSession,
  sessionResult,
  sessionSnapshot,
  startSession,
} from '../src/core/timer';

describe('createTimerState', () => {
  it('creates an idle snapshot clamped to 1..240 minutes', () => {
    expect(createTimerState(25)).toEqual({
      phase: 'focus',
      status: 'idle',
      durationSeconds: 1500,
      remainingSeconds: 1500,
      elapsedSeconds: 0,
    });
    expect(createTimerState(0).durationSeconds).toBe(60);
    expect(createTimerState(500).durationSeconds).toBe(14_400);
    expect(createTimerState(Number.NaN).durationSeconds).toBe(1500);
    expect(createTimerState(5, 'short')).toMatchObject({ phase: 'short', durationSeconds: 300 });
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
    // The price of steps: never more than a minute and a half for one session past the first minutes.
    for (let minutes = 3; minutes <= 240; minutes += 1) {
      expect(Math.abs(elapsedToHours(minutes * 60) * 60 - minutes)).toBeLessThanOrEqual(1.5 + 1e-9);
    }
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

describe('focus sessions', () => {
  const MIN = 60_000;
  const T0 = 1_800_000_000_000;

  it('measures against the clock, across pauses, and never past the end', () => {
    const started = startSession(50, T0);
    expect(sessionSnapshot(started, T0 + 1)).toMatchObject({ status: 'running', remainingSeconds: 3000 });
    const paused = pauseSession(started, T0 + 10 * MIN);
    expect(focusedMs(paused, T0 + 500 * MIN)).toBe(10 * MIN);
    expect(sessionSnapshot(paused, T0 + 500 * MIN)).toEqual({
      phase: 'focus',
      status: 'paused',
      durationSeconds: 3000,
      remainingSeconds: 2400,
      elapsedSeconds: 600,
    });
    const resumed = resumeSession(paused, T0 + 60 * MIN);
    expect(focusedMs(resumed, T0 + 65 * MIN)).toBe(15 * MIN);
    expect(focusedMs(resumed, T0 + 900 * MIN)).toBe(50 * MIN);
    expect(focusedMs(resumed, T0)).toBe(10 * MIN); // The clock was set back.
  });

  it('knows when the focus really ended, however late it is noticed', () => {
    const started = startSession(50, T0);
    const nextMorning = T0 + 600 * MIN;
    const always = { id: started.id, phase: 'focus', plannedSeconds: 3000, startedAt: T0 };
    expect(sessionResult(started, nextMorning)).toEqual({ ...always, seconds: 3000, endedAt: T0 + 50 * MIN });
    const paused = pauseSession(started, T0 + 20 * MIN);
    expect(sessionResult(paused, nextMorning)).toEqual({ ...always, seconds: 1200, endedAt: T0 + 20 * MIN });
    const resumed = resumeSession(paused, T0 + 60 * MIN);
    expect(sessionResult(resumed, nextMorning)).toEqual({ ...always, seconds: 3000, endedAt: T0 + 90 * MIN });
    expect(sessionResult(resumed, T0 + 61 * MIN)).toEqual({ ...always, seconds: 1260, endedAt: T0 + 61 * MIN });
  });

  it('keeps its time when the clock is set back', () => {
    const session = resumeSession(pauseSession(startSession(50, T0), T0 + 5 * MIN), T0 + 6 * MIN);
    const moved = resetClock(session, T0 + 26 * MIN, T0 - 60 * MIN);
    expect(focusedMs(moved, T0 - 60 * MIN)).toBe(25 * MIN);
    expect(sessionResult(moved, T0)).toMatchObject({ id: session.id, seconds: 3000, endedAt: T0 - 35 * MIN });
    expect(startSession(50, T0).id).not.toBe(session.id);
  });

  it('reads back what was saved and rejects anything else', () => {
    const session = pauseSession(startSession(25, T0), T0 + MIN);
    expect(readSession(JSON.parse(JSON.stringify(session)))).toEqual(session);
    expect(readSession({ ...session, running: 'yes' })?.running).toBe(false);
    const rest = startSession(10, T0, 'long');
    expect(readSession(rest)).toEqual(rest);
    expect(readSession({ ...rest, phase: 'short' })?.phase).toBe('short');
    // From before there were breaks.
    const { phase: _phase, startedAt: _startedAt, id: _id, ...old } = session;
    expect(readSession(old)).toEqual({ ...old, id: String(T0), phase: 'focus', startedAt: T0 });
    for (const damaged of [
      null,
      'text',
      {},
      { ...session, since: '1' },
      { ...session, durationMs: 0 },
      { ...session, durationMs: 300 * MIN },
      { ...session, elapsedMs: -1 },
    ]) {
      expect(readSession(damaged)).toBeNull();
    }
  });
});
