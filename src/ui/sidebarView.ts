import { ItemView, Keymap, setIcon, type WorkspaceLeaf } from 'obsidian';
import { formatDate, localDay } from '../core/dates';
import { formatNumber } from '../core/metrics';
import { monthGrid, type DayRecord } from '../core/rollups';
import type { IsoDate, MeridiemSettings } from '../types';
import type { AlmanacHost } from './reviewView';

export const SIDEBAR_VIEW_TYPE = 'meridiem-sidebar';

const WEEKDAY_HEAD = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;

function monthTitle(year: number, month: number): string {
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
  return formatDate(iso, 'MMMM YYYY');
}

function shiftYearMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const total = year * 12 + (month - 1) + delta;
  return {
    year: Math.floor(total / 12),
    month: (((total % 12) + 12) % 12) + 1,
  };
}

function dayTooltip(date: IsoDate, record: DayRecord | null, habitLabel: string): string {
  const base = formatDate(date, 'ddd, MMM D, YYYY');
  if (!record) return base;
  const parts: string[] = [];
  if (record.data.alias) parts.push(record.data.alias);
  if (record.data.habit !== null) parts.push(`${habitLabel}: ${record.data.habit ? 'Clean' : 'Reset'}`);
  if (record.data.dayRating !== null) parts.push(`${record.data.dayRating}/10`);
  if (record.data.steps !== null) parts.push(`${formatNumber(record.data.steps)} steps`);
  return parts.length > 0 ? `${base} — ${parts.join(' · ')}` : base;
}

/**
 * Compact matte-charcoal right-sidebar widget with a Monday-first calendar grid,
 * live habit streak pill, today telemetry card, and quick actions.
 */
export class MeridiemSidebarView extends ItemView {
  private displayYear: number;
  private displayMonth: number;
  private refreshSeq = 0;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly host: AlmanacHost,
  ) {
    super(leaf);
    const today = localDay(new Date());
    const [year, month] = today.split('-').map(Number) as [number, number];
    this.displayYear = year;
    this.displayMonth = month;
  }

  override getViewType(): string {
    return SIDEBAR_VIEW_TYPE;
  }

  override getDisplayText(): string {
    return 'Meridiem';
  }

  override getIcon(): string {
    return 'sunset';
  }

  override async onOpen(): Promise<void> {
    this.contentEl.addClass('mr-scope', 'mr-sidebar-view');
    await this.refresh();
  }

  override onClose(): Promise<void> {
    this.refreshSeq += 1;
    this.contentEl.empty();
    return Promise.resolve();
  }

  async refresh(): Promise<void> {
    const seq = (this.refreshSeq += 1);
    const settings = this.host.getSettings();
    const today = localDay(new Date());
    const grid = monthGrid(this.displayYear, this.displayMonth);
    const monthDates = grid.flat().filter((d): d is IsoDate => d !== null);

    const [records, palette, externalToday] = await Promise.all([
      this.host.loadRange(monthDates),
      this.host.getAccentFor(today),
      monthDates.includes(today) ? Promise.resolve(null) : this.host.readRecord(today),
    ]);
    if (seq !== this.refreshSeq) return;

    const todayRecord = monthDates.includes(today) ? (records.get(today) ?? null) : externalToday;
    const streak = this.host.getStreak(today);

    this.contentEl.setCssProps({
      '--mr-accent': palette.accent,
      '--mr-accent-glow': palette.glow,
    });

    this.contentEl.empty();
    this.renderHeader(settings, streak);
    this.renderCalendar(grid, records, today, settings);
    this.renderTodayCard(today, todayRecord);
    this.renderActions(today);
  }

  private renderHeader(
    settings: MeridiemSettings,
    streak: ReturnType<AlmanacHost['getStreak']>,
  ): void {
    const head = this.contentEl.createDiv({ cls: 'mr-sb-head' });

    const nav = head.createDiv({ cls: 'mr-sb-month-nav' });
    const prevBtn = nav.createEl('button', {
      cls: 'mr-sb-icon-btn',
      attr: { type: 'button', 'aria-label': 'Previous month' },
    });
    setIcon(prevBtn, 'chevron-left');
    prevBtn.addEventListener('click', () => {
      const shifted = shiftYearMonth(this.displayYear, this.displayMonth, -1);
      this.displayYear = shifted.year;
      this.displayMonth = shifted.month;
      void this.refresh();
    });

    nav.createSpan({
      cls: 'mr-sb-month-label',
      text: monthTitle(this.displayYear, this.displayMonth),
    });

    const nextBtn = nav.createEl('button', {
      cls: 'mr-sb-icon-btn',
      attr: { type: 'button', 'aria-label': 'Next month' },
    });
    setIcon(nextBtn, 'chevron-right');
    nextBtn.addEventListener('click', () => {
      const shifted = shiftYearMonth(this.displayYear, this.displayMonth, 1);
      this.displayYear = shifted.year;
      this.displayMonth = shifted.month;
      void this.refresh();
    });

    const activeCount = streak.today === true ? streak.days : streak.carried;
    const tone = streak.today === true ? 'good' : streak.today === false ? 'reset' : 'idle';
    const pill = head.createDiv({
      cls: 'mr-sb-streak',
      attr: {
        'data-tone': tone,
        title: `${settings.habitLabel} streak`,
      },
    });
    setIcon(pill.createSpan({ cls: 'mr-icon' }), streak.today === false ? 'flame' : 'check-circle-2');
    pill.createSpan({ cls: 'mr-mono', text: `${activeCount} d` });
  }

  private renderCalendar(
    grid: (IsoDate | null)[][],
    records: ReadonlyMap<IsoDate, DayRecord>,
    today: IsoDate,
    settings: MeridiemSettings,
  ): void {
    const cal = this.contentEl.createDiv({ cls: 'mr-sb-cal' });
    const weekdays = cal.createDiv({ cls: 'mr-sb-weekdays' });
    for (const letter of WEEKDAY_HEAD) {
      weekdays.createSpan({ cls: 'mr-sb-weekday', text: letter });
    }

    const daysEl = cal.createDiv({ cls: 'mr-sb-grid' });
    for (const week of grid) {
      for (const date of week) {
        if (!date) {
          daysEl.createDiv({ cls: 'mr-sb-pad', attr: { 'aria-hidden': 'true' } });
          continue;
        }
        const record = records.get(date) ?? null;
        const btn = daysEl.createEl('button', {
          cls: `mr-sb-day${date === today ? ' is-today' : ''}${record ? ' is-logged' : ''}`,
          attr: {
            type: 'button',
            title: dayTooltip(date, record, settings.habitLabel),
          },
        });
        if (date === today) btn.setAttribute('aria-current', 'date');
        btn.createSpan({ cls: 'mr-sb-day-num', text: formatDate(date, 'D') });

        const dots = btn.createDiv({ cls: 'mr-sb-dots', attr: { 'aria-hidden': 'true' } });
        if (record?.data.habit === true) {
          dots.createSpan({ cls: 'mr-sb-dot is-clean' });
        } else if (record?.data.habit === false) {
          dots.createSpan({ cls: 'mr-sb-dot is-reset' });
        }
        if (record && record.data.dayRating !== null) {
          const tier =
            record.data.dayRating >= 8 ? 'high' : record.data.dayRating >= 5 ? 'mid' : 'low';
          dots.createSpan({ cls: 'mr-sb-dot is-rated', attr: { 'data-tier': tier } });
        }

        btn.addEventListener('click', (event) => {
          void this.host.openDay(date, Boolean(Keymap.isModEvent(event)));
        });
      }
    }
  }

  private renderTodayCard(today: IsoDate, record: DayRecord | null): void {
    const card = this.contentEl.createEl('button', {
      cls: 'mr-sb-today',
      attr: { type: 'button' },
    });
    const head = card.createDiv({ cls: 'mr-sb-today-head' });
    head.createSpan({ cls: 'mr-sb-today-title', text: 'Today' });
    head.createSpan({
      cls: 'mr-muted',
      text: record?.data.alias || formatDate(today, 'ddd, MMM D'),
    });

    const stats = card.createDiv({ cls: 'mr-sb-stats' });
    const stat = (label: string, value: string | null): void => {
      const cell = stats.createDiv({ cls: 'mr-sb-stat' });
      cell.createSpan({ cls: 'mr-sb-stat-label', text: label });
      cell.createSpan({
        cls: `mr-sb-stat-value${value === null ? ' is-blank' : ''}`,
        text: value ?? '—',
      });
    };

    const data = record?.data;
    stat('Weight', data && data.weight !== null ? formatNumber(data.weight) : null);
    stat('Steps', data && data.steps !== null ? formatNumber(data.steps) : null);
    stat('Calories', data && data.caloriesIn !== null ? formatNumber(data.caloriesIn) : null);
    stat('Rating', data && data.dayRating !== null ? `${data.dayRating}/10` : null);

    card.addEventListener('click', (event) => {
      void this.host.openDay(today, Boolean(Keymap.isModEvent(event)));
    });
  }

  private renderActions(today: IsoDate): void {
    const actions = this.contentEl.createDiv({ cls: 'mr-sb-actions' });

    const todayBtn = actions.createEl('button', { cls: 'mr-sb-action', attr: { type: 'button' } });
    setIcon(todayBtn.createSpan({ cls: 'mr-icon' }), 'sun');
    todayBtn.createSpan({ text: 'Today' });
    todayBtn.addEventListener('click', (event) => {
      void this.host.openDay(today, Boolean(Keymap.isModEvent(event)));
    });

    const reviewBtn = actions.createEl('button', { cls: 'mr-sb-action', attr: { type: 'button' } });
    setIcon(reviewBtn.createSpan({ cls: 'mr-icon' }), 'calendar-range');
    reviewBtn.createSpan({ text: 'Review' });
    reviewBtn.addEventListener('click', () => {
      void this.host.openReview();
    });

    const captureBtn = actions.createEl('button', { cls: 'mr-sb-action is-primary', attr: { type: 'button' } });
    setIcon(captureBtn.createSpan({ cls: 'mr-icon' }), 'plus');
    captureBtn.createSpan({ text: 'Capture' });
    captureBtn.addEventListener('click', () => {
      this.host.openCapture();
    });
  }
}
