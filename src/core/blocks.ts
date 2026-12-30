/** Which lines of a note are code, going by the lists and quotes they are in. */

const INDENT = /^[ \t]*/;
const MARKER = /^(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)/;
/** A heading or a divider. Text can't go on below it. */
const RULE = String.raw`#{1,6}(?:\s|$)|([-*_])(?:[ \t]*\1){2,}[ \t]*$`;
const NOT_TEXT = new RegExp(`^(?:${RULE})`);
/** What ends a list item right above it. A quote doesn't: it becomes a part of the item. */
export const NEW_BLOCK = new RegExp(
  String.raw`^[ \t]*(?:${RULE}|(?:[-*+]|\d{1,9}[.)])(?:\s|$)|%%(?!%)(?!.*%%)|\x60{3}|~{3})`,
);
/** An opening fence of backticks can't have more of them after it: that is code within a line. */
const OPEN_FENCE = /^(?:(`{3,})[^`]*|(~{3,}).*)$/s;
const CLOSE_FENCE = /^\s*(`{3,}|~{3,})\s*$/;
/** Nobody nests lists and quotes deeper than this in one line. */
const MAX_DEPTH = 20;

/** Where a text ends that starts at `column`. A tab goes on to the next multiple of four. */
function columnAfter(text: string, column = 0): number {
  let end = column;
  for (const char of text) end += char === '\t' ? 4 - (end % 4) : 1;
  return end;
}

export const indentOf = (line: string): number => columnAfter(INDENT.exec(line)![0]);

/** `fence` also stands for a note's properties, and `indented` for code without a fence. */
export type LineKind = 'text' | 'fence' | 'indented';

/** Goes down a note line by line. Code can be in a list item or a quote, and ends with it. */
export class BlockReader {
  /** Where the text of each open list item starts. */
  private readonly items: number[] = [];
  /** Right below a line of text, more text can be indented as far as it likes. */
  private inText = false;
  private inProperties = false;
  private fence: { mark: string; room: number; line: number } | null = null;
  /** What is inside the quote that the line above was in. */
  private quote: BlockReader | null = null;
  private isBelowBlank = false;

  constructor(private readonly depth = 0) {}

  /** The line of a code fence that isn't closed yet, or `-1`. */
  get opened(): number {
    return this.fence?.line ?? this.quote?.opened ?? -1;
  }

  /** How far a line has to be indented to be part of the list item above it. */
  get room(): number {
    return this.items.at(-1) ?? 0;
  }

  read(line: string, index: number): LineKind {
    const isEdge = line.trimEnd() === '---';
    if (index === 0 && isEdge) this.inProperties = true;
    else if (!this.inProperties) return this.readBlock(line, index);
    else if (isEdge) this.inProperties = false;
    return 'fence';
  }

  /** Whether a line goes on with the text of a list item without being indented like it. */
  isLazy(line: string): boolean {
    return this.inText && indentOf(line) < this.room;
  }

  /** Goes past a comment: whether text is left beside it, or the list item it is in ends with it. */
  skip(hasText: boolean, isOver = false): void {
    this.inText = hasText;
    this.isBelowBlank = isOver;
    this.quote?.skip(hasText, isOver);
  }

  private readBlock(line: string, index: number): LineKind {
    const isBelowBlank = this.isBelowBlank;
    this.isBelowBlank = line.trim() === '';
    if (this.isBelowBlank) {
      this.quote = null;
      this.inText = false;
      return this.fence ? 'fence' : 'text';
    }
    const indent = indentOf(line);
    const isNew = NEW_BLOCK.test(line);
    if (this.fence) {
      const { mark, room } = this.fence;
      const isOver = indent < room && (isBelowBlank || isNew);
      if (!isOver) {
        const isEnd = indent < room + 4 && CLOSE_FENCE.exec(line)?.[1]!.startsWith(mark);
        if (isEnd) this.fence = null;
        return 'fence';
      }
      this.fence = null;
    }
    if (this.quote && indent >= this.room + 4) this.quote = null;
    const text = line.trimStart();
    // Right below a quote, a line without its mark is still in it, unless it starts something else.
    const isInQuote = !isNew && !text.startsWith('>') && !text.startsWith('<!--');
    if (this.quote && isInQuote) return this.quote.readBlock(line, index);
    if (isBelowBlank || isNew) this.leave(indent);
    if (indent >= this.room + 4) return this.inText ? 'text' : 'indented';
    return this.readContent(text, indent, index);
  }

  /** Closes the list items that a line isn't part of. */
  private leave(indent: number): void {
    while (indent < this.room) {
      this.items.pop();
      this.quote = null;
    }
  }

  /** Reads a line from its first character on, past the bullets and quote marks it starts with. */
  private readContent(text: string, column: number, index: number): LineKind {
    let rest = text;
    let start = column;
    for (let depth = 0; depth < MAX_DEPTH && !NOT_TEXT.test(rest); depth += 1) {
      const marker = MARKER.exec(rest)?.[0];
      if (marker === undefined) break;
      this.quote = null;
      const after = rest.slice(marker.length);
      const end = start + marker.length;
      rest = after.trimStart();
      start = columnAfter(INDENT.exec(after)![0], end);
      const isEmpty = rest === '';
      const isCode = start >= end + 5;
      this.items.push(isEmpty || isCode ? end + 1 : start);
      this.inText = false;
      if (isEmpty) return 'text';
      if (isCode) return 'indented';
    }
    if (rest.startsWith('>') && this.depth < MAX_DEPTH) {
      this.inText = false;
      this.quote ??= new BlockReader(this.depth + 1);
      return this.quote.readBlock(rest.replace(/^>[ \t]?/, ''), index);
    }
    this.quote = null;
    const open = OPEN_FENCE.exec(rest);
    this.inText = !open && !NOT_TEXT.test(rest);
    if (!open) return 'text';
    this.fence = { mark: (open[1] ?? open[2])!, room: this.room, line: index };
    return 'fence';
  }
}
