import { Keymap, setIcon, type TFile } from 'obsidian';
import { formatDate } from '../core/dates';
import { byMonth, type PhotoDay } from '../core/photoWall';
import { photoCount } from '../core/pictures';
import type { IsoDate } from '../types';
import { showIcon, type Loader } from './thumbnails';

interface WallOptions {
  days: readonly PhotoDay<TFile>[];
  /** A year needs headings to find a day in. */
  isYear: boolean;
  loader: Loader;
  openDay: (date: IsoDate, newTab: boolean) => void;
}

/** Every day with photos as a tile that opens it. */
export function createPhotoWall(
  parent: HTMLElement,
  { days, isYear, loader, openDay }: WallOptions,
): void {
  const wall = parent.createEl('section', { cls: 'mr-wall' });
  const head = wall.createDiv({ cls: 'mr-feed-head' });
  head.createEl('h3', { cls: 'mr-chart-title', text: 'Photo wall' });
  const total = days.reduce((sum, { count }) => sum + count, 0);
  const span = `${days.length} ${days.length === 1 ? 'day' : 'days'}`;
  head.createSpan({ cls: 'mr-muted mr-mono', text: `${span}, ${photoCount(total)}` });

  for (const group of isYear ? byMonth(days) : [days]) {
    if (isYear) {
      wall.createEl('h4', { cls: 'mr-wall-month', text: formatDate(group[0]!.date, 'MMMM') });
    }
    const grid = wall.createDiv({ cls: 'mr-wall-grid' });
    for (const { date, alias, count, cover, web } of group) {
      const tile = grid.createEl('button', { cls: 'mr-thumb', attr: { type: 'button' } });
      const image = tile.createEl('img', { attr: { alt: '', draggable: 'false' } });
      if (cover) loader.add(image, cover);
      else showIcon(image, web ? 'globe' : 'image-off');
      const caption = tile.createSpan({ cls: 'mr-thumb-caption' });
      caption.createSpan({ cls: 'mr-wall-date', text: formatDate(date, 'ddd, MMM D') });
      if (alias) caption.createSpan({ cls: 'mr-wall-alias', text: alias });
      if (count > 1) {
        const badge = tile.createSpan({ cls: 'mr-wall-count' });
        setIcon(badge.createSpan({ cls: 'mr-icon' }), 'images');
        badge.createSpan({ text: String(count) });
        badge.createSpan({ cls: 'mr-hidden', text: ' photos' });
      }
      tile.addEventListener('click', (event) => openDay(date, Boolean(Keymap.isModEvent(event))));
    }
  }
}
