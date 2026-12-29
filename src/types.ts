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
  | 'deepWorkHours';

export type WallpaperMode = 'weekday' | 'daily-rotate';

export interface MeridiemSettings {
  dailyFolder: string;
  notePathPattern: string;
  /** Vault folder with images. Blank uses the built-in pack. */
  wallpaperFolder: string;
  wallpaperMode: WallpaperMode;
  autoAccent: boolean;
  fallbackAccent: string;
  weightGoal: number | null;
  stepGoal: number | null;
  habitLabel: string;
  defaultCalorieTarget: number | null;
}

export interface AccentPalette {
  accent: string;
  glow: string;
}
