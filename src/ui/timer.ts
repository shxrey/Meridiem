import { createTimerState, elapsedToHours, type TimerSnapshot } from '../core/timer';

const TICK_INTERVAL_MS = 250;
const MIN_LOG_SECONDS = 60;

/**
 * Drift-resistant in-session Pomodoro / Deep Work countdown.
 * Uses `window.setInterval` / `window.clearInterval` and wall-clock `Date.now()`.
 */
export class FocusTimer {
  private intervalId: number | null = null;
  private state: TimerSnapshot;
  private startedAtMs: number | null = null;
  private elapsedBeforeSegmentMs = 0;
  private completed = false;
  private destroyed = false;

  constructor(
    private readonly defaultMinutes: () => number,
    private readonly onTick: (state: TimerSnapshot) => void,
    private readonly onComplete: (addedHours: number, elapsedSeconds: number) => void,
  ) {
    this.state = createTimerState(this.defaultMinutes());
  }

  start(minutes?: number): void {
    if (this.destroyed) return;
    this.clearTimer();
    this.completed = false;
    this.elapsedBeforeSegmentMs = 0;

    const initial = createTimerState(minutes ?? this.defaultMinutes());
    if (initial.durationSeconds <= 0) {
      this.startedAtMs = null;
      this.state = { ...initial, status: 'idle', remainingSeconds: 0, elapsedSeconds: 0 };
      this.onTick(this.getState());
      return;
    }

    this.startedAtMs = Date.now();
    this.state = { ...initial, status: 'running' };
    this.intervalId = window.setInterval(() => this.tick(), TICK_INTERVAL_MS);
    this.onTick(this.getState());
  }

  pause(): void {
    if (this.destroyed || this.state.status !== 'running') return;
    const elapsedMs = this.currentElapsedMs();
    const durationMs = this.state.durationSeconds * 1000;
    if (elapsedMs >= durationMs) {
      this.complete(this.state.durationSeconds);
      return;
    }

    this.clearTimer();
    this.elapsedBeforeSegmentMs = elapsedMs;
    this.startedAtMs = null;
    this.state = this.snapshotFromElapsed('paused', elapsedMs);
    this.onTick(this.getState());
  }

  resume(): void {
    if (this.destroyed || this.state.status !== 'paused') return;
    this.startedAtMs = Date.now();
    this.state = { ...this.state, status: 'running' };
    this.intervalId = window.setInterval(() => this.tick(), TICK_INTERVAL_MS);
    this.onTick(this.getState());
  }

  cancel(): void {
    if (this.destroyed) return;
    this.resetToIdle();
    this.onTick(this.getState());
  }

  finishEarly(): void {
    if (this.destroyed || this.state.status === 'idle') return;
    const elapsedSeconds = Math.min(
      this.state.durationSeconds,
      Math.floor(this.currentElapsedMs() / 1000),
    );
    if (elapsedSeconds >= MIN_LOG_SECONDS) {
      this.complete(elapsedSeconds);
    } else {
      this.resetToIdle();
      this.onTick(this.getState());
    }
  }

  getState(): TimerSnapshot {
    if (this.state.status === 'running') {
      return this.snapshotFromElapsed('running', this.currentElapsedMs());
    }
    return { ...this.state };
  }

  destroy(): void {
    this.destroyed = true;
    this.completed = true;
    this.clearTimer();
    this.startedAtMs = null;
    this.elapsedBeforeSegmentMs = 0;
  }

  private tick(): void {
    if (this.destroyed || this.state.status !== 'running') return;
    const elapsedMs = this.currentElapsedMs();
    const durationMs = this.state.durationSeconds * 1000;
    if (elapsedMs >= durationMs) {
      this.complete(this.state.durationSeconds);
      return;
    }

    const next = this.snapshotFromElapsed('running', elapsedMs);
    if (
      next.remainingSeconds !== this.state.remainingSeconds ||
      next.elapsedSeconds !== this.state.elapsedSeconds
    ) {
      this.state = next;
      this.onTick(this.getState());
    }
  }

  private complete(elapsedSeconds: number): void {
    if (this.completed || this.destroyed) return;
    this.completed = true;
    this.clearTimer();
    this.startedAtMs = null;
    this.elapsedBeforeSegmentMs = 0;
    this.state = createTimerState(this.defaultMinutes());
    this.onTick(this.getState());
    this.onComplete(elapsedToHours(elapsedSeconds), elapsedSeconds);
  }

  private resetToIdle(): void {
    this.clearTimer();
    this.startedAtMs = null;
    this.elapsedBeforeSegmentMs = 0;
    this.completed = false;
    this.state = createTimerState(this.defaultMinutes());
  }

  private currentElapsedMs(): number {
    if (this.state.status !== 'running' || this.startedAtMs === null) {
      return this.elapsedBeforeSegmentMs;
    }
    return this.elapsedBeforeSegmentMs + Math.max(0, Date.now() - this.startedAtMs);
  }

  private snapshotFromElapsed(status: TimerSnapshot['status'], elapsedMs: number): TimerSnapshot {
    const durationSeconds = this.state.durationSeconds;
    const durationMs = durationSeconds * 1000;
    const clampedElapsedMs = Math.min(durationMs, Math.max(0, elapsedMs));
    const elapsedSeconds = Math.min(durationSeconds, Math.floor(clampedElapsedMs / 1000));
    const remainingSeconds =
      clampedElapsedMs >= durationMs
        ? 0
        : Math.max(0, Math.ceil((durationMs - clampedElapsedMs) / 1000));
    return {
      status,
      durationSeconds,
      remainingSeconds,
      elapsedSeconds,
    };
  }

  private clearTimer(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }
}
