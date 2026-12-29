import { big3Marker, classifyLines } from './tasks';

export interface UncheckedTask {
  section: 'big3' | 'todo';
  text: string;
  raw: string;
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const TASK_STATE = /^\s*[-*+] \[(.)\](?: |$)(.*)$/;
const EMPTY_TASK = /^\s*[-*+] \[ \]\s*$/;
const EMPTY_BULLET = /^\s*[-*+]\s*$/;
const WIN_LINE = /^\s*[-*+] \*\*Win:?\*\*:?\s*(.*)$/i;
const TOMORROW_LINE = /^\s*[-*+] \*\*Tomorrow:?\*\*:?\s*(.*)$/i;

const sectionKey = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]/g, '');

function lineEnding(text: string): string {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function findSectionEnd(lines: readonly string[], headingIndex: number): number {
  let fence: string | null = null;
  for (let index = headingIndex + 1; index < lines.length; index += 1) {
    const line = lines[index] as string;
    const marker = FENCE.exec(line)?.[1] ?? null;
    if (fence !== null) {
      if (marker?.startsWith(fence)) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading && (heading[1] as string).length <= 2) return index;
  }
  return lines.length;
}

function findLevel2Heading(lines: readonly string[], key: string): number {
  let fence: string | null = null;
  let inFrontmatter = lines[0]?.trimEnd() === '---';
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] as string;
    if (inFrontmatter) {
      if (index > 0 && line.trimEnd() === '---') inFrontmatter = false;
      continue;
    }
    const marker = FENCE.exec(line)?.[1] ?? null;
    if (fence !== null) {
      if (marker?.startsWith(fence)) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading && (heading[1] as string).length === 2 && sectionKey(heading[2] as string) === key) {
      return index;
    }
  }
  return -1;
}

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
  const clean = items.map((item) => item.trim()).filter((item) => item !== '');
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
  const trimmed = line.trim();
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

/** The open tasks a note doesn't have yet, each once, so pulling twice can't duplicate anything. */
export function tasksToPull(open: readonly UncheckedTask[], present: readonly string[]): string[] {
  const known = new Set(present);
  return [...new Set(open.map((task) => task.text))].filter((text) => !known.has(text));
}
