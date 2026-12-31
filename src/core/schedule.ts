export interface TimeSpan {
  /** Minutes after midnight. One that runs past midnight ends after 1440. */
  start: number;
  end: number;
}

export interface TimeBlock extends TimeSpan {
  text: string;
}

export interface TimelineItem {
  block: TimeBlock;
  /** Blocks that overlap are drawn on separate rows. */
  lane: number;
  /** Percent of the timeline's width. */
  left: number;
  width: number;
}

export interface Timeline {
  from: number;
  to: number;
  lanes: number;
  items: TimelineItem[];
  /** The hours worth labelling, in minutes. */
  ticks: number[];
}

export const DAY = 24 * 60;
const CLOCK = '(\\d{1,2})(?:[:.](\\d{2}))?\\s*([ap]m)?';
const BLOCK = new RegExp(
  `^\\s*[-*+] (?:\\[.\\] )?${CLOCK}\\s*(?:[-–—]|to)\\s*${CLOCK}(?=\\s|$)\\s*(.*)$`,
  'i',
);
const MIN_SPAN = 6 * 60;
const MAX_TICKS = 6;

/** The least a block takes of the timeline, in percent: about 5 pixels on the narrowest phone. */
const MIN_WIDTH = 2;

const pad2 = (value: number): string => String(value).padStart(2, '0');

function toMinutes(hour: string, minute = '0', half?: string): number | null {
  const hours = Number(hour);
  const minutes = Number(minute);
  if (minutes > 59) return null;
  if (half) {
    if (hours < 1 || hours > 12) return null;
    return ((hours % 12) + (half.toLowerCase() === 'pm' ? 12 : 0)) * 60 + minutes;
  }
  const total = hours * 60 + minutes;
  return total <= DAY ? total : null;
}

/** What a time can mean. Without its own am or pm it can be either, if the other time has one. */
function readTimes(hour: string, minute?: string, half?: string, other?: string): number[] {
  const either = !half && other && Number(hour) >= 1 && Number(hour) <= 12;
  return (either ? ['am', 'pm'] : [half]).flatMap((side) => toMinutes(hour, minute, side) ?? []);
}

/** A link's name, and words without the marks that make them bold, struck out or code. */
export const plainText = (text: string): string =>
  text
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|~~|==|`/g, '')
    .trim();

/** Reads `- 09:00–10:30 Graphs`. `9-10:30`, `9 to 10` and `1-2:30pm` work too. */
export function readBlock(line: string): TimeBlock | null {
  const match = BLOCK.exec(line);
  if (!match) return null;
  const [, hour, minute, half, endHour, endMinute, endHalf, text] = match as unknown as string[];
  const ends = readTimes(endHour!, endMinute, endHalf, half);
  // The shortest reading is the one that was meant: `11-1pm` starts in the morning, `11-1am` at night.
  const [block] = readTimes(hour!, minute, half, endHalf)
    .flatMap((start) => ends.map((end) => ({ start, end: end < start ? end + DAY : end })))
    .sort((a, b) => a.end - a.start - (b.end - b.start));
  // 24:00 can end a day, but not start anything in it.
  if (!block || block.start === block.end || block.start === DAY) return null;
  return { ...block, text: plainText(text!) };
}

/** Past midnight the clock starts again, but a day that is full ends at 24:00, not where it began. */
export const formatClock = (minutes: number): string =>
  `${pad2(minutes === DAY ? 24 : Math.floor(minutes / 60) % 24)}:${pad2(minutes % 60)}`;

/** Places a day's blocks side by side. `null` when there is nothing to draw. */
export function layOut(blocks: readonly TimeBlock[]): Timeline | null {
  if (blocks.length === 0) return null;
  const sorted = [...blocks].sort((a, b) => a.start - b.start || b.end - a.end);
  let from = Math.floor(sorted[0]!.start / 60) * 60;
  const latest = Math.max(...sorted.map(({ end }) => Math.min(end, DAY)));
  const to = Math.min(DAY, Math.max(from + MIN_SPAN, Math.ceil(latest / 60) * 60));
  from = Math.max(0, Math.min(from, to - MIN_SPAN));
  const percent = (minutes: number): number => (minutes / (to - from)) * 100;

  const laneEnds: number[] = [];
  const items = sorted.map((block): TimelineItem => {
    // A few minutes would be too thin to see, or would be drawn over the block after them.
    const width = Math.max(MIN_WIDTH, percent(Math.min(block.end, to) - block.start));
    const left = Math.min(percent(block.start - from), 100 - width);
    const free = laneEnds.findIndex((end) => end <= left + 1e-6);
    const lane = free < 0 ? laneEnds.length : free;
    laneEnds[lane] = left + width;
    return { block, lane, left, width };
  });

  const step = [1, 2, 3, 4].find((hours) => (to - from) / 60 / hours <= MAX_TICKS)! * 60;
  const ticks: number[] = [];
  for (let tick = Math.ceil(from / step) * step; tick < to; tick += step) ticks.push(tick);
  return { from, to, lanes: laneEnds.length, items, ticks };
}

/** Minutes with a block in them. Two at the same time are still one stretch of the day. */
export function plannedMinutes(blocks: readonly TimeSpan[]): number {
  let total = 0;
  let until = -Infinity;
  for (const { start, end } of [...blocks].sort((a, b) => a.start - b.start)) {
    total += Math.max(0, end - Math.max(start, until));
    until = Math.max(until, end);
  }
  return total;
}
