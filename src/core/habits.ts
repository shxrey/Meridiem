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

export function sanitizeHabitId(raw: string): string {
  const lowered = raw.trim().toLowerCase();
  if (RESERVED_KEYS.has(lowered)) return '';
  const slug = lowered
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  if (slug === '' || RESERVED_KEYS.has(slug)) return '';
  return slug;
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
  const normalized = raw.trim().toLowerCase() as MoodValue;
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

/** Returns a frontmatter patch updating one habit without clobbering sibling habits. */
export function buildHabitPatch(
  raw: Record<string, unknown>,
  id: string,
  value: boolean | null,
): Record<string, unknown> {
  if (id === PRIMARY_HABIT_ID) return { habit: value };
  const safeId = sanitizeHabitId(id);
  if (!safeId) return {};
  const next = readHabitMap(raw.habits);
  if (value === null) delete next[safeId];
  else next[safeId] = value;
  return { habits: Object.keys(next).length > 0 ? next : null };
}
