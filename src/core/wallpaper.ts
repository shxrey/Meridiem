import { dayNumber, weekdayName } from './dates';
import type { IsoDate, WallpaperMode } from '../types';

/** Preferred first, so an optimized copy wins over a heavier one with the same name. */
const EXTENSIONS = ['webp', 'avif', 'jpg', 'jpeg', 'png', 'gif'];

const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1).toLowerCase();
const extensionRank = (path: string): number =>
  EXTENSIONS.indexOf(path.slice(path.lastIndexOf('.') + 1).toLowerCase());

/**
 * Chooses the wallpaper for a day. `weekday` matches names that start with the day (`monday.webp`,
 * `Monday-hills.png`). `daily-rotate` steps through every image in name order, one per day.
 */
export function pickWallpaper(
  paths: readonly string[],
  date: IsoDate,
  mode: WallpaperMode,
): string | null {
  const images = paths
    .filter((path) => extensionRank(path) >= 0)
    .sort(
      (a, b) =>
        fileName(a).localeCompare(fileName(b), 'en', { numeric: true }) ||
        a.localeCompare(b, 'en'),
    );
  if (mode === 'weekday') {
    const day = weekdayName(date).toLowerCase();
    const matches = images.filter((path) => fileName(path).startsWith(day));
    return matches.sort((a, b) => extensionRank(a) - extensionRank(b))[0] ?? null;
  }
  return images[dayNumber(date) % images.length] ?? null;
}
