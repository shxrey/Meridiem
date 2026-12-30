/** Pure logic for the photos under `## Pictures`. Nothing here knows about a vault or a screen. */
import type { IsoDate } from '../types';
import { HEADING, findLevel2Heading, findSectionEnd, insertLines, insertSection } from './markdown';
import { readProse } from './prose';
import { sectionsAfter } from './sections';

export interface Picture {
  /** Where it is: a path or a name in the vault, or an address on the web. */
  target: string;
  /** What someone wrote about it, or `''`. */
  caption: string;
  web: boolean;
}

export interface PictureSection {
  /** The line of `## Pictures`, or `-1` when the note has none. */
  heading: number;
  /** The line after the section's last one. */
  end: number;
  pictures: Picture[];
  /** The line each picture is on. */
  at: number[];
  /** First and last lines of every block of text that is nothing but pictures. */
  blocks: [first: number, last: number][];
}

/** What Obsidian shows as a picture. Anything else that is embedded, such as a PDF, isn't one. */
const PICTURE = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i;

/** An address in round brackets can hold brackets of its own, as in `photo%20(1).jpg`. */
const NESTED = String.raw`\([^\s\\()]*(?:\\.[^\s\\()]*)*\)`;
const ADDRESS = String.raw`[^\s\\()<>]*(?:(?:\\.|${NESTED})[^\s\\()<>]*)*`;
/** A caption can hold brackets too, as long as each one is closed, as in `Trip [day 1]`. */
const BRACKETS = String.raw`\[(?:\\.|[^\\[\]\n]|\[(?:\\.|[^\\[\]\n])*\])*\]`;
const CAPTION = String.raw`(?:\\.|${BRACKETS}|[^\\\]\n])*`;
const TITLE = String.raw`(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?`;
/** The first two come before the pictures, because a picture inside them isn't one. */
const TOKEN = new RegExp(
  [
    String.raw`\\.`, // An escaped character.
    '(`+)(?!`).*?[^`]\\1(?!`)', // Code within a line.
    String.raw`!\[\[([^[\]|\n]+(?:\|[^\n]*?)?)\]\]`,
    String.raw`!\[(${CAPTION})\]\([ \t]*(?:<([^<>\n]*)>|(${ADDRESS}))${TITLE}[ \t]*\)`,
  ].join('|'),
  'g',
);

const ESCAPED = /\\([!-/:-@[-`{-~])/g;
const WEB = /^https?:\/\//i;
/** `data:`, `file:`, `C:` and the like: Obsidian may show these, but they aren't in the vault. */
const ELSEWHERE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;
/**
 * `![[photo.jpg|200]]` and `|200x100` set a size, which says nothing about the picture. Obsidian
 * takes only the last part for one, also when the `|` in front of it has a backslash.
 */
const SIZE = /^\d+(?:x\d+)?$/;

function decode(address: string): string {
  try {
    return decodeURIComponent(address);
  } catch {
    return address; // A bare `%` in a name.
  }
}

function toPicture(target: string, words: readonly string[], web = false): Picture | null {
  if (!PICTURE.test(web ? target.replace(/[?#].*$/, '') : target)) return null;
  const said = words.map((word) => word.trim());
  if (SIZE.test(said.at(-1) ?? '')) said.pop();
  const caption = said.filter(Boolean).join(' | ');
  // Obsidian writes a file's own name there for some links, which says nothing new.
  return { target, caption: `/${target}`.endsWith(`/${caption}`) ? '' : caption, web };
}

/** Reads what is inside `![[…]]`. In a table, the `|` has a backslash in front of it. */
function fromWikilink(inside: string): Picture | null {
  const [link, ...words] = inside.split(/\\?\|/) as [string, ...string[]];
  return toPicture(link.replace(/#.*$/, '').trim(), words);
}

function fromMarkdown(text: string, address: string): Picture | null {
  const target = address.replace(ESCAPED, '$1');
  const words = text.replace(ESCAPED, '$1').split('|');
  if (WEB.test(target)) return toPicture(target, words, true);
  return ELSEWHERE.test(target) ? null : toPicture(decode(target.replace(/#.*$/, '')), words);
}

/** What is left of a line without its pictures, when they are all it has: at most a bullet. */
const BARE = /^\s*(?:[-*+]\s*)?$/;

export function readPictures(lines: readonly string[]): PictureSection {
  const prose = readProse(lines);
  const heading = findLevel2Heading(prose.lines, 'pictures');
  if (heading < 0) return { heading, end: lines.length, pictures: [], at: [], blocks: [] };
  const end = Math.min(findSectionEnd(prose.lines, heading), prose.end);
  const first = heading + 1;
  const text = prose.lines.slice(first, end).join('\n');

  const pictures: Picture[] = [];
  const at: number[] = [];
  /** The section without its pictures, up to the last one that was read. */
  let rest = '';
  let line = first;
  let from = 0;
  for (const match of text.matchAll(TOKEN)) {
    const [token, , wikilink, words, boxed, address] = match;
    const picture =
      wikilink !== undefined
        ? fromWikilink(wikilink)
        : words !== undefined
          ? fromMarkdown(words, (boxed ?? address)!)
          : null;
    if (!picture) continue;
    const between = text.slice(from, match.index);
    rest += between;
    line += between.split('\n').length - 1;
    from = match.index + token.length;
    pictures.push(picture);
    at.push(line);
  }
  const left = (rest + text.slice(from)).split('\n');

  const holding = new Set(at);
  const blocks: [number, number][] = [];
  let start = -1;
  let bare = true;
  for (let index = first; index <= end; index += 1) {
    const other = left[index - first] ?? '';
    const holds = holding.has(index);
    if ((other.trim() === '' && !holds) || HEADING.test(other)) {
      if (start >= 0 && bare) blocks.push([start, index - 1]);
      start = -1;
      bare = true;
      continue;
    }
    if (start < 0) start = index;
    bare &&= holds && BARE.test(other);
  }
  return { heading, end, pictures, at, blocks };
}

/**
 * Where a picture is after its note changed, or `-1` when it is gone. It can have a new caption, and
 * the same picture can be there more than once.
 */
export function findPicture(
  before: readonly Picture[],
  index: number,
  now: readonly Picture[],
): number {
  const { target, caption } = before[index]!;
  const isIt = (picture: Picture): boolean => picture.target === target;
  const isSame = (picture: Picture): boolean => isIt(picture) && picture.caption === caption;
  for (const test of [isSame, isIt]) {
    const places = now.flatMap((picture, place) => (test(picture) ? place : []));
    const nth = before.slice(0, index).filter(test).length;
    if (places.length > 0) return places[Math.min(nth, places.length - 1)]!;
  }
  return -1;
}

/** Adds links below the pictures a note has, writing the section first when it has none. */
export function insertPictures(text: string, links: readonly string[]): string {
  const prose = readProse(text.split(/\r?\n/));
  const hasSection = findLevel2Heading(prose.lines, 'pictures') >= 0;
  const note = hasSection
    ? text
    : insertSection(text, ['## Pictures'], sectionsAfter('pictures'), prose);
  const lines = note.split(/\r?\n/);
  const { heading, end, blocks } = readPictures(lines);
  const last = blocks.at(-1)?.[1];
  const bullet = last === undefined ? null : /^\s*[-*+]\s+/.exec(lines[last]!);
  const added = links.map((link) => (bullet?.[0] ?? '') + link);
  let at = last === undefined ? end : last + 1;
  while (at > heading + 1 && lines[at - 1]!.trim() === '') at -= 1;
  // Right below a line of text, they would be part of its paragraph.
  if (last === undefined && at > heading + 1 && !HEADING.test(lines[at - 1]!)) added.unshift('');
  // And so would a line below them, or what someone types in the last line of the note.
  const next = lines[at] ?? '';
  const isText = next.trim() !== '' && !HEADING.test(next);
  for (let below = isText ? 1 : lines.length - at; below < 2; below += 1) added.push('');
  return insertLines(note, at, added);
}

export const MAX_PICTURE_BYTES = 50 * 1024 * 1024;
/** How much of a file `pictureType` needs to see. */
export const HEAD_BYTES = 1024;

const latin = (text: string): RegExp => new RegExp(`^${text}`);
const TYPES: readonly [extension: string, start: RegExp][] = [
  ['png', latin(String.raw`\x89PNG\r\n\x1a\n`)],
  ['jpg', latin(String.raw`\xff\xd8\xff`)],
  ['gif', /^GIF8[79]a/],
  ['webp', /^RIFF[\s\S]{4}WEBP/],
  ['bmp', latin(String.raw`BM[\s\S]{4}\0{4}`)],
  // The first of the brands, or one of those it says it is compatible with.
  ['avif', /^[\s\S]{4}ftyp(?:[\s\S]{8}(?:[\s\S]{4}){0,8}?)?avi[fs]/],
  [
    'svg',
    /^(?:\xef\xbb\xbf)?\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE\s+svg[^>[]*(?:\[[^\]]*\]\s*)?>\s*)?<svg[\s>]/i,
  ],
];

/**
 * The extension for a picture that Obsidian can show, judged by the file's first bytes, or `null`.
 * Its name and its type can say anything.
 */
export function pictureType(head: Uint8Array): string | null {
  const text = String.fromCharCode(...head.subarray(0, HEAD_BYTES));
  return TYPES.find(([, start]) => start.test(text))?.[0] ?? null;
}

/** Whether a file says that it is a picture, also of a kind that has to be converted first. */
export const claimsPicture = ({ name, type }: { name: string; type: string }): boolean =>
  type.startsWith('image/') || PICTURE.test(name) || /\.(?:hei[cf]|ico|jfif|jxl|tiff?)$/i.test(name);

const MAX_NAME = 48;
/** What cameras, galleries and clipboards call everything. */
const NO_NAME =
  /^(?:blob|download|image|img|pasted-image|photo|picture|unknown|untitled)?(?:-?\d{1,3})?$/i;

/**
 * A name for a new picture: the note's day, then what the file was called, or else the time. Only
 * letters, digits and dashes are left, so no link and no other device has trouble with it.
 */
export function pictureName(
  original: string,
  date: IsoDate,
  time: string,
  extension: string,
): string {
  const words = original
    .replace(/\.[^.]*$/, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}_]+/gu, '-');
  const name = [...words].slice(0, MAX_NAME).join('').replace(/^-+|-+$/g, '');
  const base = NO_NAME.test(name) ? time.replace(/\D/g, '') : name;
  return `${base.startsWith(date) ? '' : `${date}-`}${base}.${extension}`;
}

/** Names Windows keeps for itself, characters a path or a link can't have, and hidden folders. */
const BAD_FOLDER = /^\.|\.$|[*?"<>|:#^[\]\p{Cc}]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu;

/**
 * The folder for new pictures, tidied up. Blank leaves the choice to Obsidian. `null` means that it
 * isn't a plain path inside the vault, or that Obsidian wouldn't show what is in it.
 */
export function readPictureFolder(raw: unknown): string | null {
  const path = typeof raw === 'string' ? raw.trim().replace(/\\/g, '/') : '';
  if (/^[/~]/.test(path)) return null;
  const parts = path.split('/').flatMap((part) => part.trim() || []);
  return parts.some((part) => BAD_FOLDER.test(part)) ? null : parts.join('/');
}

/** A few reasons at most: a dropped folder of documents shouldn't fill the screen with them. */
export function problemText(problems: readonly string[]): string {
  const more = problems.length - 3;
  return [...problems.slice(0, 3), ...(more > 0 ? [`And ${more} more.`] : [])].join('\n');
}

export const photoCount = (count: number): string => `${count} ${count === 1 ? 'photo' : 'photos'}`;
