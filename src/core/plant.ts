/** Plants made of squares. The same seed always grows into the same one. */
export type CellKind = 'stem' | 'leaf' | 'shade' | 'bloom' | 'fallen';

export interface Cell {
  /** From the left, and up from the ground. */
  x: number;
  y: number;
  kind: CellKind;
}

export const PLANT_WIDTH = 25;
export const PLANT_HEIGHT = 30;
const MIDDLE = 12;

const STAGES = [
  { until: 0.04, name: 'Seed' },
  { until: 0.25, name: 'Sprout' },
  { until: 0.55, name: 'Sapling' },
  { until: 0.9, name: 'Canopy' },
] as const;

export const plantStage = (growth: number): string =>
  STAGES.find(({ until }) => growth < until)?.name ?? 'Bloom';

/** A plant's own number, from what its line in the note says too, so it looks the same there. */
export function plantSeed(at: string, planned: number): number {
  const [hour, minute] = at.split(':').map(Number) as [number, number];
  return (hour * 60 + minute) * 256 + planned;
}

/** The same row of numbers from 0 to 1 for the same seed (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = Math.imul(seed + 1, 0x9e3779b1);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

interface Growing extends Cell {
  /** How far along the session is when it appears. */
  from: number;
}

/** Everything a plant will have by the end. The widest and the highest one just fit in the box. */
function design(seed: number): Growing[] {
  const random = randomFrom(seed);
  const between = (low: number, high: number): number => low + Math.floor(random() * (high - low + 1));
  const cells = new Map<string, Growing>();
  const put = (x: number, y: number, kind: CellKind, from: number): void => {
    // Leaves grow over wood, which has to be there until they do. What was there first stays.
    const key = `${kind === 'stem'} ${x},${y}`;
    if (!cells.has(key)) cells.set(key, { x, y, kind, from });
  };

  const shape = between(0, 2); // Round, pointed or wide.
  const height = [between(12, 15), between(18, 21), between(10, 12)][shape]!;
  const lean = random() < 0.5 ? -1 : 1;
  const bend = between(4, height - 3);
  const trunkAt = (y: number): number => MIDDLE + (y >= bend ? lean : 0);
  const bornAt = (y: number): number => (y / height) * 0.36;
  const tips: { x: number; y: number; radius: number; from: number }[] = [];

  if (shape === 1) {
    // Tiers that get narrower, each a little ragged.
    for (let y = 4; y <= height + 4; y += 1) {
      const reach = ((height + 5 - y) / height) * 7 * (y % 4 === 0 ? 1.15 : 0.8);
      for (let x = -Math.round(reach); x <= Math.round(reach); x += 1) {
        const isEdge = Math.abs(x) >= reach - 1;
        if (isEdge && random() < 0.25) continue;
        const from = 0.26 + (y / height) * 0.3 + (Math.abs(x) / 8) * 0.28;
        put(trunkAt(y) + x, y, y % 4 === 1 || x * lean > reach * 0.5 ? 'shade' : 'leaf', from);
      }
    }
  } else {
    const branches = between(3, 4);
    for (let index = 0; index < branches; index += 1) {
      const side = index % 2 === 0 ? lean : -lean;
      const start = Math.round(height * (0.5 + (index / branches) * 0.4));
      const length = between(3, 4) + (shape === 2 ? 2 : 0);
      for (let step = 1; step <= length; step += 1) {
        const y = start + (shape === 2 ? Math.ceil(step / 2) : step);
        put(trunkAt(start) + side * step, y, 'stem', bornAt(start) + step * 0.02);
      }
      const rise = shape === 2 ? Math.ceil(length / 2) : length;
      const tip = { x: trunkAt(start) + side * length, y: start + rise + 1 };
      tips.push({ ...tip, radius: 2.6 + random() * 1.2, from: bornAt(start) + length * 0.02 });
    }
    tips.push({ x: trunkAt(height), y: height + 2, radius: shape === 2 ? 3.4 : 4.6, from: 0.36 });
    for (const { x, y, radius, from } of tips) {
      const wide = shape === 2 ? 1.5 : 1.1;
      for (let dy = -Math.ceil(radius); dy <= radius; dy += 1) {
        for (let dx = -Math.ceil(radius * wide); dx <= radius * wide; dx += 1) {
          const away = Math.hypot(dx / wide, dy) / radius;
          if (away > 1 || (away > 0.75 && random() < 0.3)) continue;
          const isShade = dy < -radius * 0.25 || random() < 0.12;
          // Out from the end of the wood, so nothing hangs in the air on the way.
          const reach = Math.hypot(dx / wide, dy + 2) / (radius + 2);
          put(x + dx, y + dy, isShade ? 'shade' : 'leaf', from + reach * 0.5);
        }
      }
    }
  }
  for (let y = 0; y <= height; y += 1) {
    put(trunkAt(y), y, 'stem', bornAt(y));
    if (y < height * 0.4) put(trunkAt(y) + 1, y, 'stem', 0.35 + y * 0.02);
  }

  const crown = [...cells.values()].filter(({ kind }) => kind === 'leaf');
  for (let count = between(9, 13); count > 0; count -= 1) {
    const { x, y } = crown[between(0, crown.length - 1)]!;
    cells.set(`bloom ${x},${y}`, { x, y, kind: 'bloom', from: 0.9 + count * 0.007 });
  }
  return [...cells.values()];
}

/** The two leaves of a seedling, which are gone once there is a crown. */
const SEEDLING = [
  { side: -1, from: 0.05 },
  { side: 1, from: 0.08 },
];

/** A plant as far as `growth` has got it, from 0 to 1. One that was given up on has lost most leaves. */
export function growPlant(seed: number, growth: number, isWithered = false): Cell[] {
  const cells: Cell[] = design(seed).filter(({ from }) => from <= growth);
  if (growth < 0.36) {
    const top = Math.max(...cells.map(({ x, y }) => (Math.abs(x - MIDDLE) <= 1 ? y : 0)));
    for (const { side, from } of SEEDLING) {
      if (growth < from) continue;
      cells.push({ x: MIDDLE + side, y: top + 1, kind: 'leaf' }, { x: MIDDLE + side * 2, y: top + 2, kind: 'leaf' });
      if (growth > 0.15) cells.push({ x: MIDDLE + side * 3, y: top + 2, kind: 'shade' });
    }
  }
  if (!isWithered) return cells.map(({ x, y, kind }) => ({ x, y, kind }));
  const random = randomFrom(seed ^ 0x5eed);
  return cells.flatMap(({ x, y, kind }): Cell[] => {
    if (kind === 'stem') return [{ x, y, kind }];
    const luck = random();
    if (kind === 'bloom' || luck > 0.46) return [];
    return luck < 0.05 ? [{ x, y: 0, kind: 'fallen' }] : [{ x, y, kind }];
  });
}

/** One SVG path for each kind of cell, with cells next to each other as one piece. `y` goes down. */
export function plantPaths(cells: readonly Cell[]): { kind: CellKind; d: string }[] {
  const kinds: readonly CellKind[] = ['stem', 'shade', 'leaf', 'fallen', 'bloom'];
  return kinds.flatMap((kind) => {
    const rows = new Map<number, Set<number>>();
    for (const cell of cells) {
      if (cell.kind === kind) rows.set(cell.y, (rows.get(cell.y) ?? new Set()).add(cell.x));
    }
    let d = '';
    for (const [y, columns] of rows) {
      for (const x of columns) {
        if (columns.has(x - 1)) continue;
        let width = 1;
        while (columns.has(x + width)) width += 1;
        d += `M${x} ${PLANT_HEIGHT - 1 - y}h${width}v1h-${width}z`;
      }
    }
    return d ? [{ kind, d }] : [];
  });
}

/** Hills made of squares, as one path that stands on `ground` and is at most `rise` high. */
export function ridge(seed: number, width: number, ground: number, rise: number): string {
  let d = `M0 ${ground}`;
  for (let x = 0; x < width; x += 2) {
    const wave = Math.sin((x + seed * 7) / 9) + Math.sin((x * 2 + seed * 13) / 11) * 0.6;
    d += `V${ground - Math.round(((wave + 1.6) / 3.2) * rise)}h2`;
  }
  return `${d}V${ground}z`;
}

/** Where the sun or the moon is over a scene of a given size, by how much of the time is over. */
export function skyPoint(progress: number, width: number, height: number): { x: number; y: number } {
  const turn = Math.min(1, Math.max(0, progress)) * Math.PI;
  return {
    x: Math.round(width / 2 - Math.cos(turn) * width * 0.42),
    y: Math.round(height - Math.sin(turn) * height * 0.8),
  };
}
