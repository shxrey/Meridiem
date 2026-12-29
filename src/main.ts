import { MarkdownView, Notice, Plugin, TFile } from 'obsidian';
import { addDays, localDay } from './core/dates';
import { enterKeymap } from './editor/keymap';
import { decorateReading, sectionDecorations } from './editor/sections';
import { DEFAULT_SETTINGS, MeridiemSettingTab, readSettings } from './settings';
import type { IsoDate, MeridiemSettings } from './types';
import { Wallpapers } from './ui/banner';
import { CheckinPanel } from './ui/checkin';
import { NoteHeader } from './ui/header';
import type { FieldActions } from './ui/hud';
import { DailyNotes } from './vault/notes';
import { FrontmatterStore } from './vault/store';

export default class MeridiemPlugin extends Plugin {
  override settings: MeridiemSettings = { ...DEFAULT_SETTINGS };
  notes!: DailyNotes;
  wallpapers!: Wallpapers;
  private store!: FrontmatterStore<TFile>;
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

    this.registerEditorExtension([enterKeymap(), sectionDecorations(this)]);
    this.registerMarkdownPostProcessor((el, context) => {
      decorateReading(this, el, context);
      this.queueSync();
    });
    this.addSettingTab(new MeridiemSettingTab(this.app, this));
    this.addCommands();
    this.watchVault();

    this.app.workspace.onLayoutReady(() => {
      this.rerenderReading(); // Notes that were already open haven't met Meridiem yet.
      this.sync();
    });
  }

  override onunload(): void {
    window.cancelAnimationFrame(this.syncFrame);
    void this.store.flushAll();
    for (const view of [...this.headers.keys()]) this.removeHeader(view);
    this.checkins.clear();
    this.rerenderReading();
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.sync();
    await this.repaint();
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

  actionsFor(file: TFile): FieldActions {
    return {
      save: (patch) => {
        this.store.set(file, patch);
        this.refresh();
      },
      commit: () => void this.store.flush(file),
    };
  }

  mountCheckin(file: TFile): HTMLElement {
    const panel = new CheckinPanel(createFragment(), this.actionsFor(file));
    panel.update(this.notes.read(file));
    this.checkins.set(panel.el, { panel, file });
    return panel.el;
  }

  unmountCheckin(el: HTMLElement): void {
    this.checkins.delete(el);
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
    // The last keystrokes must survive closing the app, or switching away from it on a phone.
    this.registerEvent(workspace.on('quit', (tasks) => tasks.addPromise(this.store.flushAll())));
    this.registerDomEvent(activeDocument, 'visibilitychange', () => void this.store.flushAll());
  }

  private queueSync(): void {
    window.cancelAnimationFrame(this.syncFrame);
    this.syncFrame = window.requestAnimationFrame(() => this.sync());
  }

  /** Makes every open view match its file: a header on daily notes, nothing anywhere else. */
  private sync(): void {
    const current = new Set<MarkdownView>();
    for (const { view } of this.app.workspace.getLeavesOfType('markdown')) {
      if (!(view instanceof MarkdownView) || !view.file || !this.notes.isDaily(view.file)) continue;
      const reading = view.getMode() === 'preview';
      if (!reading && view.getState().source === true) continue; // Source mode shows the raw file.
      const host = view.contentEl.querySelector(
        reading ? '.markdown-reading-view .mod-header' : '.markdown-source-view .cm-sizer',
      );
      current.add(view);
      let header = this.headers.get(view);
      if (header && header.file !== view.file) {
        this.removeHeader(view);
        header = undefined;
      }
      if (!host) continue; // Still rendering; the post-processor queues another pass.
      if (!header) {
        header = new NoteHeader(this, view.file, view.contentEl);
        this.headers.set(view, header);
        view.contentEl.addClass('mr-scope');
      }
      header.attach(host);
    }
    for (const view of [...this.headers.keys()]) if (!current.has(view)) this.removeHeader(view);
    this.refresh();
  }

  private refresh(): void {
    for (const header of this.headers.values()) header.update();
    for (const { panel, file } of this.checkins.values()) panel.update(this.notes.read(file));
  }

  private removeHeader(view: MarkdownView): void {
    this.headers.get(view)?.destroy();
    this.headers.delete(view);
    view.contentEl.removeClass('mr-scope');
  }

  private rerenderReading(): void {
    for (const { view } of this.app.workspace.getLeavesOfType('markdown')) {
      if (view instanceof MarkdownView && view.getMode() === 'preview') {
        view.previewMode.rerender(true);
      }
    }
  }
}
