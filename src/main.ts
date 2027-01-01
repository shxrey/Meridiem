import { debounce, MarkdownView, Notice, Plugin, TFile, type Modal } from 'obsidian';
import { readDaily } from './core/daily';
import { addDays, clockTime, formatDate, localDay } from './core/dates';
import { chooseBackend } from './core/estimate';
import { toCsv, toJson } from './core/export';
import { PRIMARY_HABIT_ID, buildHabitPatch, cycleHabit, moodLabel } from './core/habits';
import { RECEIPT_KEY, Unsure, readReceipts, writeReceipts, type LineParts, type PendingSession } from './core/focus';
import { formatNumber } from './core/metrics';
import { addMealToDaily, loggedTotals } from './core/nutrition';
import { hasEntry, periodRange, periodSlug, type DayRecord } from './core/rollups';
import { addDeepWork, createTimerState, formatCountdown, type TimerSnapshot } from './core/timer';
import { heldNumber, metricPatch, parseMeridiemUri } from './core/uri';
import { enterKeymap } from './editor/keymap';
import { decorateReading, foldParts, nudgeEditor, sectionDecorations } from './editor/sections';
import { profileSettings } from './core/profiles';
import { DEFAULT_SETTINGS, MeridiemSettingTab, patchSettings, readSettings, type SettingsPatch } from './settings';
import type { IsoDate, MeridiemSettings, ReviewPeriod } from './types';
import { AlmanacView, type AlmanacHost } from './ui/almanacView';
import { Wallpapers } from './ui/banner';
import { QuickCaptureModal, type CaptureHost, type CaptureTab } from './ui/captureModal';
import { CheckinPanel, type TimerControls } from './ui/checkin';
import { applyPalette } from './ui/dom';
import { keepShortcutsOut } from './ui/fieldKeys';
import { FocusDesk } from './ui/focusDesk';
import { FOCUS_VIEW_TYPE, MeridiemFocusView } from './ui/focusView';
import { NoteHeader } from './ui/header';
import { Journals } from './ui/journals';
import type { FieldActions } from './ui/hud';
import { MealModal, type MealHost } from './ui/mealModal';
import { Photos } from './ui/photos';
import { MeridiemReviewView, REVIEW_VIEW_TYPE, type ReviewState } from './ui/reviewView';
import { SetupModal, type SetupHost } from './ui/setupModal';
import { MeridiemSidebarView, SIDEBAR_VIEW_TYPE } from './ui/sidebarView';
import { DeviceStorage } from './vault/device';
import { DailyNotes } from './vault/notes';
import { FrontmatterStore } from './vault/store';

const DIALOG_CHECK_MS = 400;
/** How often settings are written before this device gives way to whoever keeps writing over them. */
const SAVE_TRIES = 3;

/** Whether two settings files come to the same settings. */
const isSame = (a: object, b: object): boolean => JSON.stringify(readSettings(a)) === JSON.stringify(readSettings(b));

/** The settings file is there, and nobody can say what is in it. So nothing may be written over it. */
class Unreadable extends Error {}

export default class MeridiemPlugin extends Plugin {
  override settings: MeridiemSettings = { ...DEFAULT_SETTINGS };
  notes!: DailyNotes;
  wallpapers!: Wallpapers;
  device!: DeviceStorage;
  photos!: Photos;
  journals!: Journals;
  focus!: FocusDesk;
  private store!: FrontmatterStore<TFile>;
  private statusEl: HTMLElement | null = null;
  private readonly headers = new Map<MarkdownView, NoteHeader>();
  private readonly checkins = new Map<HTMLElement, { panel: CheckinPanel; file: TFile }>();
  private syncFrame = 0;
  /** Saves and settings reloads can still finish after the plugin is turned off. */
  unloaded = false;
  private today: IsoDate = localDay(new Date());
  /** What `checkPlans` last saw. */
  private study = '';
  private modal: Modal | null = null;
  private drawnLook = '';
  private pluginDir = '';
  /** Whether there were no settings yet, which a new install and one nobody ever changed have in common. */
  private hasNoSettings = false;
  /** Settings are saved one after another, each on top of the one before. */
  private saveChain: Promise<void> = Promise.resolve();
  /** Changes to the settings that aren't saved yet, or are on their way. */
  private readonly unsaved = new Set<SettingsPatch>();
  /** What the settings file has, as far as this device knows. Replaced, never changed: a session keeps to one. */
  committed = readSettings(null);
  /** What it is to have, while that is being saved. */
  private draft: MeridiemSettings | null = null;
  /** The newest settings of another device. A save that was on its way can have written over them. */
  private remote: object | null = null;
  /** For each time that another device was heard of and has to wait: the changes here to keep. */
  private readonly held = new Set<SettingsPatch[]>();
  /** Whether these are someone's own. Until then sessions stay on the device: their note can be elsewhere. */
  isRead = false;
  /** A year of notes is too much to look through on every keystroke. */
  private readonly refreshViews = debounce(
    () => {
      for (const type of [REVIEW_VIEW_TYPE, SIDEBAR_VIEW_TYPE, FOCUS_VIEW_TYPE]) {
        for (const { view } of this.app.workspace.getLeavesOfType(type)) {
          if (view instanceof AlmanacView) void view.refresh();
        }
      }
    },
    300,
    true,
  );

  override async onload(): Promise<void> {
    this.device = new DeviceStorage(this.app);
    this.pluginDir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    try {
      await this.takeSettings(await this.readFile());
      this.isRead = true;
    } catch (error) {
      this.settingsFailed(error); // They are the standard ones until the file can be read.
    }
    const settings = (): MeridiemSettings => this.settings;

    this.store = new FrontmatterStore<TFile>({
      write: (file, change) => this.app.fileManager.processFrontMatter(file, change),
      onError: (file, error) => this.saveFailed(file, error),
    });
    this.notes = new DailyNotes(this.app, settings, () => this.committed, this.store, () => this.redrawSections());
    this.photos = new Photos(this);
    this.journals = new Journals(this);
    this.wallpapers = new Wallpapers(this.app, settings, this.manifest.version, this.pluginDir);

    this.focus = new FocusDesk(this);
    this.focus.watch((state) => this.onTimerTick(state));
    // Before anything else can start a session, which would overwrite the saved one.
    this.focus.restore();

    const almanacHost = this.buildAlmanacHost();
    this.registerView(REVIEW_VIEW_TYPE, (leaf) => new MeridiemReviewView(leaf, almanacHost));
    this.registerView(SIDEBAR_VIEW_TYPE, (leaf) => new MeridiemSidebarView(leaf, almanacHost));
    this.registerView(FOCUS_VIEW_TYPE, (leaf) => new MeridiemFocusView(leaf, almanacHost, this));

    this.statusEl = this.addStatusBarItem();
    this.statusEl.addClass('mr-status-item');
    this.statusEl.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey) void this.openReview('week');
      else void this.openDay(localDay(new Date()));
    });

    this.drawnLook = this.sectionLook();
    this.registerEditorExtension([enterKeymap(), sectionDecorations(this)]);
    this.registerMarkdownPostProcessor((el, context) => {
      decorateReading(this, el, context);
      this.queueSync();
    });
    this.addSettingTab(new MeridiemSettingTab(this.app, this));
    this.addCommands();
    keepShortcutsOut(this.app, this);
    this.registerObsidianProtocolHandler('meridiem', (params) => void this.handleUri(params));
    this.watchVault();

    this.app.workspace.onLayoutReady(() => {
      this.rerenderReading();
      this.sync();
      void this.welcome();
    });
  }

  override onunload(): void {
    this.unloaded = true;
    window.cancelAnimationFrame(this.syncFrame);
    this.refreshViews.cancel();
    this.focus.destroy();
    this.closeModal();
    void this.store.flushAll();
    for (const view of [...this.headers.keys()]) this.removeHeader(view);
    this.checkins.clear();
    this.photos.destroy();
    this.journals.destroy();
    this.rerenderReading();
  }

  /** Another device changed the settings: take them over instead of overwriting them later. */
  override async onExternalSettingsChange(): Promise<void> {
    // Also what an earlier one still holds: that can be on its way right now, and land on this.
    const mine = [...new Set([...this.held, ...this.unsaved].flat())];
    this.held.add(mine);
    // Read at once: a save that is on its way has the old settings in it, and can land on these. What
    // they turn off counts from here on. A file that is being written is read below.
    const heard = this.readFile().then(
      (saved) => void (this.remote = saved ?? this.remote),
      () => undefined,
    );
    try {
      await this.inTurn(async () => {
        try {
          await heard;
          const now = await this.look();
          // With nothing of its own to add, this device goes by what the file has by now.
          if (mine.length > 0 && this.remote) await this.merge(this.remote, mine);
          else if (now || mine.length === 0) await this.takeSettings(now);
        } finally {
          this.held.delete(mine);
        }
      });
    } catch (error) {
      this.settingsFailed(error);
    }
    if (this.modal instanceof SetupModal) {
      // Settings from another device came in: this isn't a new vault after all.
      if (this.modal.isFirstRun) this.closeModal();
      else this.modal.refresh();
    }
    await this.showSettings();
  }

  /** What changes how a note's sections are drawn: settings, and which box marks mean done. */
  sectionLook(): string {
    const { sections, currency } = this.settings;
    return JSON.stringify([sections, currency, this.notes.doneMarks]);
  }

  /** Brings open notes in line after a section was turned on or off. */
  private redrawSections(): void {
    if (this.unloaded) return;
    const look = this.sectionLook();
    if (look === this.drawnLook) return;
    this.drawnLook = look;
    this.app.workspace.updateOptions();
    this.rerenderReading();
  }

  /** Puts the sections that are turned on into today's note, where it doesn't have them. */
  async addMissingSections(): Promise<void> {
    try {
      const added = await this.notes.addMissingSections(localDay(new Date()));
      new Notice(
        added.length === 0
          ? 'Today’s note has every section you turned on.'
          : `Added to today’s note: ${added.join(', ')}.`,
      );
    } catch (error) {
      console.error('Meridiem: could not add sections', error);
      new Notice("Meridiem couldn't add the sections. Try again.");
    }
  }

  /**
   * Changes given here only count once they are saved, so none of them can be left half done. They go
   * on top of what the file has by then, which can be more than this device knows of.
   */
  async saveSettings(changes: SettingsPatch): Promise<void> {
    const mine = { ...changes };
    this.unsaved.add(mine);
    try {
      await this.inTurn(async () => {
        try {
          await this.merge(await this.look(), [mine]);
        } catch (error) {
          // Nor are they to go on top of what another device saved meanwhile.
          for (const key of Object.keys(mine)) delete mine[key as keyof SettingsPatch];
          throw error;
        } finally {
          this.unsaved.delete(mine);
          this.recompute();
        }
      });
    } finally {
      await this.showSettings();
    }
  }

  /**
   * Saves changes on top of what the file had. Until the file has both, neither counts as saved: it
   * can still go wrong, and then the file says what does. So it is read again, and when another
   * device wrote to it meanwhile, the changes go on top of that.
   */
  private async merge(saved: object | null, changes: readonly SettingsPatch[]): Promise<void> {
    try {
      for (let tries = 1; ; tries += 1) {
        this.moveOldKey(saved);
        const draft = changes.reduce(patchSettings, saved ? readSettings(saved) : this.committed);
        this.draft = draft;
        this.recompute();
        await this.saveData(draft);
        saved = await this.look(draft);
        if (saved && isSame(saved, draft)) {
          this.committed = draft;
          break;
        }
        if (tries === SAVE_TRIES) throw new Error('Written over.');
      }
      this.hasNoSettings = false;
      this.known();
    } catch (error) {
      const now = await this.readFile().catch(() => null);
      if (now) {
        this.committed = readSettings(now);
        this.known();
      }
      throw error;
    } finally {
      this.draft = null;
      this.recompute();
    }
  }

  /** For what someone changes with a switch or in a field: they hear of it when it can't be saved. */
  changeSettings(changes: SettingsPatch): Promise<void> {
    return this.hear(this.saveSettings(changes));
  }

  hear(saving: Promise<void>): Promise<void> {
    return saving.catch((error) => this.settingsFailed(error));
  }

  private settingsFailed(error: unknown): void {
    console.error('Meridiem: could not read or save the settings', error);
    new Notice(
      error instanceof Unreadable
        ? 'Meridiem can’t read its settings in data.json. It leaves that file as it is, so no change to a setting is saved. Restore the file, or delete it to start over.' +
            (this.isRead ? '' : ' Focus sessions wait on this device until then.')
        : 'Meridiem couldn’t save that setting. Try again.',
    );
  }

  /**
   * What counts now is always the file's settings with every change on top that still waits for its
   * turn. This works that out again, so a change that failed leaves nothing behind.
   */
  private recompute(): void {
    Object.assign(this.settings, [...this.unsaved].reduce(patchSettings, this.draft ?? this.committed));
  }

  /** The parts of a note that sessions go to: only what is saved as on, and isn't being turned off. */
  get sessionParts(): LineParts {
    const remote = this.remote ? readSettings(this.remote) : {};
    const all: SettingsPatch[] = [this.committed, this.draft ?? {}, remote, ...this.unsaved];
    return {
      study: all.every(({ sections }) => sections?.study !== false),
      focus: all.every(({ logFocusHistory }) => logFocusHistory !== false),
    };
  }

  /** What waited for the settings can go on. */
  private known(): void {
    if (this.isRead) return;
    this.isRead = true;
    void this.focus.flush();
  }

  /** Tries again to read settings that couldn't be read at the start, and says whether they are known. */
  async knowSettings(): Promise<boolean> {
    if (this.isRead) return true;
    try {
      await this.inTurn(async () => {
        const saved = await this.readFile();
        if (saved) await this.takeSettings(saved);
      });
      await this.showSettings();
    } catch {
      // It was said at the start, and is tried again with the next session.
    }
    return this.isRead;
  }

  private async showSettings(): Promise<void> {
    this.redrawSections();
    this.sync();
    await this.repaint();
  }

  /** The settings file, or `null` when there is none. Throws for one that is there but can't be read. */
  private async readFile(): Promise<object | null> {
    const saved: unknown = await this.loadData().catch((error: unknown) => {
      throw new Unreadable(String(error));
    });
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) return saved;
    if (await this.app.vault.adapter.exists(`${this.pluginDir}/data.json`)) throw new Unreadable();
    return null;
  }

  /** Reads the file, and notes what it has from another device: anything but what was saved here. */
  private async look(ours: object = this.committed): Promise<object | null> {
    const before = this.remote;
    // One that is being written can't be read for a moment.
    const saved = await this.readFile().catch(() => this.readFile());
    // What was heard meanwhile is newer.
    if (saved && this.remote === before && !isSame(saved, ours)) this.remote = saved;
    return saved;
  }

  private inTurn(run: () => Promise<void>): Promise<void> {
    const done = this.saveChain.then(run).finally(() => {
      if (this.held.size === 0) this.remote = null; // By now it is in the settings, or given up.
    });
    this.saveChain = done.catch(() => undefined);
    return done;
  }

  /** Reloads wallpapers and accents in every open daily note. */
  async repaint(): Promise<void> {
    await Promise.all([...this.headers.values()].map((header) => header.repaint()));
  }

  async openDay(date: IsoDate, newTab = false): Promise<void> {
    try {
      await this.notes.open(date, newTab);
    } catch (error) {
      console.error('Meridiem: could not open', date, error);
      new Notice(
        `Meridiem couldn't create ${this.notes.path(date)}. Check the folder and path pattern in settings.`,
      );
    }
  }

  /** Without a period, a review that is already open comes back the way it was left. */
  async openReview(period?: ReviewPeriod, anchor?: IsoDate): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(REVIEW_VIEW_TYPE)[0];
    const leaf = existing ?? this.app.workspace.getLeaf('tab');
    if (!existing || period) {
      const state: ReviewState = { period: period ?? 'week', anchor: anchor ?? null };
      await leaf.setViewState({ type: REVIEW_VIEW_TYPE, active: true, state });
    }
    await this.app.workspace.revealLeaf(leaf);
    // Revealing alone leaves the keyboard, and the next day opened, in the tab behind it.
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
  }

  async openFocusRoom(): Promise<void> {
    const { workspace } = this.app;
    const existing = workspace.getLeavesOfType(FOCUS_VIEW_TYPE)[0];
    const leaf = existing ?? workspace.getLeaf('tab');
    if (!existing) await leaf.setViewState({ type: FOCUS_VIEW_TYPE, active: true });
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
  }

  async openSidebar(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(SIDEBAR_VIEW_TYPE)[0];
    const leaf = existing ?? this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    if (!existing) await leaf.setViewState({ type: SIDEBAR_VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  /** Shows the setup guide once, in a vault that never had Meridiem in it. */
  private async welcome(): Promise<void> {
    if (!this.hasNoSettings || !this.device.canRemember || this.device.get('setup-seen')) return;
    if (await this.notes.hasAny()) return;
    // Looking through a large vault takes a while. Whatever someone opened since then goes first.
    while (!this.unloaded && this.isInDialog()) await sleep(DIALOG_CHECK_MS);
    if (this.unloaded || !this.hasNoSettings) return;
    this.device.set('setup-seen', true);
    this.openSetup(true);
  }

  /** Whether a dialog is open, ours or not. Obsidian puts the next one in the window in front. */
  private isInDialog(): boolean {
    return !!this.modal?.containerEl.isConnected || activeDocument.querySelector('.modal-container') !== null;
  }

  openSetup(isFirstRun = false, onSaved = (): void => undefined): void {
    const host: SetupHost = {
      isFirstRun,
      getSettings: () => this.settings,
      hasWallpapers: () => this.wallpapers.hasPack(),
      downloadWallpapers: async () => {
        const worked = await this.downloadWallpapers();
        if (worked) this.paintModal();
        return worked;
      },
      apply: async (profile, theme) => {
        try {
          await this.saveSettings({ ...(profile && profileSettings(profile)), ...(theme && { theme }) });
        } catch (error) {
          console.error('Meridiem: could not save the setup', error);
          new Notice("Meridiem couldn't save your choices. Try again.");
          return false;
        }
        onSaved();
        return true;
      },
      openToday: () => this.openDay(localDay(new Date())),
    };
    this.openModal(new SetupModal(this.app, host));
  }

  /** Fetches the built-in wallpapers, and says so either way. */
  async downloadWallpapers(): Promise<boolean> {
    try {
      await this.wallpapers.downloadPack();
      await this.repaint();
      new Notice('Wallpapers downloaded.');
      return true;
    } catch (error) {
      console.error('Meridiem: wallpaper download failed', error);
      new Notice("The wallpapers couldn't be downloaded. Check your connection and try again.");
      return false;
    }
  }

  openCapture(tab: CaptureTab = 'todo'): void {
    this.openModal(new QuickCaptureModal(this.app, this.buildCaptureHost(), tab));
  }

  openMealModal(file?: TFile): void {
    const today = localDay(new Date());
    const day = file ? this.notes.dateOf(file) : today;
    const host: MealHost = {
      title: !day || day === today ? 'Add meal' : `Add meal for ${formatDate(day, 'ddd, MMM D')}`,
      day: day ?? today,
      getSettings: () => this.settings,
      getBackend: () => chooseBackend(this.settings, this.device.geminiKey),
      getCurrent: () => {
        // Looking is free: the note is only created once there is a meal to put in it.
        const note = file ?? this.notes.find(today);
        if (note) return this.notes.read(note);
        return readDaily({ caloriesTarget: this.settings.defaultCalorieTarget });
      },
      applyMeal: async (meal) => {
        const note = file ?? (await this.notes.ensure(today));
        const totals = await this.store.amend(note, (now) =>
          loggedTotals(addMealToDaily(readDaily(now), meal)),
        );
        if (this.settings.logMealHistory) {
          try {
            // The clock only says when a meal was eaten if it is logged on the same day.
            await this.notes.appendMeal(note, meal, day === today ? clockTime(new Date()) : '');
          } catch (error) {
            // The totals are in already, so asking to try again would count the meal twice.
            console.error('Meridiem: could not write to the meals table', error);
            new Notice("The day's totals are saved, but the meal couldn't be added to its list.");
          }
        }
        this.refresh();
        return totals;
      },
      readMeals: async () => {
        const note = file ?? this.notes.find(today);
        return note ? this.notes.readMeals(note) : [];
      },
      applyImport: async (values) => {
        const note = file ?? (await this.notes.ensure(today));
        const saved = await this.store.amend(note, () => values);
        this.refresh();
        return saved;
      },
      savePresets: (presets) => this.saveSettings({ mealPresets: presets }),
    };
    this.openModal(new MealModal(this.app, host));
  }

  /** Yesterday's open tasks, when today's note should offer them. */
  async rolloverFor(date: IsoDate): Promise<string[]> {
    const wanted =
      this.settings.showRolloverPrompt &&
      date === localDay(new Date()) &&
      this.device.get('rollover-handled') !== date;
    return wanted ? this.notes.rollover(date) : [];
  }

  async pullRollover(date: IsoDate): Promise<void> {
    try {
      const added = await this.notes.pullRollover(date);
      this.dismissRollover(date);
      new Notice(
        added === 0
          ? 'Yesterday’s tasks are already in this note.'
          : `Pulled ${added === 1 ? '1 task' : `${added} tasks`} from yesterday.`,
      );
    } catch (error) {
      console.error('Meridiem: could not pull in tasks', error);
      new Notice("Meridiem couldn't add yesterday's tasks. Try again.");
    }
  }

  /** Settles the question for the day, in every pane and after a restart. */
  dismissRollover(date: IsoDate): void {
    this.device.set('rollover-handled', date);
    this.refresh();
  }

  /** Moves an extra habit on: clean, reset, then back to not logged. */
  async cycleHabit(file: TFile, id: string): Promise<void> {
    try {
      await this.store.amend(file, (raw) => cycleHabit(raw, id));
      this.refresh();
    } catch (error) {
      this.saveFailed(file, error);
    }
  }

  private saveFailed(file: TFile, error: unknown): void {
    console.error('Meridiem: could not save', file.path, error);
    new Notice(
      `Meridiem couldn't save to ${file.basename}. Check the note's properties for a typo, then edit the value again.`,
    );
  }

  /** Handles `obsidian://meridiem?...` deep links for phone widgets and launchers. */
  async handleUri(params: Record<string, string | undefined>): Promise<void> {
    const action = parseMeridiemUri(params);
    if ('error' in action) {
      new Notice(action.error);
      return;
    }
    // A link that opens Obsidian can get here before the vault knows its files.
    await this.whenReady();
    if (this.unloaded) return; // Turned off while the link was waiting.
    const today = localDay(new Date());
    try {
      switch (action.kind) {
        case 'open-today':
          await this.openDay(today);
          return;
        case 'add-todo':
          await this.notes.appendTodos(today, [action.text]);
          new Notice('Added to today’s to-do list.');
          return;
        case 'add-note': {
          const time = clockTime(new Date());
          await this.notes.appendScratchpad(today, action.text, time);
          new Notice(`Added note at ${time}.`);
          return;
        }
        case 'log-metric': {
          const file = await this.notes.ensure(today);
          const saved = await this.store.amend(file, (raw) => metricPatch(raw, action));
          this.refresh();
          const updated = saved[action.field];
          new Notice(
            typeof updated === 'number'
              ? `Logged ${action.field}: ${formatNumber(updated)}.`
              : `Nothing logged: ${action.field} would go past its limit.`,
          );
          return;
        }
        case 'set-habit': {
          const { id, state } = action;
          const { habitLabel, extraHabits } = this.settings;
          const primary = { id: PRIMARY_HABIT_ID, label: habitLabel };
          const habit = [primary, ...extraHabits].find((item) => item.id === id);
          if (!habit) {
            new Notice(`Unknown habit "${id}". Add it in Meridiem settings first.`);
            return;
          }
          const file = await this.notes.ensure(today);
          await this.store.amend(file, (raw) => buildHabitPatch(raw, id, state));
          this.refresh();
          const stateText = state === null ? 'cleared' : state ? 'clean' : 'reset';
          new Notice(`${habit.label}: ${stateText}.`);
          return;
        }
        case 'set-mood': {
          const file = await this.notes.ensure(today);
          await this.store.amend(file, () => ({ mood: action.value }));
          this.refresh();
          new Notice(action.value ? `Mood: ${moodLabel(action.value)}.` : 'Mood cleared.');
          return;
        }
        case 'start-focus': {
          const { focus } = this;
          const { timer } = focus;
          timer.completeIfDue();
          // Starting over would throw away focus that hasn't been logged yet. A break can go.
          if (!focus.isFocusing) {
            const hasStarted = await focus.startFrom(action);
            if (this.unloaded) return;
            new Notice(
              hasStarted
                ? `Focus timer started (${timer.getState().durationSeconds / 60} min).`
                : 'The timer changed while that link was opening, so it was left as it is.',
            );
            return;
          }
          const { status, remainingSeconds } = timer.getState();
          timer.resume();
          const verb = status === 'paused' ? 'resumed' : 'is already running';
          new Notice(`Focus timer ${verb} (${formatCountdown(remainingSeconds)} left).`);
          return;
        }
        case 'log-focus':
          await this.focus.logElsewhere(action);
          return;
      }
    } catch (error) {
      console.error('Meridiem: URI action failed', action, error);
      new Notice("Meridiem couldn't run that link. Check today's note and try again.");
    }
  }

  actionsFor(file: TFile): FieldActions {
    return {
      save: (patch) => {
        this.store.set(file, patch);
        this.refresh();
      },
      commit: () => void this.store.flush(file),
      openMeals: () => this.openMealModal(file),
    };
  }

  mountCheckin(file: TFile): HTMLElement {
    const { focus } = this;
    const controls: TimerControls = {
      getState: () => this.checkinTimer(),
      start: () => focus.startFocus(),
      pause: () => focus.pause(),
      resume: () => focus.timer.resume(),
      end: () => (focus.isFocusing ? focus.confirmEnd() : focus.skipBreak()),
      openRoom: () => void this.openFocusRoom(),
    };
    const panel = new CheckinPanel(createFragment(), this.actionsFor(file), controls);
    panel.update(this.notes.read(file), this.settings);
    this.checkins.set(panel.el, { panel, file });
    return panel.el;
  }

  unmountCheckin(el: HTMLElement): void {
    this.checkins.delete(el);
  }

  /** The check-in and the command only ever start focus. A break that is due waits in the focus room. */
  private checkinTimer(state = this.focus.timer.getState()): TimerSnapshot {
    return state.status === 'idle' ? createTimerState(this.settings.defaultFocusMinutes) : state;
  }

  /** Resolves once the vault knows its files. */
  whenReady(): Promise<void> {
    return new Promise((resolve) => this.app.workspace.onLayoutReady(resolve));
  }

  private async takeSettings(saved: object | null): Promise<void> {
    this.hasNoSettings = !saved;
    this.committed = readSettings(saved);
    this.recompute();
    if (saved && this.focus) this.known(); // At the start nothing waits yet.
    if (!this.moveOldKey(saved)) return;
    const nothing = {}; // So that whatever another device writes meanwhile is saved again.
    this.unsaved.add(nothing);
    await this.saveData(this.committed).finally(() => this.unsaved.delete(nothing));
  }

  /** An early build kept the key in this file, which sync services copy around. Says if it was there. */
  private moveOldKey(saved: object | null): boolean {
    const oldKey = (saved as { geminiApiKey?: unknown } | null)?.geminiApiKey;
    if (typeof oldKey === 'string' && oldKey !== '' && this.device.geminiKey === '') {
      this.device.setGeminiKey(oldKey);
    }
    return oldKey !== undefined;
  }

  private buildAlmanacHost(): AlmanacHost {
    return {
      getSettings: () => this.settings,
      openDay: (date, newTab) => this.openDay(date, newTab),
      readRecord: (date) => this.notes.readRecord(date),
      loadRange: (dates) => this.notes.loadRange(dates),
      getStreak: (date) => this.notes.streak(date),
      openCapture: () => this.openCapture('todo'),
      openFocusRoom: () => this.openFocusRoom(),
      openReview: (period, anchor) => this.openReview(period, anchor),
      saveSnapshot: async (summary) => {
        try {
          const file = await this.notes.saveSnapshot(summary);
          new Notice(`Saved ${file.path}`);
          await this.app.workspace.getLeaf('tab').openFile(file);
        } catch (error) {
          console.error('Meridiem: could not save the review', error);
          new Notice("Meridiem couldn't save this review. Check the reviews folder in settings.");
        }
      },
      // Read again, because the review leaves out what is turned off and an export doesn't.
      exportData: (format, summary) =>
        this.exportRecords(format, periodSlug(summary), async () => {
          const { dates } = periodRange(summary.start, summary.period);
          return [...(await this.notes.loadRange(dates)).values()].filter(hasEntry);
        }),
      getAccentFor: async (date) => (await this.wallpapers.forDay(date)).palette,
      findPicture: (picture, date) => this.photos.files.find(picture, this.notes.path(date)),
      photoVersion: (file) => this.photos.thumbnails.versionOf(file),
      watchThumbnails: (scroller) => this.photos.thumbnails.watch(scroller),
    };
  }

  private closeModal(): void {
    if (this.modal?.containerEl.isConnected) this.modal.close();
    this.modal = null;
  }

  /** One Meridiem dialog at a time, in the current theme and today's accent. */
  openModal(modal: Modal): void {
    this.closeModal();
    this.modal = modal;
    modal.modalEl.toggleClass('mr-theme-light', this.settings.theme === 'light-paper');
    modal.open();
    this.paintModal();
  }

  /** Gives the open dialog the accent of today's wallpaper. */
  private paintModal(): void {
    const { modal } = this;
    void this.wallpapers
      .forDay(localDay(new Date()))
      .then(({ palette }) => modal && applyPalette(modal.modalEl, palette));
  }

  private async exportRecords(
    format: 'csv' | 'json',
    name: string,
    load: () => Promise<DayRecord[]>,
  ): Promise<void> {
    try {
      const records = await load();
      const content = format === 'csv' ? toCsv(records) : toJson(records);
      const path = await this.notes.writeExport(`meridiem-export-${name}.${format}`, content);
      new Notice(`Exported ${records.length === 1 ? '1 day' : `${records.length} days`} to ${path}`);
    } catch (error) {
      console.error('Meridiem: export failed', error);
      new Notice("Meridiem couldn't write the export. Close the file if it is open elsewhere, then try again.");
    }
  }

  private buildCaptureHost(): CaptureHost {
    // The numbers on screen belong to the day the dialog was opened, even if midnight passes.
    const opened = localDay(new Date());
    return {
      getSettings: () => this.settings,
      getTodayData: () => {
        const file = this.notes.find(opened);
        if (file) return this.notes.read(file);
        return readDaily({ caloriesTarget: this.settings.defaultCalorieTarget });
      },
      addTodo: async (item, day) => {
        await this.notes.appendTodos(day, [item]);
      },
      addScratchpad: async (note, timestamp, day) => {
        await this.notes.appendScratchpad(day, note, timestamp);
      },
      addExpense: (line, day) => this.notes.appendExpense(day, line),
      saveTodayPatch: async (patch) => {
        const file = await this.notes.ensure(opened);
        this.store.set(file, patch);
        const saved = await this.store.flush(file);
        this.refresh();
        return saved;
      },
      openMealModal: () => this.openMealModal(),
      openToday: () => this.openDay(localDay(new Date())),
    };
  }

  private onTimerTick(state: TimerSnapshot): void {
    for (const { panel } of this.checkins.values()) panel.updateTimer(this.checkinTimer(state));
    this.updateStatusBar(state);
  }

  /**
   * Adds focused time to the day it ended on, with a receipt, and says what that day comes to and how
   * much of it was added: a day has no more than 24 hours. `begin` hears what it was right before it
   * changes, and can still stop it by throwing. Throws `Unsure` when an earlier try, which found
   * `from`, may have got through.
   */
  async addFocusHours(
    { id, day, hours, from }: PendingSession,
    saved: MeridiemSettings,
    begin: (from: number | null) => void,
  ): Promise<{ total: number; added: number }> {
    const file = await this.notes.ensure(day, saved);
    const add = (held: number | null): number => Math.max(held ?? 0, addDeepWork(held, hours));
    const since = (held: number | null): number => Math.round((add(held) - (held ?? 0)) * 100) / 100;
    let done = { total: 0, added: 0 };
    await this.store.amend(file, (now) => {
      const receipts = readReceipts(now[RECEIPT_KEY]);
      if (receipts?.includes(id)) {
        done = { total: readDaily(now).deepWorkHours ?? 0, added: since(from ?? null) };
        return {};
      }
      const held = heldNumber(now, 'deepWorkHours');
      if (from !== undefined && held !== from) throw new Unsure(held);
      begin(held);
      done = { total: add(held), added: since(held) };
      // Someone else's property of that name stays as it is. Without a receipt, a crash right here
      // only means that they are asked.
      const receipt = receipts && { [RECEIPT_KEY]: writeReceipts([...receipts, id]) };
      return { deepWorkHours: done.total, ...receipt };
    });
    return done;
  }

  private updateStatusBar(timerState: TimerSnapshot = this.focus.timer.getState()): void {
    if (!this.statusEl) return;
    if (!this.settings.showStatusBar) {
      this.statusEl.hide();
      return;
    }
    this.statusEl.show();
    if (timerState.status !== 'idle') {
      const what = timerState.phase === 'focus' ? 'Focus ' : 'Break ';
      const prefix = timerState.status === 'paused' ? 'Paused ' : what;
      this.statusEl.setText(`${prefix}${formatCountdown(timerState.remainingSeconds)}`);
      this.statusEl.toggleClass('is-timer', true);
      return;
    }
    this.statusEl.toggleClass('is-timer', false);
    const today = localDay(new Date());
    const file = this.notes.find(today);
    const parts: string[] = [];
    if (file) {
      const data = this.notes.read(file);
      if (data.steps !== null) parts.push(`${formatNumber(data.steps)} steps`);
      const streak = this.notes.streak(today);
      if (streak.days > 0) parts.push(`${streak.days}d`);
      else if (streak.carried > 0) parts.push(`${streak.carried}d*`);
      if (data.weight !== null) parts.push(`${formatNumber(data.weight)}`);
    }
    this.statusEl.setText(parts.length > 0 ? parts.join(' · ') : 'Meridiem');
  }

  private addCommands(): void {
    const today = (): IsoDate => localDay(new Date());
    this.addRibbonIcon('sunset', "Open today's note", (event) => {
      void this.openDay(today(), event.ctrlKey || event.metaKey);
    });
    this.addRibbonIcon('sprout', 'Open focus room', () => void this.openFocusRoom());
    this.addCommand({
      id: 'open-focus-room',
      name: 'Open focus room',
      callback: () => void this.openFocusRoom(),
    });
    this.addCommand({
      id: 'open-today',
      name: "Open today's note",
      callback: () => void this.openDay(today()),
    });
    this.addCommand({
      id: 'quick-capture',
      name: 'Quick capture',
      callback: () => this.openCapture('todo'),
    });
    this.addCommand({
      id: 'log-meal',
      name: 'Log a meal',
      callback: () => this.openMealModal(),
    });
    const whenOn = (id: string, name: string, on: () => boolean, run: () => void): void => {
      this.addCommand({
        id,
        name,
        checkCallback: (checking) => {
          if (on() && !checking) run();
          return on();
        },
      });
    };
    whenOn(
      'log-expense',
      'Log an expense',
      () => this.settings.sections.expenses,
      () => this.openCapture('expense'),
    );
    whenOn(
      'add-sections',
      'Add missing sections to today’s note',
      () => Object.values(this.settings.sections).includes(true),
      () => void this.addMissingSections(),
    );
    this.addCommand({
      id: 'seed-recurring',
      name: 'Seed recurring tasks',
      callback: () => {
        void (async () => {
          try {
            const added = await this.notes.seedRecurring(today());
            new Notice(
              added === 0
                ? 'No missing recurring tasks for today.'
                : `Added ${added === 1 ? '1 recurring task' : `${added} recurring tasks`}.`,
            );
          } catch (error) {
            console.error('Meridiem: could not seed recurring tasks', error);
            new Notice("Meridiem couldn't add recurring tasks. Try again.");
          }
        })();
      },
    });
    this.addCommand({
      id: 'open-review-week',
      name: 'Open weekly review',
      callback: () => void this.openReview('week'),
    });
    this.addCommand({
      id: 'open-review-month',
      name: 'Open monthly atlas',
      callback: () => void this.openReview('month'),
    });
    this.addCommand({
      id: 'open-review-year',
      name: 'Open year in pixels',
      callback: () => void this.openReview('year'),
    });
    this.addCommand({
      id: 'open-sidebar',
      name: 'Open sidebar calendar',
      callback: () => void this.openSidebar(),
    });
    this.addCommand({
      id: 'toggle-focus-timer',
      name: 'Start or pause focus timer',
      callback: () => {
        const { timer } = this.focus;
        timer.completeIfDue();
        if (!this.focus.isFocusing) {
          this.focus.startFocus();
          new Notice(`Focus timer started (${timer.getState().durationSeconds / 60} min).`);
        } else if (timer.getState().status === 'running') {
          if (this.focus.pause()) new Notice('Focus timer paused.');
        } else {
          timer.resume();
          new Notice('Focus timer resumed.');
        }
      },
    });
    for (const format of ['csv', 'json'] as const) {
      this.addCommand({
        id: `export-${format}`,
        name: `Export all daily data to ${format.toUpperCase()}`,
        callback: () =>
          void this.exportRecords(format, `all-${today()}`, () => this.notes.allRecords()),
      });
    }
    const step = (id: string, name: string, days: number): void => {
      this.addCommand({
        id,
        name,
        checkCallback: (checking) => {
          const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
          const date = file && this.notes.isDaily(file) ? this.notes.dateOf(file) : null;
          if (date && !checking) void this.openDay(addDays(date, days));
          return date !== null;
        },
      });
    };
    step('open-previous', 'Open the previous day', -1);
    step('open-next', 'Open the next day', 1);
  }

  private watchVault(): void {
    const { workspace, metadataCache, vault } = this.app;
    const queue = (): void => this.queueSync();
    this.registerEvent(workspace.on('layout-change', queue));
    this.registerEvent(workspace.on('file-open', queue));
    this.registerEvent(workspace.on('editor-paste', (...args) => this.photos.take(...args)));
    this.registerEvent(workspace.on('editor-drop', (...args) => this.photos.take(...args)));
    this.registerEvent(vault.on('create', queue));
    this.registerEvent(vault.on('rename', queue));
    this.registerEvent(
      vault.on('modify', (file) => {
        // A photo that was edited. Notes come in below, once Obsidian has read them again.
        if (!(file instanceof TFile) || file.extension === 'md') return;
        this.photos.thumbnails.forget(file);
        this.queueSync();
      }),
    );
    this.registerEvent(
      vault.on('delete', (file) => {
        if (file instanceof TFile) {
          this.store.forget(file);
          this.journals.forget(file);
          this.photos.thumbnails.forget(file);
        }
        this.queueSync();
      }),
    );
    this.registerEvent(
      metadataCache.on('changed', (file, data) => {
        const isCurrent = async (): Promise<boolean> => (await vault.cachedRead(file)) === data;
        void this.store.settle(file, isCurrent).then(queue, queue);
      }),
    );
    this.registerEvent(workspace.on('quit', (tasks) => tasks.addPromise(this.saveAll())));
    // The main window's own document: the plugin may be turned on from a separate settings window.
    this.registerDomEvent(workspace.containerEl.doc, 'visibilitychange', () => {
      void this.saveAll();
      this.checkDay();
    });
    this.registerInterval(window.setInterval(() => this.checkDay(), 30_000));
  }

  private async saveAll(): Promise<void> {
    await Promise.all([this.focus.settled(), this.saveChain, this.store.flushAll(), this.journals.flushAll()]);
  }

  /** Moves "today" along at midnight: the status bar, the calendar and the rollover prompt. */
  private checkDay(): void {
    const today = localDay(new Date());
    if (today === this.today) return void this.checkPlans();
    this.today = today;
    this.refresh();
  }

  /** A block in the schedule turns into study time when it ends, without the note changing. */
  private async checkPlans(): Promise<void> {
    if (!this.settings.sections.study) return;
    const days = await this.notes.loadRange([addDays(this.today, -1), this.today]);
    const study = JSON.stringify([...days.values()].map((day) => day.study));
    if (study === this.study) return;
    this.study = study;
    this.refreshViews();
  }

  private queueSync(): void {
    window.cancelAnimationFrame(this.syncFrame);
    this.syncFrame = window.requestAnimationFrame(() => this.sync());
  }

  /** Makes every open view match its file: a header on daily notes, nothing anywhere else. */
  private sync(): void {
    if (this.unloaded) return;
    void this.notes.readDoneMarks(); // The editor's totals go by them, and can't wait for them.
    const current = new Set<MarkdownView>();
    const isLight = this.settings.theme === 'light-paper';
    for (const { view } of this.app.workspace.getLeavesOfType('markdown')) {
      if (!(view instanceof MarkdownView) || !view.file || !this.notes.isDaily(view.file)) continue;
      const reading = view.getMode() === 'preview';
      if (!reading && view.getState().source === true) continue;
      const host = view.contentEl.querySelector(
        reading ? '.markdown-reading-view .mod-header' : '.markdown-source-view .cm-sizer',
      );
      current.add(view);
      let header = this.headers.get(view);
      if (header && header.file !== view.file) {
        this.removeHeader(view);
        header = undefined;
      }
      if (!host) continue;
      if (!header) {
        header = new NoteHeader(this, view.file, view.contentEl);
        this.headers.set(view, header);
        view.contentEl.addClass('mr-scope');
        nudgeEditor(view.contentEl);
      }
      view.contentEl.toggleClass('mr-theme-light', isLight);
      header.attach(host);
    }
    for (const view of [...this.headers.keys()]) if (!current.has(view)) this.removeHeader(view);
    this.refresh();
  }

  /** Brings everything on screen in line with the notes. */
  refresh(): void {
    if (this.unloaded) return;
    for (const header of this.headers.values()) header.update();
    for (const { panel, file } of this.checkins.values()) {
      panel.update(this.notes.read(file), this.settings);
    }
    this.photos.refresh();
    this.journals.refresh();
    foldParts(this);
    this.updateStatusBar();
    this.refreshViews();
  }

  private removeHeader(view: MarkdownView): void {
    this.headers.get(view)?.destroy();
    this.headers.delete(view);
    view.contentEl.removeClass('mr-scope');
    view.contentEl.removeClass('mr-theme-light');
    nudgeEditor(view.contentEl);
  }

  private rerenderReading(): void {
    for (const { view } of this.app.workspace.getLeavesOfType('markdown')) {
      if (view instanceof MarkdownView && view.getMode() === 'preview') {
        view.previewMode.rerender(true);
      }
    }
  }
}
