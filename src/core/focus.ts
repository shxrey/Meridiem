import { clockTime, localDay } from './dates';
import { lineEnding, oneLine, readSection } from './markdown';
import { insertBullet, taskKey, type UncheckedTask } from './rollover';
import { plainText } from './schedule';
import { NOTE_DASH, bareTask, readSubject, withoutComments, withoutDuration } from './study';
import { classifyLines } from './tasks';
import { readMinutes, type FocusResult, type Phase } from './timer';
import type { IsoDate, MeridiemSettings, Soundscape } from '../types';

export type FocusSettings = Pick<
  MeridiemSettings,
  'defaultFocusMinutes' | 'shortBreakMinutes' | 'longBreakMinutes' | 'longBreakEvery'
>;

/** Lengths that go together. The rhythm of long breaks stays whatever it was set to. */
export const PRESETS: readonly (Omit<FocusSettings, 'longBreakEvery'> & { name: string })[] = [
  { name: '25 / 5', defaultFocusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15 },
  { name: '50 / 10', defaultFocusMinutes: 50, shortBreakMinutes: 10, longBreakMinutes: 20 },
  { name: '90 / 20', defaultFocusMinutes: 90, shortBreakMinutes: 20, longBreakMinutes: 30 },
];
const MAX_EVERY = 12;
/** A phase that ended longer ago than this ended while nobody was looking. */
const LIVE_MS = 60_000;

export function readFocusSettings(saved: Partial<FocusSettings>, fallback: FocusSettings): FocusSettings {
  const { longBreakEvery: every } = saved;
  return {
    defaultFocusMinutes: readMinutes(saved.defaultFocusMinutes, fallback.defaultFocusMinutes),
    shortBreakMinutes: readMinutes(saved.shortBreakMinutes, fallback.shortBreakMinutes),
    longBreakMinutes: readMinutes(saved.longBreakMinutes, fallback.longBreakMinutes),
    longBreakEvery: Math.min(MAX_EVERY, readMinutes(every, fallback.longBreakEvery)),
  };
}

export const SOUNDSCAPES: readonly { id: Soundscape; name: string }[] = [
  { id: 'off', name: 'Off' },
  { id: 'rain', name: 'Rain' },
  { id: 'brown', name: 'Brown noise' },
  { id: 'drone', name: 'Warm drone' },
];
export const readSoundscape = (saved: unknown): Soundscape =>
  SOUNDSCAPES.find(({ id }) => id === saved)?.id ?? 'off';

/** The preset that is in use, or nothing for lengths of one's own. */
export const currentPreset = (settings: FocusSettings): string | undefined =>
  PRESETS.find(
    (preset) =>
      preset.defaultFocusMinutes === settings.defaultFocusMinutes &&
      preset.shortBreakMinutes === settings.shortBreakMinutes &&
      preset.longBreakMinutes === settings.longBreakMinutes,
  )?.name;

export const phaseMinutes = (settings: FocusSettings, phase: Phase): number =>
  phase === 'focus'
    ? settings.defaultFocusMinutes
    : phase === 'short'
      ? settings.shortBreakMinutes
      : settings.longBreakMinutes;

/** What a session is for. The task is kept as it is written in the note, to find it there again. */
export interface FocusLabel {
  task: string;
  subject: string;
  note: string;
}

export type FocusStatus = 'completed' | 'partial' | 'abandoned';

/** Which one a task is among those that say the same in its section: the `nth` of so many `twins`. */
export interface TaskPlace {
  section: UncheckedTask['section'];
  nth: number;
  twins: number;
}

/** An open task, and the day whose note it is in. */
export interface OpenTask extends UncheckedTask, TaskPlace {
  day: IsoDate;
}

/** Where someone is between focus and breaks. Kept on this device, for a day. */
export interface FocusCycle extends FocusLabel {
  day: IsoDate;
  /** Where the pinned task is. `null` for one that only a link named. */
  place: TaskPlace | null;
  /** Focus sessions finished since the last long break. */
  done: number;
  next: Phase;
  /** How the last session ended, until the next thing starts. */
  last: FocusStatus | null;
}

export const newCycle = (day: IsoDate): FocusCycle => ({
  day,
  done: 0,
  next: 'focus',
  last: null,
  task: '',
  place: null,
  subject: '',
  note: '',
});

const STATUSES: readonly FocusStatus[] = ['completed', 'partial', 'abandoned'];

/** Reads a saved cycle back. Whatever can't be read starts over. */
export function readCycle(saved: unknown, today: IsoDate): FocusCycle {
  const { day, done, next, last, task, place, subject, note } = (saved ?? {}) as Partial<FocusCycle>;
  if (typeof day !== 'string') return newCycle(today);
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  return {
    day,
    done: Number.isInteger(done) && done! >= 0 ? done! : 0,
    next: next === 'short' || next === 'long' ? next : 'focus',
    last: STATUSES.find((status) => status === last) ?? null,
    task: text(task),
    place: place && [place.nth, place.twins].every(Number.isInteger) ? place : null,
    subject: cleanSubject(text(subject)),
    note: text(note),
  };
}

/**
 * What comes after a focus session. Only a finished one earns a break, and not when the break would
 * be over already: a session that ran out at night leaves nothing to rest from in the morning.
 */
export function afterFocus(
  cycle: FocusCycle,
  status: FocusStatus,
  settings: FocusSettings,
  lateMs = 0,
): FocusCycle {
  if (status !== 'completed') return { ...cycle, next: 'focus', last: status };
  const done = cycle.done + 1;
  const next = done >= settings.longBreakEvery ? 'long' : 'short';
  const after: FocusCycle = { ...cycle, done, next, last: status };
  const isOver = lateMs >= phaseMinutes(settings, next) * 60_000;
  return isOver ? { ...after, next: 'focus', done: next === 'long' ? 0 : done } : after;
}

/** After a break, or instead of one. The long one starts the count over. */
export const afterBreak = (cycle: FocusCycle, phase: Phase): FocusCycle => ({
  ...cycle,
  done: phase === 'long' ? 0 : cycle.done,
  next: 'focus',
  last: null,
});

export const isLive = (result: FocusResult, now: number): boolean => now - result.endedAt < LIVE_MS;

/** One plant in the garden. */
export interface FocusEntry {
  /** When it began, as `HH:MM`. */
  at: string;
  minutes: number;
  /** What it was set to. */
  planned: number;
  status: FocusStatus;
  subject: string;
  text: string;
}

/** A tag from whatever someone typed, without its `#`, or `''` when nothing in it can be one. */
export function cleanSubject(text: string): string {
  const tag = text
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}\p{M}_/-]/gu, '');
  return readSubject(`#${tag}`) ?? '';
}

const EMPHASIS = /(^|[^\p{L}\p{N}*_])([*_])(?=\S)([^*_]+)\2(?![\p{L}\p{N}*_])/gu;

/** A task's own words, without its subject and without what plugins keep in it. */
export function taskLabel(text: string): { label: string; subject: string } {
  const subject = readSubject(text) ?? '';
  const label = plainText(bareTask(oneLine(text)))
    .replace(EMPHASIS, '$1$3')
    .replace(/(^|\s)#([^\s#]+)/g, (tag: string, _space, name: string) =>
      [subject, 'task'].includes(name.toLowerCase()) ? ' ' : tag,
    )
    .replace(/\s+/g, ' ')
    .trim();
  return { label, subject };
}

/**
 * What a session's line says it was for: the task first, then the note. How long the task was meant
 * to take stays out of it, next to how long the session took.
 */
export const labelText = ({ task, note }: FocusLabel): string =>
  [
    taskLabel(withoutDuration(bareTask(oneLine(task)))).label.replace(/^[\s,.;:–-]+/, ''),
    withoutComments(oneLine(note)).trim(),
  ]
    .filter(Boolean)
    .join(NOTE_DASH);

export function toEntry(result: Omit<FocusResult, 'id'>, status: FocusStatus, label: FocusLabel): FocusEntry {
  const planned = Math.round(result.plannedSeconds / 60);
  return {
    at: clockTime(new Date(result.startedAt)),
    minutes: status === 'completed' ? planned : Math.floor(result.seconds / 60),
    planned,
    status,
    subject: label.subject,
    text: labelText(label),
  };
}

/**
 * Text from a link or a field, which can't turn into HTML, a web link, a picture, code or a formula.
 * A link to a note stays one: only the note field can have it, since a task is down to its words.
 */
const escapeText = (text: string): string =>
  text.replace(/(!?)\[\[[^[\]\\<`$]+\]\]|[\\<[`$]/g, (match, bang) =>
    match.length > 1 && !bang ? match : match.replace(/[\\<[`$]/g, '\\$&'),
  );
const unescapeText = (text: string): string => text.replace(/\\([\\<[`$])/g, '$1');

const withSubject = (time: string, { subject, text }: FocusEntry): string =>
  [time, subject && `#${subject}`, escapeText(text)].filter(Boolean).join(' ');

/** `14:05 50m #dsa Graphs`, `16:00 20/50m #dsa Trees` or `15:10 abandoned 12/50m #os Paging`. */
export function focusLine(entry: FocusEntry): string {
  const { at, minutes, planned, status } = entry;
  const time = minutes === planned ? `${minutes}m` : `${minutes}/${planned}m`;
  return withSubject(status === 'abandoned' ? `${at} abandoned ${time}` : `${at} ${time}`, entry);
}

/** What goes under Study, which adds it up by subject: `50m #dsa Graphs`. */
export const studyLine = (entry: FocusEntry): string => withSubject(`${entry.minutes}m`, entry);

const FOCUS_LINE = /^\s*[-*+] (\d{1,2}):([0-5]\d) (abandoned )?(?:(\d{1,3})\/)?(\d{1,3})m(?= |$)(.*)$/s;

/** Reads a line under Focus. Anything else that someone wrote there isn't a session. */
export function readFocusLine(line: string): FocusEntry | null {
  const match = FOCUS_LINE.exec(line);
  if (!match) return null;
  const [, hour, minute, left, part, whole, rest] = match;
  const planned = Number(whole);
  const minutes = Number(part ?? whole);
  if (Number(hour) > 23 || planned !== readMinutes(planned) || minutes < 1 || minutes > planned) return null;
  const text = rest!.trim();
  const tag = /^#(\S+)\s*/.exec(text);
  const subject = tag ? cleanSubject(tag[1]!) : '';
  return {
    at: `${hour!.padStart(2, '0')}:${minute}`,
    minutes,
    planned,
    status: left ? 'abandoned' : minutes < planned ? 'partial' : 'completed',
    subject,
    text: unescapeText(subject ? text.slice(tag![0].length) : text),
  };
}

/** How many lines a note has that say the same as a session's. */
export interface LineCount {
  study: number;
  focus: number;
}

export function countLines(text: string, entry: FocusEntry): LineCount {
  const count = (key: string, line: string): number =>
    readSection(text, key).filter((row) => row.trim() === `- ${line}`).length;
  return { study: count('study', studyLine(entry)), focus: count('focus', focusLine(entry)) };
}

/**
 * What a finished session leaves in the note. Study only takes time that has a subject. A line that
 * was added since the note was like `before` is there already, and isn't added again.
 */
export function logFocusLines(
  text: string,
  entry: FocusEntry,
  { study, focus }: { study: boolean; focus: boolean },
  before = countLines(text, entry),
): string {
  const now = countLines(text, entry);
  let next = text;
  if (study && entry.subject && entry.status !== 'abandoned' && now.study <= before.study) {
    next = insertBullet(next, 'Study', studyLine(entry));
  }
  return focus && now.focus <= before.focus ? insertBullet(next, 'Focus', focusLine(entry)) : next;
}

/**
 * A session that is over, until everything about it is written down. It is saved before the countdown
 * is let go of, and again before and after each step, so that whatever interrupts it, the rest can
 * be done later and nothing is done twice.
 */
export interface PendingSession {
  id: string;
  day: IsoDate;
  entry: FocusEntry;
  /** Still to be added to the day's deep work. */
  hours: number;
  /** What deep work was when adding to it began. */
  from?: number | null;
  /** The lines the note had when adding to them began. */
  seen?: LineCount;
  /** Its lines are written, or it is among the lines on this device. */
  isPlaced?: boolean;
  /** Logged earlier. Only its line under Focus is on its way, from this device to the note. */
  isMoving?: boolean;
}

function readPending(saved: unknown): PendingSession[] {
  const { id, day, entry, hours } = (saved ?? {}) as Partial<PendingSession>;
  const isWhole =
    typeof id === 'string' && typeof hours === 'number' && /^\d{4}-\d\d-\d\d$/.test(String(day)) &&
    typeof entry?.text === 'string';
  return isWhole && readFocusLine(`- ${focusLine(entry)}`) ? [saved as PendingSession] : [];
}

/** Today's sessions while the note doesn't keep them. Yesterday's are gone, unless still `pending`. */
export interface FocusLog {
  day: IsoDate;
  lines: string[];
  pending: PendingSession[];
}

export function readFocusLog(saved: unknown, day: IsoDate): FocusLog {
  const { day: from, lines, pending } = (saved ?? {}) as Partial<FocusLog>;
  const kept = from === day && Array.isArray(lines) ? lines : [];
  return {
    day,
    lines: kept.filter((line) => typeof line === 'string'),
    pending: Array.isArray(pending) ? pending.flatMap(readPending) : [],
  };
}

export interface FocusTotals {
  grown: number;
  withered: number;
  /** Without the time of sessions that were given up. */
  minutes: number;
}

export function focusTotals(entries: readonly FocusEntry[]): FocusTotals {
  const kept = entries.filter(({ status }) => status !== 'abandoned');
  return {
    grown: kept.length,
    withered: entries.length - kept.length,
    minutes: kept.reduce((sum, { minutes }) => sum + minutes, 0),
  };
}

/** A length as `50 min` or `2 h 5 min`. */
export function formatMinutes(minutes: number): string {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours > 0 && `${hours} h`, (rest > 0 || hours === 0) && `${rest} min`].filter(Boolean).join(' ');
}

/** Says of each open task which one it is, for the case that others say the same. */
export function placeTasks(tasks: readonly UncheckedTask[], day: IsoDate): OpenTask[] {
  return tasks.map((task, index) => {
    const isTwin = ({ section, text }: UncheckedTask): boolean =>
      section === task.section && taskKey(text) === taskKey(task.text);
    const nth = tasks.slice(0, index).filter(isTwin).length;
    return { ...task, day, nth, twins: tasks.filter(isTwin).length };
  });
}

/**
 * The task itself, or one with the same words, which is all that a link can know of it. `null` when
 * it is gone, and when it could be more than one.
 */
export function findTask(open: readonly OpenTask[], text: string, place: TaskPlace | null): OpenTask | null {
  const words = (task: string): string => taskLabel(task).label.toLowerCase();
  const exact = open.filter((task) => taskKey(task.text) === taskKey(text));
  const alike = exact.length > 0 ? exact : open.filter((task) => words(text) && words(task.text) === words(text));
  if (!place) return alike.length === 1 ? alike[0]! : null;
  const isIt = ({ section, nth, twins }: TaskPlace): boolean =>
    section === place.section && nth === place.nth && twins === place.twins;
  return alike.find(isIt) ?? null;
}

/** `gone` when a task isn't open where it was, and `status` when the Tasks plugin didn't finish it. */
export type TickProblem = 'gone' | 'status';

/** In progress, cancelled, or put off: what a ticked task can't be. */
const UNFINISHED = /^\s*[-*+] \[[/<>-]\]/;

/**
 * Ticks one open task off. `tick` can be the Tasks plugin, which adds a date and the next one of a
 * task that repeats, has statuses of its own, and can take the line away. Whatever it makes of the
 * line is kept. Only a line that it leaves alone, which is no task to it, is ticked here.
 */
export function completeTask(
  text: string,
  { raw, text: body, section, nth, twins }: Omit<OpenTask, 'day'>,
  tick: (line: string) => string = (line) => line,
): { text: string } | { problem: TickProblem } {
  const pieces = text.split(/(\r?\n)/); // line, ending, line, ending, …, line
  const lines = pieces.filter((_, index) => index % 2 === 0);
  const roles = classifyLines(lines);
  const alike = lines.flatMap((line, index) => {
    const match = /^(\s*[-*+] )\[ \] (?:\*\*0?[1-3]\*\*)?(.*)$/s.exec(line);
    const isAlike = match && roles[index] === `${section}-row` && taskKey(match[2]!) === taskKey(body);
    return isAlike ? [{ index, line, bullet: match[1]! }] : [];
  });
  const found = alike[nth];
  // Among several that say the same, one that is gone could be any of them.
  if (!found || alike.length !== twins || (twins > 1 && found.line !== raw)) return { problem: 'gone' };
  const { index, line, bullet } = found;
  const ticked = tick(line);
  if (ticked === line) pieces[index * 2] = `${bullet}[x]${line.slice(bullet.length + 3)}`;
  else if (ticked === '') pieces.splice(index * 2, 2);
  else {
    const rows = ticked.split(/\r?\n/);
    if (rows.some((row) => UNFINISHED.test(row))) return { problem: 'status' };
    pieces[index * 2] = rows.join(pieces[index * 2 + 1] ?? lineEnding(text));
  }
  return { text: pieces.join('') };
}

/** The latest subjects first, each once. */
export const recentSubjects = (...lists: readonly (readonly string[])[]): string[] =>
  [...new Set(lists.flat().filter(Boolean))].slice(0, 6);

/** The entry for time that was focused elsewhere and ended just now. */
export function loggedElsewhere(
  minutes: number,
  status: 'completed' | 'abandoned',
  label: FocusLabel,
  settings: FocusSettings,
  now: number,
): { entry: FocusEntry; day: IsoDate } {
  const planned = status === 'abandoned' ? Math.max(minutes, settings.defaultFocusMinutes) : minutes;
  const startedAt = now - minutes * 60_000;
  const result = { phase: 'focus', seconds: minutes * 60, plannedSeconds: planned * 60, startedAt, endedAt: now } as const;
  return { entry: toEntry(result, status, label), day: localDay(new Date(now)) };
}
