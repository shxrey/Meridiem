/** A calendar day as `YYYY-MM-DD`. Plain strings keep time zones and DST out of day math. */
export type IsoDate = string;

/** What a daily note stores. `null` always means "not logged", never zero. */
export interface DailyFrontmatter {
  date: IsoDate | null;
  alias: string;
  weight: number | null;
  steps: number | null;
  habit: boolean | null;
  caloriesIn: number | null;
  caloriesTarget: number | null;
  proteinG: number | null;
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
  | 'waterL'
  | 'sleepHours'
  | 'deepWorkHours';

export type WallpaperMode = 'weekday' | 'daily-rotate';
export type MeridiemTheme = 'dark' | 'light-paper';
export type ReviewPeriod = 'week' | 'month' | 'year';
export type HeatmapMetric =
  | 'rating'
  | 'steps'
  | 'habit'
  | 'deepWork'
  | 'workout'
  | 'calories';

export interface MealPreset {
  name: string;
  calories: number;
  proteinG: number;
}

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
  mealPresets: MealPreset[];
}

export interface AccentPalette {
  accent: string;
  glow: string;
  /** The accent as `r, g, b`, for tints of any strength. */
  rgb: string;
  /** The same hue, dark enough to read on light paper, as `r, g, b`. */
  paperRgb: string;
}
