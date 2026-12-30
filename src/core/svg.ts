/** Entities can spell anything, so only the ones Illustrator writes, for web addresses, are plain. */
const PLAIN_ENTITY = /<!ENTITY\s+[\w.-]+\s+(["'])https?:[^"'&%<>]*\1\s*>/gi;
/** What can run in a drawing once it is opened on its own, or can hide such a thing from this list. */
const ACTIVE = [
  /<(?:[^\s<>/:]+:)?(?:script|handler|iframe|object|embed)(?![\w.-])/i,
  /<!ENTITY/i,
  /<\?xml-stylesheet/i,
  // Any other kind of document brings names for characters with it, such as `&colon;`.
  /<!DOCTYPE\s+\S+\s+PUBLIC\s+["'](?!-\/\/W3C\/\/DTD SVG )/i,
];
/** `onload` and the like. */
const HANDLER = /[\s"'/]on[a-z]+\s*=/i;
/** A comment, plain characters, an instruction, a tag or some text, as an SVG that can be opened has them. */
const PIECE =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|(<(?!!--|!\[CDATA\[|\?)[^<>"']*(?:(?:"[^<"]*"|'[^<']*')[^<>"']*)*>)|[^<]+/y;
/** Switches to another alphabet in some encodings, so letters here can be other ones there. */
const ESCAPE = '\u001b';
/** Addresses that run something. Browsers skip spaces and line breaks in them. */
const ACTIVE_ADDRESS = /(?:java|vb)script:|data:text\/html/i;

function character(digits: string): string {
  const code = Number(digits.replace(/^x/i, '0x'));
  return code <= 0x10ffff ? String.fromCodePoint(code) : '';
}

/**
 * Whether a tag has an attribute that runs something. Words can say the same, as in `online = 10`,
 * so only what is in a tag and outside its quotes counts, or everything once a tag can't be read.
 */
function hasHandler(svg: string): boolean {
  if (!HANDLER.test(svg)) return false;
  PIECE.lastIndex = 0;
  let at = 0;
  for (let piece = PIECE.exec(svg); piece; piece = PIECE.exec(svg)) {
    if (piece[1] && HANDLER.test(piece[1].replace(/"[^"]*"|'[^']*'/g, '""'))) return true;
    at = PIECE.lastIndex;
  }
  return at < svg.length && HANDLER.test(svg.slice(at));
}

/**
 * Whether an SVG has scripts in it. Obsidian never runs them in a note, but a browser does when the
 * file itself is opened there. This errs on the side of saying yes.
 */
export function isActiveSvg(svg: string): boolean {
  const plain = svg.replace(PLAIN_ENTITY, '');
  const text = plain.replace(/&#(x[\da-f]+|\d+);/gi, (_, digits: string) => character(digits));
  return (
    svg.includes(ESCAPE) ||
    hasHandler(plain) ||
    ACTIVE.some((sign) => sign.test(text)) ||
    ACTIVE_ADDRESS.test(text.replace(/[\s\p{Cc}]+/gu, ''))
  );
}
