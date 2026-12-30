import {
  createTimerState,
  elapsedToHours,
  focusedMs,
  pauseSession,
  readSession,
  resumeSession,
  sessionResult,
  sessionSnapshot,
  startSession,
  type FocusResult,
  type FocusSession,
  type TimerSnapshot,
} from '../core/timer';

const TICK_INTERVAL_MS = 250;

export interface FocusTimerHost {
  defaultMinutes: () => number;
  /** Keeps the session on this device, or clears it with `null`. */
  save: (session: FocusSession | null) => void;
  onTick: (state: TimerSnapshot) => void;
  onComplete: (result: FocusResult) => void;
}

/**
 * A countdown measured against the clock rather than counted in ticks, so a sleeping phone, a
 * background tab or a restart can't make it drift.
 */
export class FocusTimer {
  private session: FocusSession | null = null;
  private interval: number | null = null;
  private shown = '';

  constructor(private readonly host: FocusTimerHost) {}

  /** Picks up a session from before a restart. One that ran out meanwhile completes right away. */
  restore(saved: unknown): void {
    const session = readSession(saved);
    if (session) this.set(session);
  }

  start(minutes = this.host.defaultMinutes()): void {
    this.set(startSession(minutes, Date.now()));
  }

  pause(): void {
    if (!this.session?.running || this.completeIfDue()) return;
    this.set(pauseSession(this.session, Date.now()));
  }

  resume(): void {
    if (this.session && !this.session.running) this.set(resumeSession(this.session, Date.now()));
  }

  cancel(): void {
    this.set(null);
  }

  /** Logs the time so far. Returns `false` when there isn't a full minute to log. */
  finishEarly(): boolean {
    if (!this.session) return true;
    const result = sessionResult(this.session, Date.now());
    this.set(null);
    if (elapsedToHours(result.seconds) === 0) return false;
    this.host.onComplete(result);
    return true;
  }

  getState(): TimerSnapshot {
    return this.session
      ? sessionSnapshot(this.session, Date.now())
      : createTimerState(this.host.defaultMinutes());
  }

  /** Stops ticking. The saved session stays, so turning the plugin back on continues it. */
  destroy(): void {
    this.stopTicking();
    this.session = null;
  }

  private set(session: FocusSession | null): void {
    this.stopTicking();
    this.session = session;
    this.host.save(session);
    if (session?.running) {
      this.interval = window.setInterval(() => this.tick(), TICK_INTERVAL_MS);
    }
    this.shown = '';
    this.tick();
  }

  private tick(): void {
    if (this.completeIfDue()) return;
    const state = this.getState();
    const shown = `${state.status} ${state.remainingSeconds}`;
    if (shown === this.shown) return;
    this.shown = shown;
    this.host.onTick(state);
  }

  /** Finishes a session whose time ran out since the last tick, and says whether there was one. */
  completeIfDue(): boolean {
    const { session } = this;
    const now = Date.now();
    if (!session?.running || focusedMs(session, now) < session.durationMs) return false;
    this.set(null);
    this.host.onComplete(sessionResult(session, now));
    return true;
  }

  private stopTicking(): void {
    if (this.interval !== null) window.clearInterval(this.interval);
    this.interval = null;
  }
}
