/** Pure line logic for the note's sections. Nothing here knows about an editor. */

export type LineRole =
  | 'big3-heading'
  | 'big3-row'
  | 'todo-heading'
  | 'todo-row'
  | 'checkin-heading';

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

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const TASK = /^(\s*)([-*+]) \[(.)\]( |$)(.*)$/;
const BIG3_ROW = /^(\s*[-*+] \[.\] )(\*\*0?[1-3]\*\*)( ?)(.*)$/;

const SECTIONS: Record<string, 'big3' | 'todo' | 'checkin'> = {
  big3: 'big3',
  todo: 'todo',
  checkin: 'checkin',
};

/** `## To-Do`, `## To do` and `## ✅ To-Do` all name the same section. */
const sectionKey = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]/g, '');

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

/** Labels the lines Meridiem styles or handles. Code blocks and frontmatter are left alone. */
export function classifyLines(lines: readonly string[]): (LineRole | null)[] {
  let section: 'big3' | 'todo' | 'checkin' | null = null;
  let fence: string | null = null;
  let inFrontmatter = lines[0]?.trimEnd() === '---';
  return lines.map((line, index) => {
    if (inFrontmatter) {
      if (index > 0 && line.trimEnd() === '---') inFrontmatter = false;
      return null;
    }
    const marker = FENCE.exec(line)?.[1] ?? null;
    if (fence !== null) {
      if (marker?.startsWith(fence)) fence = null;
      return null;
    }
    if (marker) {
      fence = marker;
      return null;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      if (level > 2) return null; // Sub-headings stay inside their section.
      section = level === 2 ? (SECTIONS[sectionKey(heading[2]!)] ?? null) : null;
      return section ? (`${section}-heading` as LineRole) : null;
    }
    if (section === 'big3' && BIG3_ROW.test(line)) return 'big3-row';
    if (section === 'todo' && TASK.test(line)) return 'todo-row';
    return null;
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
  const start = roles.indexOf('checkin-heading');
  const winLine =
    start < 0
      ? undefined
      : lines.slice(start).find((line) => /^\s*[-*+] \*\*Win:?\*\*/i.test(line));
  const win = winLine?.replace(/^\s*[-*+] \*\*Win:?\*\*:?/i, '').trim() ?? '';
  return { win, big3 };
}
