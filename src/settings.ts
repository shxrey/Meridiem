import { Notice, PluginSettingTab, Setting, type App } from 'obsidian';
import { FALLBACK_ACCENT, parseHex } from './core/color';
import { dailyNotePath, localDay, patternProblem } from './core/dates';
import { chatEndpoint } from './core/estimate';
import { readCurrency } from './core/expenses';
import { SOUNDSCAPES, readFocusSettings, readSoundscape, type FocusSettings } from './core/focus';
import {
  MAX_EXTRA_HABITS,
  PRIMARY_HABIT_ID,
  readHabitDefs,
  renameHabit,
  sanitizeHabitId,
} from './core/habits';
import { oneLine } from './core/markdown';
import { readPresets } from './core/nutrition';
import { readPictureFolder } from './core/pictures';
import { PROFILES, currentProfile, profileSettings } from './core/profiles';
import { readRecurringTasks, scheduleLabel } from './core/recurring';
import { taskKey } from './core/rollover';
import { readPrompts, readSections } from './core/sections';
import { LINK } from './core/uri';
import type MeridiemPlugin from './main';
import type {
  HabitDef,
  MeridiemSettings,
  MeridiemTheme,
  RecurringSchedule,
  RecurringTask,
  SectionId,
  VisionProvider,
} from './types';
import { redraw } from './ui/dom';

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
  shortBreakMinutes: 10,
  longBreakMinutes: 20,
  longBreakEvery: 4,
  autoStartPhases: false,
  logFocusHistory: false,
  focusSound: 'off',
  focusChime: false,
  mealPresets: [],
  logMealHistory: true,
  visionProvider: 'gemini',
  visionEndpoint: '',
  visionModel: '',
  extraHabits: [],
  recurringTasks: [],
  sections: readSections(null),
  currency: '$',
  monthlyBudget: null,
  morningPrompts: ['Intention', 'Gratitude'],
  eveningPrompts: ['Win', 'Lesson', 'Tomorrow'],
  photoFolder: '',
};

const SECTION_SETTINGS: readonly { id: SectionId; name: string; desc: string }[] = [
  {
    id: 'schedule',
    name: 'Schedule',
    desc: 'Lines like “09:00–10:30 Graphs”, drawn as a timeline.',
  },
  {
    id: 'study',
    name: 'Study',
    desc: 'Lines like “1.5h #dsa Graphs”, added up by subject in the review. A tag also counts on a scheduled block and on a ticked task with a time.',
  },
  {
    id: 'expenses',
    name: 'Expenses',
    desc: 'Lines like “120 eggs + chai”, added up in the review.',
  },
  {
    id: 'journal',
    name: 'Journal',
    desc: 'Your own prompts for the morning and the evening.',
  },
  {
    id: 'pictures',
    name: 'Pictures',
    desc: 'Photos in a strip under that heading, and a photo wall in the month and year reviews.',
  },
];

const readProvider = (value: unknown): VisionProvider =>
  value === 'custom' ? 'custom' : 'gemini';

const readBudget = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

export function readSettings(saved: unknown): MeridiemSettings {
  const partial = (saved as Partial<MeridiemSettings> | null) ?? {};
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  const settings: MeridiemSettings = {
    ...DEFAULT_SETTINGS,
    ...partial,
    ...readFocusSettings(partial, DEFAULT_SETTINGS),
    autoStartPhases: partial.autoStartPhases === true,
    logFocusHistory: partial.logFocusHistory === true,
    focusSound: readSoundscape(partial.focusSound),
    focusChime: partial.focusChime === true,
    mealPresets: readPresets(partial.mealPresets),
    logMealHistory: partial.logMealHistory !== false,
    visionProvider: readProvider(partial.visionProvider),
    visionEndpoint: text(partial.visionEndpoint),
    visionModel: text(partial.visionModel),
    extraHabits: readHabitDefs(partial.extraHabits),
    recurringTasks: readRecurringTasks(partial.recurringTasks),
    sections: readSections(partial.sections),
    currency: readCurrency(partial.currency),
    monthlyBudget: readBudget(partial.monthlyBudget),
    morningPrompts: readPrompts(partial.morningPrompts, DEFAULT_SETTINGS.morningPrompts),
    eveningPrompts: readPrompts(partial.eveningPrompts, DEFAULT_SETTINGS.eveningPrompts),
    photoFolder: readPictureFolder(partial.photoFolder) ?? '',
  };
  delete (settings as { geminiApiKey?: unknown }).geminiApiKey;
  return settings;
}

/** Changes to settings. Each section is a setting of its own, which the others don't go along with. */
export type SettingsPatch = Partial<Omit<MeridiemSettings, 'sections'>> & {
  sections?: Partial<MeridiemSettings['sections']>;
};
export const patchSettings = (settings: MeridiemSettings, { sections, ...rest }: SettingsPatch): MeridiemSettings => ({
  ...settings,
  ...rest,
  sections: { ...settings.sections, ...sections },
});

type NumberKey =
  | 'weightGoal'
  | 'stepGoal'
  | 'defaultCalorieTarget'
  | 'waterGoalL'
  | 'sleepGoalH'
  | 'monthlyBudget'
  | keyof FocusSettings;

/** One saved item: its name, a quieter second line and a button. Returns the name's element. */
function listRow(
  list: HTMLElement,
  label: string,
  detail: string,
  action: string,
  run: () => void,
): HTMLElement {
  const row = list.createDiv({ cls: 'mr-setting-row' });
  const main = row.createDiv({ cls: 'mr-setting-row-main' });
  const name = main.createSpan({ cls: 'mr-setting-row-label', text: label });
  main.createSpan({ cls: 'mr-setting-row-detail', text: detail });
  const button = row.createEl('button', {
    text: action,
    attr: { type: 'button', 'aria-label': `${action} ${label}` },
  });
  button.addEventListener('click', run);
  return name;
}

export class MeridiemSettingTab extends PluginSettingTab {
  private links: HTMLElement | null = null;
  private profiles: HTMLElement | null = null;

  constructor(
    app: App,
    private readonly plugin: MeridiemPlugin,
  ) {
    super(app, plugin);
  }

  override display(): void {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName('Setup guide')
      .setDesc('Pick a starter profile, dark or light paper, and the built-in wallpapers in one place.')
      .addButton((button) =>
        button
          .setButtonText('Re-open setup guide')
          .onClick(() => this.plugin.openSetup(false, () => this.display())),
      );
    this.noteSettings(containerEl);
    this.sectionSettings(containerEl);
    this.appearanceSettings(containerEl);
    this.wallpaperSettings(containerEl);
    this.goalSettings(containerEl);
    this.habitsSettings(containerEl);
    this.recurringSettings(containerEl);
    this.focusAndMealsSettings(containerEl);
    this.widgetUriSettings(containerEl);
  }

  private save(change: SettingsPatch): void {
    Object.assign(this.plugin.settings, patchSettings(this.plugin.settings, change));
    void this.plugin.changeSettings(change); // Again in its turn, after anything older that still waits.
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

  private sectionSettings(parent: HTMLElement): void {
    new Setting(parent)
      .setName('Daily note sections')
      .setDesc(
        'What new daily notes start with. Pick a starting point, which also sets the sleep and water row and the meal history table, then change what you like. Notes you already have stay as they are.',
      )
      .setHeading();
    this.profiles = parent.createDiv({ cls: 'mr-setting-list' });
    this.drawProfiles();

    const box = parent.createDiv();
    const draw = (): void => {
      const { sections, currency } = this.plugin.settings;
      for (const { id, name, desc } of SECTION_SETTINGS) {
        new Setting(box)
          .setName(name)
          .setDesc(desc)
          .addToggle((toggle) =>
            toggle.setValue(sections[id]).onChange((value) => {
              this.save({ sections: { [id]: value } });
              this.drawProfiles();
              redraw(box, draw);
              const toggles = box.findAll('.checkbox-container input');
              toggles[SECTION_SETTINGS.findIndex((item) => item.id === id)]?.focus();
            }),
          );
        if (id === 'expenses' && sections.expenses) {
          new Setting(box)
            .setName('Currency')
            .setDesc('Shown in front of every amount: $, ₹, € or a code. Your notes keep plain numbers.')
            .addText((text) =>
              text
                .setPlaceholder(DEFAULT_SETTINGS.currency)
                .setValue(currency)
                .onChange((value) => this.save({ currency: readCurrency(value) })),
            );
          this.numberSetting(
            box,
            'monthlyBudget',
            'Monthly budget',
            'The review shows how much of it is gone. Optional.',
          );
        }
        if (id === 'journal' && sections.journal) {
          this.promptSetting(box, 'morningPrompts', 'Morning prompts');
          this.promptSetting(box, 'eveningPrompts', 'Evening prompts');
        }
        if (id === 'pictures' && sections.pictures) this.photoFolderSetting(box);
      }
      if (!Object.values(sections).includes(true)) return;
      new Setting(box)
        .setName('Today’s note')
        .setDesc('Add the sections above that it doesn’t have yet. Nothing in it is changed.')
        .addButton((button) =>
          button.setButtonText('Add sections').onClick(() => void this.plugin.addMissingSections()),
        );
    };
    draw();
  }

  private promptSetting(
    parent: HTMLElement,
    key: 'morningPrompts' | 'eveningPrompts',
    name: string,
  ): void {
    new Setting(parent)
      .setName(name)
      .setDesc('Separate them with commas. “Win” and “Tomorrow” move here from the check-in.')
      .addText((text) =>
        text
          .setPlaceholder('None')
          .setValue(this.plugin.settings[key].join(', '))
          .onChange((value) => this.save({ [key]: readPrompts(value.split(',')) })),
      );
  }

  private photoFolderSetting(parent: HTMLElement): void {
    const about =
      'Where new photos are saved. Leave blank for the folder where Obsidian keeps attachments.';
    const setting = new Setting(parent).setName('Photo folder').setDesc(about);
    setting.addText((text) =>
      text
        .setPlaceholder('Same as Obsidian')
        .setValue(this.plugin.settings.photoFolder)
        .onChange((value) => {
          const photoFolder = readPictureFolder(value);
          const wrong = photoFolder === null;
          text.inputEl.toggleClass('mr-setting-invalid', wrong);
          text.inputEl.setAttribute('aria-invalid', String(wrong));
          setting.setDesc(
            wrong
              ? 'Not saved. Use a folder in your vault, such as Photos/Daily, without .. or : * ? " < > | # ^ [ ].'
              : about,
          );
          if (!wrong) this.save({ photoFolder });
        }),
    );
  }

  private drawProfiles(): void {
    const { profiles } = this;
    if (!profiles) return;
    redraw(profiles, () => {
      const current = currentProfile(this.plugin.settings);
      for (const profile of PROFILES) {
        const inUse = profile === current;
        const name = listRow(profiles, profile.name, profile.about, inUse ? 'In use' : 'Use', () => {
          this.save(profileSettings(profile));
          // Sleep, water and the meals table have switches of their own further down.
          redraw(this.containerEl, () => this.display());
        });
        name.closest('.mr-setting-row')?.toggleClass('is-current', inUse);
      }
    });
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
          .onChange((value) => {
            this.save({ showSleepAndWater: value });
            this.drawProfiles();
          }),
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
          if (await this.plugin.downloadWallpapers()) pack.settingEl.hide();
          else button.setDisabled(false).setButtonText('Download');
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
    new Setting(parent)
      .setName('Extra habits')
      .setDesc(
        `Up to ${MAX_EXTRA_HABITS} more habits, shown as pills under the day’s numbers. Renaming or removing one leaves your notes as they are.`,
      )
      .setHeading();
    const list = parent.createDiv({ cls: 'mr-setting-list' });
    const draw = (): void => {
      for (const { id, label } of this.plugin.settings.extraHabits) {
        const name = listRow(list, label, `id: ${id}`, 'Remove', () =>
          change(this.plugin.settings.extraHabits.filter((item) => item.id !== id)),
        );
        const input = createEl('input', { type: 'text', value: label, attr: { 'aria-label': 'Habit name' } });
        const remove = name.closest('.mr-setting-row')?.querySelector('button');
        input.addEventListener('change', () => {
          const renamed = renameHabit(this.plugin.settings.extraHabits, id, oneLine(input.value));
          if (!renamed) {
            // Another device removed it while the new name was being typed.
            redraw(list, draw);
            return;
          }
          input.value = renamed.label;
          remove?.setAttribute('aria-label', `Remove ${renamed.label}`);
          // The id stays, so the streak does too.
          this.save({ extraHabits: renamed.habits });
        });
        name.replaceWith(input);
      }
    };
    const change = (extraHabits: HabitDef[]): void => {
      this.save({ extraHabits });
      redraw(list, draw);
      this.drawLinks();
    };
    draw();

    this.addRow(parent, 'Add habit', 'Its id, for phone widget links, is made from the name.', 'Example: Read 20 pages', (label) => {
      const { extraHabits } = this.plugin.settings;
      const id = sanitizeHabitId(label);
      if (extraHabits.length >= MAX_EXTRA_HABITS) return `You can add up to ${MAX_EXTRA_HABITS} extra habits.`;
      if (!id) return 'That name can’t be used. Try another one, with letters or numbers.';
      if (extraHabits.some((item) => item.id === id)) return `A habit with id "${id}" already exists.`;
      change([...extraHabits, { id, label }]);
      return null;
    });
  }

  private recurringSettings(parent: HTMLElement): void {
    new Setting(parent)
      .setName('Recurring tasks')
      .setDesc(
        'Added to the to-do list of each new daily note on matching days. For a note that already exists, run “Seed recurring tasks” from the command palette.',
      )
      .setHeading();
    const list = parent.createDiv({ cls: 'mr-setting-list' });
    const draw = (): void => {
      for (const task of this.plugin.settings.recurringTasks) {
        listRow(list, task.text, scheduleLabel(task.days), 'Remove', () =>
          change(this.plugin.settings.recurringTasks.filter(({ text }) => text !== task.text)),
        );
      }
    };
    const change = (recurringTasks: RecurringTask[]): void => {
      this.save({ recurringTasks });
      redraw(list, draw);
    };
    draw();

    let days: RecurringSchedule = 'daily';
    const pickDays = (row: Setting): unknown =>
      row.addDropdown((dropdown) => {
        dropdown
          .addOptions({ daily: 'Daily', weekdays: 'Weekdays', weekends: 'Weekends' })
          .onChange((value) => (days = value as 'daily' | 'weekdays' | 'weekends'));
        dropdown.selectEl.setAttribute('aria-label', 'Days');
      });
    const add = (text: string): string | null => {
      const { recurringTasks } = this.plugin.settings;
      if (recurringTasks.some((item) => taskKey(item.text) === taskKey(text))) {
        return 'That recurring task already exists.';
      }
      change([...recurringTasks, { text, days }]);
      return null;
    };
    this.addRow(parent, 'Add recurring task', '', 'Example: Review flashcards', add, pickDays);
  }

  /**
   * A text field with an Add button, and anything `extra` puts between them. `add` returns what is
   * wrong, or `null` once the text is added.
   */
  private addRow(
    parent: HTMLElement,
    name: string,
    desc: string,
    placeholder: string,
    add: (text: string) => string | null,
    extra?: (setting: Setting) => unknown,
  ): void {
    const setting = new Setting(parent).setName(name).setDesc(desc);
    setting.addText((field) => {
      const submit = (): void => {
        const text = oneLine(field.getValue());
        const problem = text ? add(text) : 'Type a name first.';
        if (problem) new Notice(problem);
        else field.setValue('');
      };
      field.setPlaceholder(placeholder).inputEl.setAttribute('aria-label', name);
      field.inputEl.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.isComposing) submit();
      });
      extra?.(setting);
      setting.addButton((button) => button.setButtonText('Add').onClick(submit));
    });
  }

  private widgetUriSettings(parent: HTMLElement): void {
    new Setting(parent)
      .setName('Phone widget links')
      .setDesc(
        'Open these from iOS Shortcuts, an Android widget or a desktop launcher. They change today’s note in the vault you used last.',
      )
      .setHeading();
    this.links = parent.createDiv({ cls: 'mr-setting-list' });
    this.drawLinks();
  }

  private drawLinks(): void {
    const { links } = this;
    if (!links) return;
    links.empty();
    const habit = this.plugin.settings.extraHabits[0]?.id ?? PRIMARY_HABIT_ID;
    const examples = {
      'Open today': 'open-today',
      'Add to-do': 'add-todo&text=Buy%20milk',
      'Add note': 'add-note&text=Quick%20thought',
      'Add 2,000 steps': 'log-metric&field=steps&value=2000&mode=add',
      'Mark habit clean': `set-habit&id=${encodeURIComponent(habit)}&state=clean`,
      'Set mood': 'set-mood&value=locked-in',
      'Start focus timer': 'start-focus&minutes=50',
      'Start focus on a task': 'start-focus&minutes=50&subject=dsa&task=Graphs',
      'Log focus done elsewhere': 'log-focus&minutes=45&subject=dsa&task=Graphs&status=completed',
    };
    for (const [label, rest] of Object.entries(examples)) {
      const link = LINK + rest;
      const name = listRow(links, label, link, 'Copy', () => void copy());
      const copy = async (): Promise<void> => {
        try {
          // Settings can be a window of its own, and only the window in front may copy.
          await name.win.navigator.clipboard.writeText(link);
          new Notice(`Copied the “${label}” link.`);
        } catch {
          name.win.getSelection()?.selectAllChildren(name.nextElementSibling!);
          new Notice("Couldn't copy the link. It is selected, so you can copy it yourself.");
        }
      };
    }
  }

  private focusAndMealsSettings(parent: HTMLElement): void {
    const { device, settings } = this.plugin;
    new Setting(parent)
      .setName('Focus room')
      .setDesc('These can be changed in the focus room too. Lengths are for whatever starts next.')
      .setHeading();
    const length = (key: keyof FocusSettings, name: string, desc: string): void =>
      this.numberSetting(parent, key, name, desc, false);
    length('defaultFocusMinutes', 'Focus (minutes)', 'Also for the timer in the check-in and the command.');
    length('shortBreakMinutes', 'Short break (minutes)', 'After each session.');
    length('longBreakMinutes', 'Long break (minutes)', 'After a number of sessions, in place of a short one.');
    length('longBreakEvery', 'Sessions before a long break', 'From 1 to 12.');
    const toggle = (key: 'autoStartPhases' | 'focusChime', name: string, desc: string): void => {
      new Setting(parent)
        .setName(name)
        .setDesc(desc)
        .addToggle((control) =>
          control.setValue(settings[key]).onChange((value) => this.save({ [key]: value })),
        );
    };
    toggle('autoStartPhases', 'Start what comes next by itself', 'Breaks, and the session after them.');
    toggle('focusChime', 'Bell', 'A soft bell when a session or a break ends.');
    new Setting(parent)
      .setName('Sound while you focus')
      .setDesc('Made on your device while the focus room is open. Nothing is downloaded.')
      .addDropdown((dropdown) =>
        dropdown
          .addOptions(Object.fromEntries(SOUNDSCAPES.map(({ id, name }) => [id, name])))
          .setValue(settings.focusSound)
          .onChange((value) => this.save({ focusSound: readSoundscape(value) })),
      );
    new Setting(parent)
      .setName('Keep the garden in the note')
      .setDesc(
        'Adds one line for each session under Focus in the day’s note, such as “14:05 50m #dsa Graphs”, so it syncs and stays. Off, today’s garden is kept on this device only, and is gone the next day.',
      )
      .addToggle((control) =>
        control
          .setValue(settings.logFocusHistory)
          .onChange((value) => void this.plugin.hear(this.plugin.focus.keepInNote(value))),
      );

    new Setting(parent).setName('Meals').setHeading();
    new Setting(parent)
      .setName('Log meal history table')
      .setDesc('Adds every meal as a row in a plain Markdown table, under “Meals” in that day’s note.')
      .addToggle((toggle) =>
        toggle
          .setValue(settings.logMealHistory)
          .onChange((value) => {
            this.save({ logMealHistory: value });
            this.drawProfiles();
          }),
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
          .setPlaceholder(nullable ? 'None' : String(DEFAULT_SETTINGS[key]))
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
              const { settings } = this.plugin;
              // The lengths of a focus cycle have limits, and are whole numbers.
              const read = nullable ? { [key]: number } : readFocusSettings({ ...settings, [key]: number }, settings);
              this.save({ [key]: read[key as keyof typeof read] });
            }
          });
      });
  }
}
