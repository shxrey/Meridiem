import {
  findSection,
  findSectionEnd,
  insertSection,
  lineEnding,
  oneLine,
} from './markdown';
import { sumExpenses } from './expenses';
import { readPictures, type Picture } from './pictures';
import { readProse } from './prose';
import { readBlock, type TimeBlock } from './schedule';
import { sectionsAfter } from './sections';
import { readStudy, type StudyEntry } from './study';
import { answerTo, big3Marker, classifyLines, readAnswers, type JournalEntry } from './tasks';

export interface UncheckedTask {
  section: 'big3' | 'todo';
  text: string;
  raw: string;
}

const TASK_STATE = /^\s*[-*+] \[(.)\](?: |$)(.*)$/s;
const EMPTY_TASK = /^\s*[-*+] \[ \]\s*$/;
const EMPTY_BULLET = /^\s*[-*+]\s*$/;

export interface SectionDetails {
  win: string;
  tomorrow: string;
  big3Done: number;
  big3Total: number;
  unchecked: UncheckedTask[];
  /** The text of every Big 3 and To-Do row, ticked or not. */
  tasks: string[];
  /** Money written down under Expenses, or `null` when there is none. */
  spent: number | null;
  schedule: TimeBlock[];
  study: StudyEntry[];
  /** The journal's answers, without the win and tomorrow above. */
  journal: JournalEntry[];
  pictures: Picture[];
}

/** `done` has the box marks that mean done besides `x`, from the Tasks plugin's settings. */
export function extractSectionDetails(text: string, done = ''): SectionDetails {
  const lines = text.split(/\r?\n/);
  const roles = classifyLines(lines);
  let big3Done = 0;
  let big3Total = 0;
  const unchecked: UncheckedTask[] = [];
  const tasks: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const role = roles[index];
    const line = lines[index] as string;
    if (role === 'big3-row') {
      const marker = big3Marker(line)!;
      const body = line.slice(marker.to).trim();
      if (body === '') continue;
      tasks.push(body);
      big3Total += 1;
      if (/^\s*[-*+] \[ \]/.test(line)) {
        unchecked.push({ section: 'big3', text: body, raw: line });
      } else {
        big3Done += 1;
      }
    } else if (role === 'todo-row') {
      const match = TASK_STATE.exec(line)!;
      const body = (match[2] as string).trim();
      if (body === '') continue;
      tasks.push(body);
      if (match[1] === ' ') {
        unchecked.push({ section: 'todo', text: body, raw: line });
      }
    }
  }

  const { checkin, journal } = readAnswers(lines, roles);
  const answers = [...checkin, ...journal];
  const win = answerTo(answers, 'Win');
  const tomorrow = answerTo(answers, 'Tomorrow');
  const taken = new Map([
    ['win', win],
    ['tomorrow', tomorrow],
  ]);
  return {
    win,
    tomorrow,
    big3Done,
    big3Total,
    unchecked,
    tasks,
    spent: sumExpenses(lines.filter((_, index) => roles[index] === 'expenses-row')).spent,
    schedule: lines.flatMap((line, index) =>
      roles[index] === 'schedule-row' ? (readBlock(line) ?? []) : [],
    ),
    study: lines.flatMap((line, index) => readStudy(line, roles[index] ?? null, done) ?? []),
    journal: journal.filter(({ prompt, text: answer }) => taken.get(prompt.toLowerCase()) !== answer),
    pictures: readPictures(lines).pictures,
  };
}

export function insertTodoLines(text: string, items: readonly string[]): string {
  const clean = items.map(oneLine).filter((item) => item !== '');
  if (clean.length === 0) return text;
  const eol = lineEnding(text);
  const formatted = clean.map((item) => `- [ ] ${item}`);
  const lines = text.split(/\r?\n/);
  const prose = readProse(lines);
  const headingIndex = findSection(prose, 'todo');

  if (headingIndex < 0) return insertSection(text, ['## To-Do', ...formatted], []);

  const sectionEnd = findSectionEnd(prose, headingIndex);
  let insertAt = sectionEnd;
  while (insertAt > headingIndex + 1) {
    const previous = lines[insertAt - 1] as string;
    if (previous.trim() === '' || EMPTY_TASK.test(previous)) {
      insertAt -= 1;
    } else {
      break;
    }
  }

  lines.splice(insertAt, 0, ...formatted);
  return lines.join(eol);
}

/** Adds a bullet to the end of a section, writing the section first if the note has none. */
export function insertBullet(text: string, title: string, item: string): string {
  const entry = oneLine(item);
  if (entry === '') return text;
  const bullet = `- ${entry}`;
  const key = title.toLowerCase();
  const lines = text.split(/\r?\n/);
  const prose = readProse(lines);
  const headingIndex = findSection(prose, key);
  if (headingIndex < 0) return insertSection(text, [`## ${title}`, bullet], sectionsAfter(key));

  let insertAt = findSectionEnd(prose, headingIndex);
  while (insertAt > headingIndex + 1 && (lines[insertAt - 1] as string).trim() === '') {
    insertAt -= 1;
  }
  // A blank bullet at the end is waiting for exactly this line.
  const waiting = insertAt > headingIndex + 1 && EMPTY_BULLET.test(lines[insertAt - 1] as string);
  lines.splice(waiting ? insertAt - 1 : insertAt, waiting ? 1 : 0, bullet);
  return lines.join(lineEnding(text));
}

export function insertScratchpadLine(text: string, line: string, timestamp = ''): string {
  return line.trim() === '' ? text : insertBullet(text, 'Scratchpad', `${timestamp} ${line}`);
}

/**
 * The Tasks plugin adds these dates to a task by itself when it is made, ticked or cancelled. A
 * field that holds anything but a date was written by someone, and tells two tasks apart.
 */
const STAMP_FIELD = '(?:created|completion|cancelled)::\\s*\\d{4}-\\d{2}-\\d{2}\\s*';
const TASKS_STAMP = new RegExp(
  `[➕✅❌]\\uFE0F?\\s*\\d{4}-\\d{2}-\\d{2}|\\[${STAMP_FIELD}\\]|\\(${STAMP_FIELD}\\)`,
  'gu',
);

/** What makes two tasks the same one: their words, whatever the case, spacing or added dates. */
export const taskKey = (text: string): string =>
  text.replace(TASKS_STAMP, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

/** The tasks a note doesn't have yet, each once, so adding them twice can't duplicate anything. */
export function tasksToPull(wanted: readonly string[], present: readonly string[]): string[] {
  const known = new Set(present.map(taskKey));
  const missing: string[] = [];
  for (const text of wanted) {
    const key = taskKey(text);
    if (known.has(key)) continue;
    known.add(key);
    missing.push(text);
  }
  return missing;
}
