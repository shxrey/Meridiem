import type { DailyFrontmatter, HabitDef, MoodValue } from '../types';

export const MAX_EXTRA_HABITS = 5;
export const PRIMARY_HABIT_ID = 'primary';

export const MOOD_VALUES: readonly MoodValue[] = [
  'locked-in',
  'steady',
  'tired',
  'stressed',
  'low',
];

const MOOD_LABELS: Record<MoodValue, string> = {
  'locked-in': 'Locked in',
  steady: 'Steady',
  tired: 'Tired',
  stressed: 'Stressed',
  low: 'Low',
};

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype', PRIMARY_HABIT_ID]);

/**
 * The key a habit is stored under, or `''` when a name has nothing to make one from. Letters of any
 * alphabet count. Cleaning a clean id changes nothing, or the pill and the note would disagree.
 */
export function sanitizeHabitId(raw: string): string {
  if (RESERVED_KEYS.has(raw.trim().toLowerCase())) return '';
  const plain = raw
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]|\p{Variation_Selector}/gu, '')
    .normalize('NFC');
  // A mark belongs to the letter before it. Without one it is only what is left of an emoji.
  const words = plain.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [];
  const id = Array.from(words.join('-')).slice(0, 32).join('').replace(/-$/, '');
  return RESERVED_KEYS.has(id) ? '' : id;
}

export function readHabitDefs(raw: unknown): HabitDef[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: HabitDef[] = [];
  for (const item of raw) {
    if (out.length >= MAX_EXTRA_HABITS) break;
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<Record<keyof HabitDef, unknown>>;
    const label = typeof rec.label === 'string' ? rec.label.trim() : '';
    const id = sanitizeHabitId(typeof rec.id === 'string' && rec.id.trim() !== '' ? rec.id : label);
    if (!label || !id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label });
  }
  return out;
}

/** Gives a habit a new name. A blank one changes nothing, and `null` means the habit is gone. */
export function renameHabit(
  habits: readonly HabitDef[],
  id: string,
  name: string,
): { habits: HabitDef[]; label: string } | null {
  const habit = habits.find((item) => item.id === id);
  if (!habit) return null;
  const label = name.trim() || habit.label;
  return { habits: habits.map((item) => (item === habit ? { id, label } : item)), label };
}

export function readHabitMap(raw: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const id = sanitizeHabitId(key);
    if (!id || typeof value !== 'boolean') continue;
    out[id] = value;
  }
  return out;
}

export function readMood(raw: unknown): MoodValue | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase().replace(/\s+/g, '-') as MoodValue;
  return MOOD_VALUES.includes(normalized) ? normalized : null;
}

export function moodLabel(mood: MoodValue): string {
  return MOOD_LABELS[mood];
}

export function habitValue(
  data: Pick<DailyFrontmatter, 'habit' | 'habits'>,
  id: string,
): boolean | null {
  if (id === PRIMARY_HABIT_ID) return data.habit;
  return Object.prototype.hasOwnProperty.call(data.habits, id) ? (data.habits[id] as boolean) : null;
}

export function nextHabitState(current: boolean | null): boolean | null {
  if (current === null) return true;
  if (current === true) return false;
  return null;
}

/**
 * The change that records one habit. Everything else in the map stays exactly as it was written, and
 * a `habits` property that isn't a map is someone else's, so it is never replaced.
 */
export function buildHabitPatch(
  raw: Record<string, unknown>,
  id: string,
  value: boolean | null,
): Record<string, unknown> {
  if (id === PRIMARY_HABIT_ID) return { habit: value };
  const key = sanitizeHabitId(id);
  if (!key) return {};
  // Only a blank property is free to use: `false` or `0` is something someone wrote.
  const map = raw.habits === '' ? {} : (raw.habits ?? {});
  if (typeof map !== 'object' || (Array.isArray(map) && map.length > 0)) {
    throw new Error('The habits property is not a map');
  }
  const entries = Object.entries(map).flatMap(([name, kept]): [string, unknown][] => {
    if (sanitizeHabitId(name) !== key) return [[name, kept]];
    return value === null ? [] : [[key, value]];
  });
  if (value !== null && !entries.some(([name]) => name === key)) entries.push([key, value]);
  return { habits: entries.length > 0 ? Object.fromEntries(entries) : null };
}

/** What pressing an extra habit writes, judged by the note itself so quick presses all count. */
export function cycleHabit(raw: Record<string, unknown>, id: string): Record<string, unknown> {
  const current = habitValue({ habit: null, habits: readHabitMap(raw.habits) }, id);
  return buildHabitPatch(raw, id, nextHabitState(current));
}
