import {
  createTimerState,
  focusedMs,
  pauseSession,
  readSession,
  resumeSession,
  sessionResult,
  sessionSnapshot,
  startSession,
  type FocusResult,
  type FocusSession,
  type Phase,
  type TimerSnapshot,
} from '../core/timer';

const TICK_INTERVAL_MS = 250;

export interface FocusTimerHost {
  /** What would start next, for the time in which nothing is running. */
  idle: () => { phase: Phase; minutes: number };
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

  start(minutes = this.host.idle().minutes, phase: Phase = 'focus'): void {
    this.set(startSession(minutes, Date.now(), phase));
  }

  pause(): void {
    if (!this.session?.running || this.completeIfDue()) return;
    this.set(pauseSession(this.session, Date.now()));
  }

  resume(): void {
    if (this.session && !this.session.running) this.set(resumeSession(this.session, Date.now()));
  }

  /** Ends it early and says how far it got, or `null` when there was nothing left to end. */
  stop(): FocusResult | null {
    if (!this.session || this.completeIfDue()) return null;
    const result = sessionResult(this.session, Date.now());
    this.set(null);
    return result;
  }

  getState(): TimerSnapshot {
    if (this.session) return sessionSnapshot(this.session, Date.now());
    const { phase, minutes } = this.host.idle();
    return createTimerState(minutes, phase);
  }

  get isActive(): boolean {
    return this.session !== null;
  }

  get startedAt(): number {
    return this.session?.startedAt ?? Date.now();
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
    this.stopTicking();
    this.session = null;
    this.host.save(null);
    this.shown = '';
    this.host.onComplete(sessionResult(session, now));
    // Unless the next one was started from there.
    if (!this.session) this.tick();
    return true;
  }

  private stopTicking(): void {
    if (this.interval !== null) window.clearInterval(this.interval);
    this.interval = null;
  }
}
