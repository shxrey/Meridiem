import { describe, expect, it } from 'vitest';
import { formatClock, layOut, readBlock, type TimeBlock } from '../src/core/schedule';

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
    expect([0, 545, 1440, 1530].map(formatClock)).toEqual(['00:00', '09:05', '00:00', '01:30']);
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

  it('labels round hours, six times at the most', () => {
    expect(layOut([block(550, 1010)])!.ticks).toEqual([600, 720, 840, 960]);
    const day = layOut([block(0, 60), block(1380, 1440)])!;
    expect(day.ticks).toEqual([0, 240, 480, 720, 960, 1200]);
  });
});
