import type { DailyFrontmatter, IsoDate } from '../types';
import type { Picture } from './pictures';

/** A day with photos: one tile on the wall. */
export interface PhotoDay<File> {
  date: IsoDate;
  alias: string;
  count: number;
  /** The first of its photos that is in the vault. */
  cover: File | null;
  /** Without a cover, whether that is because its photos are on the web. */
  web: boolean;
}

interface Day {
  date: IsoDate;
  data: Pick<DailyFrontmatter, 'alias'>;
  pictures: readonly Picture[];
}

/** The days that have photos, in the order they come in. */
export function photoDays<File>(
  days: readonly Day[],
  find: (picture: Picture, date: IsoDate) => File | null,
): PhotoDay<File>[] {
  return days.flatMap(({ date, data: { alias }, pictures }) => {
    if (pictures.length === 0) return [];
    let cover: File | null = null;
    for (const picture of pictures) cover ??= find(picture, date);
    return { date, alias, count: pictures.length, cover, web: pictures.some(({ web }) => web) };
  });
}

/** Splits days that are in order into the months they are in. */
export function byMonth<Item extends { date: IsoDate }>(days: readonly Item[]): Item[][] {
  const months: Item[][] = [];
  for (const day of days) {
    const month = months.at(-1);
    if (month?.[0]!.date.slice(0, 7) === day.date.slice(0, 7)) month.push(day);
    else months.push([day]);
  }
  return months;
}
