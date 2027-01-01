import { dayNumber, isDate } from './dates';
import { COMMENT, readProse } from './prose';
import { DAY, plainText, readBlock, type TimeSpan } from './schedule';
import type { LineRole } from './tasks';
import type { IsoDate } from '../types';

export interface SubjectTime {
  subject: string;
  /** Can have a fraction: two subjects planned for the same minute get half of it each. */
  minutes: number;
}

export interface StudyEntry extends SubjectTime {
  /** The part of the note it was written in. */
  role: LineRole;
  /** What it says besides the time and the tags, to notice the same session in two places. */
  words: string;
  /** When the block in the schedule is, which is only a plan. `null` for time that was logged. */
  planned: TimeSpan | null;
  /**
   * For a line written the way a focus session is, `50m #dsa Graphs – BFS`: how much of its words can
   * be the task. A task can have a dash in it as well as in front of the note, so there are several.
   */
  taskEnds?: ReadonlySet<number>;
}

/** Where a tag and a time together say what the time went to. Study comes first: it is the log. */
const LOGS: readonly LineRole[] = ['study-row', 'big3-row', 'todo-row'];
const TIMED = /^\s*[-*+] \d+m #/;
const BOX = /^\s*[-*+] \[(.)\]/u;
/** Open, in progress, cancelled or put off, whatever else a line has. */
const UNFINISHED = ' /-<>';
/** The Tasks plugin only dates what it takes for done, also with a status of someone's own. */
const DONE_DATE =
  /✅\uFE0F?\s*(\d{4}-\d{2}-\d{2})(?!\d)|\[completion::\s*(\d{4}-\d{2}-\d{2})\s*\]|\(completion::\s*(\d{4}-\d{2}-\d{2})\s*\)/gu;
const TAGS = /(?:^|\s)#([\p{L}\p{N}\p{M}_/-]*[\p{L}\p{M}_/-][\p{L}\p{N}\p{M}_/-]*)/gu;
const TAG_RUNS = /(?:^|\s)(?:#[\p{L}\p{N}\p{M}_/-]*[\p{L}\p{M}_/-][\p{L}\p{N}\p{M}_/-]*)+/gu;
/** `1.5h`, `2 hours`, `90m`, `1h30` or `1h 30m`. */
const DURATION =
  /(?:^|[\s(])(\d+(?:[.,]\d+)?)\s*(?:h(?:(?:ou)?rs?)?(?:(\d{1,2})|\s*(\d{1,2})\s*m(?:in(?:ute)?s?)?)?|(m(?:in(?:ute)?s?)?))(?=$|[\s),.;:])/i;
/** A line's bullet, box and Big 3 number. */
const MARKER = /^\s*[-*+] (?:\[.\] )?(?:\*\*\d+\*\*)?/;
/** The dates the Tasks plugin keeps in a task. Any other date is part of what someone wrote. */
const TASK_DATES =
  /[➕✅❌📅📆🗓🛫⏳⌛]\uFE0F?\s*\d{4}-\d{2}-\d{2}|[[(](?:created|completion|cancelled|due|scheduled|start)::\s*\d{4}-\d{2}-\d{2}\s*[\])]/gu;
/** What it keeps there besides dates: how often, how urgent, and what a task waits for. */
const TASK_FIELDS =
  /🔁\uFE0F?[^➕✅❌📅📆🗓🛫⏳⌛🔺⏫🔼🔽⏬🆔⛔🏁#[(]*|[🔺⏫🔼🔽⏬]\uFE0F?|[🆔⛔🏁]\uFE0F?\s*[\w,-]*|[[(][\w-]+::[^\])]*[\])]/gu;
const BLOCK_ID = /\s\^[\w-]+\s*$/;
/** Between the task and the note in a line that a focus session wrote. */
export const NOTE_DASH = ' – ';
/** What someone can put there by hand instead. */
const NOTE_STARTS = /\s[–—-]\s|:\s/;

/**
 * What a line says to anyone. A comment that isn't closed in it hides the rest, also where Obsidian
 * would show that: nobody who began one wants what is in it to count.
 */
const seen = (line: string): string =>
  /%%|<!--/.test(line) ? readProse([line]).lines[0]!.replaceAll(COMMENT, ' ').replace(/%%.*/s, ' ') : line;
const EMPTY_BOX = '- [ ] ';
/** The same for what comes after a line's bullet and box. */
export const withoutComments = (text: string): string => seen(EMPTY_BOX + text).slice(EMPTY_BOX.length);

/** A task as it was meant to be read, without what plugins keep in it. */
export const bareTask = (text: string): string =>
  withoutComments(text).replace(TASK_DATES, ' ').replace(TASK_FIELDS, ' ').replace(BLOCK_ID, '');

export const withoutDuration = (text: string): string =>
  text.replace(DURATION, (time) => (time.startsWith('(') ? ' (' : ' ')).replace(/\(\s*\)/g, ' ');

function readDuration(line: string): number | null {
  const match = DURATION.exec(line);
  if (!match) return null;
  const [, amount, joined, spaced, isMinutes] = match;
  const value = Number(amount!.replace(',', '.'));
  return Math.round(isMinutes ? value : value * 60 + Number(joined ?? spaced ?? 0));
}

/** The first tag. `#task` is how the Tasks plugin marks a task, not something to study. */
export function readSubject(line: string): string | undefined {
  const tags = [...withoutComments(line).matchAll(TAGS)].map((match) => match[1]!.replace(/\/+$/, '').toLowerCase());
  return tags.find((tag) => tag !== '' && tag !== 'task');
}

/** Several tags in a row go together, or the second would only become one once the first is out. */
export const withoutTags = (text: string): string => text.replace(TAG_RUNS, ' ');

/** Lowercase words with a space on both sides of each, so one text can be looked for in another. */
function readWords(text: string): string {
  return ` ${(text.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).map((word) => `${word} `).join('')}`;
}

const hasDoneDate = (line: string): boolean =>
  [...line.matchAll(DONE_DATE)].some(([, emoji, square, round]) => isDate(emoji ?? square ?? round));

/** Whether a line has no box, or one that says done. `done` has the statuses that are someone's own. */
function isDone(line: string, done: string): boolean {
  const status = BOX.exec(line)?.[1];
  if (status === undefined || 'xX'.includes(status)) return true;
  return !UNFINISHED.includes(status) && (done.includes(status) || hasDoneDate(line));
}

/**
 * Reads the subject and time from a line such as `- 1.5h #dsa Graphs`, or from a tagged block in
 * the schedule. A box that isn't ticked hasn't happened, and a plan needs times to be over at.
 */
export function readStudy(raw: string, role: LineRole | null, done = ''): StudyEntry | null {
  const isPlan = role === 'schedule-row';
  if (!role || !(isPlan || LOGS.includes(role))) return null;
  const line = seen(raw.trimStart());
  if (!isDone(line, done)) return null;
  const subject = readSubject(line);
  const block = isPlan || role === 'study-row' ? readBlock(line) : null;
  if (!subject || (isPlan && !block)) return null;
  const minutes = readDuration(line) ?? (block ? block.end - block.start : 0);
  if (minutes <= 0 || minutes > DAY) return null;
  const planned = isPlan && block ? { start: block.start, end: block.end } : null;
  const bare = plainText(withoutTags(withoutDuration(bareTask(line.replace(MARKER, '')))));
  const entry = { subject, minutes, role, words: readWords(bare), planned };
  if (role !== 'study-row' || !TIMED.test(line)) return entry;
  let length = 1;
  return { ...entry, taskEnds: new Set(bare.split(NOTE_STARTS).map((part) => (length += readWords(part).length - 1))) };
}

/** Adds up time by subject, the most first. Nothing is rounded here, so the parts make up the total. */
export function sumSubjects(entries: readonly SubjectTime[]): SubjectTime[] {
  const totals = new Map<string, number>();
  for (const { subject, minutes } of entries) {
    totals.set(subject, (totals.get(subject) ?? 0) + minutes);
  }
  return [...totals]
    .map(([subject, minutes]) => ({ subject, minutes }))
    .filter(({ minutes }) => minutes > 0)
    .sort((a, b) => b.minutes - a.minutes || a.subject.localeCompare(b.subject));
}

/** Whether a session was timed for a task: it has all of the task's words, and then nothing or a note. */
const isTimedFor = ({ words, taskEnds }: StudyEntry, task: StudyEntry): boolean =>
  taskEnds?.has(task.words.length) === true && words.startsWith(task.words);

const hasWords = ({ words }: StudyEntry): boolean => words !== ' ';

/**
 * The same subject and time, where one line says all that the other does, in the same order. A
 * session that was timed for a task says which one, so another with more words isn't it.
 */
const isSameSession = (a: StudyEntry, b: StudyEntry): boolean =>
  a.subject === b.subject &&
  a.minutes === b.minutes &&
  (a.taskEnds && hasWords(a) && hasWords(b)
    ? isTimedFor(a, b)
    : a.words.includes(b.words) || b.words.includes(a.words));

/**
 * A task with a time that focus sessions were timed for. What was measured says more than what the
 * task was meant to take, so once it is ticked it adds nothing to them.
 */
const wasTimed = (task: StudyEntry, entries: readonly StudyEntry[]): boolean =>
  hasWords(task) && entries.some((entry) => entry.subject === task.subject && isTimedFor(entry, task));

/**
 * A session written under Study is often a ticked task as well, and counts once. Two equal lines
 * in the same place are two sessions.
 */
function loggedSessions(entries: readonly StudyEntry[]): StudyEntry[] {
  const sessions: StudyEntry[] = [];
  for (const role of LOGS) {
    const elsewhere = [...sessions];
    for (const entry of entries.filter((item) => item.role === role)) {
      if (role !== 'study-row' && wasTimed(entry, entries)) continue;
      const twin = elsewhere.findIndex((other) => isSameSession(other, entry));
      if (twin < 0) sessions.push(entry);
      else elsewhere.splice(twin, 1);
    }
  }
  return sessions;
}

/** `day` says whose block it is: 0 for the day itself, -1 and 1 for the ones around it. */
type Plan = SubjectTime & { planned: TimeSpan; day: number };

/** What was logged on a day, and its blocks for the subjects that weren't. */
function readDay(entries: readonly StudyEntry[], day = 0): { logged: StudyEntry[]; plans: Plan[] } {
  const logged = loggedSessions(entries);
  const subjects = new Set(logged.map(({ subject }) => subject));
  const plans = entries.flatMap(({ subject, minutes, planned }) => {
    if (!planned || subjects.has(subject)) return [];
    const span = { start: planned.start + day * DAY, end: planned.end + day * DAY };
    return { subject, minutes, planned: span, day };
  });
  return { logged, plans };
}

/**
 * What each block of a plan really gets. A subject planned twice at the same time gets that time
 * once, and two subjects at the same time share it.
 */
function sharePlans(plans: readonly Plan[]): Plan[] {
  const pace = ({ minutes, planned }: Plan): number => minutes / (planned.end - planned.start);
  const shares = [...plans]
    .sort((a, b) => a.planned.end - b.planned.end)
    .map((plan) => ({ plan, minutes: 0 }));
  const edges = plans.flatMap(({ planned }) => [planned.start, planned.end]).sort((a, b) => a - b);
  edges.slice(1).forEach((to, index) => {
    const from = edges[index]!;
    const running = new Map<string, (typeof shares)[number]>();
    for (const share of shares) {
      const { subject, planned } = share.plan;
      const other = running.get(subject);
      if (planned.start > from || planned.end < to) continue;
      if (!other || pace(share.plan) > pace(other.plan)) running.set(subject, share);
    }
    const paces = [...running.values()].map(({ plan }) => pace(plan));
    const busy = paces.reduce((sum, value) => sum + value, 0) / Math.max(1, ...paces);
    for (const share of running.values()) {
      share.minutes += ((to - from) * pace(share.plan)) / Math.max(1, busy);
    }
  });
  return shares.map(({ plan, minutes }) => ({ ...plan, minutes }));
}

/**
 * What a day's lines come to by `now`. A block in the schedule is only a plan, so it counts once it
 * is over, and not at all for a subject that also has time logged that day. A block that runs past
 * midnight can overlap one on the next day, so the days `around` it have a say in who gets that time.
 */
export function studyOn(
  date: IsoDate,
  entries: readonly StudyEntry[],
  now: { date: IsoDate; minutes: number },
  around: { before?: readonly StudyEntry[]; after?: readonly StudyEntry[] } = {},
): SubjectTime[] {
  const { logged, plans } = readDay(entries);
  const { before = [], after = [] } = around;
  const all = [...readDay(before, -1).plans, ...plans, ...readDay(after, 1).plans];
  // Counted from the start of `date`, because a block can end on the day after.
  const elapsed = (dayNumber(now.date) - dayNumber(date)) * DAY + now.minutes;
  const over = sharePlans(all).filter(({ day, planned }) => day === 0 && planned.end <= elapsed);
  return sumSubjects([...logged, ...over]);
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
