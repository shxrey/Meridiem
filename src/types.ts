/** A calendar day as `YYYY-MM-DD`. Plain strings keep time zones and DST out of day math. */
export type IsoDate = string;

export type MoodValue = 'locked-in' | 'steady' | 'tired' | 'stressed' | 'low';

export interface HabitDef {
  id: string;
  label: string;
}

export type RecurringSchedule = 'daily' | 'weekdays' | 'weekends' | number[];

export interface RecurringTask {
  text: string;
  days: RecurringSchedule;
}

/** What a daily note stores. `null` always means "not logged", never zero. */
export interface DailyFrontmatter {
  date: IsoDate | null;
  alias: string;
  weight: number | null;
  steps: number | null;
  habit: boolean | null;
  habits: Record<string, boolean>;
  mood: MoodValue | null;
  caloriesIn: number | null;
  caloriesTarget: number | null;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
  waterL: number | null;
  sleepHours: number | null;
  deepWorkHours: number | null;
  workoutDone: boolean | null;
  dayRating: number | null;
}

/** The fields the interface may write. The date belongs to the note and is never rewritten. */
export type DailyPatch = Partial<Omit<DailyFrontmatter, 'date'>>;

export type NumberField =
  | 'weight'
  | 'steps'
  | 'caloriesIn'
  | 'caloriesTarget'
  | 'proteinG'
  | 'carbsG'
  | 'fatG'
  | 'waterL'
  | 'sleepHours'
  | 'deepWorkHours';

/** The parts of a daily note that can be turned on and off. */
export type SectionId = 'schedule' | 'study' | 'expenses' | 'journal' | 'pictures';

/** What plays while someone focuses in the focus room. */
export type Soundscape = 'off' | 'rain' | 'brown' | 'drone';

export type WallpaperMode = 'weekday' | 'daily-rotate';
export type MeridiemTheme = 'dark' | 'light-paper';
export type ReviewPeriod = 'week' | 'month' | 'year';
export type HeatmapMetric =
  | 'rating'
  | 'steps'
  | 'habit'
  | 'deepWork'
  | 'workout'
  | 'calories'
  | `habit:${string}`;

export interface MealPreset {
  name: string;
  calories: number;
  proteinG: number;
  /** `null` when it was never entered, which older saved meals never did. */
  carbsG: number | null;
  fatG: number | null;
}

/** Who estimates a meal from a photo or a description. Neither is asked until a button is pressed. */
export type VisionProvider = 'gemini' | 'custom';

export interface MeridiemSettings {
  dailyFolder: string;
  notePathPattern: string;
  /** Vault folder with images. Blank uses the built-in pack. */
  wallpaperFolder: string;
  wallpaperMode: WallpaperMode;
  autoAccent: boolean;
  fallbackAccent: string;
  theme: MeridiemTheme;
  weightGoal: number | null;
  stepGoal: number | null;
  habitLabel: string;
  defaultCalorieTarget: number | null;
  showSleepAndWater: boolean;
  waterGoalL: number | null;
  sleepGoalH: number | null;
  showStatusBar: boolean;
  showRolloverPrompt: boolean;
  reviewFolder: string;
  defaultFocusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  /** How many focus sessions come before a long break. */
  longBreakEvery: number;
  /** Whether breaks and the focus after them start by themselves. */
  autoStartPhases: boolean;
  /** Whether each session also gets a line under the note's `## Focus`. */
  logFocusHistory: boolean;
  focusSound: Soundscape;
  focusChime: boolean;
  mealPresets: MealPreset[];
  /** Whether each meal also gets a row in the note's `## Meals` table. */
  logMealHistory: boolean;
  visionProvider: VisionProvider;
  /** An OpenAI-compatible server, such as Ollama. Blank turns it off. */
  visionEndpoint: string;
  visionModel: string;
  /** Optional extra habits (up to 5) shown alongside the primary habit. */
  extraHabits: HabitDef[];
  /** Tasks seeded automatically into new daily notes (0 = Monday, 6 = Sunday). */
  recurringTasks: RecurringTask[];
  /** Which optional sections new notes get, and Meridiem reads. All start off. */
  sections: Record<SectionId, boolean>;
  /** What stands in front of every amount of money. */
  currency: string;
  monthlyBudget: number | null;
  morningPrompts: string[];
  eveningPrompts: string[];
  /** Vault folder for new photos. Blank uses the one Obsidian keeps attachments in. */
  photoFolder: string;
}

export interface AccentPalette {
  accent: string;
  glow: string;
  /** The accent as `r, g, b`, for tints of any strength. */
  rgb: string;
  /** The same hue, dark enough to read on light paper, as `r, g, b`. */
  paperRgb: string;
}
