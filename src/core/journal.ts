import { NEW_BLOCK, indentOf } from './blocks';
import { HEADING, findSection, findSectionEnd } from './markdown';
import { readProse, withoutComments } from './prose';

export interface JournalField {
  /**
   * Finds the same answer again in a newer text, where its line may have moved. It counts how many
   * share its prompt, so with one of them gone it is never taken for another.
   */
  key: string;
  prompt: string;
  /** As it is written, with any comments in it. */
  text: string;
  /** The line it is on, and where in that line the answer starts. */
  line: number;
  from: number;
}

export interface JournalPart {
  /** Tells two parts with the same title apart. */
  key: string;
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

/** Numbers what has the same name, as in `win\n0/2` and `win\n1/2`, once all of them are known. */
class Twins {
  private readonly named = new Map<string, { key: string }[]>();

  add<T extends { key: string }>(item: T): T {
    const name = item.key.toLowerCase();
    const items = this.named.get(name);
    if (items) items.push(item);
    else this.named.set(name, [item]);
    return item;
  }

  number(): void {
    for (const [name, items] of this.named) {
      items.forEach((item, index) => (item.key = `${name}\n${index}/${items.length}`));
    }
  }
}

/** Whether a line belongs to the list above it, or to an item in it. */
const isInList = (line: string, above: string): boolean =>
  LIST_ITEM.test(line) || indentOf(line) >= 2 || (above.trim() !== '' && !NEW_BLOCK.test(line));

/**
 * The parts of the journal that a card can show: a `###` heading with nothing but prompts in its
 * list. Anything else stays in the note as it is, so a card never hides a line it can't show.
 */
export function readJournal(lines: readonly string[]): JournalCard[] {
  const prose = readProse(lines);
  const heading = findSection(prose, 'journal');
  if (heading < 0) return [];
  const end = findSectionEnd(prose, heading);
  const cards: JournalCard[] = [];
  const twins = { parts: new Twins(), fields: new Twins() };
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
      const isPart = title[1]!.length === 3 && PLAIN.test(title[2]!);
      part = isPart ? twins.parts.add({ key: title[2]!, title: title[2]!, fields: [] }) : null;
      isNext &&= part !== null;
      start = index;
      continue;
    }
    const row = ROW.exec(line);
    // A comment can start in an answer, but not in front of it.
    if (part && row && prose.lines[index]!.startsWith(row[1]!)) {
      const [, head, prompt, text] = row as unknown as [string, string, string, string];
      const key = `${part.title}\n${prompt}`;
      part.fields.push(twins.fields.add({ key, prompt, text, line: index, from: head.length }));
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
  twins.parts.number();
  twins.fields.number();
  return cards;
}

export const journalFields = (cards: readonly JournalCard[]): JournalField[] =>
  cards.flatMap(({ parts }) => parts.flatMap(({ fields }) => fields));

/**
 * The answer that had this key and said `was`. Once others with its prompt came or went, only what
 * it said tells which one it is, and it isn't found when that is no longer clear.
 */
export function findAnswer<T extends Pick<JournalField, 'key' | 'text'>>(
  fields: readonly T[],
  key: string,
  was: string,
): T | null {
  const name = key.slice(0, key.lastIndexOf('\n') + 1);
  const same = fields.filter((field) => field.key.startsWith(name));
  const found = same.find((field) => field.key === key);
  if (found) return found;
  const alike = same.filter(({ text }) => text === was);
  return alike.length === 1 ? alike[0]! : null;
}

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

function editField(lines: readonly string[], { text, line, from }: JournalField, answer: string): AnswerEdit {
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

/** The change that gives a prompt another answer, or `null` when the note doesn't have it any more. */
export function answerEdit(lines: readonly string[], key: string, answer: string): AnswerEdit | null {
  const field = journalFields(readJournal(lines)).find((item) => item.key === key);
  return field ? editField(lines, field, answer) : null;
}

/** An answer someone wrote, and what the note said there when they started. */
export interface Written {
  key: string;
  was: string;
  answer: string;
}

/** Why an answer can't go in a note: its prompt is gone, or it says something else by now. */
export type Refusal = 'gone' | 'changed';

export function refusal(field: Pick<JournalField, 'text'> | null, { was, answer }: Written): Refusal | null {
  if (!field) return 'gone';
  return field.text === was || field.text === toOneLine(answer) ? null : 'changed';
}

/** Writes an answer into a whole text, unless that would undo a change. Every line keeps its ending. */
export function writeAnswer(text: string, written: Written): { text: string; refused: Refusal | null } {
  const pieces = text.split(/(\r?\n)/); // line, ending, line, ending, …, line
  const lines = pieces.filter((_, index) => index % 2 === 0);
  const field = findAnswer(journalFields(readJournal(lines)), written.key, written.was);
  const refused = refusal(field, written);
  if (!field || refused) return { text, refused };
  const edit = editField(lines, field, written.answer);
  const line = lines[edit.line]!;
  pieces[edit.line * 2] = line.slice(0, edit.from) + edit.insert + line.slice(edit.to);
  return { text: pieces.join(''), refused };
}

/**
 * Where the cursor goes when a text changes without anyone typing in it: behind what changed. In a
 * row of the same letters that can be anywhere, so it is as close as it gets to where it was.
 */
export function cursorAfter(before: string, at: number, now: string): number {
  const most = Math.min(before.length, now.length);
  let start = 0;
  while (start < most && before[start] === now[start]) start += 1;
  let same = 0;
  while (same < most && before.at(-1 - same) === now.at(-1 - same)) same += 1;
  return now.length - Math.min(same, Math.max(most - start, before.length - at));
}

/** What an answer says to someone who reads the note: without its comments. */
export const shownAnswer = (answer: string): string =>
  withoutComments(readProse([`- **a:** ${answer}`]).lines[0]!.slice('- **a:** '.length)).trim();

/**
 * An answer as a text of its own for Obsidian to render, or `null` when it has no Markdown in it. In
 * the note it stands behind its prompt, where `1.` or `#` don't start anything. What is in a comment
 * is left out here already, so nothing in it is ever fetched.
 */
export function answerMarkdown(answer: string): string | null {
  const text = shownAnswer(answer);
  if (text === answer.trim() && !/[[*_`$<\\]|==|~~|%%|#\S|:\/\//.test(text)) return null;
  return text.replace(/^(\d+)(?=[.)]\s)/, '$1\\').replace(/^(?=(?:[-+*]|#{1,6})\s|>|\|)/, '\\');
}
