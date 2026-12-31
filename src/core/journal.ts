import { NEW_BLOCK, indentOf } from './blocks';
import { HEADING, findSectionEnd, findShownHeading, readBlocks } from './markdown';
import { readProse } from './prose';

export interface JournalField {
  /** Finds the same answer again in a newer text, where its line may have moved. */
  key: string;
  prompt: string;
  text: string;
  /** The line it is on, and where in that line the answer starts. */
  line: number;
  from: number;
}

export interface JournalPart {
  title: string;
  fields: JournalField[];
}

/** Lines that are shown as one card, from the first heading to the last answer. */
export interface JournalCard {
  first: number;
  last: number;
  parts: JournalPart[];
}

/** `- **Win:** Shipped it`, with the colon inside or outside the bold, and one space after it. */
const ROW = /^([-*+] \*\*([^*]+?)(?::\*\*|\*\*:) ?)(.*)$/s;
const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)/;
/** A title with links or styling in it is better left to Obsidian. */
const PLAIN = /^[^*_[\]`=~$<]+$/;

/** Whether a line belongs to the list above it, or to an item in it. */
const isInList = (line: string, above: string): boolean =>
  LIST_ITEM.test(line) || indentOf(line) >= 2 || (above.trim() !== '' && !NEW_BLOCK.test(line));

/**
 * The parts of the journal that a card can show: a `###` heading with nothing but prompts in its
 * list. Anything else stays in the note as it is, so a card never hides a line it can't show.
 */
export function readJournal(lines: readonly string[]): JournalCard[] {
  const prose = readProse(lines);
  const heading = findShownHeading(prose, 'journal');
  if (heading < 0) return [];
  const { hidden } = readBlocks(lines);
  const end = findSectionEnd(lines, heading);
  const cards: JournalCard[] = [];
  const seen = new Map<string, number>();
  let part: JournalPart | null = null;
  let start = 0;
  /** Whether the next part goes on right where the last card ends. */
  let isNext = false;

  for (let index = heading + 1; index < end; index += 1) {
    const line = lines[index]!;
    if (line.trim() === '') continue;
    const title = prose.lines[index] === line ? HEADING.exec(line) : null;
    if (title) {
      isNext &&= part !== null && part.fields.length > 0;
      part = title[1]!.length === 3 && PLAIN.test(title[2]!) ? { title: title[2]!, fields: [] } : null;
      isNext &&= part !== null;
      start = index;
      continue;
    }
    const row = hidden[index] ? null : ROW.exec(line);
    if (part && row) {
      const [, head, prompt, text] = row as unknown as [string, string, string, string];
      const name = [part.title, prompt].join('\n').toLowerCase();
      const count = seen.get(name) ?? 0;
      seen.set(name, count + 1);
      part.fields.push({ key: `${name}\n${count}`, prompt, text, line: index, from: head.length });
      if (part.fields.length === 1) {
        if (isNext) cards.at(-1)!.parts.push(part);
        else cards.push({ first: start, last: index, parts: [part] });
        isNext = true;
      }
      cards.at(-1)!.last = index;
      continue;
    }
    if (part && part.fields.length > 0 && isInList(line, lines[index - 1]!)) {
      // This list says more than its prompts, so all of it stays a list.
      const card = cards.at(-1)!;
      card.parts.pop();
      if (card.parts.length === 0) cards.pop();
      else card.last = card.parts.at(-1)!.fields.at(-1)!.line;
    }
    part = null;
    isNext = false;
  }
  return cards;
}

const findField = (lines: readonly string[], key: string): JournalField | undefined =>
  readJournal(lines)
    .flatMap(({ parts }) => parts.flatMap(({ fields }) => fields))
    .find((field) => field.key === key);

/** An answer is the rest of its line, so it can't have a line break in it. */
export const toOneLine = (text: string): string =>
  text.replace(/\r\n|[\r\n\v\f\u0085\u2028\u2029]/g, ' ');

export interface AnswerEdit {
  line: number;
  /** What to replace in that line, and with what. No more than what is different. */
  from: number;
  to: number;
  insert: string;
}

/** The change that gives a prompt another answer, or `null` when the note doesn't have it any more. */
export function answerEdit(lines: readonly string[], key: string, answer: string): AnswerEdit | null {
  const field = findField(lines, key);
  if (!field) return null;
  const { text, line, from } = field;
  const next = toOneLine(answer);
  const most = Math.min(text.length, next.length);
  let start = 0;
  while (start < most && text[start] === next[start]) start += 1;
  let same = 0;
  while (same < most - start && text.at(-1 - same) === next.at(-1 - same)) same += 1;
  // Bold text only ends in front of a word when there is a space between them.
  const gap = text === '' && next !== '' && !lines[line]!.endsWith(' ') ? ' ' : '';
  return {
    line,
    from: from + start,
    to: from + text.length - same,
    insert: gap + next.slice(start, next.length - same),
  };
}

/** The same for a whole text. Every line keeps the ending it had. */
export function setAnswer(text: string, key: string, answer: string): string | null {
  const pieces = text.split(/(\r?\n)/); // line, ending, line, ending, …, line
  const edit = answerEdit(pieces.filter((_, index) => index % 2 === 0), key, answer);
  if (!edit) return null;
  const line = pieces[edit.line * 2]!;
  pieces[edit.line * 2] = line.slice(0, edit.from) + edit.insert + line.slice(edit.to);
  return pieces.join('');
}

/**
 * An answer as a text of its own for Obsidian to render, or `null` when it has no Markdown in it. In
 * the note it stands behind its prompt, where `1.` or `#` don't start anything.
 */
export function answerMarkdown(answer: string): string | null {
  const text = answer.trim();
  if (!/[[*_`$<\\]|==|~~|%%|#\S|:\/\//.test(text)) return null;
  return text.replace(/^(\d+)(?=[.)]\s)/, '$1\\').replace(/^(?=(?:[-+*]|#{1,6})\s|>|\|)/, '\\');
}
