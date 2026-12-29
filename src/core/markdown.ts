const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(`{3,}|~{3,})/;

const sectionKey = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Text for a single list item. A line break inside it could start a heading or a whole section. */
export const oneLine = (text: string): string => text.replace(/\s*[\r\n]\s*/g, ' ').trim();

/** The line ending a file already uses, so an edit never mixes two kinds. */
export function lineEnding(text: string): string {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

/** The line after a section's last one: the next `#` or `##` heading, or the end of the file. */
export function findSectionEnd(lines: readonly string[], headingIndex: number): number {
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

/** The line of a `## Heading`, compared without case or punctuation, or `-1`. */
export function findLevel2Heading(lines: readonly string[], key: string): number {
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

/** Puts whole lines in front of line `at`. Every other line keeps the ending it had. */
export function insertLines(text: string, at: number, added: readonly string[]): string {
  const eol = lineEnding(text);
  const pieces = text.split(/(\r?\n)/); // line, ending, line, ending, …, line
  const pastEnd = at * 2 > pieces.length;
  pieces.splice(at * 2, 0, ...added.flatMap((line) => (pastEnd ? [eol, line] : [line, eol])));
  return pieces.join('');
}
