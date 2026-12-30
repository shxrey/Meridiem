/** Entities can spell anything, so only the ones Illustrator writes, for web addresses, are plain. */
const PLAIN_ENTITY = /<!ENTITY\s+[\w.-]+\s+(["'])https?:[^"'&%<>]*\1\s*>/gi;
/** What can run in a drawing once it is opened on its own, or can hide such a thing from this list. */
const ACTIVE = [
  /<(?:[^\s<>/:]+:)?(?:script|handler|iframe|object|embed)(?![\w.-])/i,
  /[\s"'/]on[a-z]+\s*=/i, // `onload` and the like.
  /<!ENTITY/i,
  /<\?xml-stylesheet/i,
  // Any other kind of document brings names for characters with it, such as `&colon;`.
  /<!DOCTYPE\s+\S+\s+PUBLIC\s+["'](?!-\/\/W3C\/\/DTD SVG )/i,
];
/** Switches to another alphabet in some encodings, so letters here can be other ones there. */
const ESCAPE = '\u001b';
/** Addresses that run something. Browsers skip spaces and line breaks in them. */
const ACTIVE_ADDRESS = /(?:java|vb)script:|data:text\/html/i;

function character(digits: string): string {
  const code = Number(digits.replace(/^x/i, '0x'));
  return code <= 0x10ffff ? String.fromCodePoint(code) : '';
}

/**
 * Whether an SVG has scripts in it. Obsidian never runs them in a note, but a browser does when the
 * file itself is opened there. This errs on the side of saying yes.
 */
export function isActiveSvg(svg: string): boolean {
  const text = svg
    .replace(PLAIN_ENTITY, '')
    .replace(/&#(x[\da-f]+|\d+);/gi, (_, digits: string) => character(digits));
  return (
    svg.includes(ESCAPE) ||
    ACTIVE.some((sign) => sign.test(text)) ||
    ACTIVE_ADDRESS.test(text.replace(/[\s\p{Cc}]+/gu, ''))
  );
}
