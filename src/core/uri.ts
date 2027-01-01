import { fitField, readDaily, readFinished } from './daily';
import { cleanSubject } from './focus';
import { plainNumber } from './metrics';
import { PRIMARY_HABIT_ID, readMood, sanitizeHabitId } from './habits';
import { oneLine } from './markdown';
import type { MoodValue, NumberField } from '../types';

/** What every Meridiem link starts with. */
export const LINK = 'obsidian://meridiem?do=';

export type MeridiemUriAction =
  | { kind: 'open-today' }
  | { kind: 'add-todo'; text: string }
  | { kind: 'add-note'; text: string }
  | LogMetric
  | { kind: 'set-habit'; id: string; state: boolean | null }
  | { kind: 'set-mood'; value: MoodValue | null }
  | ({ kind: 'start-focus'; minutes: number | null } & FocusTarget)
  | ({ kind: 'log-focus'; minutes: number; status: 'completed' | 'abandoned' } & FocusTarget);

/** What a session is for. Both can be blank. */
interface FocusTarget {
  task: string;
  subject: string;
}

interface LogMetric {
  kind: 'log-metric';
  field: NumberField;
  value: number;
  mode: 'set' | 'add';
}

const METRIC_FIELDS: readonly NumberField[] = [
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
];

const BAD_MINUTES = 'Focus minutes must be between 1 and 240.';

/** Everything a link can carry besides the name of what to do. */
const DETAILS = ['text', 'field', 'value', 'mode', 'id', 'state', 'minutes', 'subject', 'task', 'status'];

/**
 * Reads the parameters of an `obsidian://meridiem` link. The verb is called `do` because Obsidian
 * fills in `action` itself, with the `meridiem` from the link, over anything written there.
 */
export function parseMeridiemUri(
  params: Record<string, string | undefined>,
): MeridiemUriAction | { error: string } {
  const read = (key: string): string => (params[key] ?? '').trim();
  const action = read('do').toLowerCase();

  if (action === '' && DETAILS.some((key) => params[key] !== undefined)) {
    return { error: 'This Meridiem link needs to say what to do, such as do=add-todo.' };
  }
  if (action === '' || action === 'open-today') return { kind: 'open-today' };

  if (action === 'add-todo' || action === 'add-note') {
    const text = oneLine(read('text'));
    if (!text) return { error: 'Missing text for Meridiem link.' };
    return { kind: action, text };
  }

  if (action === 'log-metric') {
    const name = read('field');
    const field = METRIC_FIELDS.find((known) => known.toLowerCase() === name.toLowerCase());
    if (!field) return { error: `Unknown metric "${name || '(none)'}".` };
    const mode = read('mode').toLowerCase() || 'set';
    // Guessing "set" for a misspelled "add" would replace the day's total.
    if (mode !== 'set' && mode !== 'add') return { error: `Unknown mode "${mode}". Use set or add.` };
    const parsed = readFinished(read('value'), field);
    if (parsed === null) return { error: `Invalid value for ${field}.` };
    const value = fitField(parsed, field) ?? 0;
    if (mode === 'add' && value === 0) return { error: `Value for ${field} must be above 0.` };
    return { kind: 'log-metric', field, value, mode };
  }

  if (action === 'set-habit') {
    const rawId = read('id') || PRIMARY_HABIT_ID;
    const id = rawId.toLowerCase() === PRIMARY_HABIT_ID ? PRIMARY_HABIT_ID : sanitizeHabitId(rawId);
    if (!id) return { error: 'Invalid habit id.' };
    const state = read('state').toLowerCase() || 'clean';
    if (state === 'clean' || state === 'true') return { kind: 'set-habit', id, state: true };
    if (state === 'reset' || state === 'false') return { kind: 'set-habit', id, state: false };
    if (state === 'clear' || state === 'none') return { kind: 'set-habit', id, state: null };
    return { error: `Unknown habit state "${state}".` };
  }

  if (action === 'set-mood') {
    const raw = read('value').toLowerCase();
    if (raw === 'clear' || raw === 'none') return { kind: 'set-mood', value: null };
    const mood = readMood(raw);
    if (!mood) return { error: `Unknown mood "${raw || '(none)'}".` };
    return { kind: 'set-mood', value: mood };
  }

  if (action === 'start-focus' || action === 'log-focus') {
    const raw = read('minutes');
    const parsed = raw === '' ? null : plainNumber(raw);
    if (action === 'log-focus' ? parsed === null : raw !== '' && parsed === null) return { error: BAD_MINUTES };
    if (parsed !== null && (parsed < 1 || parsed > 240)) return { error: BAD_MINUTES };
    const subject = cleanSubject(read('subject'));
    if (!subject && read('subject')) {
      return { error: `"${read('subject')}" can't be a subject. Use a tag with letters, such as dsa.` };
    }
    const target = { task: oneLine(read('task')), subject };
    const minutes = parsed && Math.round(parsed);
    if (action === 'start-focus') return { kind: action, minutes, ...target };
    const status = read('status').toLowerCase() || 'completed';
    if (status !== 'completed' && status !== 'abandoned') {
      return { error: `Unknown status "${status}". Use completed or abandoned.` };
    }
    return { kind: action, minutes: minutes!, status, ...target };
  }

  return { error: `Unknown Meridiem action "${action}".` };
}

/** There is something in the property that adding to it would replace. */
export class NotANumber extends Error {}

/** The number a property holds, or `null` for a blank one. Throws when it holds something else. */
export function heldNumber(raw: Readonly<Record<string, unknown>>, field: NumberField): number | null {
  const current = readDaily(raw)[field];
  if (current === null && (raw[field] ?? '') !== '') throw new NotANumber(`The ${field} property is not a number`);
  return current;
}

/**
 * The property to write for a logged number, or nothing when adding it would pass the limit. Throws
 * when there is something to add to that isn't a number, because writing would replace it.
 */
export function metricPatch(
  raw: Record<string, unknown>,
  { field, value, mode }: Pick<LogMetric, 'field' | 'value' | 'mode'>,
): Record<string, unknown> {
  if (mode === 'set') return { [field]: value };
  const total = fitField((heldNumber(raw, field) ?? 0) + value, field);
  return total === null ? {} : { [field]: total };
}
