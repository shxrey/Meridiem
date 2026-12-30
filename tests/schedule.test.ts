import { describe, expect, it } from 'vitest';
import { formatClock, layOut, plannedMinutes, readBlock, type TimeBlock } from '../src/core/schedule';

const block = (start: number, end: number, text = ''): TimeBlock => ({ start, end, text });

describe('readBlock', () => {
  it.each([
    ['- 09:00–10:30 Graphs', 540, 630, 'Graphs'],
    ['- 9-10:30 Graphs', 540, 630, 'Graphs'],
    ['* 09:00 — 10:30  Graphs ', 540, 630, 'Graphs'],
    ['- 9 to 10 Walk', 540, 600, 'Walk'],
    ['- 9.15-10.45 Walk', 555, 645, 'Walk'],
    ['- [ ] 09:00-10:00 Walk', 540, 600, 'Walk'],
    ['  - [x] 09:00-10:00 Walk', 540, 600, 'Walk'],
    ['- 1-2:30pm Lab', 780, 870, 'Lab'],
    ['- 11-1pm Lab', 660, 780, 'Lab'],
    ['- 12am-1AM Night', 0, 60, 'Night'],
    ['- 11am-12pm Lab', 660, 720, 'Lab'],
    ['- 11-1am Late', 1380, 1500, 'Late'],
    ['- 10:30-12am Late', 1350, 1440, 'Late'],
    ['- 9-5pm Work', 540, 1020, 'Work'],
    ['- 9am-5 Work', 540, 1020, 'Work'],
    ['- 2pm-4 Lab', 840, 960, 'Lab'],
    ['- 11pm-1 Late', 1380, 1500, 'Late'],
    ['- 9am-17 Work', 540, 1020, 'Work'],
    ['- 9pm-00:30 Read', 1260, 1470, 'Read'],
    ['- 00:00-24:00 Fast', 0, 1440, 'Fast'],
    ['- 23:00-01:00 Late', 1380, 1500, 'Late'],
    ['- 22:00-24:00 Read', 1320, 1440, 'Read'],
    ['- 09:00-10:00', 540, 600, ''],
  ])('reads %s', (line, start, end, text) => {
    expect(readBlock(line)).toEqual({ start, end, text });
  });

  it.each([
    'Graphs 09:00-10:00',
    '09:00-10:00 Graphs',
    '- Graphs',
    '- 09:00 Graphs',
    '- 09:75-10:00 Graphs',
    '- 25:00-26:00 Graphs',
    '- 09:00-24:30 Graphs',
    '- 13pm-14pm Graphs',
    '- 0am-1am Graphs',
    '- 09:00-09:00 Graphs',
    '- 5-5pm Graphs',
    '- 24:00-01:00 Graphs',
    '- 24:00-00:00 Graphs',
    '- 3-4x squats',
    '- 2026-12-30 Exam',
  ])('ignores %s', (line) => {
    expect(readBlock(line)).toBeNull();
  });

  it('shows plain words instead of Markdown', () => {
    const line = '- 09:00-10:00 **Read** [[OS/Notes|OS notes]], [[Graphs]] and [this](https://a.b) `x`';
    expect(readBlock(line)?.text).toBe('Read OS notes, Graphs and this x');
  });
});

describe('formatClock', () => {
  it('pads, and wraps past midnight', () => {
    expect([0, 545, 1439, 1441, 1530].map(formatClock)).toEqual(['00:00', '09:05', '23:59', '00:01', '01:30']);
  });

  it('ends a full day at 24:00', () => {
    const { start, end } = readBlock('- 00:00-24:00 Offline')!;
    expect([start, end].map(formatClock)).toEqual(['00:00', '24:00']);
  });
});

describe('layOut', () => {
  it('has nothing to draw without blocks', () => {
    expect(layOut([])).toBeNull();
  });

  it('spans at least six hours, on whole hours', () => {
    const day = layOut([block(550, 640, 'A')])!;
    expect([day.from, day.to, day.lanes]).toEqual([540, 900, 1]);
    expect(day.ticks).toEqual([540, 600, 660, 720, 780, 840]);
    expect(day.items[0]!.left).toBeCloseTo((10 / 360) * 100);
    expect(day.items[0]!.width).toBeCloseTo(25);
  });

  it('puts overlapping blocks on their own rows and reuses a free one', () => {
    const day = layOut([block(600, 660), block(540, 720), block(660, 700), block(540, 560)])!;
    expect(day.lanes).toBe(2);
    expect(day.items.map(({ block: { start, end }, lane }) => [start, end, lane])).toEqual([
      [540, 720, 0],
      [540, 560, 1],
      [600, 660, 1],
      [660, 700, 1],
    ]);
  });

  it('stops at midnight, and starts earlier to keep its width', () => {
    const day = layOut([block(1380, 1500)])!;
    expect([day.from, day.to]).toEqual([1080, 1440]);
    expect(day.items[0]!.left + day.items[0]!.width).toBeCloseTo(100);
  });

  it('gives a few minutes a width that can be seen, and room to have it', () => {
    const short = [540, 545, 550, 555].map((start) => block(start, start + 5));
    const day = layOut([block(0, 60), ...short, block(1435, 1440)])!;
    const drawn = day.items.map(({ lane, left, width }) => ({ lane, left, right: left + width }));
    for (const [index, one] of drawn.entries()) {
      expect(one.right - one.left).toBeGreaterThanOrEqual(2);
      expect(one.right).toBeLessThanOrEqual(100);
      for (const other of drawn.slice(index + 1)) {
        if (one.lane === other.lane) expect(other.left).toBeGreaterThanOrEqual(one.right - 1e-6);
      }
    }
    expect(day.lanes).toBeGreaterThan(1);
    // An hour each is wide enough to stay in one row.
    expect(layOut([block(540, 600), block(600, 660), block(660, 720)])!.lanes).toBe(1);
  });

  it('labels round hours, six times at the most', () => {
    expect(layOut([block(550, 1010)])!.ticks).toEqual([600, 720, 840, 960]);
    const day = layOut([block(0, 60), block(1380, 1440)])!;
    expect(day.ticks).toEqual([0, 240, 480, 720, 960, 1200]);
  });
});

describe('plannedMinutes', () => {
  it('counts time with two blocks in it once', () => {
    expect(plannedMinutes([])).toBe(0);
    expect(plannedMinutes([block(600, 720), block(540, 660), block(560, 580), block(900, 960)])).toBe(240);
  });
});
