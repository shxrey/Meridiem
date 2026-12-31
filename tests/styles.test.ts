import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** What is in `@layer meridiem { … }`, and everything else. */
const start = css.indexOf('@layer meridiem {');
const end = css.indexOf('\n}', start);
const layer = css.slice(start + '@layer meridiem {'.length, end);
const rest = css.slice(0, start) + css.slice(end + 2);

/** Splits at the commas that aren't inside brackets, however deep those are. */
const split = (list: string): string[] => {
  let depth = 0;
  const marked = [...list].map((char) => {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    return char === ',' && depth === 0 ? '\n,' : char;
  });
  return marked.join('').split('\n,').map((selector) => selector.trim());
};

const selectorsIn = (text: string): string[] =>
  [...text.matchAll(/([^{};]+)\{/g)]
    .map(([, list]) => list!.trim())
    .filter((list) => !list.startsWith('@'))
    .flatMap(split);

/** Obsidian's status bar, notices and settings are outside our views, and these are ours alone there. */
const OUTSIDE = /^(?:input)?\.mr-(?:status-item|notice-retry|setting)[\w.:-]*(?: \.?[\w-]+)?$/;
/** Our own page's background, which phones let shine through. */
const PAGE = /^(?:\.workspace-leaf-content|\.is-phone \.workspace):has\(.*\.mr-scope(?:\.mr-theme-light)?\)$/;

describe('styles.css', () => {
  it('styles nothing but our own views, with the weight of an id so that no theme gets between', () => {
    const selectors = selectorsIn(rest);
    expect(selectors.length).toBeGreaterThan(500);
    const others = selectors.filter((selector) => !/^(?:\.is-\w+ )?\.mr-scope:not\(#_\)(?![\w-])/.test(selector));
    expect(others.filter((selector) => !OUTSIDE.test(selector) && !PAGE.test(selector))).toEqual([]);
  });

  it('holds off what themes mark important in our own views only', () => {
    const selectors = selectorsIn(layer);
    expect(selectors.length).toBeGreaterThan(40);
    expect(selectors.filter((selector) => !/^\.mr-scope(?![\w-])/.test(selector))).toEqual([]);
  });

  it('marks nothing important outside that layer, and everything in it', () => {
    expect(rest).not.toContain('!important');
    const values = layer.split(/[{};]/).filter((part) => /^\s*[\w-]+: /.test(part) && !/^\s*--/.test(part));
    expect(values.length).toBeGreaterThan(80);
    expect(values.filter((value) => !value.endsWith('!important'))).toEqual([]);
  });

  it('never reaches for what is outside our views', () => {
    expect(css).not.toMatch(/:not\(\.mr-scope/);
  });

  it('hides a drawn answer only for its own field, not for a link in it that has the focus', () => {
    const rules = selectorsIn(rest).filter((selector) => selector.includes('.is-rendered'));
    expect(rules.length).toBeGreaterThan(1);
    expect(rules.join()).not.toMatch(/focus-within|:has/);
  });
});
