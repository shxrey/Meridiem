export interface TimerSnapshot {
  status: 'idle' | 'running' | 'paused';
  durationSeconds: number;
  remainingSeconds: number;
  elapsedSeconds: number;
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
