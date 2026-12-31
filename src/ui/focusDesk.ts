import { Notice } from 'obsidian';
import { formatDate, localDay } from '../core/dates';
import {
  afterBreak,
  afterFocus,
  cleanSubject,
  findTask,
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
  type OpenTask,
  type PendingSession,
  type TaskPlace,
  type TickProblem,
} from '../core/focus';
import { elapsedToHours, newId, type FocusResult, type TimerSnapshot } from '../core/timer';
import { NotANumber, type MeridiemUriAction } from '../core/uri';
import type MeridiemPlugin from '../main';
import type { IsoDate } from '../types';
import { offerRetry } from './dom';
import { EndFocusModal } from './endFocus';
import { ringBell } from './sound';
import { FocusTimer } from './timer';

const today = (): IsoDate => localDay(new Date());

/** What a link asks for, which can leave out what the session is for. */
type FocusLink = Extract<MeridiemUriAction, { kind: 'start-focus' | 'log-focus' }>;

const placeOf = ({ section, nth, twins }: TaskPlace): TaskPlace => ({ section, nth, twins });
const NEW_DAY = 'It’s a new day, so that task is in yesterday’s note now.';
const TICK_PROBLEMS: Record<TickProblem, string> = {
  gone: 'That task has changed in today’s note, or there are more like it. Look at the list again.',
  status: 'The Tasks plugin has another status in between, so the task isn’t done yet. Change it in the note.',
};

/**
 * Everything about focus that outlives the room: the countdown, where someone is in the cycle, what
 * they work on, and what is written down when a session ends.
 */
export class FocusDesk {
  readonly timer: FocusTimer;
  private cycle: FocusCycle = newCycle(today());
  private log: FocusLog = { day: today(), lines: [], pending: [] };
  /** One thing at a time is written down, in the order it happened. */
  private queue: Promise<void> = Promise.resolve();
  private isRestoring = false;
  /** Tasks that are being ticked off right now. */
  private readonly ticking = new Set<string>();
  private readonly watchers = new Set<(state: TimerSnapshot) => void>();

  constructor(private readonly plugin: MeridiemPlugin) {
    this.timer = new FocusTimer({
      idle: () => ({ phase: this.state.next, minutes: this.minutes() }),
      save: (session) => plugin.device.set('focus-session', session),
      onTick: (state) => this.tell(state),
      onDue: (result) => result.phase === 'focus' && this.keep(result, 'completed', this.cycle),
      onComplete: (result) => this.finished(result),
    });
  }

  /** Picks up where this device left off. One that ran out meanwhile is logged. */
  restore(): void {
    const { device } = this.plugin;
    this.cycle = readCycle(device.get('focus-room'), today());
    this.log = readFocusLog(device.get('focus-log'), today());
    this.isRestoring = true;
    this.timer.restore(device.get('focus-session'));
    this.isRestoring = false;
    if (this.log.pending.length > 0) void this.flush();
  }

  /** Resolves when what is being written now is written. Whatever can't start yet waits on the device. */
  async settled(): Promise<void> {
    if (this.plugin.app.workspace.layoutReady) await this.queue;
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

  update(change: Partial<FocusLabel & Pick<FocusCycle, 'place'>>): void {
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
    const result = this.timer.stop((ended) => {
      if (ended.seconds >= 60) this.keep(ended, status, label);
    });
    if (!result) return; // It ran out while the question was on screen, and is logged in full.
    if (result.seconds < 60) {
      this.set({ ...label, last: null });
      new Notice('Less than a minute in, so nothing was logged or planted.');
      return;
    }
    this.set({ ...afterFocus(label, status, this.plugin.settings), note: '' });
  }

  /** Today's garden: what the note keeps, then what only this device does, or still has to write. */
  async garden(): Promise<FocusEntry[]> {
    const kept = await this.plugin.notes.focusLines(today());
    const { day, lines, pending } = this.todaysLog();
    const waiting = pending.filter((item) => item.day === day && !item.isPlaced).map(({ entry }) => entry);
    return [...[...kept, ...lines].flatMap((line) => readFocusLine(line) ?? []), ...waiting];
  }

  /** Today's open tasks, and the one that is pinned. A pin on a task that is gone comes off. */
  async tasks(): Promise<{ open: OpenTask[]; pinned: OpenTask | null }> {
    await this.plugin.whenReady(); // Before that no note can be found, and every pin would come off.
    const open = await this.plugin.notes.openTasks(today());
    const { task, place } = this.state;
    const pinned = task ? findTask(open, task, place) : null;
    if (task && !pinned && !this.isFocusing) this.pin(null);
    return { open, pinned };
  }

  pin(task: OpenTask | null): void {
    const { subject } = this.state;
    if (!task) return this.update({ task: '', place: null, subject: '' });
    if (this.isStale(task)) return;
    const { text } = task;
    this.update({ task: text, place: placeOf(task), subject: taskLabel(text).subject || subject });
  }

  async completeTask(task: OpenTask): Promise<void> {
    const key = JSON.stringify(task);
    if (this.ticking.has(key) || this.isStale(task)) return;
    this.ticking.add(key);
    try {
      const problem = await this.plugin.notes.completeTask(task);
      if (problem) new Notice(TICK_PROBLEMS[problem]);
    } catch (error) {
      console.error('Meridiem: could not tick off a task', error);
      new Notice("Meridiem couldn't tick that off. Try again.");
    }
    this.ticking.delete(key);
    this.plugin.refresh();
  }

  /** Whether a task on screen is from before midnight. Today's note can have one with the same words. */
  private isStale({ day }: OpenTask): boolean {
    if (day === today()) return false;
    new Notice(NEW_DAY);
    this.plugin.refresh();
    return true;
  }

  async addTask(text: string, day: IsoDate): Promise<void> {
    await this.plugin.notes.appendTodos(day, [text]);
    this.plugin.refresh();
  }

  /** Turns the lines under Focus on or off. Today's sessions so far move into the note. */
  async keepInNote(on: boolean): Promise<void> {
    await this.plugin.saveSettings({ logFocusHistory: on });
    if (on) await this.flush();
  }

  /**
   * Starts what a `start-focus` link asks for, and says whether it did. Looking for its task takes a
   * moment, in which something else can start or end, or the plugin can be turned off. The link
   * gives way to that.
   */
  async startFrom({ task, subject, minutes }: Extract<FocusLink, { kind: 'start-focus' }>): Promise<boolean> {
    const { generation } = this.timer;
    const found = task ? findTask(await this.plugin.notes.openTasks(today()), task, null) : null;
    if (this.plugin.unloaded || this.isFocusing || generation !== this.timer.generation) return false;
    const text = found?.text ?? task;
    // Saying nothing keeps what is pinned.
    if (task || subject) {
      const place = found && placeOf(found);
      this.update({ task: text, place, subject: subject || taskLabel(text).subject, note: '' });
    }
    this.startFocus(minutes ?? undefined);
    return true;
  }

  /** Logs time that was focused somewhere else and ended just now. */
  logElsewhere({ task, subject, minutes, status }: Extract<FocusLink, { kind: 'log-focus' }>): Promise<void> {
    const label = { task, subject: subject || taskLabel(task).subject, note: '' };
    const { entry, day } = loggedElsewhere(minutes, status, label, this.plugin.settings, Date.now());
    return this.add(newId(), day, entry, minutes * 60);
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
    if (this.plugin.unloaded) return; // Another copy of the plugin can have it by now.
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
    // Nobody was there for something that ended before a restart, however short that was.
    const live = !this.isRestoring && isLive(result, now);
    const before = this.cycle;
    if (live && settings.focusChime) ringBell();
    if (result.phase === 'focus') {
      const label = { ...before, subject: cleanSubject(before.subject), note: '' };
      const after = afterFocus(label, 'completed', settings, now - result.endedAt);
      const isNewDay = before.day !== today();
      // Past midnight the break is still due, but yesterday's task isn't in today's note.
      if (isNewDay && live) this.set({ ...after, day: today(), task: '', place: null, subject: '' });
      else this.set(isNewDay ? newCycle(today()) : after);
    } else {
      this.set(afterBreak(before, result.phase));
      if (live && !settings.autoStartPhases) new Notice('Break over. The next session is ready when you are.');
    }
    if (live && settings.autoStartPhases) this.begin(this.cycle.next);
  }

  private keep(result: FocusResult, status: FocusStatus, label: FocusLabel): void {
    // The subject can still be in its field, the way someone is typing it.
    const entry = toEntry(result, status, { ...label, subject: cleanSubject(label.subject) });
    void this.add(result.id, localDay(new Date(result.endedAt)), entry, result.seconds);
  }

  /** Saves on this device that a session is over, and then writes it down. */
  private add(id: string, day: IsoDate, entry: FocusEntry, seconds: number): Promise<void> {
    const { pending } = this.todaysLog();
    if (!pending.some((item) => item.id === id)) {
      const isAbandoned = entry.status === 'abandoned';
      pending.push({ id, day, entry, hours: isAbandoned ? 0 : elapsedToHours(seconds) });
      this.saveLog();
      if (isAbandoned) new Notice(`Session abandoned after ${entry.minutes} min. It stands withered in the garden.`);
    }
    return this.flush();
  }

  /** Writes down everything that waits, with what is only on this device if the note is to have it. */
  private flush(): Promise<void> {
    const { plugin } = this;
    const run = async (): Promise<void> => {
      // A session that ran out while Obsidian was closed is logged as soon as its note can be found.
      await plugin.whenReady();
      if (plugin.unloaded) return;
      if (plugin.settings.logFocusHistory) this.moveLines();
      for (const item of [...this.log.pending]) await this.write(item);
      plugin.refresh();
      await this.tasks();
    };
    this.queue = this.queue.then(run).catch((error) => console.error('Meridiem: could not log focus', error));
    return this.queue;
  }

  /** Puts today's lines among what waits for the note, where they stay until it has them. */
  private moveLines(): void {
    const { day, lines, pending } = this.todaysLog();
    const moving = lines.flatMap((line) => {
      const entry = readFocusLine(line);
      return entry ? [{ id: newId(), day, entry, hours: 0, isMoving: true }] : [];
    });
    if (moving.length === 0) return;
    this.log = { day, lines: [], pending: [...moving, ...pending] };
    this.saveLog();
  }

  /**
   * Writes a session down: its hours, a line for its subject, and its plant. Each step is noted on
   * this device before and after, so one that was cut off is neither lost nor done twice.
   */
  private async write(item: PendingSession): Promise<void> {
    const { plugin } = this;
    const { day, entry, hours, from, seen } = item;
    const note = (change: Partial<PendingSession>): void => {
      // By now another copy of the plugin can be at it.
      if (plugin.unloaded) throw new Error('Meridiem was turned off');
      Object.assign(item, change);
      this.saveLog();
    };
    const when = day === today() ? 'today' : `on ${formatDate(day, 'dddd, MMMM D')}`;
    let problem: unknown = null;
    if (hours > 0) {
      try {
        const { total, isSure } = await plugin.addFocusHours(item, (held) => note({ from: held }));
        note({ hours: 0, from: undefined });
        const what = entry.status === 'completed' ? 'Focus complete' : 'Focus logged';
        new Notice(
          isSure
            ? `${what}: +${hours} h logged (${total} h ${when}).`
            : `Deep work changed while a session of ${hours} h was being logged. Check that it is in the ${total} h ${when}.`,
        );
      } catch (error) {
        problem = error;
        // Nothing was written now. What an earlier try got done is still to be found out.
        if (!plugin.unloaded) note({ from });
      }
    }
    if (!item.isPlaced && !plugin.unloaded) {
      const { logFocusHistory: focus, sections } = plugin.settings;
      try {
        const to = { study: sections.study && !item.isMoving, focus };
        const isKept = await plugin.notes.logFocus(item, to, (lines) => note({ seen: lines }));
        const log = this.todaysLog();
        if (!isKept && day === log.day) log.lines.push(`- ${focusLine(entry)}`);
        note({ isPlaced: true, seen: undefined });
      } catch (error) {
        problem = error;
        if (!plugin.unloaded) note({ seen });
      }
    }
    if (plugin.unloaded) return;
    if (item.hours === 0 && item.isPlaced) {
      this.log.pending = this.log.pending.filter((other) => other !== item);
      this.saveLog();
    }
    if (!problem) return;
    console.error('Meridiem: could not write a session down', problem);
    offerRetry(
      problem instanceof NotANumber
        ? `Deep work isn’t a number in the note ${when}, so ${hours} h of focus wasn’t added. Correct it there first.`
        : `Meridiem couldn't write all of a session down: ${focusLine(entry)}. It isn’t lost, and will be tried again.`,
      () => void this.flush(),
    );
  }

  private todaysLog(): FocusLog {
    if (this.log.day !== today()) this.log = { ...this.log, day: today(), lines: [] };
    return this.log;
  }

  private saveLog(): void {
    if (!this.plugin.unloaded) this.plugin.device.set('focus-log', this.log);
  }
}
