import { CodeReader } from './markdown';

export interface Prose {
  /** The note's lines: blank where they are code, and with a mark in place of every comment. */
  lines: string[];
  /** The line after the note's own text: code or a comment that is never closed hides what follows. */
  end: number;
}

/** Stands in for a comment. It isn't blank, and means nothing in Markdown. */
const COMMENT = '\0';
/** An escaped character, code within a line, or the start of a comment. */
const MARK = /\\.|(`+)(?!`).*?[^`]\1(?!`)|<!--|%%/g;
/** What can come before a comment that runs over several lines: a list's bullets and quote marks. */
const BLOCK_START = /^(?:[\s>]|[-*+]\s|\d{1,9}[.)]\s)*$/;

const INDENT = /^[ \t]*/;
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
/** A heading or a divider. Text can't go on below it. */
const RULE = String.raw`#{1,6}(?:\s|$)|([-*_])(?:[ \t]*\1){2,}[ \t]*$`;
const NOT_TEXT = new RegExp(String.raw`^[ \t]*(?:${RULE})`);
/** What is never just more text of the line above it. */
const NEW_BLOCK = new RegExp(
  String.raw`^[ \t]*(?:${RULE}|(?:[-*+]|\d{1,9}[.)])(?:\s|$)|>|%%(?!%)(?!.*%%)|<!--|\x60{3}|~{3})`,
);

/** A comment over several lines, after which one of HTML that started within a text can't close. */
const BREAK = /^[ \t]*%%(?!%)(?!.*%%)/;

/** How wide spaces and tabs are. A tab goes on to the next multiple of four. */
function width(text: string): number {
  let columns = 0;
  for (const char of text) columns += char === '\t' ? 4 - (columns % 4) : 1;
  return columns;
}

const indentOf = (line: string): number => width(INDENT.exec(line)![0]);

/** Follows the lists in a note: code is indented by four more than the text of the item it is in. */
class IndentReader {
  /** Where the text of each open list item starts. */
  private readonly items: number[] = [];
  /** Right below a line of text, more text can be indented as far as it likes. */
  private inText = false;

  get room(): number {
    return this.items.at(-1) ?? 0;
  }

  /** Whether a line goes on with the text of a list item without being indented like it. */
  isLazy(line: string): boolean {
    return this.inText && indentOf(line) < this.room;
  }

  /** Goes past a line that isn't text, or that has `text` left after a comment. */
  skip(line: string, text = ''): void {
    if (line.trim() !== '') this.leave(line);
    this.inText = text.trim() !== '';
  }

  isCode(line: string): boolean {
    if (line.trim() === '') {
      this.inText = false;
      return false;
    }
    if (!this.inText || NEW_BLOCK.test(line)) this.leave(line);
    const isFar = indentOf(line) >= this.room + 4;
    if (isFar && !this.inText) return true;
    this.inText = !NOT_TEXT.test(line);
    const item = this.inText && !isFar && LIST_ITEM.exec(line)?.[0];
    if (item) {
      this.items.push(Math.max(width(item), width(item.trimEnd()) + 1));
      this.inText = item !== line;
    }
    return false;
  }

  /** Closes the list items that a line isn't part of. */
  private leave(line: string): void {
    const indent = indentOf(line);
    while (indent < this.room) this.items.pop();
  }
}

interface Comment {
  start: number;
  open: string;
  close: string;
  /** Whether it can run on over the lines below, blank ones too. */
  isBlock: boolean;
}

interface OpenComment {
  /** `null` when nothing can close it any more. */
  close: string | null;
  /** How far the list item it is in is indented. */
  room: number;
  isInText: boolean;
  /** One of HTML that starts a line takes the rest of its last line with it, which is no Markdown. */
  isWhole: boolean;
}

/** The first comment in a line from `at` on. `%%` within a line has to close in that line. */
function findComment(line: string, at: number): Comment | null {
  MARK.lastIndex = at;
  for (let mark = MARK.exec(line); mark; mark = MARK.exec(line)) {
    const { 0: open, index: start } = mark;
    if (open === '<!--') return { start, open, close: '-->', isBlock: false };
    if (open !== '%%') continue;
    const isBlock = line[start + 2] !== '%' && BLOCK_START.test(line.slice(0, start));
    if (isBlock || line.includes('%%', start + 2)) return { start, open, close: '%%', isBlock };
  }
  return null;
}

/** What a note says, without its properties, code and comments, going by what Obsidian hides. */
export function readProse(lines: readonly string[]): Prose {
  const code = new CodeReader();
  const indents = new IndentReader();
  let comment: OpenComment | null = null;
  let opened = -1;

  /** Whether the list item a comment is in ends above a line, and the comment with it. */
  const isOver = (line: string, index: number, room: number): boolean =>
    line.trim() !== '' &&
    indentOf(line) < room &&
    (lines[index - 1]!.trim() === '' || NEW_BLOCK.test(line));

  const readLine = (line: string, index: number): string => {
    if (comment && isOver(line, index, comment.room)) comment = null;
    if (comment?.isInText && BREAK.test(line)) comment.close = null;
    const isLazy = indents.isLazy(line);
    if (!comment) {
      if (code.read(line, index)) {
        indents.skip(line);
        return '';
      }
      if (indents.isCode(line)) return '';
    }
    let text = '';
    let at = 0;
    for (;;) {
      if (comment) {
        const { close, isWhole }: OpenComment = comment;
        const end = close === null ? -1 : line.indexOf(close, at);
        if (close === null || end < 0) return text + COMMENT;
        if (isWhole) {
          indents.skip('');
          comment = null;
          return text + COMMENT;
        }
        at = end + close.length;
        // `%% … %%` in one line is part of the text there. Any other comment comes in between.
        if (opened < index || close === '-->') {
          indents.skip('', text.replaceAll(COMMENT, '') + line.slice(at));
        }
        text += COMMENT;
        comment = null;
      }
      const next = findComment(line, at);
      if (!next) return text + line.slice(at);
      text += line.slice(at, next.start);
      at = next.start + next.open.length;
      const isHtml = next.close === '-->';
      comment = {
        close: next.close,
        room: next.isBlock ? indents.room : 0,
        isInText: isHtml && (isLazy || text.trim() !== ''),
        isWhole: isHtml && BLOCK_START.test(line.slice(0, next.start)),
      };
      opened = index;
    }
  };
  const shown = lines.map(readLine);
  if (comment === null) opened = code.opened;
  return { lines: shown, end: opened < 0 ? lines.length : opened };
}
