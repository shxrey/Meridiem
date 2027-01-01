import { Notice } from 'obsidian';
import { formatDate, localDay } from '../core/dates';
import {
  afterBreak,
  afterFocus,
  cleanSubject,
  findByWords,
  findPinned,
  focusLine,
  isBegun,
  isLive,
  isNotePath,
  loggedElsewhere,
  newCycle,
  phaseMinutes,
  readCycle,
  readFocusLine,
  readFocusLog,
  taskLabel,
  toEntry,
  Unsure,
  whichIsThere,
  type FocusCycle,
  type FocusEntry,
  type FocusLabel,
  type FocusLog,
  type FocusStatus,
  type LineParts,
  type OpenTask,
  type PendingSession,
  type TaskPlace,
  type TickProblem,
} from '../core/focus';
import {
  elapsedToHours,
  newId,
  readSession,
  sessionResult,
  type FocusResult,
  type FocusSession,
  type TimerSnapshot,
} from '../core/timer';
import { NotANumber, type MeridiemUriAction } from '../core/uri';
import type MeridiemPlugin from '../main';
import type { IsoDate } from '../types';
import { NoteGone } from '../vault/notes';
import { offer, offerRetry } from './dom';
import { EndFocusModal } from './endFocus';
import { ringBell } from './sound';
import { FocusTimer } from './timer';

const today = (): IsoDate => localDay(new Date());

/** What a link asks for, which can leave out what the session is for. */
type FocusLink = Extract<MeridiemUriAction, { kind: 'start-focus' | 'log-focus' }>;

const placeOf = ({ day, section, nth, twins }: TaskPlace): TaskPlace => ({ day, section, nth, twins });
const NEW_DAY = 'It’s a new day, so that task is in yesterday’s note now.';
const CANT_SAVE = 'This device can’t save anything';
const STAYS = 'Meridiem can’t save on this device, so the timer stays as it was. Free up some space, then try again.';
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
  /** Everything that still has something to write, for when Obsidian closes. */
  private readonly busy = new Set<Promise<void>>();
  /** Whether it was said that this device can't save anything. */
  private isFull = false;
  /** What was already asked about sessions that may be in the note, and where. */
  private readonly asked = new Map<string, Notice>();
  /** Tasks that are being ticked off right now. */
  private readonly ticking = new Set<string>();
  private readonly watchers = new Set<(state: TimerSnapshot) => void>();

  constructor(private readonly plugin: MeridiemPlugin) {
    this.timer = new FocusTimer({
      idle: () => ({ phase: this.state.next, minutes: this.minutes() }),
      save: (session) => this.saveSession(session),
      onTick: (state) => this.tell(state),
      onDue: (result) => result.phase !== 'focus' || this.keep(result, 'completed', this.cycle),
      onComplete: (result) => this.finished(result),
    });
  }

  /** Picks up where this device left off. One that ran out meanwhile is logged. */
  restore(): void {
    const { device, settings, isRead } = this.plugin;
    this.cycle = readCycle(device.get('focus-room'), today());
    // Sessions that were on their way into the note when Obsidian closed still go to their own day.
    this.log = readFocusLog(device.get('focus-log'), today(), this.isInNote || !isRead ? null : today());
    if (this.isInNote && isRead) this.moveLines();
    const session = readSession(device.get('focus-session'));
    const ended = session && this.log.pending.find(({ id }) => id === session.id);
    if (ended) {
      // It was over, and only the countdown wasn't cleared any more.
      this.store('focus-session', null);
      const { cycle } = this;
      const late = Date.now() - sessionResult(session, Date.now()).endedAt;
      if (cycle.day !== today()) this.set(newCycle(today()));
      else if (cycle.last === null) this.set({ ...afterFocus(cycle, ended.entry.status, settings, late), note: '' });
    } else {
      this.isRestoring = true;
      this.timer.restore(session);
      this.isRestoring = false;
    }
    if (this.log.pending.length > 0 || !isRead) void this.flush();
  }

  /** Resolves when nothing is left to write. Whatever can't start yet waits on the device. */
  async settled(): Promise<void> {
    if (!this.plugin.app.workspace.layoutReady) return;
    while (this.busy.size > 0) await Promise.allSettled([...this.busy]);
  }

  private track(work: Promise<void>): Promise<void> {
    this.busy.add(work);
    const done = (): void => void this.busy.delete(work);
    work.then(done, done);
    return work;
  }

  /** Keeps something on this device, and says whether that worked. */
  private store(...[key, value]: Parameters<MeridiemPlugin['device']['set']>): boolean {
    if (this.plugin.unloaded) return false; // Another copy of the plugin can be at it by now.
    try {
      if (!this.plugin.device.set(key, value)) throw new Error(CANT_SAVE);
      this.isFull = false;
      return true;
    } catch (error) {
      if (!this.isFull) {
        console.error('Meridiem: could not save on this device', error);
        new Notice('Meridiem can’t save on this device, so its focus sessions aren’t safe. Free up some space. It keeps trying.');
      }
      this.isFull = true;
      return false;
    }
  }

  /**
   * Saves the countdown. A pause that there is no space for at least clears what is saved, which
   * takes none: after a restart that would have gone on running, and been logged.
   */
  private saveSession(session: FocusSession | null): boolean {
    if (this.store('focus-session', session)) return true;
    if (!session || session.running) return false;
    // One that is saved as paused is safe as it is, and has all but the last minutes.
    const isGoingOn = readSession(this.plugin.device.get('focus-session'))?.running;
    if (isGoingOn && !this.store('focus-session', null)) return false;
    new Notice('Paused, but this device has no space to save that. Keep Obsidian open, or the session is lost.');
    return true;
  }

  /** Does what someone pressed, and says so when it couldn't be saved and so didn't happen. */
  private tried<T>(run: () => T): T {
    this.isFull = true; // They hear of it here, each time, and not in general as well.
    const done = run();
    this.isFull = !done;
    if (!done) new Notice(STAYS);
    return done;
  }

  /** Nothing about the log changes in memory that isn't saved. */
  private commit(log: FocusLog): boolean {
    if (!this.store('focus-log', log)) return false;
    this.log = log;
    return true;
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

  /** Says whether it is paused now. */
  pause(): boolean {
    return this.tried(() => this.timer.pause());
  }

  /** The big button in the room: whatever comes next, or a pause in it. */
  press(): void {
    if (this.timer.completeIfDue()) return;
    const { status, phase } = this.timer.getState();
    if (status === 'running') this.pause();
    else if (status === 'paused') this.timer.resume();
    else this.begin(phase);
  }

  skipBreak(): void {
    if (this.timer.completeIfDue()) return;
    const { phase } = this.timer.getState();
    if (phase === 'focus') return;
    // One that is only due has nothing to end.
    if (this.timer.isActive && !this.tried(() => this.timer.stop())) return;
    this.set(afterBreak(this.cycle, phase));
    if (this.plugin.settings.autoStartPhases) this.begin('focus');
  }

  /** Asks what should happen with a session before it ends early. */
  confirmEnd(): void {
    if (this.timer.completeIfDue() || !this.isFocusing) return;
    this.plugin.openModal(new EndFocusModal(this.plugin.app, this));
  }

  end(status: 'partial' | 'abandoned'): void {
    // It can run out while the question is on screen, and is logged in full then.
    if (this.timer.completeIfDue() || !this.isFocusing) return;
    const label = this.cycle;
    const isShort = this.timer.getState().elapsedSeconds < 60;
    let isKept = false;
    const keep = (ended: FocusResult): boolean => (isKept = !isShort && this.keep(ended, status, label));
    // Time that someone wants to keep isn't let go of before it is safe. What they give up can be.
    if (!this.tried(() => this.timer.stop(keep, isShort || status === 'abandoned'))) return;
    if (isShort) {
      this.set({ ...label, last: null });
      new Notice('Less than a minute in, so nothing was logged or planted.');
      return;
    }
    if (!isKept) new Notice('Session abandoned. This device has no space to save it, so it isn’t in the garden.');
    this.set({ ...afterFocus(label, status, this.plugin.settings), note: '' });
  }

  /** Today's garden: what the note keeps, then what only this device does, or still has to write. */
  async garden(): Promise<FocusEntry[]> {
    const read = (lines: readonly string[]): FocusEntry[] => lines.flatMap((line) => readFocusLine(line) ?? []);
    const kept = read(await this.plugin.notes.focusLines(today()));
    const day = today();
    const { day: from, lines, pending } = this.todaysLog();
    const waiting = pending.filter(({ entry, seen, keeps, ...item }) => {
      // One that was begun can be in the note already, whatever became of its words since.
      const isThere = ({ at, minutes }: FocusEntry): boolean => at === entry.at && minutes === entry.minutes;
      return item.day === day && !item.isPlaced && !((seen !== undefined || keeps) && kept.some(isThere));
    });
    return [...kept, ...read(from === day ? lines : []), ...waiting.map(({ entry }) => entry)];
  }

  /** Today's open tasks, and the one that is pinned. A pin on a task that is gone comes off. */
  async tasks(): Promise<{ open: OpenTask[]; pinned: OpenTask | null }> {
    await this.plugin.whenReady(); // Before that no note can be found, and every pin would come off.
    const open = await this.plugin.notes.openTasks(today());
    const { task, place } = this.state;
    // One that only a link named is just words: looking for it again could find another.
    const pinned = place ? findPinned(open, task, place) : null;
    if (task && !pinned && !this.isFocusing && this.plugin.isRead) this.pin(null);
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
  keepInNote(on: boolean): Promise<void> {
    const change = async (): Promise<void> => {
      await this.plugin.saveSettings({ logFocusHistory: on });
      if (on) await this.flush();
    };
    return this.track(change());
  }

  /** Turning it off counts at once, and turning it on once that is saved. */
  private get isInNote(): boolean {
    return this.plugin.sessionParts.focus;
  }

  /** Asks again about sessions that may be in the note, now that someone is looking. */
  remind(): void {
    for (const notice of this.asked.values()) notice.hide();
    this.asked.clear();
    if (this.log.pending.length > 0 || !this.plugin.isRead) void this.flush();
  }

  /**
   * Starts what a `start-focus` link asks for, and says whether it did. Looking for its task takes a
   * moment, in which something else can start or end, or the plugin can be turned off. The link
   * gives way to that.
   */
  async startFrom({ task, subject, minutes }: Extract<FocusLink, { kind: 'start-focus' }>): Promise<boolean> {
    const { generation } = this.timer;
    const found = task ? findByWords(await this.plugin.notes.openTasks(today()), task) : null;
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
  async logElsewhere({ task, subject, minutes, status }: Extract<FocusLink, { kind: 'log-focus' }>): Promise<void> {
    const label = { task, subject: subject || taskLabel(task).subject, note: '' };
    const { entry, day } = loggedElsewhere(minutes, status, label, this.plugin.settings, Date.now());
    if (!this.add(newId(), day, entry, minutes * 60)) throw new Error(CANT_SAVE);
    await this.settled();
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
    if (this.plugin.unloaded) return;
    this.cycle = cycle;
    this.store('focus-room', cycle);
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

  private keep(result: FocusResult, status: FocusStatus, label: FocusLabel): boolean {
    // The subject can still be in its field, the way someone is typing it.
    const entry = toEntry(result, status, { ...label, subject: cleanSubject(label.subject) });
    return this.add(result.id, localDay(new Date(result.endedAt)), entry, result.seconds);
  }

  /** Saves on this device that a session is over, and then writes it down. Says whether it is safe. */
  private add(id: string, day: IsoDate, entry: FocusEntry, seconds: number): boolean {
    const log = this.todaysLog();
    if (!log.pending.some((item) => item.id === id)) {
      const isAbandoned = entry.status === 'abandoned';
      const item = { id, day, path: this.pathFor(day), entry, hours: isAbandoned ? 0 : elapsedToHours(seconds) };
      if (!this.commit({ ...log, pending: [...log.pending, item] })) return false;
      if (isAbandoned) new Notice(`Session abandoned after ${entry.minutes} min. It stands withered in the garden.`);
    }
    void this.flush();
    return true;
  }

  /** Writes down everything that waits, with what is only on this device if the note is to have it. */
  flush(): Promise<void> {
    const { plugin } = this;
    const run = async (): Promise<void> => {
      // A session that ran out while Obsidian was closed is logged as soon as its note can be found.
      await plugin.whenReady();
      if (plugin.unloaded || !(await plugin.knowSettings()) || plugin.unloaded) return;
      this.todaysLog();
      if (this.isInNote) this.moveLines();
      for (const { id } of this.log.pending) await this.write(id);
      plugin.refresh();
      await this.tasks();
    };
    this.queue = this.queue.then(run).catch((error) => console.error('Meridiem: could not log focus', error));
    return this.track(this.queue);
  }

  /**
   * Puts the log's lines among what waits for the note, where they stay until it has them. Should
   * this device have no space for that, it still has the lines: nothing is written to the note, and
   * nothing else saved, without all that waits being saved with it.
   */
  private moveLines(): void {
    const { day, lines, paths, pending } = this.log;
    const moving = lines.flatMap((line, i) => {
      const entry = readFocusLine(line);
      if (!entry) return [];
      const home = paths?.[i];
      // What had hours or a line under Study has a note already. One that was given up had neither.
      const isBlank = !home || entry.status === 'abandoned';
      return [{ id: newId(), day, path: home ?? this.pathFor(day), entry, hours: 0, isMoving: true, isBlank }];
    });
    if (moving.length === 0) return;
    this.log = { day, lines: [], pending: [...moving, ...pending] };
    this.store('focus-log', this.log);
  }

  /** The note of a new session. Until the settings are known nobody can say which that is. */
  private pathFor(day: IsoDate): string | undefined {
    const { notes, committed, isRead } = this.plugin;
    return isRead ? notes.path(day, committed) : undefined;
  }

  private pending(id: string): PendingSession | undefined {
    return this.log.pending.find((item) => item.id === id);
  }

  private change(id: string, change: Partial<PendingSession>, line?: string): boolean {
    const log = this.todaysLog();
    const pending = log.pending.map((item) => (item.id === id ? { ...item, ...change } : item));
    if (!line) return this.commit({ ...log, pending });
    const path = this.pending(id)?.path;
    const paths = [...log.lines.map((_, i) => log.paths?.[i] ?? null), isNotePath(path) ? path : null];
    return this.commit({ ...log, lines: [...log.lines, line], paths, pending });
  }

  /** Notes how far a session has got. Throws when that can't be saved, which stops the next step. */
  private note(...change: Parameters<FocusDesk['change']>): void {
    if (!this.change(...change)) throw new Error(CANT_SAVE);
  }

  /** Its lines are done. A plant that the note doesn't keep stays here for the day. */
  private place(id: string, { day, entry }: PendingSession, isKept: boolean | null): boolean {
    const isHere = !isKept && day === this.todaysLog().day;
    const done = { isPlaced: true, isBlank: isKept === null, seen: undefined, to: undefined, keeps: undefined };
    return this.change(id, done, isHere ? `- ${focusLine(entry)}` : undefined);
  }

  /**
   * Writes a session down: its hours, a line for its subject, and its plant. Each step is noted on
   * this device before and after, and leaves a receipt in the note until then. So one that was cut
   * off is neither lost nor done twice, and where that can't be told, someone is asked.
   */
  private async write(id: string): Promise<void> {
    const { plugin } = this;
    const waiting = this.pending(id);
    if (!waiting) return;
    if (!isNotePath(waiting.path)) {
      // In another note it could count twice.
      if (isBegun(waiting)) {
        const problem = `Meridiem can’t tell which note a session was being written to: ${focusLine(waiting.entry)}. It waits on this device, and nothing more is added. Dismiss it once the note has what it should.`;
        return this.hold(id, problem);
      }
      // One from before the settings were known gets its note now.
      this.change(id, { path: this.pathFor(waiting.day) });
    }
    const item = this.pending(id)!;
    const { day, entry, hours } = item;
    const when = day === today() ? 'today' : `on ${formatDate(day, 'dddd, MMMM D')}`;
    let problem: unknown = null;
    /** Nothing was written now. What an earlier try got done is still to be found out. */
    const failed = (error: unknown, before: Pick<PendingSession, 'from'> | Pick<PendingSession, 'seen' | 'to' | 'keeps'>): void => {
      if (plugin.unloaded) return;
      if (error instanceof Unsure) return this.ask(item, 'from' in before, error, when);
      problem = error;
      this.change(id, before); // If this can't be saved either, the next try finds out.
    };
    if (hours > 0) {
      try {
        const { total, added } = await plugin.addFocusHours(item, (from) => this.note(id, { from }));
        this.note(id, { hours: 0, from: undefined });
        const what = entry.status === 'completed' ? 'Focus complete' : 'Focus logged';
        new Notice(
          added < hours
            ? `${what}: +${added} h of ${hours} h logged (${total} h ${when}, and a day has no more than 24 h).`
            : `${what}: +${added} h logged (${total} h ${when}).`,
        );
      } catch (error) {
        failed(error, { from: item.from });
      }
    }
    if (!item.isPlaced && !plugin.unloaded) {
      const parts = (): LineParts => ({
        study: plugin.sessionParts.study && !item.isMoving,
        focus: this.isInNote,
      });
      try {
        const isKept = await plugin.notes.logFocus(this.pending(id)!, parts, (seen, to, keeps) => this.note(id, { seen, to, keeps }));
        if (!this.place(id, item, isKept)) throw new Error(CANT_SAVE);
      } catch (error) {
        failed(error, { seen: item.seen, to: item.to, keeps: item.keeps });
      }
    }
    if (plugin.unloaded) return;
    try {
      await this.finish(id);
    } catch (error) {
      problem ??= error;
    }
    if (!problem || plugin.unloaded) return;
    console.error('Meridiem: could not write a session down', problem);
    const isGone = problem instanceof NoteGone;
    const left = this.pending(id)!;
    const retry = (): void => void this.flush();
    if (isGone && left.isPlaced && left.hours === 0) {
      return this.hold(id, `${item.path} was renamed or deleted before Meridiem took its hidden receipt out of it: ${focusLine(entry)}. The session was logged there. This is tidied up once the note is back. If it is gone for good, dismiss this.`, retry);
    }
    const message =
      problem instanceof NotANumber
        ? `Deep work isn’t a number in the note ${when}, so ${hours} h of focus wasn’t added. Correct it there first.`
        : `Meridiem couldn't write all of a session down: ${focusLine(entry)}. It isn’t lost, and will be tried again${isGone ? ` once ${item.path} is back` : ''}.`;
    // Only a line for the garden is left of one that moves, and no time.
    if (isGone && item.isMoving) this.hold(id, message, retry);
    else offerRetry(message, retry);
  }

  /** Says that a session has to wait, once until it is answered, and lets someone let go of it. */
  private hold(id: string, problem: string, retry?: () => void): void {
    const state = (): string => JSON.stringify(this.pending(id));
    const key = state(); // One about how it was before says something else.
    if (this.asked.has(key)) return;
    const answer = (run: () => void) => (): void => {
      this.asked.delete(key);
      run();
    };
    // Not while it is being written, nor when it has got further since: then that is said instead.
    const drop = (): void => (state() === key ? this.drop(id) : this.remind());
    const letGo = (): void => void this.track((this.queue = this.queue.then(drop)));
    const again: [string, () => void][] = retry ? [['Try again', answer(retry)]] : [];
    this.asked.set(key, offer(problem, [...again, ['Dismiss', answer(letGo)]]));
  }

  /** Takes the receipts of what is done out of the note, and lets go of a session that is all done. */
  private async finish(id: string): Promise<void> {
    const item = this.pending(id)!;
    const done = { hours: item.hours === 0, lines: item.isPlaced === true };
    await this.plugin.notes.clearReceipts(item, done);
    if (done.hours && done.lines) this.drop(id);
  }

  private drop(id: string): void {
    // A countdown that couldn't be cleared would start over once nobody knows that it ended.
    const isLeft = readSession(this.plugin.device.get('focus-session'))?.id === id;
    if (isLeft && !this.store('focus-session', null)) return;
    const log = this.todaysLog();
    this.commit({ ...log, pending: log.pending.filter((other) => other.id !== id) });
  }

  /** The note changed since a step was begun, so only someone who knows it can say if it was done. */
  private ask({ id, entry, hours }: PendingSession, isHours: boolean, { held, there }: Unsure, when: string): void {
    const key = `${id} ${isHours ? 'hours' : 'lines'}`;
    if (this.asked.has(key)) return;
    const keeps = whichIsThere(there);
    const answer = (isThere: boolean) => (): void => {
      const now = this.pending(id);
      const isOpen = isHours ? now?.from !== undefined : now?.seen !== undefined || now?.keeps;
      if (!now || !isOpen || this.asked.get(key) !== question) return; // Answered before.
      this.asked.delete(key);
      if (isHours) this.change(id, isThere ? { hours: 0, from: undefined } : { from: undefined });
      else if (isThere) this.place(id, now, now.to?.focus ?? this.isInNote);
      // Only the other line is added, and only while the one that was there still is.
      else this.change(id, { seen: undefined, keeps });
      void this.flush();
    };
    const isHalf = keeps !== undefined;
    const [has, lacks] = keeps === 'study' ? ['Study', 'Focus'] : ['Focus', 'Study'];
    const question = offer(
      isHours
        ? `Obsidian closed while ${hours} h of focus was being added to deep work, and the note ${when} has changed since. Is it part of the ${held ?? 0} h there?`
        : isHalf
          ? `Obsidian closed while a session was being added to the note ${when}, which has changed since. Its line under ${has} is there. Add the one under ${lacks} again? ${focusLine(entry)}`
          : `Obsidian closed while a session was being added to the note ${when}, which has changed since. Is it there? ${focusLine(entry)}`,
      [
        [isHalf ? 'Add it' : 'No, add it', answer(false)],
        [isHalf ? 'Leave it' : 'Yes, it’s there', answer(true)],
      ],
    );
    this.asked.set(key, question);
  }

  /** The log, without the lines of an earlier day, unless the note was still to get them. */
  private todaysLog(): FocusLog {
    // Without the settings nobody knows which it is.
    if (this.log.day !== today() && this.plugin.isRead) {
      if (this.isInNote) this.moveLines();
      this.log = { day: today(), lines: [], pending: this.log.pending };
    }
    return this.log;
  }
}
