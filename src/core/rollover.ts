import { findLevel2Heading, findSectionEnd, lineEnding, oneLine } from './markdown';
import { big3Marker, classifyLines } from './tasks';

export interface UncheckedTask {
  section: 'big3' | 'todo';
  text: string;
  raw: string;
}

const TASK_STATE = /^\s*[-*+] \[(.)\](?: |$)(.*)$/;
const EMPTY_TASK = /^\s*[-*+] \[ \]\s*$/;
const EMPTY_BULLET = /^\s*[-*+]\s*$/;
const WIN_LINE = /^\s*[-*+] \*\*Win:?\*\*:?\s*(.*)$/i;
const TOMORROW_LINE = /^\s*[-*+] \*\*Tomorrow:?\*\*:?\s*(.*)$/i;

export interface SectionDetails {
  win: string;
  tomorrow: string;
  big3Done: number;
  big3Total: number;
  unchecked: UncheckedTask[];
  /** The text of every Big 3 and To-Do row, ticked or not. */
  tasks: string[];
}

export function extractSectionDetails(text: string): SectionDetails {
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

  let win = '';
  let tomorrow = '';
  const checkinStart = roles.indexOf('checkin-heading');
  if (checkinStart >= 0) {
    const checkinEnd = findSectionEnd(lines, checkinStart);
    for (let index = checkinStart + 1; index < checkinEnd; index += 1) {
      const line = lines[index] as string;
      const winMatch = WIN_LINE.exec(line);
      if (winMatch && win === '') win = (winMatch[1] as string).trim();
      const tomorrowMatch = TOMORROW_LINE.exec(line);
      if (tomorrowMatch && tomorrow === '') tomorrow = (tomorrowMatch[1] as string).trim();
    }
  }

  return { win, tomorrow, big3Done, big3Total, unchecked, tasks };
}

export function insertTodoLines(text: string, items: readonly string[]): string {
  const clean = items.map(oneLine).filter((item) => item !== '');
  if (clean.length === 0) return text;
  const eol = lineEnding(text);
  const formatted = clean.map((item) => `- [ ] ${item}`);
  const lines = text.split(/\r?\n/);
  const headingIndex = classifyLines(lines).indexOf('todo-heading');

  if (headingIndex < 0) {
    if (text === '') return `## To-Do${eol}${formatted.join(eol)}${eol}`;
    const separator = text.endsWith('\n') ? eol : `${eol}${eol}`;
    return `${text}${separator}## To-Do${eol}${formatted.join(eol)}${eol}`;
  }

  const sectionEnd = findSectionEnd(lines, headingIndex);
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

export function insertScratchpadLine(text: string, line: string, timestamp?: string): string {
  const trimmed = oneLine(line);
  if (trimmed === '') return text;
  const eol = lineEnding(text);
  const stamp = timestamp?.trim() ?? '';
  const entry = stamp === '' ? `- ${trimmed}` : `- ${stamp} ${trimmed}`;
  const lines = text.split(/\r?\n/);
  const headingIndex = findLevel2Heading(lines, 'scratchpad');

  if (headingIndex < 0) {
    if (text === '') return `## Scratchpad${eol}${entry}${eol}`;
    const separator = text.endsWith('\n') ? eol : `${eol}${eol}`;
    return `${text}${separator}## Scratchpad${eol}${entry}${eol}`;
  }

  const sectionEnd = findSectionEnd(lines, headingIndex);
  let insertAt = sectionEnd;
  while (insertAt > headingIndex + 1 && (lines[insertAt - 1] as string).trim() === '') {
    insertAt -= 1;
  }
  // A blank bullet at the end is waiting for exactly this line.
  const waiting = insertAt > headingIndex + 1 && EMPTY_BULLET.test(lines[insertAt - 1] as string);
  if (waiting) lines[insertAt - 1] = entry;
  else lines.splice(insertAt, 0, entry);
  return lines.join(eol);
}

/** The Tasks plugin adds these to a task by itself when it is made, ticked or cancelled. */
const TASKS_STAMP =
  /[➕✅❌]\uFE0F?\s*\d{4}-\d{2}-\d{2}|[[(](?:created|completion|cancelled)::[^\])]*[\])]/gu;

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
