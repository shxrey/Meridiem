import { BlockReader, NEW_BLOCK, indentOf, type LineKind } from './blocks';

export interface Prose {
  /** The note's lines: blank where they are code, and with a mark in place of every comment. */
  lines: string[];
  /** What each line is. One that starts in a comment is text, whatever the comment has in it. */
  kinds: LineKind[];
  /** The line after the note's own text: code or a comment that is never closed hides what follows. */
  end: number;
}

/** Stands in for a comment. It isn't blank, and means nothing in Markdown. */
export const COMMENT = '\0';
/** An escaped character, a run of backticks, or the start of a comment. */
const MARK = /\\.|`+|<!--|%%/g;
/** What can come before a comment that runs over several lines: a list's bullets and quote marks. */
const LINE_START = /^(?:[\s>]|[-*+]\s|\d{1,9}[.)]\s)*/;
/** A comment over several lines, after which one of HTML that started within a text can't close. */
const BREAK = /^[ \t]*%%(?!%)(?!.*%%)/;

interface OpenComment {
  /** `null` when nothing can close it any more. */
  close: '%%' | '-->' | null;
  /** How far the list item it is in is indented. */
  room: number;
  isInText: boolean;
  /** One of HTML that starts a line takes the rest of its last line with it, which is no Markdown. */
  isWhole: boolean;
}

/** Finds the comments in a line, one after the other, without looking at any part of it twice. */
class CommentFinder {
  /** How much of the line is bullets and quote marks. A comment right after them starts the line. */
  readonly start: number;
  /** Where the runs of backticks of each length are, the last one first. */
  private ticks: Map<number, number[]> | null = null;

  constructor(private readonly line: string) {
    this.start = LINE_START.exec(line)![0].length;
  }

  /** Where the next comment starts from `at` on. `%%` within a line has to close in that line. */
  next(at: number): { start: number; open: '%%' | '<!--'; isBlock: boolean } | null {
    const { line } = this;
    MARK.lastIndex = at;
    for (let mark = MARK.exec(line); mark; mark = MARK.exec(line)) {
      const { 0: open, index: start } = mark;
      if (open === '<!--') return { start, open, isBlock: false };
      if (open === '%%') {
        const isBlock = line[start + 2] !== '%' && start === this.start;
        if (isBlock || line.includes('%%', start + 2)) return { start, open, isBlock };
      }
      if (open.startsWith('`')) MARK.lastIndex = this.codeEnd(start, open.length);
    }
    return null;
  }

  /** The end of the code that a run of backticks starts, or of the run when nothing closes it. */
  private codeEnd(start: number, length: number): number {
    if (!this.ticks) {
      this.ticks = new Map();
      for (const { 0: run, index } of [...this.line.matchAll(/`+/g)].reverse()) {
        const places = this.ticks.get(run.length);
        if (places) places.push(index);
        else this.ticks.set(run.length, [index]);
      }
    }
    const places = this.ticks.get(length) ?? [];
    while (places.length > 0 && places.at(-1)! <= start) places.pop();
    return (places.at(-1) ?? start) + length;
  }
}

/** A text as it reads without its comments. */
export const withoutComments = (text: string): string =>
  text.includes(COMMENT) ? text.replaceAll(COMMENT, ' ').replace(/\s+/g, ' ').trim() : text;

/** What a note says, without its properties, code and comments, going by what Obsidian hides. */
export function readProse(lines: readonly string[]): Prose {
  const blocks = new BlockReader();
  const kinds: LineKind[] = [];
  let comment: OpenComment | null = null;
  let opened = -1;

  /** Whether the list item a comment is in ends above a line, and the comment with it. */
  const isOver = (line: string, index: number, room: number): boolean =>
    line.trim() !== '' &&
    indentOf(line) < room &&
    (lines[index - 1]!.trim() === '' || NEW_BLOCK.test(line));

  const readLine = (line: string, index: number): string => {
    if (comment && isOver(line, index, comment.room)) {
      comment = null;
      blocks.skip(false, true);
    }
    if (comment?.isInText && BREAK.test(line)) comment.close = null;
    const isLazy = blocks.isLazy(line);
    const kind = comment ? 'text' : blocks.read(line, index);
    kinds.push(kind);
    if (kind !== 'text') return '';

    const comments = new CommentFinder(line);
    let text = '';
    let at = 0;
    let hasText = false;
    /** Neither text nor another comment came before this in the line. */
    let isFirst = true;
    /** `%% … %%` in one line is part of the text there. Any other comment comes in between. */
    let isBetween = false;
    const take = (end?: number): void => {
      const piece = line.slice(at, end);
      text += piece;
      hasText ||= piece.trim() !== '';
      isFirst &&= !hasText;
    };
    for (;;) {
      if (comment) {
        const { close, isWhole }: OpenComment = comment;
        const end = close === null ? -1 : line.indexOf(close, at);
        text += COMMENT;
        isFirst = false;
        if (close === null || end < 0) break;
        isBetween ||= opened < index || close === '-->';
        comment = null;
        if (isWhole) break;
        at = end + close.length;
      }
      const next = comments.next(at);
      take(next?.start);
      if (!next) break;
      at = next.start + next.open.length;
      const isHtml = next.open === '<!--';
      comment = {
        close: isHtml ? '-->' : '%%',
        room: next.isBlock ? blocks.room : 0,
        isInText: isHtml && (isLazy || !isFirst),
        isWhole: isHtml && next.start === comments.start,
      };
      opened = index;
    }
    if (isBetween) blocks.skip(hasText);
    return text;
  };
  const shown = lines.map(readLine);
  if (comment === null) opened = blocks.opened;
  return { lines: shown, kinds, end: opened < 0 ? lines.length : opened };
}
