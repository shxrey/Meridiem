import { Keymap, setIcon, type TFile } from 'obsidian';
import { formatDate, localDay, longTitle, navDates } from '../core/dates';
import { habitValue, nextHabitState } from '../core/habits';
import type { ThrowbackNote } from '../vault/notes';
import type MeridiemPlugin from '../main';
import type { IsoDate } from '../types';
import { Banner } from './banner';
import { applyPalette, clearPalette, nameControl } from './dom';
import { HeroHud } from './hud';

/**
 * Everything above a daily note's own text: wallpaper, navigation, name, metrics and throwback.
 * It lives in the view only. Nothing here is ever written into the note.
 */
export class NoteHeader {
  readonly el: HTMLElement;
  private readonly banner: Banner;
  private readonly hud: HeroHud;
  private readonly habitsBar: HTMLElement;
  private habitsKey = '';
  private readonly nav: Record<'previous' | 'week' | 'next', HTMLButtonElement>;
  private readonly weekStrip: HTMLElement;
  private readonly alias: HTMLInputElement;
  private readonly throwback: HTMLElement;
  private readonly throwbackToggle: HTMLButtonElement;
  private readonly throwbackCount: HTMLElement;
  private readonly throwbackList: HTMLElement;
  private readonly rollover: HTMLElement;
  private readonly rolloverText: HTMLElement;
  private rolloverRun = 0;
  /**
   * Phones and themes pad the scroller differently, and the padding changes again when a phone is
   * rotated. The banner starts at the scroller's edge, so the header has to know the distance.
   */
  private readonly inset = new ResizeObserver(([entry]) => {
    if (!entry) return;
    this.el.setCssProps({ '--mr-inset': getComputedStyle(entry.target).paddingTop });
  });
  private throwbackKey = '';
  private weekKey = '';
  private date: IsoDate | null = null;
  private paint = 0;

  constructor(
    private readonly plugin: MeridiemPlugin,
    readonly file: TFile,
    /** The view's own element, which carries the day's accent for everything inside it. */
    private readonly scope: HTMLElement,
  ) {
    const actions = plugin.actionsFor(file);
    this.el = createDiv({ cls: 'mr-header' });
    this.banner = new Banner(this.el);

    const nav = this.el.createEl('nav', { cls: 'mr-nav' });
    this.nav = {
      previous: this.navButton(nav, 'Yesterday', 'arrow-left'),
      week: this.navButton(nav, 'Week'),
      next: this.navButton(nav, 'Tomorrow', undefined, 'arrow-right'),
    };
    this.weekStrip = this.el.createDiv({ cls: 'mr-week', attr: { role: 'group' } });
    this.weekStrip.hide();
    this.nav.week.setAttribute('aria-expanded', 'false');
    this.nav.week.addEventListener('click', () => {
      const open = !this.weekStrip.isShown();
      this.weekStrip.toggle(open);
      this.nav.week.setAttribute('aria-expanded', String(open));
    });
    this.onOpen(this.nav.previous, () => this.date && navDates(this.date).previous);
    this.onOpen(this.nav.next, () => this.date && navDates(this.date).next);

    this.alias = this.el.createEl('input', {
      cls: 'mr-alias',
      type: 'text',
      placeholder: 'Name this day',
      attr: { autocomplete: 'off', enterkeyhint: 'done' },
    });
    nameControl(this.alias, 'Name this day');
    this.alias.addEventListener('input', () => actions.save({ alias: this.alias.value }));
    this.alias.addEventListener('blur', () => actions.commit());
    this.alias.addEventListener('keydown', (event) => {
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      event.stopPropagation();
      this.alias.blur();
    });

    this.hud = new HeroHud(this.el, actions);
    this.habitsBar = this.el.createDiv({ cls: 'mr-habits-bar', attr: { role: 'group' } });
    nameControl(this.habitsBar, 'Extra habits');
    this.habitsBar.hide();

    this.rollover = this.el.createDiv({ cls: 'mr-rollover' });
    this.rolloverText = this.rollover.createSpan({ cls: 'mr-rollover-text' });
    const rolloverActions = this.rollover.createDiv({ cls: 'mr-rollover-actions' });
    const pullBtn = rolloverActions.createEl('button', {
      cls: 'mr-rollover-btn is-primary',
      text: 'Pull in',
      attr: { type: 'button' },
    });
    const dismissBtn = rolloverActions.createEl('button', {
      cls: 'mr-rollover-btn',
      text: 'Dismiss',
      attr: { type: 'button' },
    });
    pullBtn.addEventListener('click', () => {
      if (!this.date) return;
      pullBtn.disabled = true;
      void this.plugin.pullRollover(this.date).finally(() => (pullBtn.disabled = false));
    });
    dismissBtn.addEventListener('click', () => {
      if (this.date) this.plugin.dismissRollover(this.date);
    });
    this.rollover.hide();

    this.throwback = this.el.createDiv({ cls: 'mr-throwback' });
    this.throwbackToggle = this.throwback.createEl('button', {
      cls: 'mr-throwback-toggle',
      attr: { type: 'button', 'aria-expanded': 'false' },
    });
    setIcon(this.throwbackToggle.createSpan({ cls: 'mr-chevron' }), 'chevron-right');
    this.throwbackToggle.createSpan({ text: 'On this day' });
    this.throwbackCount = this.throwbackToggle.createSpan({ cls: 'mr-muted' });
    this.throwbackList = this.throwback.createDiv({ cls: 'mr-throwback-list' });
    this.throwbackList.hide();
    this.throwbackToggle.addEventListener('click', () => {
      const open = !this.throwbackList.isShown();
      this.throwbackList.toggle(open);
      this.throwbackToggle.setAttribute('aria-expanded', String(open));
      if (open) void this.fillThrowback();
    });
  }

  /** Moves the header to the top of the view's current mode. */
  attach(host: Element): void {
    if (host.firstElementChild === this.el) return;
    host.prepend(this.el);
    this.inset.disconnect();
    const scroller = this.el.closest('.cm-scroller, .markdown-preview-view');
    if (scroller) this.inset.observe(scroller);
  }

  update(): void {
    const { notes, settings } = this.plugin;
    const daily = notes.read(this.file);
    const date = notes.dateOf(this.file);
    if (this.alias.doc.activeElement !== this.alias) this.alias.value = daily.alias;
    this.hud.update(
      daily,
      date ? notes.streak(date) : { today: daily.habit, days: 0, carried: 0 },
      settings,
    );
    this.updateHabits(daily, date);
    if (date !== this.date) {
      this.date = date;
      void this.repaint();
    }
    this.el.toggleClass('has-date', date !== null);
    if (date) {
      this.updateNav(date);
      this.updateThrowback(date);
      void this.updateRollover(date);
    }
  }

  /** Reloads the wallpaper and accent, for a new date or changed settings. */
  async repaint(): Promise<void> {
    const paint = (this.paint += 1);
    const { url, palette } = await this.plugin.wallpapers.forDay(this.date ?? localDay(new Date()));
    if (paint !== this.paint) return; // A newer repaint, or destroy(), has taken over.
    this.banner.show(url);
    applyPalette(this.scope, palette);
  }

  destroy(): void {
    this.paint += 1;
    this.rolloverRun += 1;
    this.inset.disconnect();
    this.el.remove();
    clearPalette(this.scope);
  }

  private updateNav(date: IsoDate): void {
    const { notes, app } = this.plugin;
    const { previous, next, week } = navDates(date);
    const mark = (button: HTMLElement, day: IsoDate): void => {
      const exists = notes.find(day) !== null;
      button.toggleClass('is-missing', !exists);
      button.setAttribute('aria-label', `${exists ? 'Open' : 'Create'} ${longTitle(day)}`);
    };
    mark(this.nav.previous, previous);
    mark(this.nav.next, next);
    this.nav.week.setText(`Week ${week.week}`);

    // Weekly notes aren't Meridiem's yet, but one that already exists is worth a link.
    const weekly = app.metadataCache.getFirstLinkpathDest(week.id, this.file.path);
    const today = localDay(new Date());
    const present = week.days.map((day) => (notes.find(day) ? 1 : 0)).join('');
    const key = [date, today, present, weekly?.path].join('|');
    if (key === this.weekKey) return; // Rebuilding would drop keyboard focus for nothing.
    this.weekKey = key;
    this.weekStrip.empty();
    for (const day of week.days) {
      const button = this.weekStrip.createEl('button', { cls: 'mr-day', attr: { type: 'button' } });
      button.createSpan({ text: formatDate(day, 'ddd') });
      button.createSpan({ cls: 'mr-day-number', text: formatDate(day, 'D') });
      button.toggleClass('is-current', day === date);
      button.toggleClass('is-today', day === today);
      if (day === date) button.setAttribute('aria-current', 'date');
      mark(button, day);
      this.onOpen(button, () => day);
    }
    if (weekly) {
      const link = this.weekStrip.createEl('button', {
        cls: 'mr-weekly-note',
        text: `Open ${week.id}`,
        attr: { type: 'button' },
      });
      link.addEventListener('click', (event) => {
        void app.workspace.getLeaf(Keymap.isModEvent(event)).openFile(weekly);
      });
    }
    const reviewBtn = this.weekStrip.createEl('button', {
      cls: 'mr-weekly-note',
      text: 'Open week review',
      attr: { type: 'button' },
    });
    reviewBtn.addEventListener('click', () => {
      void this.plugin.openReview('week', date);
    });
  }

  private updateHabits(daily: ReturnType<MeridiemPlugin['notes']['read']>, date: IsoDate | null): void {
    const defs = this.plugin.settings.extraHabits;
    if (defs.length === 0) {
      this.habitsBar.hide();
      this.habitsKey = '';
      return;
    }
    this.habitsBar.show();
    const key = defs
      .map((def) => {
        const value = habitValue(daily, def.id);
        const streak = date
          ? this.plugin.notes.extraHabitStreak(date, def.id)
          : { today: value, days: value === true ? 1 : 0, carried: 0 };
        return `${def.id}:${def.label}:${String(value)}:${streak.days}:${streak.carried}`;
      })
      .join('|');
    if (key === this.habitsKey) return;
    this.habitsKey = key;
    this.habitsBar.empty();
    for (const def of defs) {
      const value = habitValue(daily, def.id);
      const streak = date
        ? this.plugin.notes.extraHabitStreak(date, def.id)
        : { today: value, days: value === true ? 1 : 0, carried: 0 };
      const state = value === true ? 'clean' : value === false ? 'reset' : 'unlogged';
      const streakText =
        value === true
          ? `${streak.days} d`
          : value === false
            ? 'Reset'
            : streak.carried > 0
              ? `${streak.carried} d*`
              : '—';
      const pill = this.habitsBar.createEl('button', {
        cls: 'mr-habit-pill',
        attr: {
          type: 'button',
          'data-state': state,
          'aria-pressed': String(value === true),
          title:
            value === true
              ? `${def.label}: clean (${streak.days} d) — click to mark reset`
              : value === false
                ? `${def.label}: reset — click to clear`
                : `${def.label}: not logged — click to mark clean`,
        },
      });
      pill.createSpan({ cls: 'mr-habit-dot', attr: { 'aria-hidden': 'true' } });
      pill.createSpan({ cls: 'mr-habit-name', text: def.label });
      pill.createSpan({ cls: 'mr-habit-streak', text: streakText });
      pill.addEventListener('click', () => {
        const current = habitValue(this.plugin.notes.read(this.file), def.id);
        void this.plugin.setHabit(this.file, def.id, nextHabitState(current));
      });
    }
  }

  private async updateRollover(date: IsoDate): Promise<void> {
    const run = (this.rolloverRun += 1);
    const count = (await this.plugin.rolloverFor(date)).length;
    if (run !== this.rolloverRun) return;
    const label = count === 1 ? '1 unfinished task' : `${count} unfinished tasks`;
    this.rolloverText.setText(`${label} from yesterday`);
    this.rollover.toggle(count > 0);
  }

  private updateThrowback(date: IsoDate): void {
    const found = this.plugin.notes.throwbacks(date);
    const key = found.map(({ file }) => file.path).join('|');
    this.throwbackCount.setText(
      found.length === 0 ? 'No earlier notes yet' : `${found.length} earlier`,
    );
    this.throwbackToggle.disabled = found.length === 0;
    if (found.length === 0) this.throwbackList.hide();
    if (key === this.throwbackKey) return;
    this.throwbackKey = key;
    if (this.throwbackList.isShown()) void this.fillThrowback();
  }

  private async fillThrowback(): Promise<void> {
    if (!this.date) return;
    const { notes } = this.plugin;
    const key = this.throwbackKey;
    const entries = await Promise.all(
      notes.throwbacks(this.date).map(async (note) => ({
        note,
        excerpt: await notes.excerpt(note.file),
      })),
    );
    if (key !== this.throwbackKey) return;
    this.throwbackList.empty();
    for (const { note, excerpt } of entries) this.throwbackEntry(note, excerpt);
  }

  private throwbackEntry(
    note: ThrowbackNote,
    excerpt: { win: string; big3: { text: string; done: boolean }[] },
  ): void {
    const daily = this.plugin.notes.read(note.file);
    const entry = this.throwbackList.createEl('button', {
      cls: 'mr-memory',
      attr: { type: 'button', 'aria-label': `Open ${longTitle(note.date)}` },
    });
    const head = entry.createDiv({ cls: 'mr-memory-head' });
    head.createSpan({ cls: 'mr-memory-when', text: note.label });
    head.createSpan({ cls: 'mr-muted', text: daily.alias || longTitle(note.date) });
    if (daily.dayRating !== null) {
      head.createSpan({ cls: 'mr-memory-rating', text: `${daily.dayRating} / 10` });
    }
    if (excerpt.win) entry.createDiv({ text: excerpt.win });
    for (const { text, done } of excerpt.big3) {
      entry.createDiv({ cls: `mr-memory-task${done ? ' is-done' : ''}`, text });
    }
    if (!excerpt.win && excerpt.big3.length === 0) {
      entry.createDiv({ cls: 'mr-muted', text: 'Nothing written in the Big 3 or Win.' });
    }
    this.onOpen(entry, () => note.date);
  }

  private onOpen(button: HTMLElement, date: () => IsoDate | null): void {
    button.addEventListener('click', (event) => {
      const day = date();
      if (day) void this.plugin.openDay(day, Boolean(Keymap.isModEvent(event)));
    });
  }

  private navButton(
    parent: HTMLElement,
    text: string,
    iconBefore?: string,
    iconAfter?: string,
  ): HTMLButtonElement {
    const button = parent.createEl('button', { cls: 'mr-nav-button', attr: { type: 'button' } });
    if (iconBefore) setIcon(button.createSpan({ cls: 'mr-icon' }), iconBefore);
    button.createSpan({ text });
    if (iconAfter) setIcon(button.createSpan({ cls: 'mr-icon' }), iconAfter);
    return button;
  }
}
