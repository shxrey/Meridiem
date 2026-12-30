import type { AccentPalette } from '../types';

export type Rgb = readonly [red: number, green: number, blue: number];

/** The lightest dark surface that accent text sits on: a hovered row. */
export const HOVER_SURFACE = '#20231C';
/** How much of the accent is in the tint behind a tag, a badge or a pressed button. */
export const TINT = 0.15;
/** The darkest paper that light-theme accent text sits on: a hovered row under an accent tint. */
export const PAPER_SURFACE = '#D6D5CE';
export const FALLBACK_ACCENT = '#D3AD58';
export const MIN_CONTRAST = 4.5;

const HUE_BINS = 36;
/** Pixels darker or greyer than this say nothing about the mood of a wallpaper. */
const MIN_LIGHTNESS = 0.28;
const MIN_CHROMA = 0.03;
/** An image needs at least this share of coloured pixels before it may choose the accent. */
const MIN_COLORED_SHARE = 0.01;

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

export function parseHex(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const digits = match[1]!;
  const full = digits.length === 3 ? digits.replace(/./g, '$&$&') : digits;
  const value = parseInt(full, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function toHex(rgb: Rgb): string {
  return `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

const toLinear = (channel: number): number => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

const fromLinear = (value: number): number =>
  255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

function luminance(rgb: Rgb): number {
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
}

/** WCAG 2 contrast ratio, from 1 to 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

interface Oklab {
  l: number;
  a: number;
  b: number;
}

function toOklab(rgb: Rgb): Oklab {
  const [r, g, b] = [toLinear(rgb[0]), toLinear(rgb[1]), toLinear(rgb[2])];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

function linearFromOklab({ l, a, b }: Oklab): Rgb {
  const long = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ];
}

/** Converts lightness, chroma and hue to RGB, easing off the chroma until the screen can show it. */
function fromLch(l: number, chroma: number, hue: number): Rgb {
  const at = (c: number): Rgb =>
    linearFromOklab({ l, a: c * Math.cos(hue), b: c * Math.sin(hue) });
  let c = chroma;
  while (c > 0 && at(c).some((channel) => channel < -0.0005 || channel > 1.0005)) c -= 0.005;
  const [r, g, b] = at(Math.max(0, c));
  const channel = (value: number): number => Math.round(clamp(fromLinear(clamp(value, 0, 1)), 0, 255));
  return [channel(r), channel(g), channel(b)];
}

/** A surface with the accent's own tint over it. */
export const tinted = (surface: Rgb, accent: Rgb): Rgb => {
  const mix = (index: 0 | 1 | 2): number => accent[index] * TINT + surface[index] * (1 - TINT);
  return [mix(0), mix(1), mix(2)];
};

/**
 * Moves a colour's lightness away from the surface, keeping its hue, until it is readable there.
 * The surface can depend on the colour, as a tint of it does.
 */
export function ensureReadable(
  rgb: Rgb,
  on: Rgb | ((color: Rgb) => Rgb),
  minimum = MIN_CONTRAST,
): Rgb {
  const surface = typeof on === 'function' ? on : (): Rgb => on;
  const [step, limit] = luminance(surface(rgb)) > 0.18 ? [-0.01, 0] : [0.01, 1];
  const { l, a, b } = toOklab(rgb);
  const chroma = Math.hypot(a, b);
  const hue = Math.atan2(b, a);
  let result = rgb;
  for (let light = l; contrastRatio(result, surface(result)) < minimum && light !== limit; ) {
    light = clamp(light + step, 0, 1);
    result = fromLch(light, chroma, hue);
  }
  return result;
}

/**
 * Picks the wallpaper's strongest hue from RGBA samples: pixels vote for a hue bin, weighted by how
 * colourful and how bright they are, and the winning neighbourhood is averaged. Returns `null` for images without
 * enough colour to decide.
 */
export function dominantColor(pixels: ArrayLike<number>): Rgb | null {
  const bins = Array.from({ length: HUE_BINS }, () => ({ weight: 0, l: 0, a: 0, b: 0 }));
  let opaque = 0;
  let colored = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3]! < 200) continue;
    opaque += 1;
    const lab = toOklab([pixels[i]!, pixels[i + 1]!, pixels[i + 2]!]);
    const chroma = Math.hypot(lab.a, lab.b);
    if (lab.l < MIN_LIGHTNESS || chroma < MIN_CHROMA) continue;
    colored += 1;
    const turn = Math.atan2(lab.b, lab.a) / (2 * Math.PI) + 1;
    const bin = bins[Math.floor(turn * HUE_BINS) % HUE_BINS]!;
    // Light draws the eye: a glowing horizon should win over a larger, dimmer sky.
    const weight = chroma * lab.l ** 4;
    bin.weight += weight;
    bin.l += lab.l * weight;
    bin.a += lab.a * weight;
    bin.b += lab.b * weight;
  }
  if (colored === 0 || colored / opaque < MIN_COLORED_SHARE) return null;

  const around = (index: number): typeof bins =>
    [-1, 0, 1].map((offset) => bins[(index + offset + HUE_BINS) % HUE_BINS]!);
  const total = (group: typeof bins, key: 'weight' | 'l' | 'a' | 'b'): number =>
    group.reduce((sum, bin) => sum + bin[key], 0);
  const scores = bins.map((_, index) => total(around(index), 'weight'));
  const winner = around(scores.indexOf(Math.max(...scores)));
  const weight = total(winner, 'weight');
  const a = total(winner, 'a') / weight;
  const b = total(winner, 'b') / weight;

  // Restrained on purpose: enough colour to carry the wallpaper's mood, never a neon.
  const chroma = clamp(Math.hypot(a, b), 0.07, 0.115);
  const lightness = clamp(total(winner, 'l') / weight, 0.7, 0.8);
  return fromLch(lightness, chroma, Math.atan2(b, a));
}

/** Turns a colour into the day's accents: one readable on charcoal and one readable on paper. */
export function toPalette(color: Rgb): AccentPalette {
  const accent = ensureReadable(color, (candidate) => tinted(parseHex(HOVER_SURFACE)!, candidate));
  return {
    accent: toHex(accent),
    glow: `rgba(${accent.join(', ')}, ${TINT})`,
    rgb: accent.join(', '),
    paperRgb: ensureReadable(accent, parseHex(PAPER_SURFACE)!).join(', '),
  };
}

/** The palette for an image, or for the fallback colour when the image can't decide. */
export function accentPalette(pixels: ArrayLike<number> | null, fallback: string): AccentPalette {
  const sampled = pixels ? dominantColor(pixels) : null;
  return toPalette(sampled ?? parseHex(fallback) ?? parseHex(FALLBACK_ACCENT)!);
}
