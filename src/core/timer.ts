export interface TimerSnapshot {
  status: 'idle' | 'running' | 'paused';
  durationSeconds: number;
  remainingSeconds: number;
  elapsedSeconds: number;
}

/** A focus session, saved on this device so it outlives a restart. Times are clock milliseconds. */
export interface FocusSession {
  durationMs: number;
  /** Time already focused before `since`. */
  elapsedMs: number;
  running: boolean;
  /** When the current run started or, while paused, when the pause began. */
  since: number;
}

export interface FocusResult {
  seconds: number;
  /** The moment the focus really ended, which decides the day it belongs to. */
  endedAt: number;
}

const MIN_MINUTES = 1;
const MAX_MINUTES = 240;
const DEFAULT_MINUTES = 25;
const MAX_DEEP_WORK_HOURS = 24;

const pad2 = (value: number): string => String(value).padStart(2, '0');

export function createTimerState(minutes: number): TimerSnapshot {
  const safe = Number.isFinite(minutes) ? Math.round(minutes) : DEFAULT_MINUTES;
  const clamped = Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, safe));
  const durationSeconds = clamped * 60;
  return {
    status: 'idle',
    durationSeconds,
    remainingSeconds: durationSeconds,
    elapsedSeconds: 0,
  };
}

export function startSession(minutes: number, now: number): FocusSession {
  const durationMs = createTimerState(minutes).durationSeconds * 1000;
  return { durationMs, elapsedMs: 0, running: true, since: now };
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
    seconds: Math.floor(focused / 1000),
    endedAt: session.since + focused - session.elapsedMs,
  };
}

export function sessionSnapshot(session: FocusSession, now: number): TimerSnapshot {
  const focused = focusedMs(session, now);
  return {
    status: session.running ? 'running' : 'paused',
    durationSeconds: session.durationMs / 1000,
    remainingSeconds: Math.ceil((session.durationMs - focused) / 1000),
    elapsedSeconds: Math.floor(focused / 1000),
  };
}

/** Reads a saved session back, or returns `null` for anything that isn't one. */
export function readSession(saved: unknown): FocusSession | null {
  const { durationMs, elapsedMs, running, since } = (saved ?? {}) as Partial<FocusSession>;
  if (![durationMs, elapsedMs, since].every(Number.isFinite)) return null;
  const session = { durationMs, elapsedMs, running: running === true, since } as FocusSession;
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
