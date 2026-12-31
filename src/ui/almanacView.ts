import { ItemView, type TFile, type WorkspaceLeaf } from 'obsidian';
import type { Picture } from '../core/pictures';
import type { DayRecord, PeriodSummary } from '../core/rollups';
import type { HabitStreak } from '../core/metrics';
import type { AccentPalette, IsoDate, MeridiemSettings, ReviewPeriod } from '../types';
import { applyPalette, redraw } from './dom';
import type { Loader } from './thumbnails';

export interface AlmanacHost {
  getSettings(): MeridiemSettings;
  openDay(date: IsoDate, newTab?: boolean): Promise<void>;
  readRecord(date: IsoDate): Promise<DayRecord | null>;
  loadRange(dates: readonly IsoDate[]): Promise<Map<IsoDate, DayRecord>>;
  getStreak(date: IsoDate): HabitStreak;
  openCapture(): void;
  openFocusRoom(): Promise<void>;
  openReview(period?: ReviewPeriod, anchor?: IsoDate): Promise<void>;
  saveSnapshot(summary: PeriodSummary): Promise<void>;
  exportData(format: 'csv' | 'json', summary: PeriodSummary): Promise<void>;
  getAccentFor(date: IsoDate): Promise<AccentPalette>;
  /** The file a picture in a day's note is in, or `null`. */
  findPicture(picture: Picture, date: IsoDate): TFile | null;
  /** Another number means that there is something else in the file. */
  photoVersion(file: TFile): number;
  watchThumbnails(scroller: HTMLElement): Loader;
}

export interface Page {
  /** The day whose wallpaper sets the accent. */
  day: IsoDate;
  /** Everything the page shows. The same content is never drawn twice. */
  content: unknown;
  draw: () => void;
}

/** A page that is refreshed often, but only redrawn when it is visible and something changed. */
export abstract class AlmanacView extends ItemView {
  private run = 0;
  private drawn = '';

  constructor(
    leaf: WorkspaceLeaf,
    protected readonly host: AlmanacHost,
  ) {
    super(leaf);
  }

  protected abstract page(): Promise<Page>;

  override async onOpen(): Promise<void> {
    this.contentEl.addClass('mr-scope');
    // Fires when the pane changes width and, unlike `onResize`, whenever a hidden page is shown.
    const seen = new ResizeObserver(() => void this.refresh());
    seen.observe(this.contentEl);
    this.register(() => seen.disconnect());
    await this.refresh();
  }

  override onClose(): Promise<void> {
    this.run += 1;
    this.contentEl.empty();
    return Promise.resolve();
  }

  /** Puts the page on screen. One with fields to type in changes only the parts that differ. */
  protected paint(draw: () => void): void {
    redraw(this.contentEl, draw);
  }

  /** Skips a hidden page, unless it was just asked to show something else (`always`). */
  async refresh(always = false): Promise<void> {
    if (!always && this.drawn !== '' && !this.contentEl.isShown()) return;
    const run = (this.run += 1);
    try {
      const { day, content, draw } = await this.page();
      const palette = await this.host.getAccentFor(day);
      if (run !== this.run) return; // Something newer is on its way.
      const { theme } = this.host.getSettings();
      this.contentEl.toggleClass('mr-theme-light', theme === 'light-paper');
      applyPalette(this.contentEl, palette);
      const width = Math.round(this.contentEl.clientWidth / 16);
      const next = JSON.stringify([content, width]);
      if (next === this.drawn) return;
      this.drawn = next;
      this.paint(draw);
    } catch (error) {
      console.error('Meridiem: could not load', this.getViewType(), error);
    }
  }
}
