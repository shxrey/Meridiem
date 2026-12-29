import { normalizePath, type App, type TFile } from 'obsidian';
import { isDailyFrontmatter, noteContent, readDaily } from '../core/daily';
import { dailyNotePath, findDate, throwbackDates, type Throwback } from '../core/dates';
import { habitStreak, type HabitStreak } from '../core/metrics';
import {
  extractSectionDetails,
  insertScratchpadLine,
  insertTodoLines,
  parseRolloverItems,
  type UncheckedTask,
} from '../core/rollover';
import { renderReviewMarkdown, type DayRecord, type PeriodSummary } from '../core/rollups';
import { dayExcerpt, type DayExcerpt } from '../core/tasks';
import type { DailyFrontmatter, IsoDate, MeridiemSettings } from '../types';
import type { FrontmatterStore } from './store';

export interface ThrowbackNote extends Throwback {
  file: TFile;
}

/** Finds, creates, reads and updates daily notes and review snapshots. */
export class DailyNotes {
  private readonly creating = new Map<string, Promise<TFile>>();
  /** Obsidian empties a file's cache for a moment after each write; the last answer stands in. */
  private readonly lastSeen = new WeakMap<TFile, Record<string, unknown>>();

  constructor(
    private readonly app: App,
    private readonly settings: () => MeridiemSettings,
    private readonly store: FrontmatterStore<TFile>,
  ) {}

  path(date: IsoDate): string {
    const { dailyFolder, notePathPattern } = this.settings();
    return normalizePath(dailyNotePath(date, dailyFolder, notePathPattern));
  }

  find(date: IsoDate): TFile | null {
    return this.app.vault.getFileByPath(this.path(date));
  }

  isDaily(file: TFile): boolean {
    return isDailyFrontmatter(this.properties(file));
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
    if (!file) return null;
    const text = await this.app.vault.cachedRead(file);
    const details = extractSectionDetails(text);
    return {
      date,
      data: this.read(file),
      win: details.win,
      tomorrow: details.tomorrow,
      big3Done: details.big3Done,
      big3Total: details.big3Total,
    };
  }

  async loadRange(dates: readonly IsoDate[]): Promise<Map<IsoDate, DayRecord>> {
    const map = new Map<IsoDate, DayRecord>();
    const found = await Promise.all(dates.map((date) => this.readRecord(date)));
    for (const record of found) {
      if (record) map.set(record.date, record);
    }
    return map;
  }

  async uncheckedTasks(date: IsoDate): Promise<UncheckedTask[]> {
    const file = this.find(date);
    if (!file) return [];
    return parseRolloverItems(await this.app.vault.cachedRead(file));
  }

  async ensure(date: IsoDate): Promise<TFile> {
    return this.find(date) ?? (await this.create(date));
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

  async saveSnapshot(summary: PeriodSummary): Promise<TFile> {
    const folder = normalizePath(this.settings().reviewFolder.trim() || 'Reviews');
    await this.ensureFolders(`${folder}/placeholder.md`);
    const slug = `${summary.period}-${summary.start}${summary.period === 'week' ? `-to-${summary.end}` : ''}`;
    const path = normalizePath(`${folder}/${slug}.md`);
    const content = renderReviewMarkdown(summary, this.settings().habitLabel);
    const existing = this.app.vault.getFileByPath(path);
    if (existing) {
      await this.app.vault.modify(existing, content);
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
    await this.app.workspace.getLeaf(newTab).openFile(file);
  }

  private create(date: IsoDate): Promise<TFile> {
    const path = this.path(date);
    // Two quick clicks share one creation instead of racing for the same path.
    let creation = this.creating.get(path);
    if (!creation) {
      creation = this.write(path, date).finally(() => this.creating.delete(path));
      this.creating.set(path, creation);
    }
    return creation;
  }

  private async ensureFolders(path: string): Promise<void> {
    const folders = path.split('/').slice(0, -1);
    for (let depth = 1; depth <= folders.length; depth += 1) {
      const folder = folders.slice(0, depth).join('/');
      if (!this.app.vault.getFolderByPath(folder)) await this.app.vault.createFolder(folder);
    }
  }

  private async write(path: string, date: IsoDate): Promise<TFile> {
    await this.ensureFolders(path);
    const content = noteContent(date, this.settings().defaultCalorieTarget);
    return this.app.vault.create(path, content);
  }

  private properties(file: TFile): Record<string, unknown> | undefined {
    const cache = this.app.metadataCache.getFileCache(file);
    if (cache) this.lastSeen.set(file, cache.frontmatter ?? {});
    return this.lastSeen.get(file);
  }
}
