import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('styles.css', 'utf8');

describe('styles.css', () => {
  const selectors = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]+)\{/g)].flatMap(([, list]) =>
    list!.split(/,(?![^(]*\))/).map((selector) => selector.trim()),
  );

  it('styles the schedule, the totals and the photos in our own views only', () => {
    const parts = /mr-(?:timeline|section-total|budget|subject|strip|thumb|picture|small|lightbox|wall\b|review-tab)/;
    const ours = selectors.filter((selector) => parts.test(selector));
    expect(ours.length).toBeGreaterThan(60);
    expect(ours.filter((selector) => !/^(?:\.is-(?:phone|tablet) )?\.mr-scope[ .]/.test(selector))).toEqual([]);
  });

  it('never reaches for what is outside them', () => {
    expect(selectors.filter((selector) => /:not\(\.mr-scope/.test(selector))).toEqual([]);
  });
});
