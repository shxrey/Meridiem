import { MarkdownView, Notice, Plugin, TFile } from 'obsidian';
import { addDays, localDay } from './core/dates';
import { toCsv, toJson } from './core/export';
import { formatNumber } from './core/metrics';
import { addMealToDaily, type MealEntry } from './core/nutrition';
import type { DayRecord, PeriodSummary } from './core/rollups';
import { addDeepWork, formatCountdown, type TimerSnapshot } from './core/timer';
import { enterKeymap } from './editor/keymap';
import { decorateReading, sectionDecorations } from './editor/sections';
import { DEFAULT_SETTINGS, MeridiemSettingTab, readSettings } from './settings';
import type { IsoDate, MealPreset, MeridiemSettings, ReviewPeriod } from './types';
import { Wallpapers } from './ui/banner';
import { QuickCaptureModal, type CaptureHost, type CaptureTab } from './ui/captureModal';
import { CheckinPanel, type TimerControls } from './ui/checkin';
import { NoteHeader } from './ui/header';
import type { FieldActions } from './ui/hud';
import { MealModal, type MealHost } from './ui/mealModal';
import {
  MeridiemReviewView,
  REVIEW_VIEW_TYPE,
  type AlmanacHost,
} from './ui/reviewView';
import { MeridiemSidebarView, SIDEBAR_VIEW_TYPE } from './ui/sidebarView';
import { FocusTimer } from './ui/timer';
import { DailyNotes } from './vault/notes';
import { FrontmatterStore } from './vault/store';

export default class MeridiemPlugin extends Plugin {
  override settings: MeridiemSettings = { ...DEFAULT_SETTINGS };
  notes!: DailyNotes;
  wallpapers!: Wallpapers;
  private store!: FrontmatterStore<TFile>;
  private timer!: FocusTimer;
  private statusEl: HTMLElement | null = null;
  private readonly headers = new Map<MarkdownView, NoteHeader>();
  private readonly checkins = new Map<HTMLElement, { panel: CheckinPanel; file: TFile }>();
  private syncFrame = 0;

  override async onload(): Promise<void> {
    this.settings = readSettings(await this.loadData());
    const settings = (): MeridiemSettings => this.settings;

    this.store = new FrontmatterStore<TFile>({
      write: (file, change) => this.app.fileManager.processFrontMatter(file, change),
      onError: (file, error) => {
        console.error('Meridiem: could not save', file.path, error);
        new Notice(
          `Meridiem couldn't save to ${file.basename}. Check the note's properties for a typo, then edit the value again.`,
        );
      },
    });
    this.notes = new DailyNotes(this.app, settings, this.store);
    const pluginDir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    this.wallpapers = new Wallpapers(this.app, settings, this.manifest.version, pluginDir);

    this.timer = new FocusTimer(
      () => this.settings.defaultFocusMinutes,
      (state) => this.onTimerTick(state),
      (addedHours) => void this.onTimerComplete(addedHours),
    );

    const almanacHost = this.buildAlmanacHost();
    this.registerView(REVIEW_VIEW_TYPE, (leaf) => new MeridiemReviewView(leaf, almanacHost));
    this.registerView(SIDEBAR_VIEW_TYPE, (leaf) => new MeridiemSidebarView(leaf, almanacHost));

    this.statusEl = this.addStatusBarItem();
    this.statusEl.addClass('mr-status-item');
    this.statusEl.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey) void this.openReview('week');
      else void this.openDay(localDay(new Date()));
    });

    this.registerEditorExtension([enterKeymap(), sectionDecorations(this)]);
    this.registerMarkdownPostProcessor((el, context) => {
      decorateReading(this, el, context);
      this.queueSync();
    });
    this.addSettingTab(new MeridiemSettingTab(this.app, this));
    this.addCommands();
    this.watchVault();

    this.app.workspace.onLayoutReady(() => {
      this.rerenderReading();
      this.sync();
      this.updateStatusBar();
    });
  }

  override onunload(): void {
    window.cancelAnimationFrame(this.syncFrame);
    this.timer.destroy();
    void this.store.flushAll();
    for (const view of [...this.headers.keys()]) this.removeHeader(view);
    this.checkins.clear();
    this.rerenderReading();
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.sync();
    this.updateStatusBar();
    this.applyTheme();
    await this.repaint();
    this.refreshViews();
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

  async openReview(period: ReviewPeriod = 'week', anchor?: IsoDate): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(REVIEW_VIEW_TYPE)[0];
    const leaf = existing ?? this.app.workspace.getLeaf('tab');
    await leaf.setViewState({ type: REVIEW_VIEW_TYPE, active: true });
    if (leaf.view instanceof MeridiemReviewView) {
      leaf.view.setPeriod(period, anchor ?? localDay(new Date()));
      await leaf.view.refresh();
    }
    await this.app.workspace.revealLeaf(leaf);
  }

  async openSidebar(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(SIDEBAR_VIEW_TYPE)[0];
    const leaf = existing ?? this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: SIDEBAR_VIEW_TYPE, active: true });
    if (leaf.view instanceof MeridiemSidebarView) await leaf.view.refresh();
    await this.app.workspace.revealLeaf(leaf);
  }

  openCapture(tab: CaptureTab = 'todo'): void {
    const host = this.buildCaptureHost();
    const modal = new QuickCaptureModal(this.app, host, tab);
    modal.modalEl.toggleClass('mr-theme-light', this.settings.theme === 'light-paper');
    modal.open();
  }

  openMealModal(file?: TFile): void {
    const target = async (): Promise<TFile> => file ?? this.notes.ensure(localDay(new Date()));
    const host: MealHost = {
      getSettings: () => this.settings,
      getCurrent: async () => {
        const note = await target();
        const data = this.notes.read(note);
        return {
          caloriesIn: data.caloriesIn,
          caloriesTarget: data.caloriesTarget,
          proteinG: data.proteinG,
        };
      },
      applyMeal: async (meal: MealEntry) => {
        const note = await target();
        const updated = addMealToDaily(this.notes.read(note), meal);
        this.store.set(note, updated);
        await this.store.flush(note);
        this.refresh();
      },
      savePresets: async (presets: MealPreset[]) => {
        this.settings.mealPresets = presets;
        await this.saveSettings();
      },
    };
    const modal = new MealModal(this.app, host);
    modal.modalEl.toggleClass('mr-theme-light', this.settings.theme === 'light-paper');
    modal.open();
  }

  async pullRollover(date: IsoDate, items: readonly string[]): Promise<void> {
    if (items.length === 0) return;
    await this.notes.appendTodos(date, items);
    new Notice(
      items.length === 1
        ? 'Pulled 1 task from yesterday.'
        : `Pulled ${items.length} tasks from yesterday.`,
    );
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
    const controls: TimerControls = {
      getState: () => this.timer.getState(),
      defaultMinutes: () => this.settings.defaultFocusMinutes,
      start: (minutes) => this.timer.start(minutes),
      pause: () => this.timer.pause(),
      resume: () => this.timer.resume(),
      finishEarly: () => this.timer.finishEarly(),
      cancel: () => this.timer.cancel(),
    };
    const panel = new CheckinPanel(createFragment(), this.actionsFor(file), controls);
    panel.update(this.notes.read(file), this.settings);
    this.checkins.set(panel.el, { panel, file });
    return panel.el;
  }

  unmountCheckin(el: HTMLElement): void {
    this.checkins.delete(el);
  }

  private buildAlmanacHost(): AlmanacHost {
    return {
      getSettings: () => this.settings,
      openDay: (date, newTab) => this.openDay(date, newTab),
      readRecord: (date) => this.notes.readRecord(date),
      loadRange: (dates) => this.notes.loadRange(dates),
      getStreak: (date) => this.notes.streak(date),
      openCapture: () => this.openCapture('todo'),
      openReview: (period, anchor) => this.openReview(period, anchor),
      saveSnapshot: async (summary: PeriodSummary) => {
        const file = await this.notes.saveSnapshot(summary);
        new Notice(`Saved review snapshot: ${file.path}`);
        await this.app.workspace.getLeaf(false).openFile(file);
      },
      exportData: async (format: 'csv' | 'json', records: readonly DayRecord[]) => {
        const today = localDay(new Date());
        const content = format === 'csv' ? toCsv(records) : toJson(records);
        const filename = `meridiem-export-${today}.${format}`;
        const path = await this.notes.writeExport(filename, content);
        new Notice(`Exported ${records.length} days to ${path}`);
      },
      getAccentFor: async (date) => (await this.wallpapers.forDay(date)).palette,
    };
  }

  private buildCaptureHost(): CaptureHost {
    const today = (): IsoDate => localDay(new Date());
    return {
      getSettings: () => this.settings,
      getTodayData: async () => {
        const file = this.notes.find(today());
        return file
          ? this.notes.read(file)
          : {
              date: today(),
              alias: '',
              weight: null,
              steps: null,
              habit: null,
              caloriesIn: null,
              caloriesTarget: this.settings.defaultCalorieTarget,
              proteinG: null,
              waterL: null,
              sleepHours: null,
              deepWorkHours: null,
              workoutDone: null,
              dayRating: null,
            };
      },
      addTodo: async (item) => {
        await this.notes.appendTodos(today(), [item]);
      },
      addScratchpad: async (note, timestamp) => {
        await this.notes.appendScratchpad(today(), note, timestamp);
      },
      saveTodayPatch: async (patch) => {
        const file = await this.notes.ensure(today());
        this.store.set(file, patch);
        await this.store.flush(file);
        this.refresh();
      },
      openMealModal: () => this.openMealModal(),
      openToday: () => this.openDay(today()),
    };
  }

  private onTimerTick(state: TimerSnapshot): void {
    for (const { panel } of this.checkins.values()) panel.updateTimer(state);
    this.updateStatusBar(state);
  }

  private async onTimerComplete(addedHours: number): Promise<void> {
    if (addedHours <= 0) return;
    const file = await this.notes.ensure(localDay(new Date()));
    const next = addDeepWork(this.notes.read(file).deepWorkHours, addedHours);
    this.store.set(file, { deepWorkHours: next });
    await this.store.flush(file);
    this.refresh();
    new Notice(`Focus complete: +${addedHours} h logged (${next} h today).`);
  }

  private updateStatusBar(timerState: TimerSnapshot = this.timer.getState()): void {
    if (!this.statusEl) return;
    if (!this.settings.showStatusBar) {
      this.statusEl.hide();
      return;
    }
    this.statusEl.show();
    if (timerState.status !== 'idle') {
      const prefix = timerState.status === 'paused' ? 'Paused ' : 'Focus ';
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
        const state = this.timer.getState();
        if (state.status === 'idle') {
          this.timer.start();
          new Notice(`Focus timer started (${this.settings.defaultFocusMinutes} min).`);
        } else if (state.status === 'running') {
          this.timer.pause();
          new Notice('Focus timer paused.');
        } else {
          this.timer.resume();
          new Notice('Focus timer resumed.');
        }
      },
    });
    this.addCommand({
      id: 'export-csv',
      name: 'Export all daily data to CSV',
      callback: async () => {
        const records = await this.loadAllRecords();
        const path = await this.notes.writeExport(
          `meridiem-export-${today()}.csv`,
          toCsv(records),
        );
        new Notice(`Exported ${records.length} days to ${path}`);
      },
    });
    this.addCommand({
      id: 'export-json',
      name: 'Export all daily data to JSON',
      callback: async () => {
        const records = await this.loadAllRecords();
        const path = await this.notes.writeExport(
          `meridiem-export-${today()}.json`,
          toJson(records),
        );
        new Notice(`Exported ${records.length} days to ${path}`);
      },
    });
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

  private async loadAllRecords(): Promise<DayRecord[]> {
    const dates = new Set<IsoDate>();
    for (const file of this.app.vault.getMarkdownFiles()) {
      if (!this.notes.isDaily(file)) continue;
      const date = this.notes.dateOf(file);
      if (date) dates.add(date);
    }
    const sorted = [...dates].sort();
    const map = await this.notes.loadRange(sorted);
    return sorted.flatMap((date) => {
      const record = map.get(date);
      return record ? [record] : [];
    });
  }

  private watchVault(): void {
    const { workspace, metadataCache, vault } = this.app;
    const queue = (): void => this.queueSync();
    this.registerEvent(workspace.on('layout-change', queue));
    this.registerEvent(workspace.on('file-open', queue));
    this.registerEvent(vault.on('create', queue));
    this.registerEvent(vault.on('rename', queue));
    this.registerEvent(
      vault.on('delete', (file) => {
        if (file instanceof TFile) this.store.forget(file);
        this.queueSync();
      }),
    );
    this.registerEvent(
      metadataCache.on('changed', (file) => {
        this.store.settle(file);
        this.queueSync();
      }),
    );
    this.registerEvent(workspace.on('quit', (tasks) => tasks.addPromise(this.store.flushAll())));
    this.registerDomEvent(activeDocument, 'visibilitychange', () => void this.store.flushAll());
  }

  private queueSync(): void {
    window.cancelAnimationFrame(this.syncFrame);
    this.syncFrame = window.requestAnimationFrame(() => this.sync());
  }

  private applyTheme(): void {
    const isLight = this.settings.theme === 'light-paper';
    for (const view of this.headers.keys()) {
      view.contentEl.toggleClass('mr-theme-light', isLight);
    }
    for (const leaf of this.app.workspace.getLeavesOfType(REVIEW_VIEW_TYPE)) {
      if (leaf.view instanceof MeridiemReviewView) {
        leaf.view.contentEl.toggleClass('mr-theme-light', isLight);
      }
    }
    for (const leaf of this.app.workspace.getLeavesOfType(SIDEBAR_VIEW_TYPE)) {
      if (leaf.view instanceof MeridiemSidebarView) {
        leaf.view.contentEl.toggleClass('mr-theme-light', isLight);
      }
    }
    for (const modal of Array.from(activeDocument.querySelectorAll('.modal.mr-modal'))) {
      modal.toggleClass('mr-theme-light', isLight);
    }
  }

  private refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(REVIEW_VIEW_TYPE)) {
      if (leaf.view instanceof MeridiemReviewView) void leaf.view.refresh();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(SIDEBAR_VIEW_TYPE)) {
      if (leaf.view instanceof MeridiemSidebarView) void leaf.view.refresh();
    }
  }

  /** Makes every open view match its file: a header on daily notes, nothing anywhere else. */
  private sync(): void {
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
      }
      view.contentEl.toggleClass('mr-theme-light', isLight);
      header.attach(host);
    }
    for (const view of [...this.headers.keys()]) if (!current.has(view)) this.removeHeader(view);
    this.refresh();
  }

  private refresh(): void {
    for (const header of this.headers.values()) header.update();
    for (const { panel, file } of this.checkins.values()) {
      panel.update(this.notes.read(file), this.settings);
    }
    this.updateStatusBar();
    this.refreshViews();
  }

  private removeHeader(view: MarkdownView): void {
    this.headers.get(view)?.destroy();
    this.headers.delete(view);
    view.contentEl.removeClass('mr-scope');
    view.contentEl.removeClass('mr-theme-light');
  }

  private rerenderReading(): void {
    for (const { view } of this.app.workspace.getLeavesOfType('markdown')) {
      if (view instanceof MarkdownView && view.getMode() === 'preview') {
        view.previewMode.rerender(true);
      }
    }
  }
}
