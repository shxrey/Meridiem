import { describe, expect, it } from 'vitest';
import { pickWallpaper } from '../src/core/wallpaper';

describe('pickWallpaper by weekday', () => {
  it('matches the day at the start of the name, in any case', () => {
    const files = ['Art/monday.webp', 'Art/Friday-Banner.PNG', 'Art/notes.md', 'Art/friday.txt'];
    expect(pickWallpaper(files, '2027-01-01', 'weekday')).toBe('Art/Friday-Banner.PNG');
    expect(pickWallpaper(files, '2027-01-02', 'weekday')).toBeNull();
  });

  it('prefers the lighter format when a day has several', () => {
    const files = ['w/friday.jpg', 'w/friday.webp', 'w/friday.png'];
    expect(pickWallpaper(files, '2027-01-01', 'weekday')).toBe('w/friday.webp');
  });
});

describe('pickWallpaper by rotation', () => {
  it('steps through numbered images in counting order and wraps around', () => {
    const files = ['w/10.jpg', 'w/2.jpg', 'w/1.jpg'];
    const picks = ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'].map((date) =>
      pickWallpaper(files, date, 'daily-rotate'),
    );
    expect(new Set(picks.slice(0, 3))).toEqual(new Set(files));
    expect(picks[3]).toBe(picks[0]);
    const order = ['w/1.jpg', 'w/2.jpg', 'w/10.jpg'];
    const start = order.indexOf(picks[0]!);
    expect(picks[1]).toBe(order[(start + 1) % 3]);
  });

  it('orders same-named images by folder and copes with an empty one', () => {
    expect(pickWallpaper(['b/1.jpg', 'a/1.jpg'], '1970-01-01', 'daily-rotate')).toBe('a/1.jpg');
    expect(pickWallpaper([], '2027-01-01', 'daily-rotate')).toBeNull();
  });
});
