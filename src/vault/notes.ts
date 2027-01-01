import { normalizePath, type App, type TFile } from 'obsidian';
import { isDailyFrontmatter, noteContent, readDaily } from '../core/daily';
import {
  addDays,
  dailyNotePath,
  findDate,
  localDay,
  throwbackDates,
  type Throwback,
} from '../core/dates';
import {
  clearReceipts,
  completeTask,
  findReceipts,
  isBegun,
  isNotePath,
  lineReceipt,
  logFocusLines,
  noteState,
  partsFor,
  placeTasks,
  Unsure,
  whichIsThere,
  type LineParts,
  type OpenTask,
  type PendingSession,
  type TickProblem,
} from '../core/focus';
import { habitValue } from '../core/habits';
import { addMealRow, readMealRows, type MealRow } from '../core/mealTable';
import { habitStreak, type HabitStreak } from '../core/metrics';
import { readSection } from '../core/markdown';
import type { MealEntry } from '../core/nutrition';
import type { Picture } from '../core/pictures';
import { recurringTasksForDate, seedTasks } from '../core/recurring';
import {
  extractSectionDetails,
  insertBullet,
  insertScratchpadLine,
  insertTodoLines,
  tasksToPull,
  type SectionDetails,
} from '../core/rollover';
import {
  computeRollup,
  periodRange,
  periodSlug,
  renderReviewMarkdown,
  updateReview,
  type DayRecord,
  type PeriodSummary,
} from '../core/rollups';
import { addSections } from '../core/sections';
import { studyOn, type StudyEntry } from '../core/study';
import { dayExcerpt, isDailyText, type DayExcerpt } from '../core/tasks';
import type { DailyFrontmatter, IsoDate, MeridiemSettings } from '../types';
import type { FrontmatterStore } from './store';

/** What Meridiem asks of the Tasks plugin: to tick a task, and which of its statuses mean done. */
interface TasksPlugin {
  loadData?: () => Promise<{ statusSettings?: { customStatuses?: { symbol?: unknown; type?: unknown }[] } } | null>;
  apiV1?: { executeToggleTaskDoneCommand?: (line: string, path: string) => string };
}

/** A session's note was there, and now it is gone or has another name. */
export class NoteGone extends Error {}

/** Long enough for all the notes of a year to be read with the same statuses. */
const DONE_FOR_MS = 5000;

export interface ThrowbackNote extends Throwback {
  file: TFile;
}

/** Finds, creates, reads and updates daily notes and review snapshots. */
export class DailyNotes {
  private readonly creating = new Map<string, Promise<TFile>>();
  /** Obsidian empties a file's cache for a moment after each write; the last answer stands in. */
  private readonly lastSeen = new WeakMap<TFile, Record<string, unknown>>();
  /** The newest read of each note. Obsidian keeps the texts, so asking again costs next to nothing. */
  private readonly reads = new WeakMap<TFile, Promise<string>>();
  /** What each note's text says, kept until it is another text: a year view goes through 365 of them. */
  private readonly sections = new WeakMap<TFile, { text: string; done: string; details: SectionDetails }>();
  /** The box marks that mean done besides `x`, as far as they are known. See `readDoneMarks`. */
  doneMarks = '';
  private marksAreRead: { until: number; marks: Promise<string> } | null = null;

  constructor(
    private readonly app: App,
    private readonly settings: () => MeridiemSettings,
    /** Without changes that are still being saved. Sessions go by these, as nobody sees them go. */
    private readonly saved: () => MeridiemSettings,
    private readonly store: FrontmatterStore<TFile>,
    /** Called when other box marks mean done than before. */
    private readonly onDoneMarks: () => void = () => undefined,
  ) {}

  path(date: IsoDate, from = this.settings()): string {
    const { dailyFolder, notePathPattern } = from;
    return normalizePath(dailyNotePath(date, dailyFolder, notePathPattern));
  }

  find(date: IsoDate, from = this.settings()): TFile | null {
    return this.app.vault.getFileByPath(this.path(date, from));
  }

  isDaily(file: TFile): boolean {
    return isDailyFrontmatter(this.properties(file));
  }

  /**
   * Whether the vault has a daily note, also while Obsidian is still going through its files. Then
   * any of them can be one that has a year in its path, as every pattern does: the pattern itself is
   * in the settings, and this is asked when there are none.
   */
  async hasAny(): Promise<boolean> {
    const { metadataCache, vault } = this.app;
    const unread: TFile[] = [];
    for (const file of vault.getMarkdownFiles()) {
      if (this.isDaily(file)) return true;
      if (!metadataCache.getFileCache(file) && /\d{4}/.test(file.path)) unread.push(file);
    }
    for (const file of unread) {
      // One that can't be read might be a daily note.
      if (await vault.cachedRead(file).then(isDailyText, () => true)) return true;
    }
    return false;
  }

  /** The note's values, with anything typed but not yet saved on top. */
  read(file: TFile): DailyFrontmatter {
    return readDaily({ ...this.properties(file), ...this.store.overlay(file) });
  }

  dateOf(file: TFile): IsoDate | null {
    return this.read(file).date ?? findDate(file.basename);
  }

  streak(date: IsoDate): HabitStreak {
    return habitStreak(date, (day) => {
      const file = this.find(day);
      return file ? this.read(file).habit : undefined;
    });
  }

  extraHabitStreak(date: IsoDate, id: string): HabitStreak {
    return habitStreak(date, (day) => {
      const file = this.find(day);
      return file ? habitValue(this.read(file), id) : undefined;
    });
  }

  throwbacks(date: IsoDate): ThrowbackNote[] {
    return throwbackDates(date).flatMap((entry) => {
      const file = this.find(entry.date);
      return file ? [{ ...entry, file }] : [];
    });
  }

  async excerpt(file: TFile): Promise<DayExcerpt> {
    return dayExcerpt(await this.app.vault.cachedRead(file));
  }

  async readRecord(date: IsoDate): Promise<DayRecord | null> {
    const file = this.find(date);
    return file ? this.record(file, date) : null;
  }

  /** Every daily note in the vault, wherever it is: the folder or pattern may have changed since. */
  async allRecords(): Promise<DayRecord[]> {
    const dated = this.app.vault.getMarkdownFiles().flatMap((file) => {
      const date = this.isDaily(file) ? this.dateOf(file) : null;
      return date ? [{ file, date }] : [];
    });
    dated.sort((a, b) => a.date.localeCompare(b.date));
    const files = new Map(dated.map(({ file, date }) => [date, file]));
    return Promise.all(dated.map(({ file, date }) => this.record(file, date, (day) => files.get(day))));
  }

  async loadRange(dates: readonly IsoDate[]): Promise<Map<IsoDate, DayRecord>> {
    const map = new Map<IsoDate, DayRecord>();
    const found = await Promise.all(dates.map((date) => this.readRecord(date)));
    for (const record of found) {
      if (record) map.set(record.date, record);
    }
    return map;
  }

  /** Tasks left open the day before that this day's note doesn't have yet. */
  async rollover(date: IsoDate): Promise<string[]> {
    const from = this.find(addDays(date, -1));
    const to = this.find(date);
    if (!from || !to) return [];
    const [before, now] = await Promise.all([this.details(from), this.details(to)]);
    return tasksToPull(before.unchecked.map(({ text }) => text), now.tasks);
  }

  /** Adds the tasks left open the day before, and says how many this day's note didn't have. */
  async pullRollover(date: IsoDate): Promise<number> {
    const items = await this.rollover(date);
    return items.length === 0 ? 0 : this.addMissingTasks(await this.ensure(date), items);
  }

  /** Adds the day's recurring tasks its note doesn't have, and says how many that was. */
  async seedRecurring(date: IsoDate): Promise<number> {
    const items = recurringTasksForDate(this.settings().recurringTasks, date);
    if (items.length === 0) return 0;
    const isNew = !this.find(date) && !this.creating.has(this.path(date));
    const file = await this.ensure(date);
    // A new note starts with them. One that something else is creating already counted them.
    return isNew ? items.length : this.addMissingTasks(file, items);
  }

  async ensure(date: IsoDate, from = this.settings()): Promise<TFile> {
    return this.find(date, from) ?? (await this.create(this.path(date, from), date, from));
  }

  /** A session's own note. One that it was begun in is never made again: someone moved or deleted it. */
  async ensureFor(item: PendingSession): Promise<TFile> {
    const { path } = item;
    if (!isNotePath(path)) throw new Error(path);
    const file = this.app.vault.getFileByPath(path);
    if (!file && isBegun(item)) throw new NoteGone(path);
    return file ?? this.create(path, item.day, this.saved());
  }

  async appendTodos(date: IsoDate, items: readonly string[]): Promise<TFile> {
    const file = await this.ensure(date);
    await this.app.vault.process(file, (text) => insertTodoLines(text, items));
    return file;
  }

  async appendScratchpad(date: IsoDate, line: string, timestamp?: string): Promise<TFile> {
    const file = await this.ensure(date);
    await this.app.vault.process(file, (text) => insertScratchpadLine(text, line, timestamp));
    return file;
  }

  /** Adds a line under Expenses and says what the day comes to with it. */
  async appendExpense(date: IsoDate, line: string): Promise<number | null> {
    const file = await this.ensure(date);
    const text = await this.app.vault.process(file, (now) => insertBullet(now, 'Expenses', line));
    return extractSectionDetails(text).spent;
  }

  /** The Big 3 and To-Do rows that aren't ticked. A day without a note has none, and gets no note. */
  async openTasks(date: IsoDate): Promise<OpenTask[]> {
    const file = this.find(date);
    return file ? placeTasks((await this.details(file)).unchecked, date) : [];
  }

  /** Ticks a task off where it stands, in the note of its own day. Returns what was in the way. */
  async completeTask(task: OpenTask): Promise<TickProblem | null> {
    const file = this.find(task.day);
    if (!file) return 'gone';
    let problem: TickProblem | null = null;
    await this.app.vault.process(file, (text) => {
      const next = completeTask(text, task, this.tasksPlugin(file));
      problem = 'problem' in next ? next.problem : null;
      return 'text' in next ? next.text : text;
    });
    return problem;
  }

  private tasks(): TasksPlugin | undefined {
    const { plugins } = this.app as { plugins?: { plugins?: Record<string, TasksPlugin | undefined> } };
    return plugins?.plugins?.['obsidian-tasks-plugin'];
  }

  /** The statuses someone made for done in the Tasks plugin, looked up again after a while. */
  readDoneMarks(): Promise<string> {
    if (!this.marksAreRead || Date.now() >= this.marksAreRead.until) {
      const look = { until: Date.now() + DONE_FOR_MS, marks: Promise.resolve('') };
      const read = async (): Promise<string> => {
        const saved = await this.tasks()?.loadData?.();
        const statuses = saved?.statusSettings?.customStatuses ?? [];
        const isDone = statuses.filter(({ type }) => type === 'DONE').map(({ symbol }) => symbol);
        const marks = isDone.filter((symbol) => typeof symbol === 'string').join('');
        if (this.marksAreRead !== look) return this.marksAreRead!.marks; // A newer look says more.
        const isNew = marks !== this.doneMarks;
        this.doneMarks = marks;
        if (isNew) this.onDoneMarks();
        return marks;
      };
      this.marksAreRead = look;
      look.marks = read().catch(() => this.doneMarks);
    }
    return this.marksAreRead.marks;
  }

  /** How the Tasks plugin ticks a line, when it is there: with a date, and the next one of a repeat. */
  private tasksPlugin(file: TFile): ((line: string) => string) | undefined {
    const api = this.tasks()?.apiV1;
    if (!api?.executeToggleTaskDoneCommand) return undefined;
    return (line) => {
      try {
        const ticked: unknown = api.executeToggleTaskDoneCommand!(line, file.path);
        return typeof ticked === 'string' ? ticked : line;
      } catch (error) {
        console.error('Meridiem: the Tasks plugin could not tick a task', error);
        return line;
      }
    };
  }

  /** The lines under a note's Focus heading. */
  async focusLines(date: IsoDate): Promise<string[]> {
    const file = this.find(date, this.saved());
    return file ? readSection(await this.app.vault.cachedRead(file), 'focus') : [];
  }

  /**
   * Adds a session to the parts of a note that keep it, if there are any, and says whether it is
   * under Focus now. `parts` is asked right before the note changes. `begin` hears the note's state
   * at that moment, and which lines there will be, and can still stop it by throwing. A line that
   * has its receipt is never written again. Throws `Unsure` when an earlier try, which left `seen`
   * and `to`, may have got through: each of its lines answers for itself. So does the one that it `keeps`.
   * It is `null` when no part is to have the session, and none of its lines is in the note.
   */
  async logFocus(
    item: PendingSession,
    parts: () => LineParts,
    begin: (seen: string, to: LineParts, keeps?: keyof LineParts) => void,
  ): Promise<boolean | null> {
    const { id, entry, seen, to, keeps } = item;
    const wanted = (): LineParts => partsFor(entry, parts());
    const isNew = seen === undefined && to === undefined;
    if (isNew && !wanted().study && !wanted().focus) return null;
    let isKept: boolean | null = null;
    await this.app.vault.process(await this.ensureFor(item), (text) => {
      const there = findReceipts(text, id);
      const now = wanted();
      if (seen !== undefined || keeps) {
        const due = to ?? now;
        isKept = there.focus;
        const isAny = there.study || there.focus;
        if (isAny && (there.study || !due.study) && (there.focus || !due.focus)) return text;
        const isAsItWas = (seen === undefined || seen === noteState(text)) && (!keeps || there[keeps]);
        if (!isAsItWas) throw new Unsure(null, there);
      }
      const will = { study: there.study || now.study, focus: there.focus || now.focus };
      isKept = will.study || will.focus ? will.focus : null;
      const add = { study: will.study && !there.study, focus: will.focus && !there.focus };
      if (!add.study && !add.focus) return text;
      begin(noteState(text), will, whichIsThere(there));
      return logFocusLines(text, entry, add, lineReceipt(id));
    });
    return isKept;
  }

  /**
   * Takes a session's receipts out of its note, for the steps this device knows are done. One that is
   * gone can have them under another name.
   */
  async clearReceipts(item: PendingSession, done: { hours: boolean; lines: boolean }): Promise<void> {
    const { id, path } = item;
    const file = isNotePath(path) ? this.app.vault.getFileByPath(path) : null;
    if (!file && isBegun(item)) throw new NoteGone(path);
    if (!file) return;
    const clear = (text: string): string => clearReceipts(text, id, done);
    const text = await this.app.vault.read(file);
    if (clear(text) !== text) await this.app.vault.process(file, clear);
  }

  /** Writes the sections turned on in settings that a day's note doesn't have, and names them. */
  async addMissingSections(date: IsoDate): Promise<string[]> {
    const file = await this.ensure(date);
    let added: string[] = [];
    await this.app.vault.process(file, (text) => {
      const next = addSections(text, this.settings());
      added = next.added;
      return next.text;
    });
    return added;
  }

  /** Adds a row to the note's Meals table. */
  async appendMeal(file: TFile, meal: MealEntry, time: string): Promise<void> {
    await this.app.vault.process(file, (text) => addMealRow(text, meal, time));
  }

  /** The photos under a note's Pictures heading. */
  async pictures(file: TFile): Promise<Picture[]> {
    return (await this.details(file)).pictures;
  }

  async readMeals(file: TFile): Promise<MealRow[]> {
    return readMealRows(await this.app.vault.cachedRead(file));
  }

  /**
   * Adds the period up again instead of saving what is on screen. That can be from before a section
   * was turned on, and would then say that nothing was logged in it.
   */
  async saveSnapshot({ start, period }: Pick<PeriodSummary, 'start' | 'period'>): Promise<TFile> {
    const records = await this.loadRange(periodRange(start, period).dates);
    const settings = this.settings();
    // Nothing is awaited between these two, so they can't see different settings.
    const summary = computeRollup(start, period, (date) => records.get(date) ?? null, settings);
    const content = renderReviewMarkdown(summary, settings);
    const folder = normalizePath(settings.reviewFolder.trim() || 'Reviews');
    await this.ensureFolders(`${folder}/placeholder.md`);
    const path = normalizePath(`${folder}/${periodSlug(summary)}.md`);
    const existing = this.app.vault.getFileByPath(path);
    if (existing) {
      await this.app.vault.process(existing, (text) => updateReview(text, content));
      return existing;
    }
    return this.app.vault.create(path, content);
  }

  async writeExport(filename: string, content: string): Promise<string> {
    const folder = normalizePath(this.settings().reviewFolder.trim() || 'Reviews');
    const path = normalizePath(`${folder}/${filename}`);
    await this.ensureFolders(path);
    const existing = this.app.vault.getFileByPath(path);
    if (existing) await this.app.vault.modify(existing, content);
    else await this.app.vault.create(path, content);
    return path;
  }

  /** Opens the note for a day, writing it first if it doesn't exist. */
  async open(date: IsoDate, newTab = false): Promise<void> {
    const file = await this.ensure(date);
    const { workspace } = this.app;
    // From the review, go to the tab that already shows this day instead of adding a copy of it.
    if (!newTab && workspace.getMostRecentLeaf()?.view.getViewType() !== 'markdown') {
      const open = workspace.getLeavesOfType('markdown').find((leaf) => {
        const root = leaf.getRoot();
        const docked = root === workspace.leftSplit || root === workspace.rightSplit;
        return !docked && leaf.getViewState().state?.file === file.path;
      });
      if (open) {
        workspace.setActiveLeaf(open, { focus: true });
        return;
      }
    }
    await workspace.getLeaf(newTab).openFile(file);
  }

  /**
   * Compares with the file at the moment of writing. The cached copy can be behind, and so can a
   * second pane where the same button was pressed.
   */
  private async addMissingTasks(file: TFile, items: readonly string[]): Promise<number> {
    let added = 0;
    await this.app.vault.process(file, (text) => {
      const seeded = seedTasks(text, items);
      added = seeded.added;
      return seeded.text;
    });
    return added;
  }

  private create(path: string, date: IsoDate, from: MeridiemSettings): Promise<TFile> {
    // Two quick clicks share one creation instead of racing for the same path.
    let creation = this.creating.get(path);
    if (!creation) {
      creation = this.write(path, date, from).finally(() => this.creating.delete(path));
      this.creating.set(path, creation);
    }
    return creation;
  }

  /** Makes the folders that a path is in. */
  async ensureFolders(path: string): Promise<void> {
    const folders = path.split('/').slice(0, -1);
    for (let depth = 1; depth <= folders.length; depth += 1) {
      const folder = folders.slice(0, depth).join('/');
      if (this.app.vault.getFolderByPath(folder)) continue;
      try {
        await this.app.vault.createFolder(folder);
      } catch (error) {
        // Two first-ever notes can both need the folder; the one that comes second is fine.
        if (!this.app.vault.getFolderByPath(folder)) throw error;
      }
    }
  }

  private async write(path: string, date: IsoDate, settings: MeridiemSettings): Promise<TFile> {
    await this.ensureFolders(path);
    const { defaultCalorieTarget, recurringTasks } = settings;
    const text = noteContent(date, defaultCalorieTarget, settings);
    return this.app.vault.create(path, insertTodoLines(text, recurringTasksForDate(recurringTasks, date)));
  }

  private async record(
    file: TFile,
    date: IsoDate,
    find = (day: IsoDate): TFile | null | undefined => this.find(day),
  ): Promise<DayRecord> {
    const { win, tomorrow, big3Done, big3Total, schedule, spent, study, journal, pictures } =
      await this.details(file);
    const studyNear = async (days: number): Promise<StudyEntry[]> => {
      const other = find(addDays(date, days));
      return other ? (await this.details(other)).study : [];
    };
    // Only blocks in the schedule can overlap one on another day.
    const isPlanned = study.some(({ planned }) => planned !== null);
    const [before, after] = isPlanned ? await Promise.all([studyNear(-1), studyNear(1)]) : [];
    const now = new Date();
    const clock = { date: localDay(now), minutes: now.getHours() * 60 + now.getMinutes() };
    return {
      date,
      data: this.read(file),
      win,
      tomorrow,
      big3Done,
      big3Total,
      schedule,
      spent,
      study: studyOn(date, study, clock, { before, after }),
      journal,
      pictures,
    };
  }

  private async details(file: TFile): Promise<SectionDetails> {
    let read = this.app.vault.cachedRead(file);
    this.reads.set(file, read);
    for (;;) {
      const text = await read.catch((error: unknown) => {
        if (this.reads.get(file) === read) throw error;
        return null;
      });
      const done = await this.readDoneMarks();
      // A slow read can come in after a newer one, which says more. Nothing is awaited after this.
      const latest = this.reads.get(file)!;
      if (text !== null && latest === read) return this.detailsOf(file, text, done);
      read = latest;
    }
  }

  /** Goes by the text and not by its time, which can be the same after a backup or a sync. */
  private detailsOf(file: TFile, text: string, done: string): SectionDetails {
    const known = this.sections.get(file);
    if (known?.text === text && known.done === done) return known.details;
    const details = extractSectionDetails(text, done);
    this.sections.set(file, { text, done, details });
    return details;
  }

  private properties(file: TFile): Record<string, unknown> | undefined {
    const cache = this.app.metadataCache.getFileCache(file);
    if (cache) this.lastSeen.set(file, cache.frontmatter ?? {});
    return this.lastSeen.get(file);
  }
}
