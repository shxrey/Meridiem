import { Notice, PluginSettingTab, Setting, type App } from 'obsidian';
import { FALLBACK_ACCENT, parseHex } from './core/color';
import { dailyNotePath, localDay, patternProblem } from './core/dates';
import { chatEndpoint } from './core/estimate';
import { MAX_EXTRA_HABITS, readHabitDefs, sanitizeHabitId } from './core/habits';
import { readPresets } from './core/nutrition';
import { readRecurringTasks, scheduleLabel } from './core/recurring';
import type MeridiemPlugin from './main';
import type { MeridiemSettings, MeridiemTheme, RecurringSchedule, VisionProvider } from './types';

export const DEFAULT_SETTINGS: Readonly<MeridiemSettings> = {
  dailyFolder: 'Daily',
  notePathPattern: 'YYYY/MM-MMMM/YYYY-MM-DD-dddd',
  wallpaperFolder: '',
  wallpaperMode: 'weekday',
  autoAccent: true,
  fallbackAccent: FALLBACK_ACCENT,
  theme: 'dark',
  weightGoal: null,
  stepGoal: 10000,
  habitLabel: 'Habit',
  defaultCalorieTarget: null,
  showSleepAndWater: true,
  waterGoalL: null,
  sleepGoalH: null,
  showStatusBar: true,
  showRolloverPrompt: true,
  reviewFolder: 'Reviews',
  defaultFocusMinutes: 50,
  mealPresets: [],
  logMealHistory: true,
  visionProvider: 'gemini',
  visionEndpoint: '',
  visionModel: '',
  extraHabits: [],
  recurringTasks: [],
};

const readProvider = (value: unknown): VisionProvider =>
  value === 'custom' ? 'custom' : 'gemini';

export function readSettings(saved: unknown): MeridiemSettings {
  const partial = (saved as Partial<MeridiemSettings> | null) ?? {};
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  const settings: MeridiemSettings = {
    ...DEFAULT_SETTINGS,
    ...partial,
    mealPresets: readPresets(partial.mealPresets),
    logMealHistory: partial.logMealHistory !== false,
    visionProvider: readProvider(partial.visionProvider),
    visionEndpoint: text(partial.visionEndpoint),
    visionModel: text(partial.visionModel),
    extraHabits: readHabitDefs(partial.extraHabits),
    recurringTasks: readRecurringTasks(partial.recurringTasks),
  };
  delete (settings as { geminiApiKey?: unknown }).geminiApiKey;
  return settings;
}

type NumberKey =
  | 'weightGoal'
  | 'stepGoal'
  | 'defaultCalorieTarget'
  | 'waterGoalL'
  | 'sleepGoalH'
  | 'defaultFocusMinutes';

export class MeridiemSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private readonly plugin: MeridiemPlugin,
  ) {
    super(app, plugin);
  }

  override display(): void {
    const { containerEl } = this;
    containerEl.empty();
    this.noteSettings(containerEl);
    this.appearanceSettings(containerEl);
    this.wallpaperSettings(containerEl);
    this.goalSettings(containerEl);
    this.habitsSettings(containerEl);
    this.recurringSettings(containerEl);
    this.focusAndMealsSettings(containerEl);
    this.widgetUriSettings(containerEl);
  }

  private save(change: Partial<MeridiemSettings>): void {
    Object.assign(this.plugin.settings, change);
    void this.plugin.saveSettings();
  }

  private noteSettings(parent: HTMLElement): void {
    const { settings } = this.plugin;
    const example = parent.createDiv({ cls: 'setting-item-description mr-setting-example' });
    const showExample = (problem: string | null): void => {
      const path = dailyNotePath(
        localDay(new Date()),
        settings.dailyFolder,
        settings.notePathPattern,
      );
      example.setText(problem ?? `Today's note: ${path}`);
      example.toggleClass('mod-warning', problem !== null);
    };

    new Setting(parent)
      .setName('Daily notes folder')
      .setDesc('Where new days are created.')
      .addText((text) =>
        text.setValue(settings.dailyFolder).onChange((value) => {
          this.save({ dailyFolder: value.trim() });
          showExample(null);
        }),
      );
    new Setting(parent)
      .setName('Note path pattern')
      .setDesc('Folders and file name inside that folder. Put literal text in [brackets].')
      .addText((text) =>
        text.setValue(settings.notePathPattern).onChange((value) => {
          const problem = patternProblem(value);
          if (!problem) this.save({ notePathPattern: value.trim() });
          showExample(problem);
        }),
      );
    parent.append(example);
    showExample(null);

    new Setting(parent)
      .setName('Reviews and exports folder')
      .setDesc('Where Markdown snapshots and CSV/JSON exports are saved.')
      .addText((text) =>
        text.setValue(settings.reviewFolder).onChange((value) => {
          this.save({ reviewFolder: value.trim() || 'Reviews' });
        }),
      );
  }

  private appearanceSettings(parent: HTMLElement): void {
    const { settings } = this.plugin;
    new Setting(parent).setName('Appearance').setHeading();

    new Setting(parent)
      .setName('Surface theme')
      .setDesc('Choose matte charcoal or warm editorial light paper for Meridiem surfaces.')
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ dark: 'Matte charcoal', 'light-paper': 'Light paper' })
          .setValue(settings.theme)
          .onChange((value) => {
            const theme: MeridiemTheme = value === 'light-paper' ? 'light-paper' : 'dark';
            this.save({ theme });
          }),
      );
    new Setting(parent)
      .setName('Status bar summary')
      .setDesc('Show today’s compact metrics or active focus countdown in the status bar.')
      .addToggle((toggle) =>
        toggle
          .setValue(settings.showStatusBar)
          .onChange((value) => this.save({ showStatusBar: value })),
      );
    new Setting(parent)
      .setName('Roll over unfinished tasks')
      .setDesc('Offer a one-click banner when yesterday has unchecked Big 3 or To-Do items.')
      .addToggle((toggle) =>
        toggle
          .setValue(settings.showRolloverPrompt)
          .onChange((value) => this.save({ showRolloverPrompt: value })),
      );
    new Setting(parent)
      .setName('Show sleep and water row')
      .setDesc('Display compact sleep and water inputs inside the check-in panel.')
      .addToggle((toggle) =>
        toggle
          .setValue(settings.showSleepAndWater)
          .onChange((value) => this.save({ showSleepAndWater: value })),
      );
  }

  private wallpaperSettings(parent: HTMLElement): void {
    const { settings, wallpapers } = this.plugin;
    new Setting(parent).setName('Wallpaper').setHeading();

    const pack = new Setting(parent)
      .setName('Built-in wallpapers')
      .setDesc(
        'Seven original images, about 0.5 MB, downloaded from the Meridiem repository on GitHub. Until then you get a plain gradient.',
      )
      .addButton((button) =>
        button.setButtonText('Download').onClick(async () => {
          button.setDisabled(true).setButtonText('Downloading…');
          try {
            await wallpapers.downloadPack();
            await this.plugin.repaint();
            pack.settingEl.hide();
            new Notice('Wallpapers downloaded.');
          } catch (error) {
            console.error('Meridiem: wallpaper download failed', error);
            new Notice("The wallpapers couldn't be downloaded. Check your connection and try again.");
            button.setDisabled(false).setButtonText('Download');
          }
        }),
      );
    pack.settingEl.hide();
    void wallpapers.hasPack().then((present) => pack.settingEl.toggle(!present));

    new Setting(parent)
      .setName('Wallpaper folder')
      .setDesc('A folder in your vault with your own images. Leave blank for the built-in set.')
      .addText((text) =>
        text
          .setPlaceholder('Built-in set')
          .setValue(settings.wallpaperFolder)
          .onChange((value) => this.save({ wallpaperFolder: value.trim() })),
      );
    new Setting(parent)
      .setName('Wallpaper order')
      .setDesc('Match names that start with the weekday, or step through every image, one a day.')
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ weekday: 'By weekday', 'daily-rotate': 'One after another' })
          .setValue(settings.wallpaperMode)
          .onChange((value) =>
            this.save({ wallpaperMode: value === 'daily-rotate' ? 'daily-rotate' : 'weekday' }),
          ),
      );
    new Setting(parent)
      .setName('Accent from wallpaper')
      .setDesc('Take the accent colour from the image. It is always kept readable.')
      .addToggle((toggle) =>
        toggle.setValue(settings.autoAccent).onChange((value) => this.save({ autoAccent: value })),
      );
    new Setting(parent)
      .setName('Fallback accent')
      .setDesc('Used when the option above is off, or an image has no clear colour.')
      .addColorPicker((picker) =>
        picker
          .setValue(parseHex(settings.fallbackAccent) ? settings.fallbackAccent : FALLBACK_ACCENT)
          .onChange((value) => this.save({ fallbackAccent: value.toUpperCase() })),
      );
  }

  private goalSettings(parent: HTMLElement): void {
    new Setting(parent).setName('Goals').setHeading();
    this.numberSetting(parent, 'weightGoal', 'Weight goal', 'In whichever unit you log. Optional.');
    this.numberSetting(parent, 'stepGoal', 'Step goal', 'Optional.');
    this.numberSetting(
      parent,
      'defaultCalorieTarget',
      'Default calorie target',
      'Written into each new note, where you can still change it for the day. Optional.',
    );
    this.numberSetting(parent, 'sleepGoalH', 'Sleep goal (hours)', 'Optional.');
    this.numberSetting(parent, 'waterGoalL', 'Water goal (litres)', 'Optional.');
    new Setting(parent)
      .setName('Habit name')
      .setDesc('The one habit whose streak you want to see.')
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS.habitLabel)
          .setValue(this.plugin.settings.habitLabel)
          .onChange((value) =>
            this.save({ habitLabel: value.trim() || DEFAULT_SETTINGS.habitLabel }),
          ),
      );
  }

  private habitsSettings(parent: HTMLElement): void {
    new Setting(parent).setName('Extra habits').setHeading();
    new Setting(parent)
      .setName('Track extra habits')
      .setDesc(`Add up to ${MAX_EXTRA_HABITS} extra habits alongside your primary habit.`);

    const list = parent.createDiv({ cls: 'mr-setting-list' });
    const renderList = (): void => {
      list.empty();
      for (const habit of this.plugin.settings.extraHabits) {
        const row = list.createDiv({ cls: 'mr-setting-row' });
        const meta = row.createDiv({ cls: 'mr-setting-row-main' });
        meta.createSpan({ cls: 'mr-setting-row-label', text: habit.label });
        meta.createSpan({ cls: 'mr-setting-row-id', text: `id: ${habit.id}` });
        const remove = row.createEl('button', {
          cls: 'mr-setting-remove',
          text: 'Remove',
          attr: { type: 'button' },
        });
        remove.addEventListener('click', () => {
          this.save({
            extraHabits: this.plugin.settings.extraHabits.filter((item) => item.id !== habit.id),
          });
          renderList();
        });
      }
    };
    renderList();

    let draftLabel = '';
    new Setting(parent)
      .setName('Add habit')
      .setDesc('The habit id is generated automatically for phone widget links.')
      .addText((text) => {
        text.setPlaceholder('Example: Read 20 pages').onChange((value) => {
          draftLabel = value;
        });
      })
      .addButton((button) => {
        button.setButtonText('Add').onClick(() => {
          const label = draftLabel.trim();
          const current = this.plugin.settings.extraHabits;
          if (!label) {
            new Notice('Enter a habit name first.');
            return;
          }
          if (current.length >= MAX_EXTRA_HABITS) {
            new Notice(`You can add up to ${MAX_EXTRA_HABITS} extra habits.`);
            return;
          }
          const id = sanitizeHabitId(label);
          if (!id) {
            new Notice('Use letters or numbers in the habit name.');
            return;
          }
          if (current.some((item) => item.id === id)) {
            new Notice(`A habit with id "${id}" already exists.`);
            return;
          }
          this.save({ extraHabits: [...current, { id, label }] });
          this.display();
        });
      });
  }

  private recurringSettings(parent: HTMLElement): void {
    new Setting(parent).setName('Recurring tasks').setHeading();
    new Setting(parent)
      .setName('Auto-seed daily to-dos')
      .setDesc('Matching tasks are added to new daily notes above blank checkboxes.');

    const list = parent.createDiv({ cls: 'mr-setting-list' });
    const renderList = (): void => {
      list.empty();
      for (const task of this.plugin.settings.recurringTasks) {
        const row = list.createDiv({ cls: 'mr-setting-row' });
        const meta = row.createDiv({ cls: 'mr-setting-row-main' });
        meta.createSpan({ cls: 'mr-setting-row-label', text: task.text });
        meta.createSpan({ cls: 'mr-setting-row-id', text: scheduleLabel(task.days) });
        const remove = row.createEl('button', {
          cls: 'mr-setting-remove',
          text: 'Remove',
          attr: { type: 'button' },
        });
        remove.addEventListener('click', () => {
          this.save({
            recurringTasks: this.plugin.settings.recurringTasks.filter(
              (item) => item.text !== task.text,
            ),
          });
          renderList();
        });
      }
    };
    renderList();

    let draftText = '';
    let draftSchedule: RecurringSchedule = 'daily';
    new Setting(parent)
      .setName('Add recurring task')
      .setDesc('Use the command palette to seed missing recurring tasks into today.')
      .addText((text) => {
        text.setPlaceholder('Example: Review flashcards').onChange((value) => {
          draftText = value;
        });
      })
      .addDropdown((dropdown) => {
        dropdown
          .addOptions({ daily: 'Daily', weekdays: 'Weekdays', weekends: 'Weekends' })
          .setValue('daily')
          .onChange((value) => {
            draftSchedule =
              value === 'weekdays' || value === 'weekends' ? value : 'daily';
          });
      })
      .addButton((button) => {
        button.setButtonText('Add').onClick(() => {
          const text = draftText.trim();
          const current = this.plugin.settings.recurringTasks;
          if (!text) {
            new Notice('Enter task text first.');
            return;
          }
          if (current.some((item) => item.text === text)) {
            new Notice('That recurring task already exists.');
            return;
          }
          this.save({ recurringTasks: [...current, { text, days: draftSchedule }] });
          this.display();
        });
      });
  }

  private widgetUriSettings(parent: HTMLElement): void {
    new Setting(parent).setName('Phone widget links').setHeading();
    parent.createDiv({
      cls: 'setting-item-description mr-setting-example',
      text: 'Trigger Meridiem actions from iOS Shortcuts, Android widgets, or desktop launchers using obsidian://meridiem links.',
    });
    const firstHabitId = this.plugin.settings.extraHabits[0]?.id ?? 'primary';
    const examples = [
      { label: 'Open today', uri: 'obsidian://meridiem?action=open-today' },
      { label: 'Add to-do', uri: 'obsidian://meridiem?action=add-todo&text=Buy%20milk' },
      { label: 'Add note', uri: 'obsidian://meridiem?action=add-note&text=Quick%20thought' },
      { label: 'Add 2,000 steps', uri: 'obsidian://meridiem?action=log-metric&field=steps&value=2000&mode=add' },
      { label: 'Mark habit clean', uri: `obsidian://meridiem?action=set-habit&id=${firstHabitId}&state=clean` },
      { label: 'Set mood', uri: 'obsidian://meridiem?action=set-mood&value=locked-in' },
      { label: 'Start focus timer', uri: 'obsidian://meridiem?action=start-focus&minutes=50' },
    ];
    const list = parent.createDiv({ cls: 'mr-setting-list' });
    for (const example of examples) {
      const row = list.createDiv({ cls: 'mr-setting-row' });
      const meta = row.createDiv({ cls: 'mr-setting-row-main' });
      meta.createSpan({ cls: 'mr-setting-row-label', text: example.label });
      meta.createEl('code', { cls: 'mr-setting-row-id', text: example.uri });
      const copy = row.createEl('button', {
        cls: 'mr-setting-remove',
        text: 'Copy',
        attr: { type: 'button' },
      });
      copy.addEventListener('click', () => {
        void navigator.clipboard
          ?.writeText(example.uri)
          .then(() => new Notice(`Copied ${example.label} link.`))
          .catch(() => new Notice("Couldn't copy link automatically."));
      });
    }
  }

  private focusAndMealsSettings(parent: HTMLElement): void {
    new Setting(parent).setName('Focus timer and meals').setHeading();
    this.numberSetting(
      parent,
      'defaultFocusMinutes',
      'Default focus timer (minutes)',
      'Countdown length started from the check-in panel or command palette.',
      false,
    );
    const { device, settings } = this.plugin;
    new Setting(parent)
      .setName('Log meal history table')
      .setDesc('Adds every meal as a row in a plain Markdown table, under “Meals” in that day’s note.')
      .addToggle((toggle) =>
        toggle
          .setValue(settings.logMealHistory)
          .onChange((value) => this.save({ logMealHistory: value })),
      );

    const server: Setting[] = [];
    const showServer = (): void => {
      for (const { settingEl } of server) settingEl.toggle(settings.visionProvider === 'custom');
    };
    new Setting(parent)
      .setName('Vision provider')
      .setDesc(
        `Who estimates a meal from a photo or a description. Nothing is sent until you press Analyze or Estimate.${device.keepsSecrets ? '' : ' Google Gemini needs Obsidian 1.11.4 or later.'}`,
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({ gemini: 'Google Gemini', custom: 'Local or OpenAI-compatible' })
          .setValue(settings.visionProvider)
          .onChange((value) => {
            this.save({ visionProvider: readProvider(value) });
            showServer();
          }),
      );
    server.push(
      new Setting(parent)
        .setName('Vision endpoint URL')
        .setDesc(
          'A server that speaks the OpenAI chat format without a key, such as Ollama, LM Studio or llama.cpp. Leave blank to turn it off.',
        )
        .addText((text) => {
          const check = (value: string): void => {
            const wrong = value.trim() !== '' && chatEndpoint(value) === null;
            text.inputEl.toggleClass('mr-setting-invalid', wrong);
            text.inputEl.setAttribute('aria-invalid', String(wrong));
          };
          text.inputEl.inputMode = 'url';
          text
            .setPlaceholder('http://localhost:11434')
            .setValue(settings.visionEndpoint)
            .onChange((value) => {
              check(value);
              this.save({ visionEndpoint: value.trim() });
            });
          check(settings.visionEndpoint);
        }),
      new Setting(parent)
        .setName('Model name')
        .setDesc('A model on that server that can see images, spelled the way the server lists it.')
        .addText((text) =>
          text
            .setPlaceholder('None')
            .setValue(settings.visionModel)
            .onChange((value) => this.save({ visionModel: value.trim() })),
        ),
    );
    showServer();

    if (!device.keepsSecrets) return;
    new Setting(parent)
      .setName('Gemini API key (optional)')
      .setDesc(
        'Turns on estimates by Google Gemini. The key is kept in Obsidian’s secret storage on this device, never in your vault. Your photo and description go to Google only when you press Analyze or Estimate. Leave blank to stay offline.',
      )
      .addText((text) => {
        text.inputEl.type = 'password';
        text.inputEl.autocomplete = 'off';
        text
          .setPlaceholder('Disabled')
          .setValue(device.geminiKey)
          .onChange((value) => {
            if (device.setGeminiKey(value.trim())) return;
            new Notice("Obsidian couldn't store the key safely on this device, so it wasn't saved.");
          });
      });
  }

  private numberSetting(
    parent: HTMLElement,
    key: NumberKey,
    name: string,
    desc: string,
    nullable = true,
  ): void {
    new Setting(parent)
      .setName(name)
      .setDesc(desc)
      .addText((text) => {
        text.inputEl.inputMode = 'decimal';
        text
          .setPlaceholder(nullable ? 'None' : '50')
          .setValue(String(this.plugin.settings[key] ?? ''))
          .onChange((value) => {
            const trimmed = value.trim();
            if (trimmed === '' && nullable) {
              text.inputEl.removeClass('mr-setting-invalid');
              this.save({ [key]: null });
              return;
            }
            const number = Number(trimmed);
            const valid = trimmed !== '' && Number.isFinite(number) && number > 0;
            text.inputEl.toggleClass('mr-setting-invalid', !valid);
            if (valid) {
              const minutes = Math.min(240, Math.max(1, Math.round(number)));
              this.save({ [key]: key === 'defaultFocusMinutes' ? minutes : number });
            }
          });
      });
  }
}
