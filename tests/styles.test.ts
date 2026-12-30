import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('styles.css', 'utf8');

describe('styles.css', () => {
  const selectors = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{/g)].flatMap(([, list]) =>
    list!.split(/,(?![^(]*\))/).map((selector) => selector.trim()),
  );

  it('styles the schedule and the totals in our own views only', () => {
    const ours = selectors.filter((selector) => /mr-(?:timeline|section-total|budget|subject)/.test(selector));
    expect(ours.length).toBeGreaterThan(10);
    expect(ours.filter((selector) => !/^\.mr-scope[ .]/.test(selector))).toEqual([]);
  });

  it('never reaches for what is outside them', () => {
    expect(selectors.filter((selector) => /:not\(\.mr-scope/.test(selector))).toEqual([]);
  });
});
