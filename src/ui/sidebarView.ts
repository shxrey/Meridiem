import { Keymap, setIcon } from 'obsidian';
import { formatDate, localDay } from '../core/dates';
import { habitValue } from '../core/habits';
import { formatNumber, type HabitStreak } from '../core/metrics';
import { hasEntry, monthGrid, shownRecord, type DayRecord } from '../core/rollups';
import type { IsoDate, MeridiemSettings } from '../types';
import { AlmanacView, type Page } from './almanacView';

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

function dayTooltip(date: IsoDate, record: DayRecord | null, settings: MeridiemSettings): string {
  const base = formatDate(date, 'ddd, MMM D, YYYY');
  if (!record) return base;
  const parts: string[] = [];
  if (record.data.alias) parts.push(record.data.alias);
  if (record.data.habit !== null) {
    parts.push(`${settings.habitLabel}: ${record.data.habit ? 'Clean' : 'Reset'}`);
  }
  const extra = settings.extraHabits.map(({ id }) => habitValue(record.data, id));
  if (extra.some((value) => value !== null)) {
    const clean = extra.filter((value) => value === true).length;
    parts.push(`${clean}/${extra.length} ${extra.length === 1 ? 'habit' : 'habits'}`);
  }
  if (record.data.dayRating !== null) parts.push(`${record.data.dayRating}/10`);
  if (record.data.steps !== null) parts.push(`${formatNumber(record.data.steps)} steps`);
  return parts.length > 0 ? `${base} — ${parts.join(' · ')}` : base;
}

/**
 * Compact matte-charcoal right-sidebar widget with a Monday-first calendar grid,
 * live habit streak pill, today telemetry card, and quick actions.
 */
export class MeridiemSidebarView extends AlmanacView {
  /** The month someone paged to, or `null` to follow today. */
  private month: { year: number; month: number } | null = null;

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
    this.contentEl.addClass('mr-sidebar-view');
    await super.onOpen();
  }

  protected override async page(): Promise<Page> {
    const settings = this.host.getSettings();
    const today = localDay(new Date());
    const [thisYear, thisMonth] = today.split('-').map(Number) as [number, number];
    const { year, month } = this.month ?? { year: thisYear, month: thisMonth };
    const grid = monthGrid(year, month);
    const dates = grid.flat().filter((date): date is IsoDate => date !== null);
    const [records, todayRecord] = await Promise.all([
      this.host.loadRange(dates),
      this.host.readRecord(today),
    ]);
    const streak = this.host.getStreak(today);
    return {
      day: today,
      content: [today, year, month, settings, streak, todayRecord, [...records.values()]],
      draw: () => {
        this.renderHeader(settings, streak, year, month);
        this.renderCalendar(grid, records, today, settings);
        this.renderTodayCard(today, todayRecord);
        this.renderActions(today);
      },
    };
  }

  private turn(year: number, month: number, delta: number): void {
    this.month = shiftYearMonth(year, month, delta);
    void this.refresh();
  }

  private renderHeader(
    settings: MeridiemSettings,
    streak: HabitStreak,
    year: number,
    month: number,
  ): void {
    const head = this.contentEl.createDiv({ cls: 'mr-sb-head' });

    const nav = head.createDiv({ cls: 'mr-sb-month-nav' });
    const prevBtn = nav.createEl('button', {
      cls: 'mr-sb-icon-btn',
      attr: { type: 'button', 'aria-label': 'Previous month' },
    });
    setIcon(prevBtn, 'chevron-left');
    prevBtn.addEventListener('click', () => this.turn(year, month, -1));

    nav.createSpan({
      cls: 'mr-sb-month-label',
      text: monthTitle(year, month),
    });

    const nextBtn = nav.createEl('button', {
      cls: 'mr-sb-icon-btn',
      attr: { type: 'button', 'aria-label': 'Next month' },
    });
    setIcon(nextBtn, 'chevron-right');
    nextBtn.addEventListener('click', () => this.turn(year, month, 1));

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
        const found = records.get(date);
        const record = found && hasEntry(shownRecord(found, settings.sections)) ? found : null;
        const btn = daysEl.createEl('button', {
          cls: `mr-sb-day${date === today ? ' is-today' : ''}${record ? ' is-logged' : ''}`,
          attr: {
            type: 'button',
            title: dayTooltip(date, record, settings),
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
      this.month = null;
      void this.refresh();
      void this.host.openDay(today, Boolean(Keymap.isModEvent(event)));
    });

    const reviewBtn = actions.createEl('button', { cls: 'mr-sb-action', attr: { type: 'button' } });
    setIcon(reviewBtn.createSpan({ cls: 'mr-icon' }), 'calendar-range');
    reviewBtn.createSpan({ text: 'Review' });
    reviewBtn.addEventListener('click', () => {
      void this.host.openReview();
    });

    const focusBtn = actions.createEl('button', { cls: 'mr-sb-action', attr: { type: 'button' } });
    setIcon(focusBtn.createSpan({ cls: 'mr-icon' }), 'sprout');
    focusBtn.createSpan({ text: 'Focus' });
    focusBtn.addEventListener('click', () => void this.host.openFocusRoom());

    const captureBtn = actions.createEl('button', { cls: 'mr-sb-action is-primary', attr: { type: 'button' } });
    setIcon(captureBtn.createSpan({ cls: 'mr-icon' }), 'plus');
    captureBtn.createSpan({ text: 'Capture' });
    captureBtn.addEventListener('click', () => {
      this.host.openCapture();
    });
  }
}
