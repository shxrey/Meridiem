import { Notice } from 'obsidian';
import { formatDate, localDay } from '../core/dates';
import {
  afterBreak,
  afterFocus,
  focusLine,
  isLive,
  loggedElsewhere,
  newCycle,
  phaseMinutes,
  readCycle,
  readFocusLine,
  readFocusLog,
  taskLabel,
  toEntry,
  type FocusCycle,
  type FocusEntry,
  type FocusLabel,
  type FocusLog,
  type FocusStatus,
} from '../core/focus';
import { taskKey, type UncheckedTask } from '../core/rollover';
import { elapsedToHours, type FocusResult, type TimerSnapshot } from '../core/timer';
import type { MeridiemUriAction } from '../core/uri';
import type MeridiemPlugin from '../main';
import type { IsoDate } from '../types';
import { EndFocusModal } from './endFocus';
import { ringBell } from './sound';
import { FocusTimer } from './timer';

const today = (): IsoDate => localDay(new Date());

/** What a link asks for, which can leave out what the session is for. */
type FocusLink = Extract<MeridiemUriAction, { kind: 'start-focus' | 'log-focus' }>;

/**
 * Everything about focus that outlives the room: the countdown, where someone is in the cycle, what
 * they work on, and what is written down when a session ends.
 */
export class FocusDesk {
  readonly timer: FocusTimer;
  private cycle: FocusCycle = newCycle(today());
  private log: FocusLog = { day: today(), lines: [] };
  private readonly watchers = new Set<(state: TimerSnapshot) => void>();

  constructor(private readonly plugin: MeridiemPlugin) {
    this.timer = new FocusTimer({
      idle: () => ({ phase: this.state.next, minutes: this.minutes() }),
      save: (session) => plugin.device.set('focus-session', session),
      onTick: (state) => this.tell(state),
      onComplete: (result) => this.finished(result),
    });
  }

  /** Picks up where this device left off. One that ran out meanwhile is logged. */
  restore(): void {
    const { device } = this.plugin;
    this.cycle = readCycle(device.get('focus-room'), today());
    this.log = readFocusLog(device.get('focus-log'), today());
    this.timer.restore(device.get('focus-session'));
  }

  /** Calls back whenever the countdown or the cycle changes. Returns how to stop that. */
  watch(run: (state: TimerSnapshot) => void): () => void {
    this.watchers.add(run);
    return () => this.watchers.delete(run);
  }

  /** The cycle, which starts over on a new day unless something is still running from the last one. */
  get state(): Readonly<FocusCycle> {
    if (this.cycle.day !== today() && !this.timer.isActive) this.cycle = newCycle(today());
    return this.cycle;
  }

  get isFocusing(): boolean {
    return this.timer.isActive && this.timer.getState().phase === 'focus';
  }

  update(change: Partial<FocusLabel>): void {
    this.set({ ...this.state, ...change });
  }

  /** Focus, whatever the cycle says is next. A break that is running makes way for it. */
  startFocus(minutes?: number): void {
    const { phase } = this.timer.getState();
    if (phase !== 'focus') this.cycle = afterBreak(this.cycle, phase);
    this.begin('focus', minutes);
  }

  /** The big button in the room: whatever comes next, or a pause in it. */
  press(): void {
    if (this.timer.completeIfDue()) return;
    const { status, phase } = this.timer.getState();
    if (status === 'running') this.timer.pause();
    else if (status === 'paused') this.timer.resume();
    else this.begin(phase);
  }

  skipBreak(): void {
    if (this.timer.completeIfDue()) return;
    const { phase } = this.timer.getState();
    if (phase === 'focus') return;
    this.timer.stop();
    this.set(afterBreak(this.cycle, phase));
    if (this.plugin.settings.autoStartPhases) this.begin('focus');
  }

  /** Asks what should happen with a session before it ends early. */
  confirmEnd(): void {
    if (this.timer.completeIfDue() || !this.isFocusing) return;
    this.plugin.openModal(new EndFocusModal(this.plugin.app, this));
  }

  end(status: 'partial' | 'abandoned'): void {
    const label = this.cycle;
    const result = this.timer.stop();
    if (!result) return; // It ran out while the question was on screen, and is logged in full.
    if (result.seconds < 60) {
      this.set({ ...label, last: null });
      new Notice('Less than a minute in, so nothing was logged or planted.');
      return;
    }
    this.set({ ...afterFocus(label, status, this.plugin.settings), note: '' });
    void this.write(result, status, label);
  }

  /** Today's garden: what the note keeps, then what only this device does. */
  async garden(): Promise<FocusEntry[]> {
    const lines = [...(await this.plugin.notes.focusLines(today())), ...this.todaysLog().lines];
    return lines.flatMap((line) => readFocusLine(line) ?? []);
  }

  /** Today's open tasks, and the one that is pinned. A pin on a task that is gone comes off. */
  async tasks(): Promise<{ open: UncheckedTask[]; pinned: UncheckedTask | null }> {
    await this.plugin.whenReady(); // Before that no note can be found, and every pin would come off.
    const open = await this.plugin.notes.openTasks(today());
    const { task } = this.state;
    const pinned = task ? findTask(open, task) : null;
    if (task && !pinned && !this.isFocusing) this.update({ task: '', subject: '' });
    return { open, pinned };
  }

  pin(task: UncheckedTask | null): void {
    const { subject } = this.state;
    if (!task) return this.update({ task: '', subject: '' });
    this.update({ task: task.text, subject: taskLabel(task.text).subject || subject });
  }

  async completeTask(task: UncheckedTask): Promise<void> {
    try {
      const worked = await this.plugin.notes.completeTask(today(), task);
      if (!worked) new Notice('That task isn’t open in today’s note any more.');
    } catch (error) {
      console.error('Meridiem: could not tick off a task', error);
      new Notice("Meridiem couldn't tick that off. Try again.");
    }
    this.plugin.refresh();
  }

  /** Returns whether it was added. */
  async addTask(text: string): Promise<boolean> {
    try {
      await this.plugin.notes.appendTodos(today(), [text]);
      this.plugin.refresh();
      return true;
    } catch (error) {
      console.error('Meridiem: could not add a task', error);
      new Notice("Meridiem couldn't add that task. Try again.");
      return false;
    }
  }

  /** Turns the lines under Focus on or off. Today's sessions so far move into the note. */
  async keepInNote(on: boolean): Promise<void> {
    await this.plugin.saveSettings({ logFocusHistory: on });
    const { lines } = this.todaysLog();
    if (!on || lines.length === 0) return;
    this.saveLog([]); // First, so that asking twice can't write them twice.
    try {
      await this.plugin.notes.appendFocus(today(), lines);
    } catch (error) {
      console.error('Meridiem: could not write the focus history', error);
      this.saveLog([...lines, ...this.todaysLog().lines]);
      new Notice("Meridiem couldn't add today's sessions to the note. They are still in the garden.");
    }
    this.plugin.refresh();
  }

  /** What a `start-focus` link says about the session. Saying nothing keeps what is pinned. */
  async label({ task, subject }: FocusLink): Promise<void> {
    if (!task && !subject) return;
    const open = task ? await this.plugin.notes.openTasks(today()) : [];
    const text = findTask(open, task)?.text ?? task;
    this.update({ task: text, subject: subject || taskLabel(text).subject, note: '' });
  }

  /** Logs time that was focused somewhere else and ended just now. */
  async logElsewhere({ task, subject, minutes, status }: Extract<FocusLink, { kind: 'log-focus' }>): Promise<void> {
    const label = { task, subject: subject || taskLabel(task).subject, note: '' };
    const { entry, day } = loggedElsewhere(minutes, status, label, this.plugin.settings, Date.now());
    await this.record(entry, day, elapsedToHours(minutes * 60));
  }

  destroy(): void {
    this.timer.destroy();
    this.watchers.clear();
  }

  private minutes(): number {
    return phaseMinutes(this.plugin.settings, this.state.next);
  }

  private begin(phase: FocusResult['phase'], minutes = phaseMinutes(this.plugin.settings, phase)): void {
    this.set({ ...this.state, last: null });
    this.timer.start(minutes, phase);
  }

  private set(cycle: FocusCycle): void {
    this.cycle = cycle;
    this.plugin.device.set('focus-room', cycle);
    this.tell(this.timer.getState());
  }

  private tell(state: TimerSnapshot): void {
    for (const run of this.watchers) run(state);
  }

  private finished(result: FocusResult): void {
    const { settings } = this.plugin;
    const now = Date.now();
    const live = isLive(result, now);
    const before = this.cycle;
    if (live && settings.focusChime) ringBell();
    if (result.phase === 'focus') {
      const after = afterFocus({ ...before, note: '' }, 'completed', settings, now - result.endedAt);
      const isNewDay = before.day !== today();
      // Past midnight the break is still due, but yesterday's task isn't in today's note.
      if (isNewDay && live) this.set({ ...after, day: today(), task: '', subject: '' });
      else this.set(isNewDay ? newCycle(today()) : after);
      void this.write(result, 'completed', before);
    } else {
      this.set(afterBreak(before, result.phase));
      if (live && !settings.autoStartPhases) new Notice('Break over. The next session is ready when you are.');
    }
    if (live && settings.autoStartPhases) this.begin(this.cycle.next);
  }

  private async write(result: FocusResult, status: FocusStatus, label: FocusLabel): Promise<void> {
    const day = localDay(new Date(result.endedAt));
    await this.record(toEntry(result, status, label), day, elapsedToHours(result.seconds));
    await this.tasks().catch(() => undefined);
  }

  /** Writes a session down: its hours, a line for its subject, and its plant. */
  private async record(entry: FocusEntry, day: IsoDate, hours: number): Promise<void> {
    const { plugin } = this;
    // A session that ran out while Obsidian was closed is logged as soon as its note can be found.
    await plugin.whenReady();
    const when = day === today() ? 'today' : `on ${formatDate(day, 'dddd, MMMM D')}`;
    if (entry.status === 'abandoned') {
      new Notice(`Session abandoned after ${entry.minutes} min. It stands withered in the garden.`);
    } else {
      try {
        const total = await plugin.addFocusHours(day, hours);
        const what = entry.status === 'completed' ? 'Focus complete' : 'Focus logged';
        new Notice(`${what}: +${hours} h logged (${total} h ${when}).`);
      } catch (error) {
        console.error('Meridiem: could not log focus time', error);
        new Notice(`Meridiem couldn't log ${hours} h of focus. Add it to Deep work by hand.`, 0);
      }
    }
    const { logFocusHistory: focus, sections } = plugin.settings;
    try {
      await plugin.notes.logFocus(day, entry, { study: sections.study, focus });
    } catch (error) {
      console.error('Meridiem: could not write a session down', error);
      new Notice(`Meridiem couldn't add this line to the note: ${focusLine(entry)}`, 0);
    }
    if (!focus && day === today()) this.saveLog([...this.todaysLog().lines, `- ${focusLine(entry)}`]);
    plugin.refresh();
  }

  private todaysLog(): FocusLog {
    if (this.log.day !== today()) this.log = { day: today(), lines: [] };
    return this.log;
  }

  private saveLog(lines: string[]): void {
    this.log = { day: today(), lines };
    this.plugin.device.set('focus-log', this.log);
  }
}

/** The task itself, or one with the same words, which is all that a link can know of it. */
function findTask(open: readonly UncheckedTask[], text: string): UncheckedTask | null {
  const words = (task: string): string => taskLabel(task).label.toLowerCase();
  return (
    open.find((task) => taskKey(task.text) === taskKey(text)) ??
    open.find((task) => words(text) !== '' && words(task.text) === words(text)) ??
    null
  );
}

