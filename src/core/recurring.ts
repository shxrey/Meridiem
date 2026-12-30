import { weekdayIndex } from './dates';
import { extractSectionDetails, insertTodoLines, taskKey, tasksToPull } from './rollover';
import type { IsoDate, RecurringSchedule, RecurringTask } from '../types';

function readSchedule(raw: unknown): RecurringSchedule | null {
  if (raw === 'daily' || raw === 'weekdays' || raw === 'weekends') return raw;
  if (!Array.isArray(raw)) return null;
  const days = [...new Set(raw.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 6))];
  days.sort((a, b) => a - b);
  return days.length > 0 ? days : null;
}

export function readRecurringTasks(raw: unknown): RecurringTask[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: RecurringTask[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<Record<keyof RecurringTask, unknown>>;
    const text = typeof rec.text === 'string' ? rec.text.replace(/\s+/g, ' ').trim() : '';
    const days = readSchedule(rec.days);
    if (!text || !days || seen.has(taskKey(text))) continue;
    seen.add(taskKey(text));
    out.push({ text, days });
  }
  return out;
}

export function taskMatchesDate(task: RecurringTask, date: IsoDate): boolean {
  const day = weekdayIndex(date); // 0 = Monday, 6 = Sunday
  if (task.days === 'daily') return true;
  if (task.days === 'weekdays') return day <= 4;
  if (task.days === 'weekends') return day >= 5;
  return task.days.includes(day);
}

export function recurringTasksForDate(tasks: readonly RecurringTask[], date: IsoDate): string[] {
  return tasks.filter((task) => taskMatchesDate(task, date)).map(({ text }) => text);
}

/** Adds the tasks this text doesn't have, open or ticked, and says how many that was. */
export function seedTasks(text: string, items: readonly string[]): { text: string; added: number } {
  const missing = tasksToPull(items, extractSectionDetails(text).tasks);
  return { text: insertTodoLines(text, missing), added: missing.length };
}

export function scheduleLabel(days: RecurringSchedule): string {
  if (days === 'daily') return 'Daily';
  if (days === 'weekdays') return 'Weekdays';
  if (days === 'weekends') return 'Weekends';
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return days.map((day) => names[day] as string).join(', ');
}
