import {
  createTimerState,
  focusedMs,
  pauseSession,
  readSession,
  resetClock,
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
/** A clock that goes back further than this between two looks at it was set back. */
const SET_BACK_MS = 1000;

export interface FocusTimerHost {
  /** What would start next, for the time in which nothing is running. */
  idle: () => { phase: Phase; minutes: number };
  /** Keeps the session on this device, or clears it with `null`, and says whether that worked. */
  save: (session: FocusSession | null) => boolean;
  onTick: (state: TimerSnapshot) => void;
  /**
   * Saves what a session that ran out comes to, and says whether that worked. The session itself is
   * only cleared after that, and until then every tick tries again.
   */
  onDue: (result: FocusResult) => boolean;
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
  /** The last look at the clock, and at the one that only counts up while the device is awake. */
  private seen = { wall: 0, awake: 0 };
  private starts = 0;

  constructor(private readonly host: FocusTimerHost) {}

  /** Picks up a session from before a restart. One that ran out meanwhile completes right away. */
  restore(saved: unknown): void {
    const session = readSession(saved);
    if (session) this.go(session); // It is saved as it is.
  }

  start(minutes = this.host.idle().minutes, phase: Phase = 'focus'): void {
    if (this.isDue) return; // It still has to be saved.
    this.set(startSession(minutes, Date.now(), phase), true);
  }

  /**
   * Says whether it worked. What is saved would go on running, and be logged after a restart, so
   * without saving the pause there is none.
   */
  pause(): boolean {
    if (!this.session?.running || this.completeIfDue()) return true;
    return this.set(pauseSession(this.session, this.now()));
  }

  resume(): void {
    if (this.session && !this.session.running) this.set(resumeSession(this.session, Date.now()), true);
  }

  /**
   * Ends it early and says how far it got, or `null` when it didn't end. `keep` can save that first,
   * and says whether it did. What isn't kept only ends if it `canDrop`, and once it is cleared on
   * this device too, or a restart would bring it back.
   */
  stop(keep?: (result: FocusResult) => boolean, canDrop = !keep): FocusResult | null {
    if (!this.session || this.completeIfDue()) return null;
    const result = sessionResult(this.session, this.now());
    const isKept = keep?.(result) === true;
    return (isKept || canDrop) && this.set(null, isKept) ? result : null;
  }

  getState(): TimerSnapshot {
    const now = this.now();
    if (this.session) return sessionSnapshot(this.session, now);
    const { phase, minutes } = this.host.idle();
    return createTimerState(minutes, phase);
  }

  get isActive(): boolean {
    return this.session !== null;
  }

  /** Another number means that something was started, paused or ended since. */
  get generation(): number {
    return this.starts;
  }

  get startedAt(): number {
    return this.session?.startedAt ?? Date.now();
  }

  /** Stops ticking. The saved session stays, so turning the plugin back on continues it. */
  destroy(): void {
    this.stopTicking();
    this.session = null;
  }

  /**
   * The time. When the clock was set back, the session moves along with it and keeps what it had.
   * A clock that jumps ahead can't be told from a device that slept, which counts.
   */
  private now(): number {
    const wall = Date.now();
    const awake = performance.now();
    const expected = this.seen.wall + awake - this.seen.awake;
    this.seen = { wall, awake };
    if (this.session?.running && expected - wall > SET_BACK_MS) {
      this.session = resetClock(this.session, expected, wall);
      this.host.save(this.session);
    }
    return wall;
  }

  /** Changes nothing when that can't be saved, unless it `isSafe` to go on without. */
  private set(session: FocusSession | null, isSafe = false): boolean {
    if (!this.host.save(session) && !isSafe) return false;
    this.go(session);
    return true;
  }

  private go(session: FocusSession | null): void {
    this.stopTicking();
    this.starts += 1;
    this.seen = { wall: Date.now(), awake: performance.now() };
    this.session = session;
    if (session?.running) {
      this.interval = window.setInterval(() => this.tick(), TICK_INTERVAL_MS);
    }
    this.shown = '';
    this.tick();
  }

  private tick(): void {
    if (!this.completeIfDue()) this.show();
  }

  private show(): void {
    const state = this.getState();
    const shown = `${state.status} ${state.remainingSeconds}`;
    if (shown === this.shown) return;
    this.shown = shown;
    this.host.onTick(state);
  }

  private get isDue(): boolean {
    const now = this.now();
    return this.session?.running === true && focusedMs(this.session, now) >= this.session.durationMs;
  }

  /** Finishes a session whose time ran out since the last tick, and says whether there was one. */
  completeIfDue(): boolean {
    if (!this.isDue) return false;
    const result = sessionResult(this.session!, Date.now());
    if (!this.host.onDue(result)) {
      this.show();
      return true;
    }
    this.stopTicking();
    this.starts += 1;
    this.session = null;
    this.host.save(null);
    this.shown = '';
    this.host.onComplete(result);
    // Unless the next one was started from there.
    if (!this.session) this.tick();
    return true;
  }

  private stopTicking(): void {
    if (this.interval !== null) window.clearInterval(this.interval);
    this.interval = null;
  }
}
