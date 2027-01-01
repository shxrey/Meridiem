import { clockTime, isDate, localDay } from './dates';
import { findSection, findSectionEnd, lineEnding, oneLine } from './markdown';
import { COMMENT, readProse, withoutComments as withoutMarks } from './prose';
import { insertBullet, taskKey, type UncheckedTask } from './rollover';
import { plainText } from './schedule';
import { NOTE_DASH, bareTask, readSubject, withoutComments, withoutDuration, withoutTags } from './study';
import { classifyLines } from './tasks';
import { elapsedToHours, readMinutes, type FocusResult, type Phase } from './timer';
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

/**
 * Which one a task is among those that say the same in its section: the `nth` of so many `twins`, in
 * the note of its `day`.
 */
export interface TaskPlace {
  day: IsoDate;
  section: UncheckedTask['section'];
  nth: number;
  twins: number;
}

export interface OpenTask extends UncheckedTask, TaskPlace {}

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
    place: place && isDate(place.day) && [place.nth, place.twins].every(Number.isInteger) ? place : null,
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
  /** The task and the note, written so that they are only text in Markdown. See `readable`. */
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

/** What starts HTML, a link, a picture, code or a formula. A backslash doesn't stop `%%`. */
const escapeMarks = (text: string): string => text.replace(/%%+/g, '%').replace(/[\\<[`$]/g, '\\$&');

/**
 * A task can come from a link, and taking marks out of it can put others together, so this comes
 * last. No tag is left either, because the one of the session is its subject, nor a web address.
 */
const escapeTask = (task: string): string =>
  escapeMarks(withoutTags(` ${task}`).replace(/\s+/g, ' ').replace(/^[\s,.;:–-]+/, '').trim())
    .replace(/:(?=\/\/)/g, '\\:')
    .replace(/(www)\./gi, '$1\\.');

/** Only someone in the room writes a note, so a link to another note stays one there. */
const escapeNote = (note: string): string =>
  note
    .split(/(!?\[\[[^[\]\\<`$%]+\]\])/)
    .map((part) => (/^\[\[.+\]\]$/.test(part) ? part : escapeMarks(part)))
    .join('');

/** The text of a session as someone would read it. */
export const readable = (text: string): string => text.replace(/\\([\\<[`$#:.])/g, '$1');

/**
 * What a session's line says it was for: the task first, then the note. How long the task was meant
 * to take stays out of it, next to how long the session took.
 */
export const labelText = ({ task, note }: FocusLabel): string =>
  [
    escapeTask(taskLabel(withoutDuration(bareTask(oneLine(task)))).label),
    escapeNote(withoutComments(oneLine(note)).trim()),
  ]
    .filter(Boolean)
    .join(NOTE_DASH)
    .replace(/^#/, '\\#');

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

const withSubject = (time: string, { subject, text }: FocusEntry): string =>
  [time, subject && `#${subject}`, text].filter(Boolean).join(' ');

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
  const match = FOCUS_LINE.exec(withoutMarks(line.replace(RECEIPTS, '')));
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
    text: subject ? text.slice(tag![0].length) : text,
  };
}

/** The parts of a note that a session has a line in. */
export interface LineParts {
  study: boolean;
  focus: boolean;
}

/** The line that is there already, when only the other one is still to be added. */
export const whichIsThere = ({ study, focus }: LineParts): keyof LineParts | undefined =>
  study ? 'study' : focus ? 'focus' : undefined;

/** Which of them a session goes to. Study only takes time that has a subject. */
export const partsFor = ({ subject, status }: FocusEntry, { study, focus }: LineParts): LineParts => ({
  study: study && subject !== '' && status !== 'abandoned',
  focus,
});

/** What a finished session leaves in the note. A `receipt` goes behind each line. */
export function logFocusLines(text: string, entry: FocusEntry, parts: LineParts, receipt = ''): string {
  const { study, focus } = partsFor(entry, parts);
  const next = study ? insertBullet(text, 'Study', studyLine(entry) + receipt) : text;
  return focus ? insertBullet(next, 'Focus', focusLine(entry) + receipt) : next;
}

/*
 * A session is written in steps, and Obsidian can stop between any two of them. So each step leaves
 * a receipt in the note, in the same write as what it stands for: the session's id. It is taken out
 * as soon as this device has noted that the step is done, so a note only has one after a crash.
 */

/** Next to the hours, in the properties. Several devices can each have a receipt there. */
export const RECEIPT_KEY = 'meridiemReceipt';
const HELD = 'v1:[\\w-]+(?: v1:[\\w-]+)*';
const ALL_HELD = new RegExp(`^${HELD}$`);
/** The property's line, and only when all of its value is ours. */
const HELD_LINE = new RegExp(
  `^(---\\r?\\n(?:(?!---|${RECEIPT_KEY}:).*\\r?\\n)*)${RECEIPT_KEY}: (["']?)(${HELD})\\2(\\r?\\n)(?![ \\t])`,
);
export const writeReceipts = (ids: readonly string[]): string => ids.map((id) => `v1:${id}`).join(' ');
/** The ids in the property, or `null` when it holds something that isn't ours to change. */
export function readReceipts(held: unknown): string[] | null {
  if (held === undefined) return [];
  return typeof held === 'string' && ALL_HELD.test(held) ? held.split(' ').map((one) => one.slice(3)) : null;
}

/** Behind a line it is a comment, which isn't shown. */
export const lineReceipt = (id: string): string => ` %%focus:${id}%%`;
const RECEIPTS = / %%focus:[\w-]+%%/g;

/** A line that Meridiem writes, whatever became of its words. Anything else isn't a session. */
const IS_ROW: Record<keyof LineParts, (line: string) => boolean> = {
  study: (line) => /^\s*[-*+] \d{1,3}m #[^\s#]/.test(line),
  focus: (line) => readFocusLine(line) !== null,
};

/** The rows under Study and Focus that end in a session's receipt. It counts nowhere else, nor in code. */
function receiptRows(lines: readonly string[], id: string): Record<keyof LineParts, number[]> {
  const prose = readProse(lines);
  const rows = (key: keyof LineParts): number[] => {
    const heading = findSection(prose, key);
    const end = heading < 0 ? 0 : findSectionEnd(prose, heading);
    return lines.flatMap((line, index) => {
      const shown = prose.lines[index]!;
      const isRow = index > heading && index < end && IS_ROW[key](line) && shown.endsWith(COMMENT);
      return isRow && line.endsWith(lineReceipt(id)) ? [index] : [];
    });
  };
  return { study: rows('study'), focus: rows('focus') };
}

/** Which of a session's lines are in the note for certain. */
export function findReceipts(text: string, id: string): LineParts {
  const { study, focus } = receiptRows(text.split(/\r?\n/), id);
  return { study: study.length > 0, focus: focus.length > 0 };
}

/** Takes out the receipts of steps that are done. */
export function clearReceipts(text: string, id: string, { hours, lines }: { hours: boolean; lines: boolean }): string {
  let next = text;
  if (lines) {
    const pieces = text.split(/(\r?\n)/); // line, ending, line, ending, …, line
    const { study, focus } = receiptRows(pieces.filter((_, index) => index % 2 === 0), id);
    for (const row of [...study, ...focus]) pieces[row * 2] = pieces[row * 2]!.slice(0, -lineReceipt(id).length);
    next = pieces.join('');
  }
  if (!hours) return next;
  return next.replace(HELD_LINE, (_all, before: string, _quote, held: string, end: string) => {
    const left = readReceipts(held)!.filter((other) => other !== id);
    return left.length > 0 ? `${before}${RECEIPT_KEY}: ${writeReceipts(left)}${end}` : before;
  });
}

/**
 * Tells one state of a note's text from another, without its properties and the receipts of anyone's
 * sessions. One behind anything else got there some other way, so that is another state.
 */
export function noteState(text: string): string {
  const lines = text.replace(/^---\r?\n(?:(?!---).*\r?\n)*---/, '').split('\n');
  const isRow = (line: string): boolean => IS_ROW.study(line) || IS_ROW.focus(line);
  const body = lines.map((line) => (isRow(line) ? line.replace(RECEIPTS, '') : line)).join('\n');
  let hash = 0x811c9dc5;
  for (let index = 0; index < body.length; index += 1) hash = Math.imul(hash ^ body.charCodeAt(index), 0x01000193);
  return `${body.length}-${hash >>> 0}`;
}
/** No note is ever in this state, so someone is asked. */
const UNKNOWN_STATE = 'unknown';

/**
 * A step was begun, a receipt is missing, and the note isn't what it was either. Someone may have
 * changed it, here or on another device, before or after the step: only they can tell. `held` is the
 * deep work there, and `there` has the lines that are in the note.
 */
export class Unsure extends Error {
  constructor(
    readonly held: number | null = null,
    readonly there: LineParts = { study: false, focus: false },
  ) {
    super('The note changed while a session was being written down');
  }
}

/**
 * A session that is over, until everything about it is written down. It is saved before the countdown
 * is let go of, and again before and after each step, so that whatever interrupts it, the rest can
 * be done later and nothing is done twice.
 */
export interface PendingSession {
  id: string;
  day: IsoDate;
  /** Its note, from the settings at the time. Every step goes there, whatever they say later. */
  path?: string;
  entry: FocusEntry;
  /** Still to be added to the day's deep work. */
  hours: number;
  /** What deep work was when adding to it began. */
  from?: number | null;
  /** The state the note was in when adding lines to it began. */
  seen?: string;
  /** The parts that were to have a line by the end of that. Each has to have its receipt. */
  to?: LineParts;
  /** Someone asked for its other line to be added. This one was there then, and still has to be. */
  keeps?: keyof LineParts;
  /** Its lines are written, or it is among the lines on this device. */
  isPlaced?: boolean;
  /** Logged earlier. Only its line under Focus is on its way, from this device to the note. */
  isMoving?: boolean;
  /** Whether its note has none of its lines, because none was wanted there. */
  isBlank?: boolean;
}

/** Whether something was written to its note, or may have been. So that note was there. */
export const isBegun = (item: PendingSession): boolean => {
  const { entry, hours, from, seen, to, keeps, isPlaced, isMoving, isBlank } = item;
  if (from !== undefined || seen !== undefined || to || keeps || isBlank === false) return true;
  return (isPlaced && !isBlank) || (hours === 0 && entry.status !== 'abandoned' && !isMoving);
};

/** Whether this is a plain path to a note inside the vault, in no hidden folder, that any device can have. */
export const isNotePath = (path: unknown): path is string =>
  typeof path === 'string' &&
  /\.md$/i.test(path) &&
  !/(^|\/)[.\s/]|[.\s]\/|[\\:?*|<>"\p{Cc}]/u.test(path);

/** Whether hours are none, because they were added, or what a session of so many minutes comes to. */
const isHoursOf = (hours: unknown, minutes: number): boolean =>
  typeof hours === 'number' &&
  (hours === 0 || (hours >= elapsedToHours(minutes * 60) && hours <= elapsedToHours(minutes * 60 + 59)));
const isFlag = (value: unknown): boolean => value === undefined || typeof value === 'boolean';
const isParts = (value: unknown): boolean => {
  const { study, focus } = (value ?? {}) as Partial<LineParts>;
  return typeof study === 'boolean' && typeof focus === 'boolean';
};

function isEntry(saved: unknown): saved is FocusEntry {
  const { at, minutes, planned, status, subject, text } = (saved ?? {}) as Partial<FocusEntry>;
  return (
    typeof at === 'string' &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(at) &&
    planned === readMinutes(planned) &&
    Number.isInteger(minutes) &&
    minutes! >= 1 &&
    minutes! <= planned &&
    STATUSES.includes(status!) &&
    (status !== 'completed' || minutes === planned) &&
    typeof subject === 'string' &&
    subject === cleanSubject(subject) &&
    typeof text === 'string' &&
    text === oneLine(text)
  );
}

/** Every part has to be what it should be, or writing it down could go wrong in ways of its own. */
function isPending(saved: unknown): saved is PendingSession {
  const { id, day, entry, hours, from, seen, to, keeps, isPlaced, isMoving, isBlank } = (saved ??
    {}) as Partial<PendingSession>;
  return (
    typeof id === 'string' &&
    /^[\w-]+$/.test(id) &&
    isDate(day) &&
    isEntry(entry) &&
    isHoursOf(hours, entry.minutes) &&
    (hours === 0 || (entry.status !== 'abandoned' && isMoving !== true)) &&
    (from === undefined || from === null || Number.isFinite(from)) &&
    (seen === undefined || typeof seen === 'string') &&
    (to === undefined || isParts(to)) &&
    (keeps === undefined || keeps === 'study' || keeps === 'focus') &&
    isFlag(isPlaced) &&
    isFlag(isMoving) &&
    isFlag(isBlank)
  );
}

/**
 * An earlier build kept how many lines like its own a note had, which can't tell whether they were
 * added. Such a session is asked about.
 */
function withState(saved: unknown): unknown {
  const { seen } = (saved ?? {}) as { seen?: Partial<Record<keyof LineParts, unknown>> | null };
  const isCount = Number.isInteger(seen?.study) && Number.isInteger(seen?.focus);
  return isCount ? { ...(saved as object), seen: UNKNOWN_STATE } : saved;
}

/** Today's sessions while the note doesn't keep them. Yesterday's are gone, unless still `pending`. */
export interface FocusLog {
  day: IsoDate;
  lines: string[];
  /** For each of those lines the note that its session was written to, if that is known. */
  paths?: (string | null)[];
  pending: PendingSession[];
}

/** Without a `day`, the lines are taken for whatever day they are from. */
export function readFocusLog(saved: unknown, today: IsoDate, day: IsoDate | null = today): FocusLog {
  const { day: from, lines, paths, pending } = (saved ?? {}) as Partial<FocusLog>;
  const isKept = isDate(from) && from === (day ?? from) && Array.isArray(lines);
  const known = new Set<string>();
  const homeOf = (path: unknown): string | null => (isNotePath(path) ? path : null);
  const kept = (isKept ? lines : []).map((line, i) => ({ line, path: homeOf(paths?.[i]) })).filter(({ line }) => typeof line === 'string');
  return {
    day: isKept ? from : today,
    lines: kept.map(({ line }) => line),
    ...(kept.some(({ path }) => path) && { paths: kept.map(({ path }) => path) }),
    pending: (Array.isArray(pending) ? pending : [])
      .map(withState)
      .filter(isPending)
      .filter(({ id }) => !known.has(id) && known.add(id)),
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
  const counts = new Map<string, number>();
  const counted = tasks.map((task) => {
    const key = `${task.section} ${taskKey(task.text)}`;
    const nth = counts.get(key) ?? 0;
    counts.set(key, nth + 1);
    return { task, key, nth };
  });
  return counted.map(({ task, key, nth }) => ({ ...task, day, nth, twins: counts.get(key)! }));
}

/**
 * The very task that was pinned, or `null` when it isn't where it was, among as many like it. Two
 * that say the same can have traded places, and then only their dates tell them apart.
 */
export const findPinned = (open: readonly OpenTask[], text: string, place: TaskPlace): OpenTask | null =>
  open.find(
    ({ section, nth, twins, day, text: other }) =>
      day === place.day &&
      section === place.section &&
      nth === place.nth &&
      twins === place.twins &&
      other === text,
  ) ?? null;

/** The task a link means, which only has words to go by. `null` when it could be more than one. */
export function findByWords(open: readonly OpenTask[], text: string): OpenTask | null {
  const words = (task: string): string => taskLabel(task).label.toLowerCase();
  const exact = open.filter((task) => taskKey(task.text) === taskKey(text));
  const alike = exact.length > 0 ? exact : open.filter((task) => words(text) && words(task.text) === words(text));
  return alike.length === 1 ? alike[0]! : null;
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
  // Only the Big 3 have a number of their own. In a to-do it is part of what someone wrote.
  const row = section === 'big3' ? /^(\s*[-*+] )\[ \] \*\*0?[1-3]\*\*(.*)$/s : /^(\s*[-*+] )\[ \] (.*)$/s;
  const alike = lines.flatMap((line, index) => {
    const match = row.exec(line);
    const isAlike = match && roles[index] === `${section}-row` && taskKey(match[2]!) === taskKey(body);
    return isAlike ? [{ index, line, bullet: match[1]! }] : [];
  });
  const found = alike[nth];
  // One that says the same can be another, with a date of its own, also when it is the only one left.
  if (!found || alike.length !== twins || found.line !== raw) return { problem: 'gone' };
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
