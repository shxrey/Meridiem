import { fitField, parseInput } from './daily';
import { PRIMARY_HABIT_ID, readMood, sanitizeHabitId } from './habits';
import type { MoodValue, NumberField } from '../types';

export type MeridiemUriAction =
  | { kind: 'open-today' }
  | { kind: 'add-todo'; text: string }
  | { kind: 'add-note'; text: string }
  | { kind: 'log-metric'; field: NumberField; value: number; mode: 'set' | 'add' }
  | { kind: 'set-habit'; id: string; state: boolean | null }
  | { kind: 'set-mood'; value: MoodValue | null }
  | { kind: 'start-focus'; minutes: number | null };

const METRIC_FIELDS = new Set<NumberField>([
  'weight',
  'steps',
  'waterL',
  'sleepHours',
  'deepWorkHours',
  'caloriesIn',
  'caloriesTarget',
  'proteinG',
  'carbsG',
  'fatG',
]);

export function parseMeridiemUri(
  params: Record<string, string | undefined>,
): MeridiemUriAction | { error: string } {
  const action = (params.action ?? 'open-today').trim().toLowerCase();

  if (action === 'open-today') return { kind: 'open-today' };

  if (action === 'add-todo' || action === 'add-note') {
    const text = (params.text ?? '').trim();
    if (!text) return { error: 'Missing text for Meridiem link.' };
    return { kind: action, text };
  }

  if (action === 'log-metric') {
    const field = (params.field ?? '').trim() as NumberField;
    if (!METRIC_FIELDS.has(field)) return { error: `Unknown metric "${field || '(none)'}".` };
    const rawValue = (params.value ?? '').trim();
    const parsed = parseInput(rawValue, field);
    if (!parsed.valid || parsed.value === null) return { error: `Invalid value for ${field}.` };
    const fitted = fitField(parsed.value, field);
    if (fitted === null) return { error: `Value for ${field} must be above 0.` };
    const mode = params.mode?.trim().toLowerCase() === 'add' ? 'add' : 'set';
    return { kind: 'log-metric', field, value: fitted, mode };
  }

  if (action === 'set-habit') {
    const rawId = (params.id ?? PRIMARY_HABIT_ID).trim();
    const id = rawId.toLowerCase() === PRIMARY_HABIT_ID ? PRIMARY_HABIT_ID : sanitizeHabitId(rawId);
    if (!id) return { error: 'Invalid habit id.' };
    const stateRaw = (params.state ?? 'clean').trim().toLowerCase();
    if (stateRaw === 'clean' || stateRaw === 'true') return { kind: 'set-habit', id, state: true };
    if (stateRaw === 'reset' || stateRaw === 'false') return { kind: 'set-habit', id, state: false };
    if (stateRaw === 'clear' || stateRaw === 'none') return { kind: 'set-habit', id, state: null };
    return { error: `Unknown habit state "${stateRaw}".` };
  }

  if (action === 'set-mood') {
    const raw = (params.value ?? '').trim().toLowerCase();
    if (raw === '' || raw === 'clear' || raw === 'none') return { kind: 'set-mood', value: null };
    const mood = readMood(raw);
    if (!mood) return { error: `Unknown mood "${raw}".` };
    return { kind: 'set-mood', value: mood };
  }

  if (action === 'start-focus') {
    const raw = (params.minutes ?? '').trim();
    if (raw === '') return { kind: 'start-focus', minutes: null };
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 240) {
      return { error: 'Focus minutes must be between 1 and 240.' };
    }
    return { kind: 'start-focus', minutes: Math.round(parsed) };
  }

  return { error: `Unknown Meridiem action "${action}".` };
}
