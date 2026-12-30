import { BlockReader } from './blocks';
import { readProse, type Prose } from './prose';

/** `s` because a heading can hold a U+2028, which `.` alone treats as the end of the line. */
export const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/s;

/** `## To-Do`, `## To do` and `## ✅ To-Do` all name the same section. */
export const sectionKey = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Text for a single list item. A line break inside it could start a heading or a whole section. */
export const oneLine = (text: string): string =>
  text.replace(/\s*[\r\n\v\f\u0085\u2028\u2029]\s*/g, ' ').trim();

/** The line ending a file already uses, so an edit never mixes two kinds. */
export function lineEnding(text: string): string {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

export interface Blocks {
  /** Whether each line is frontmatter or in a code fence, and not the note's own text. */
  hidden: boolean[];
  /** The line after the note's own text: a code fence that is never closed hides all that follows. */
  end: number;
}

export function readBlocks(lines: readonly string[]): Blocks {
  const blocks = new BlockReader();
  const hidden = lines.map((line, index) => blocks.read(line, index) === 'fence');
  return { hidden, end: blocks.opened < 0 ? lines.length : blocks.opened };
}

/** The line after a section's last one: the next `#` or `##` heading, or the end of the text. */
export function findSectionEnd(lines: readonly string[], headingIndex: number): number {
  const { hidden, end } = readBlocks(lines);
  for (let index = headingIndex + 1; index < end; index += 1) {
    const heading = hidden[index] ? null : HEADING.exec(lines[index]!);
    if (heading && heading[1]!.length <= 2) return index;
  }
  return end;
}

/** The line of a `## Heading`, compared without case or punctuation, or `-1`. */
export function findLevel2Heading(lines: readonly string[], key: string): number {
  const { hidden } = readBlocks(lines);
  return lines.findIndex((line, index) => {
    const heading = hidden[index] ? null : HEADING.exec(line);
    return heading !== null && heading[1]!.length === 2 && sectionKey(heading[2]!) === key;
  });
}

/** The same for a heading that can be seen: not in a comment, nor with one that hides what follows. */
export function findShownHeading({ lines, end }: Prose, key: string): number {
  const heading = findLevel2Heading(lines, key);
  return heading < end ? heading : -1;
}

/** Puts whole lines in front of line `at`. Every other line keeps the ending it had. */
export function insertLines(text: string, at: number, added: readonly string[]): string {
  const eol = lineEnding(text);
  const pieces = text.split(/(\r?\n)/); // line, ending, line, ending, …, line
  const pastEnd = at * 2 > pieces.length;
  pieces.splice(at * 2, 0, ...added.flatMap((line) => (pastEnd ? [eol, line] : [line, eol])));
  return pieces.join('');
}

/**
 * Adds a section in front of the first of these headings that can be seen, or at the end. Code or a
 * comment that is never closed counts as the end: nobody would see a section after it.
 */
export function insertSection(
  text: string,
  section: readonly string[],
  before: readonly string[],
): string {
  if (text === '') return `${section.join('\n')}\n`;
  const lines = text.split(/\r?\n/);
  const isBlank = (index: number): boolean => lines[index]!.trim() === '';
  const prose = readProse(lines);
  const heading = before.map((key) => findShownHeading(prose, key)).find((index) => index >= 0);
  const at = heading ?? prose.end;
  if (at < lines.length) {
    const gap = at > 0 && !isBlank(at - 1) ? [''] : [];
    return insertLines(text, at, [...gap, ...section, '']);
  }
  const last = lines.at(-1) === '' ? lines.length - 1 : lines.length;
  return insertLines(text, last, [...(isBlank(last - 1) ? [] : ['']), ...section]);
}
