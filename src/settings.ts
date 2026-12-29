import { Notice, PluginSettingTab, Setting, type App } from 'obsidian';
import { FALLBACK_ACCENT, parseHex } from './core/color';
import { dailyNotePath, localDay, patternProblem } from './core/dates';
import { readPresets } from './core/nutrition';
import type MeridiemPlugin from './main';
import type { MeridiemSettings, MeridiemTheme } from './types';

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
};

export function readSettings(saved: unknown): MeridiemSettings {
  const partial = (saved as Partial<MeridiemSettings> | null) ?? {};
  const settings = { ...DEFAULT_SETTINGS, ...partial, mealPresets: readPresets(partial.mealPresets) };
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
    this.focusAndMealsSettings(containerEl);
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

  private focusAndMealsSettings(parent: HTMLElement): void {
    new Setting(parent).setName('Focus timer and meals').setHeading();
    this.numberSetting(
      parent,
      'defaultFocusMinutes',
      'Default focus timer (minutes)',
      'Countdown length started from the check-in panel or command palette.',
      false,
    );
    const { device } = this.plugin;
    if (!device.keepsSecrets) return;
    new Setting(parent)
      .setName('Gemini API key (optional)')
      .setDesc(
        'Adds a meal estimator to the meal logger. The key is kept in Obsidian’s secret storage on this device, never in your vault. What you type is sent to Google only when you press Estimate. Leave blank to stay offline.',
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
