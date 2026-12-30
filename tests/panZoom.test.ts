import { describe, expect, it } from 'vitest';
import { PanZoom } from '../src/core/panZoom';

/** A photo that fills a view of 400 by 300. */
const open = (photo = { width: 400, height: 300 }): PanZoom =>
  new PanZoom(() => ({ photo, view: { width: 400, height: 300 } }));
/** Where the photo is, without telling 0 and -0 apart. */
const where = ({ offset }: PanZoom) => ({ x: offset.x + 0, y: offset.y + 0 });
const at = (x: number, y = 0): { x: number; y: number } => ({ x, y });

describe('one finger', () => {
  it('taps when it hardly moves', () => {
    const pose = open();
    pose.down(1, at(10));
    pose.move(1, at(14, 3));
    expect(pose.isMoving).toBe(true);
    expect(pose.up(1)).toBe('tap');
    expect(pose.isMoving).toBe(false);
  });

  it('swipes to the side, and takes the photo along on the way', () => {
    const pose = open();
    pose.down(1, at(100));
    pose.move(1, at(20, 10));
    expect(where(pose)).toEqual({ x: -80, y: 0 });
    expect(pose.up(1)).toBe('next');
    expect(where(pose)).toEqual({ x: 0, y: 0 });
    pose.down(1, at(0));
    pose.move(1, at(80));
    expect(pose.up(1)).toBe('previous');
  });

  it('does nothing when it goes down more than across, or not far enough', () => {
    for (const to of [at(70, 90), at(50)]) {
      const pose = open();
      pose.down(1, at(0));
      pose.move(1, to);
      expect(pose.up(1)).toBeNull();
    }
  });

  it('moves a photo that is zoomed in, up to its edges', () => {
    const pose = open();
    pose.zoomTo(2);
    pose.down(1, at(0));
    pose.move(1, at(-90, -40));
    expect(where(pose)).toEqual({ x: -90, y: -40 });
    pose.move(1, at(-900, -900));
    expect(where(pose)).toEqual({ x: -200, y: -150 });
    expect(pose.up(1)).toBeNull();
  });

  it('that the system takes over never turns the page', () => {
    const pose = open();
    pose.down(1, at(0));
    pose.move(1, at(-200));
    expect(pose.up(1, true)).toBeNull();
    expect(where(pose)).toEqual({ x: 0, y: 0 });
    pose.down(1, at(0));
    expect(pose.up(1)).toBe('tap'); // The next one starts afresh.
  });
});

describe('two fingers', () => {
  it('zoom around the one that stays', () => {
    const pose = open();
    pose.down(1, at(0));
    pose.down(2, at(100));
    pose.move(2, at(200));
    expect(pose.scale).toBe(2);
    pose.move(1, at(200)); // On top of each other.
    expect(pose.scale).toBe(1);
    pose.move(1, at(201));
    expect(pose.scale).toBe(1);
  });

  it('never turn the page, whichever is lifted first and however far the last one goes', () => {
    for (const [first, last] of [[1, 2], [2, 1]] as const) {
      const pose = open();
      pose.down(1, at(0));
      pose.down(2, at(50));
      pose.move(2, at(45));
      expect(pose.up(first)).toBeNull();
      pose.move(last, at(-200));
      expect(where(pose)).toEqual({ x: 0, y: 0 });
      expect(pose.up(last)).toBeNull();
    }
  });

  it('never turn the page when one of them is taken over', () => {
    const pose = open();
    pose.down(1, at(0));
    pose.down(2, at(50));
    expect(pose.up(2, true)).toBeNull();
    pose.move(1, at(-200));
    expect(pose.up(1)).toBeNull();
  });
});

describe('a finger from before', () => {
  it('means nothing once there is another photo', () => {
    const pose = open();
    pose.zoomTo(3);
    pose.down(1, at(0));
    pose.reset();
    expect([pose.scale, where(pose), pose.isMoving]).toEqual([1, { x: 0, y: 0 }, false]);
    pose.move(1, at(-200));
    expect(where(pose)).toEqual({ x: 0, y: 0 });
    expect(pose.up(1)).toBeNull();
  });
});

describe('zooming', () => {
  it('stays between the whole photo and eight times as large', () => {
    const pose = open();
    pose.zoomTo(100);
    expect(pose.scale).toBe(8);
    pose.zoomTo(0);
    expect(pose.scale).toBe(1);
  });

  it('goes to the real size and back, and keeps the spot under the finger', () => {
    const pose = open();
    pose.toggle(1200, at(100, 50));
    expect(pose.scale).toBe(3);
    expect(where(pose)).toEqual({ x: -200, y: -100 });
    pose.toggle(1200);
    expect(pose.scale).toBe(1);
    pose.toggle(100);
    expect(pose.scale).toBe(2); // A small one still gets larger.
    const empty = open({ width: 0, height: 0 });
    empty.toggle(1);
    expect(empty.scale).toBe(2);
  });
});

describe('arrow keys', () => {
  it('look around a photo that is zoomed in, up to its edges', () => {
    const pose = open();
    pose.zoomTo(2);
    pose.look(1, 0);
    expect(where(pose)).toEqual({ x: -80, y: 0 });
    pose.look(0, 1);
    expect(where(pose)).toEqual({ x: -80, y: -60 });
    for (let time = 0; time < 9; time += 1) pose.look(-1, -1);
    expect(where(pose)).toEqual({ x: 200, y: 150 });
  });

  it('do not move a side that fits', () => {
    const pose = open({ width: 100, height: 300 });
    pose.zoomTo(2);
    pose.look(1, 1);
    expect(where(pose)).toEqual({ x: 0, y: -60 });
  });
});
