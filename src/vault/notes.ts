import { normalizePath, type App, type TFile } from 'obsidian';
import { isDailyFrontmatter, noteContent, readDaily } from '../core/daily';
import { dailyNotePath, findDate, throwbackDates, type Throwback } from '../core/dates';
import { habitStreak, type HabitStreak } from '../core/metrics';
import { dayExcerpt, type DayExcerpt } from '../core/tasks';
import type { DailyFrontmatter, IsoDate, MeridiemSettings } from '../types';
import type { FrontmatterStore } from './store';

export interface ThrowbackNote extends Throwback {
  file: TFile;
}

/** Finds, creates and reads daily notes. */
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

  /** Opens the note for a day, writing it first if it doesn't exist. */
  async open(date: IsoDate, newTab = false): Promise<void> {
    const file = this.find(date) ?? (await this.create(date));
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

  private async write(path: string, date: IsoDate): Promise<TFile> {
    const folders = path.split('/').slice(0, -1);
    for (let depth = 1; depth <= folders.length; depth += 1) {
      const folder = folders.slice(0, depth).join('/');
      if (!this.app.vault.getFolderByPath(folder)) await this.app.vault.createFolder(folder);
    }
    const content = noteContent(date, this.settings().defaultCalorieTarget);
    return this.app.vault.create(path, content);
  }

  private properties(file: TFile): Record<string, unknown> | undefined {
    const cache = this.app.metadataCache.getFileCache(file);
    if (cache) this.lastSeen.set(file, cache.frontmatter ?? {});
    return this.lastSeen.get(file);
  }
}
