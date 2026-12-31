import { describe, expect, it } from 'vitest';
import {
  PLANT_HEIGHT,
  PLANT_WIDTH,
  growPlant,
  plantPaths,
  plantSeed,
  plantStage,
  ridge,
  skyPoint,
  type Cell,
} from '../src/core/plant';

const seeds = Array.from({ length: 60 }, (_, index) => plantSeed(`${String(index % 24).padStart(2, '0')}:${10 + (index % 50)}`, 50));
const count = (cells: readonly Cell[], kind: Cell['kind']): number => cells.filter((cell) => cell.kind === kind).length;

describe('a plant', () => {
  it('is the same every time for the same session, and another one for another', () => {
    expect(growPlant(seeds[3]!, 0.7)).toEqual(growPlant(seeds[3]!, 0.7));
    expect(new Set(seeds.map((seed) => JSON.stringify(growPlant(seed, 1)))).size).toBe(new Set(seeds).size);
    expect(plantSeed('14:05', 50)).not.toBe(plantSeed('14:05', 25));
  });

  it('goes from a seed to a tree in bloom', () => {
    for (const seed of seeds) {
      expect(growPlant(seed, 0)).toHaveLength(1);
      const sizes = [0.1, 0.5, 0.7, 0.89].map((growth) => growPlant(seed, growth).length);
      expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
      expect(count(growPlant(seed, 0.89), 'bloom')).toBe(0);
      expect(count(growPlant(seed, 1), 'bloom')).toBeGreaterThan(3);
    }
    expect([0, 0.1, 0.3, 0.6, 0.95, 1].map(plantStage)).toEqual(['Seed', 'Sprout', 'Sapling', 'Canopy', 'Bloom', 'Bloom']);
  });

  it('stays in its box at every size', () => {
    const isOutside = ({ x, y }: Cell): boolean => x < 0 || x >= PLANT_WIDTH || y < 0 || y >= PLANT_HEIGHT;
    // One for every minute of the day, because only a few of them reach the edge.
    const all = Array.from({ length: 1440 }, (_, minute) => plantSeed(`${Math.floor(minute / 60)}:${minute % 60}`, 50));
    expect(all.filter((seed) => growPlant(seed, 1).some(isOutside))).toEqual([]);
    for (const growth of [0, 0.06, 0.2, 0.4, 0.7]) {
      expect(seeds.filter((seed) => growPlant(seed, growth).some(isOutside))).toEqual([]);
    }
  });

  it('withers into bare wood with few leaves, some of them on the ground', () => {
    for (const seed of seeds) {
      const [whole, withered] = [growPlant(seed, 1), growPlant(seed, 1, true)];
      const leaves = (cells: readonly Cell[]): number => count(cells, 'leaf') + count(cells, 'shade');
      expect(leaves(withered)).toBeLessThan(leaves(whole) * 0.65);
      expect(count(withered, 'stem')).toBe(count(whole, 'stem'));
      expect(count(withered, 'bloom')).toBe(0);
    }
    expect(seeds.some((seed) => count(growPlant(seed, 1, true), 'fallen') > 0)).toBe(true);
  });

  it('is drawn with one piece for each row of squares that touch', () => {
    const cells: Cell[] = [
      { x: 2, y: 0, kind: 'stem' },
      { x: 3, y: 0, kind: 'stem' },
      { x: 5, y: 0, kind: 'stem' },
      { x: 3, y: 1, kind: 'leaf' },
    ];
    expect(plantPaths(cells)).toEqual([
      { kind: 'stem', d: 'M2 29h2v1h-2zM5 29h1v1h-1z' },
      { kind: 'leaf', d: 'M3 28h1v1h-1z' },
    ]);
    expect(plantPaths([])).toEqual([]);
  });
});

describe('the scene around it', () => {
  it('takes the sun over the sky and down again', () => {
    expect(skyPoint(0, 100, 40)).toEqual({ x: 8, y: 40 });
    expect(skyPoint(0.5, 100, 40)).toEqual({ x: 50, y: 8 });
    expect(skyPoint(1, 100, 40)).toEqual({ x: 92, y: 40 });
    expect(skyPoint(7, 100, 40)).toEqual(skyPoint(1, 100, 40));
    expect(skyPoint(-1, 100, 40)).toEqual(skyPoint(0, 100, 40));
  });

  it('has hills that start and end on the ground', () => {
    const hills = ridge(3, 96, 42, 9);
    expect(hills).toMatch(/^M0 42(?:V\d+h2){48}V42z$/);
    const heights = [...hills.matchAll(/V(\d+)h/g)].map(([, y]) => Number(y));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(33);
    expect(Math.max(...heights)).toBeLessThanOrEqual(42);
  });
});
