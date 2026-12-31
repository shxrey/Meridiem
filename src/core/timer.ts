/** What a countdown is for: work, or the short or long rest after it. */
export type Phase = 'focus' | 'short' | 'long';

export interface TimerSnapshot {
  phase: Phase;
  status: 'idle' | 'running' | 'paused';
  durationSeconds: number;
  remainingSeconds: number;
  elapsedSeconds: number;
}

/** A focus session or a break, saved on this device so it outlives a restart. Times are clock milliseconds. */
export interface FocusSession {
  phase: Phase;
  startedAt: number;
  durationMs: number;
  /** Time already focused before `since`. */
  elapsedMs: number;
  running: boolean;
  /** When the current run started or, while paused, when the pause began. */
  since: number;
}

export interface FocusResult {
  phase: Phase;
  seconds: number;
  plannedSeconds: number;
  startedAt: number;
  /** The moment the focus really ended, which decides the day it belongs to. */
  endedAt: number;
}

export const MIN_MINUTES = 1;
export const MAX_MINUTES = 240;
const DEFAULT_MINUTES = 25;
const MAX_DEEP_WORK_HOURS = 24;

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** Whole minutes a countdown can have. */
export function readMinutes(minutes: unknown, fallback = DEFAULT_MINUTES): number {
  const safe = typeof minutes === 'number' && Number.isFinite(minutes) ? Math.round(minutes) : fallback;
  return Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, safe));
}

export function createTimerState(minutes: number, phase: Phase = 'focus'): TimerSnapshot {
  const durationSeconds = readMinutes(minutes) * 60;
  return {
    phase,
    status: 'idle',
    durationSeconds,
    remainingSeconds: durationSeconds,
    elapsedSeconds: 0,
  };
}

export function startSession(minutes: number, now: number, phase: Phase = 'focus'): FocusSession {
  const durationMs = readMinutes(minutes) * 60_000;
  return { phase, startedAt: now, durationMs, elapsedMs: 0, running: true, since: now };
}

/** Time focused so far. The clock may have been set back, and nobody focuses past the end. */
export function focusedMs(session: FocusSession, now: number): number {
  const run = session.running ? Math.max(0, now - session.since) : 0;
  return Math.min(session.durationMs, session.elapsedMs + run);
}

export function pauseSession(session: FocusSession, now: number): FocusSession {
  return { ...session, elapsedMs: focusedMs(session, now), running: false, since: now };
}

export function resumeSession(session: FocusSession, now: number): FocusSession {
  return { ...session, running: true, since: now };
}

export function sessionResult(session: FocusSession, now: number): FocusResult {
  const focused = focusedMs(session, now);
  return {
    phase: session.phase,
    seconds: Math.floor(focused / 1000),
    plannedSeconds: session.durationMs / 1000,
    startedAt: session.startedAt,
    endedAt: session.since + focused - session.elapsedMs,
  };
}

export function sessionSnapshot(session: FocusSession, now: number): TimerSnapshot {
  const focused = focusedMs(session, now);
  return {
    phase: session.phase,
    status: session.running ? 'running' : 'paused',
    durationSeconds: session.durationMs / 1000,
    remainingSeconds: Math.ceil((session.durationMs - focused) / 1000),
    elapsedSeconds: Math.floor(focused / 1000),
  };
}

/** Reads a saved session back, or returns `null` for anything that isn't one. */
export function readSession(saved: unknown): FocusSession | null {
  const { durationMs, elapsedMs, running, since, ...rest } = (saved ?? {}) as Partial<FocusSession>;
  if (![durationMs, elapsedMs, since].every(Number.isFinite)) return null;
  // Before 0.4 there were no breaks, and nobody asked when a session began.
  const phase = rest.phase === 'short' || rest.phase === 'long' ? rest.phase : 'focus';
  const startedAt = Number.isFinite(rest.startedAt) ? rest.startedAt : since! - elapsedMs!;
  const session = { phase, startedAt, durationMs, elapsedMs, running: running === true, since } as FocusSession;
  const inRange = session.durationMs > 0 && session.durationMs <= MAX_MINUTES * 60_000;
  return inRange && session.elapsedMs >= 0 ? session : null;
}

export function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return hours > 0 ? `${hours}:${pad2(mins)}:${pad2(secs)}` : `${pad2(mins)}:${pad2(secs)}`;
}

export function elapsedToHours(elapsedSeconds: number): number {
  if (elapsedSeconds < 60) return 0;
  return Math.max(0.05, Math.round((elapsedSeconds / 3600) * 20) / 20);
}

export function addDeepWork(current: number | null, addHours: number): number {
  const clamped = Math.min(MAX_DEEP_WORK_HOURS, Math.max(0, (current ?? 0) + addHours));
  return Math.round(clamped * 100) / 100;
}
