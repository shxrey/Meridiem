import { describe, expect, it } from 'vitest';
import {
  FALLBACK_ACCENT,
  HOVER_SURFACE,
  MIN_CONTRAST,
  PAPER_SURFACE,
  accentPalette,
  contrastRatio,
  dominantColor,
  ensureReadable,
  parseHex,
  tinted,
  toHex,
  type Rgb,
} from '../src/core/color';

const card = parseHex('#181A15')!;
const pixels = (...groups: [Rgb, number, number?][]): number[] =>
  groups.flatMap(([rgb, count, alpha = 255]) =>
    Array.from({ length: count }, () => [...rgb, alpha]).flat(),
  );
/** The least contrast an accent has as text on its own tint, on any of the dark surfaces. */
const contrastOf = (hex: string): number => {
  const accent = parseHex(hex)!;
  const surfaces = ['#0A0B08', '#131511', '#181A15', HOVER_SURFACE].map((surface) => parseHex(surface)!);
  return Math.min(
    ...surfaces.flatMap((surface) => [surface, tinted(surface, accent)]).map((on) => contrastRatio(accent, on)),
  );
};

describe('hex colours', () => {
  it('reads long, short and unprefixed forms', () => {
    expect(parseHex('#D3AD58')).toEqual([211, 173, 88]);
    expect(parseHex('fff')).toEqual([255, 255, 255]);
    expect(parseHex('gold')).toBeNull();
    expect(toHex([211, 173, 88])).toBe('#D3AD58');
  });
});

describe('contrastRatio', () => {
  it('matches the WCAG reference points in either order', () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
    expect(contrastRatio([255, 255, 255], [0, 0, 0])).toBeCloseTo(21, 5);
    expect(contrastRatio(card, card)).toBe(1);
  });

  it('keeps the fixed text colours readable on every surface', () => {
    for (const surface of ['#0A0B08', '#131511', '#181A15', '#20231C']) {
      for (const text of ['#F4F5F0', '#969C8C', '#858C7E', '#6FC9A4']) {
        expect(contrastRatio(parseHex(text)!, parseHex(surface)!)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('light paper', () => {
  it('keeps the fixed text colours readable on every surface', () => {
    for (const surface of ['#ECEBE5', '#F5F4F0', '#FFFFFF', '#E3E1D9']) {
      for (const text of ['#141512', '#52564D', '#5D6257', '#125638', '#9C3210']) {
        expect(contrastRatio(parseHex(text)!, parseHex(surface)!)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('ensureReadable', () => {
  it('leaves readable colours alone', () => {
    expect(ensureReadable([211, 173, 88], card)).toEqual([211, 173, 88]);
  });

  it('darkens colours for paper, and gives up at black when nothing can be readable', () => {
    const paper = parseHex(PAPER_SURFACE)!;
    const ink = ensureReadable([211, 173, 88], paper);
    expect(contrastRatio(ink, paper)).toBeGreaterThanOrEqual(MIN_CONTRAST);
    expect(ink[0]).toBeGreaterThan(ink[2]); // Still gold.
    expect(ensureReadable([211, 173, 88], paper, 30)).toEqual([0, 0, 0]);
  });

  it('lifts dark colours just far enough', () => {
    for (const dark of [[0, 0, 0], [20, 20, 90], [90, 0, 0], [0, 0, 255]] as Rgb[]) {
      const ratio = contrastRatio(ensureReadable(dark, card), card);
      expect(ratio).toBeGreaterThanOrEqual(MIN_CONTRAST);
      expect(ratio).toBeLessThan(6);
    }
  });
});

describe('dominantColor', () => {
  it('finds the mood colour behind mostly dark pixels', () => {
    const [r, g, b] = dominantColor(pixels([[10, 11, 8], 900], [[224, 90, 84], 100]))!;
    expect(r).toBeGreaterThan(g);
    expect(r).toBeGreaterThan(b);
  });

  it('follows the stronger of two hues', () => {
    const [r, , b] = dominantColor(pixels([[70, 110, 220], 300], [[220, 150, 60], 60]))!;
    expect(b).toBeGreaterThan(r);
  });

  it('prefers a bright glow over a larger, dimmer area', () => {
    const [r, g, b] = dominantColor(pixels([[80, 84, 118], 300], [[120, 176, 172], 120]))!;
    expect(g).toBeGreaterThan(r);
    expect(Math.abs(g - b)).toBeLessThan(30);
  });

  it('ignores transparent pixels', () => {
    const [r, , b] = dominantColor(pixels([[255, 0, 0], 500, 0], [[60, 90, 220], 50]))!;
    expect(b).toBeGreaterThan(r);
  });

  it('declines to guess from grey, black, empty or barely coloured images', () => {
    expect(dominantColor(pixels([[128, 128, 128], 100]))).toBeNull();
    expect(dominantColor(pixels([[0, 0, 0], 100]))).toBeNull();
    expect(dominantColor([])).toBeNull();
    expect(dominantColor(pixels([[90, 90, 90], 999], [[255, 0, 0], 1]))).toBeNull();
  });
});

describe('accentPalette', () => {
  it('is readable for every hue, from the darkest usable shade to neon', () => {
    for (let step = 0; step < 72; step += 1) {
      const turn = (step / 72) * 2 * Math.PI;
      for (const depth of [70, 127]) {
        const color: Rgb = [0, 2.0944, 4.1888].map((offset) =>
          Math.round(depth + (depth - 5) * Math.cos(turn - offset)),
        ) as unknown as Rgb;
        const { accent, glow, rgb, paperRgb } = accentPalette(pixels([color, 50]), FALLBACK_ACCENT);
        expect(contrastOf(accent)).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(toHex(rgb.split(', ').map(Number) as unknown as Rgb)).toBe(accent);
        const ink = paperRgb.split(', ').map(Number) as unknown as Rgb;
        for (const paper of [PAPER_SURFACE, '#ECEBE5', '#F5F4F0', '#E3E1D9', '#FFFFFF']) {
          expect(contrastRatio(ink, parseHex(paper)!)).toBeGreaterThanOrEqual(MIN_CONTRAST);
        }
        expect(glow).toMatch(/^rgba\(\d+, \d+, \d+, 0\.15\)$/);
      }
    }
  });

  it('falls back to the chosen colour, then to the built-in one', () => {
    expect(accentPalette(null, '#7FB3D5').accent).toBe('#7FB3D5');
    expect(accentPalette(pixels([[128, 128, 128], 10]), FALLBACK_ACCENT).accent).toBe('#D3AD58');
    expect(accentPalette(null, 'not a colour').accent).toBe('#D3AD58');
  });

  it('makes even a black fallback readable, and a grey one on its own tint', () => {
    for (const color of ['#000', '#818181', '#888', '#C04040', '#4060FF']) {
      expect(contrastOf(accentPalette(null, color).accent)).toBeGreaterThanOrEqual(MIN_CONTRAST);
    }
  });
});
