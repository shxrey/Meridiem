/** Pure line logic for the note's sections. Nothing here knows about an editor. */
import type { SectionId } from '../types';
import { HEADING, sectionKey } from './markdown';
import { readProse, withoutComments } from './prose';

/** Pictures are read a paragraph at a time, not by the line: see `readPictures`. */
type Section = 'big3' | 'todo' | 'checkin' | Exclude<SectionId, 'pictures'>;

export type LineRole = `${Section}-${'heading' | 'row'}`;

export interface Position {
  line: number;
  ch: number;
}

export interface EnterEdit {
  /** Text to insert at `at`, or `null` when Enter only moves the cursor. */
  insert: string | null;
  at: Position;
  cursor: Position;
}

const TASK = /^(\s*)([-*+]) \[(.)\]( |$)(.*)$/s;
const BIG3_ROW = /^(\s*[-*+] \[.\] )(\*\*0?[1-3]\*\*)( ?)(.*)$/s;
const LIST_ROW = /^\s*[-*+](?: |$)/;

const SECTIONS: Record<string, Section> = {
  big3: 'big3',
  todo: 'todo',
  checkin: 'checkin',
  schedule: 'schedule',
  study: 'study',
  expenses: 'expenses',
  journal: 'journal',
};

/** Whether text belongs to a Meridiem daily note, judged only by its own frontmatter. */
export function isDailyText(text: string): boolean {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trimEnd() !== '---') return false;
  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === '---');
  if (end < 0) return false;
  let key = '';
  for (const line of lines.slice(1, end)) {
    const property = /^([^\s:#-][^:]*):(.*)$/.exec(line);
    if (property) key = property[1]!.trim();
    const value = property ? property[2]! : line;
    if (key !== 'type' && key !== 'cssclasses') continue;
    const words = value.split(/[\s,[\]"']+/);
    if (words.includes('meridiem-daily')) return true;
  }
  return false;
}

/** Labels the lines Meridiem styles or handles. Code blocks, comments and frontmatter are left alone. */
export function classifyLines(lines: readonly string[]): (LineRole | null)[] {
  let section: Section | null = null;
  const { lines: shown, kinds } = readProse(lines);
  return lines.map((raw, index) => {
    if (kinds[index] === 'fence') return null;
    // A task can be indented further than its list goes, and still be meant as one.
    const line = kinds[index] === 'indented' ? raw : shown[index]!;
    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      if (level > 2) return null; // Sub-headings stay inside their section.
      section = level === 2 ? (SECTIONS[sectionKey(heading[2]!)] ?? null) : null;
      return section ? (`${section}-heading` as const) : null;
    }
    if (section === null) return null;
    const row = section === 'big3' ? BIG3_ROW : section === 'todo' ? TASK : LIST_ROW;
    return row.test(line) && row.test(raw) ? (`${section}-row` as const) : null;
  });
}

export interface Big3Marker {
  /** Where `**01** ` starts and ends on its line. */
  from: number;
  to: number;
  label: string;
}

export function big3Marker(line: string): Big3Marker | null {
  const match = BIG3_ROW.exec(line);
  if (!match) return null;
  const from = match[1]!.length;
  const to = from + match[2]!.length + match[3]!.length;
  return { from, to, label: match[2]!.replace(/\*/g, '').padStart(2, '0') };
}

/**
 * Decides what a plain Enter does at the cursor. Returns `null` when the line isn't ours, so the
 * editor's own behaviour applies.
 */
export function enterEdit(lines: readonly string[], cursor: Position): EnterEdit | null {
  const roles = classifyLines(lines);
  const role = roles[cursor.line];
  const lineEnd = (line: number): Position => ({ line, ch: lines[line]!.length });

  if (role === 'big3-row') {
    // Step down the panel, then on to the first open To-Do.
    const nextRow = roles.indexOf('big3-row', cursor.line + 1);
    const openTodo = roles.findIndex(
      (item, index) => item === 'todo-row' && TASK.exec(lines[index]!)![5]!.trim() === '',
    );
    const target = [nextRow, openTodo, roles.indexOf('todo-row')].find((line) => line >= 0);
    return { insert: null, at: cursor, cursor: lineEnd(target ?? cursor.line) };
  }

  if (role === 'todo-row') {
    const line = lines[cursor.line]!;
    const [, indent, bullet, , , text] = TASK.exec(line) as unknown as string[];
    const marker = `${indent}${bullet} [ ] `;
    const textStart = line.length - text!.length;
    if (text !== '' && cursor.ch <= textStart) {
      // At the start of a filled task, Enter opens a blank one above and the text keeps its state.
      return {
        insert: `${marker}\n`,
        at: { line: cursor.line, ch: 0 },
        cursor: { line: cursor.line + 1, ch: textStart },
      };
    }
    const at = { line: cursor.line, ch: Math.max(cursor.ch, textStart) };
    return {
      insert: `\n${marker}`,
      at,
      cursor: { line: cursor.line + 1, ch: marker.length },
    };
  }

  return null;
}

export interface JournalEntry {
  prompt: string;
  text: string;
}

/** `- **Win:** Shipped it`, with the colon inside or outside the bold. */
const PROMPT_ROW = /^\s*[-*+] \*\*([^*]+?):?\*\*:?\s*(.*)$/s;

const samePrompt = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Whether the check-in asks this. The same words anywhere else in a note don't ask anything. */
export function checkinAsks(text: string, prompt: string): boolean {
  const lines = text.split(/\r?\n/);
  const roles = classifyLines(lines);
  return lines.some(
    (line, index) =>
      roles[index] === 'checkin-row' && samePrompt(PROMPT_ROW.exec(line)?.[1] ?? '', prompt),
  );
}

/** The prompts someone answered: the check-in's first, then the journal's. Comments answer nothing. */
export function readAnswers(
  lines: readonly string[],
  roles: readonly (LineRole | null)[],
): { checkin: JournalEntry[]; journal: JournalEntry[] } {
  const { lines: shown } = readProse(lines);
  const read = (role: LineRole): JournalEntry[] =>
    shown.flatMap((line, index) => {
      const match = roles[index] === role ? PROMPT_ROW.exec(line) : null;
      const text = match && withoutComments(match[2]!).trim();
      return text ? [{ prompt: withoutComments(match[1]!), text }] : [];
    });
  return { checkin: read('checkin-row'), journal: read('journal-row') };
}

/** The first answer to a prompt, or `''`. */
export const answerTo = (entries: readonly JournalEntry[], prompt: string): string =>
  entries.find((entry) => samePrompt(entry.prompt, prompt))?.text ?? '';

export interface DayExcerpt {
  win: string;
  big3: { text: string; done: boolean }[];
}

/** Pulls the parts of an old note worth seeing again: the win, and whatever the Big 3 were. */
export function dayExcerpt(text: string): DayExcerpt {
  const lines = text.split(/\r?\n/);
  const roles = classifyLines(lines);
  const big3 = lines
    .filter((_, index) => roles[index] === 'big3-row')
    .map((line) => ({
      text: line.slice(big3Marker(line)!.to).trim(),
      done: !/^\s*[-*+] \[ \]/.test(line),
    }))
    .filter((row) => row.text !== '');
  const { checkin, journal } = readAnswers(lines, roles);
  return { win: answerTo([...checkin, ...journal], 'Win'), big3 };
}
