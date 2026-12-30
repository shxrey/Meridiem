import { readBlock } from './schedule';
import type { LineRole } from './tasks';
import type { IsoDate } from '../types';

export interface SubjectTime {
  subject: string;
  minutes: number;
}

export interface StudyEntry extends SubjectTime {
  /** When a block from the schedule is over, in minutes after midnight. `null` once it was logged. */
  plannedUntil: number | null;
}

/** The lines where a tag and a time together say what the time went to. */
const COUNTED: readonly (LineRole | null)[] = ['study-row', 'schedule-row', 'big3-row', 'todo-row'];
const UNTICKED = /^\s*[-*+] \[[^xX]\]/;
/** `#task` is how the Tasks plugin marks a task, not something to study. */
const TAG = /(?:^|\s)#(?!task(?:\s|$))([\p{L}\p{N}\p{M}_/-]*[\p{L}\p{M}_/-][\p{L}\p{N}\p{M}_/-]*)/u;
/** `1.5h`, `2 hours`, `90m`, `1h30` or `1h 30m`. */
const DURATION =
  /(?:^|[\s(])(\d+(?:[.,]\d+)?)\s*(?:h(?:(?:ou)?rs?)?(?:(\d{1,2})|\s*(\d{1,2})\s*m(?:in(?:ute)?s?)?)?|(m(?:in(?:ute)?s?)?))(?=$|[\s),.;:])/i;
const MAX_MINUTES = 24 * 60;

function readDuration(line: string): number | null {
  const match = DURATION.exec(line);
  if (!match) return null;
  const [, amount, joined, spaced, isMinutes] = match;
  const value = Number(amount!.replace(',', '.'));
  return Math.round(isMinutes ? value : value * 60 + Number(joined ?? spaced ?? 0));
}

/**
 * Reads the subject and time from a line such as `- 1.5h #dsa Graphs`, or from a tagged block in
 * the schedule. The first tag is the subject. A box that isn't ticked hasn't happened.
 */
export function readStudy(line: string, role: LineRole | null): StudyEntry | null {
  if (!COUNTED.includes(role) || UNTICKED.test(line)) return null;
  const subject = TAG.exec(line)?.[1]?.replace(/\/+$/, '').toLowerCase();
  if (!subject) return null;
  const block = role === 'schedule-row' || role === 'study-row' ? readBlock(line) : null;
  const minutes = readDuration(line) ?? (block ? block.end - block.start : 0);
  if (minutes <= 0 || minutes > MAX_MINUTES) return null;
  return { subject, minutes, plannedUntil: block && role === 'schedule-row' ? block.end : null };
}

/** Adds up time by subject, the most first. */
export function sumSubjects(entries: readonly SubjectTime[]): SubjectTime[] {
  const totals = new Map<string, number>();
  for (const { subject, minutes } of entries) {
    totals.set(subject, (totals.get(subject) ?? 0) + minutes);
  }
  return [...totals]
    .map(([subject, minutes]) => ({ subject, minutes }))
    .sort((a, b) => b.minutes - a.minutes || a.subject.localeCompare(b.subject));
}

/**
 * What a day's lines come to by `now`. A block in the schedule is only a plan, so it counts once it
 * is over, and not at all for a subject that also has time logged that day.
 */
export function studyOn(
  date: IsoDate,
  entries: readonly StudyEntry[],
  now: { date: IsoDate; minutes: number },
): SubjectTime[] {
  const logged = new Set(
    entries.filter((entry) => entry.plannedUntil === null).map(({ subject }) => subject),
  );
  return sumSubjects(
    entries.filter(({ subject, plannedUntil }) => {
      if (plannedUntil === null) return true;
      if (logged.has(subject)) return false;
      return date < now.date || (date === now.date && plannedUntil <= now.minutes);
    }),
  );
}

/** The longest bars, with everything after them as one, so a chart stays short. */
export function topSubjects(subjects: readonly SubjectTime[], most = 8): SubjectTime[] {
  if (subjects.length <= most) return subjects.map((item) => ({ ...item, subject: `#${item.subject}` }));
  const rest = subjects.slice(most - 1);
  return [
    ...topSubjects(subjects.slice(0, most - 1), most),
    {
      subject: `${rest.length} others`,
      minutes: rest.reduce((sum, { minutes }) => sum + minutes, 0),
    },
  ];
}

export const toHours = (minutes: number): number => Math.round((minutes / 60) * 100) / 100;
