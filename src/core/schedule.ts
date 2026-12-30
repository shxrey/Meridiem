export interface TimeBlock {
  /** Minutes after midnight. A block that runs past midnight ends after 1440. */
  start: number;
  end: number;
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

const DAY = 24 * 60;
const CLOCK = '(\\d{1,2})(?:[:.](\\d{2}))?\\s*([ap]m)?';
const BLOCK = new RegExp(
  `^\\s*[-*+] (?:\\[.\\] )?${CLOCK}\\s*(?:[-–—]|to)\\s*${CLOCK}(?=\\s|$)\\s*(.*)$`,
  'i',
);
const MIN_SPAN = 6 * 60;
const MAX_TICKS = 6;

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

/** A link's name, and words without the marks that make them bold, struck out or code. */
const plainText = (text: string): string =>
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
  let end = toMinutes(endHour!, endMinute, endHalf);
  let start = toMinutes(hour!, minute, half ?? endHalf);
  // `11-1pm` starts in the morning.
  if (!half && start !== null && end !== null && start > end) start = toMinutes(hour!, minute);
  if (start === null || end === null || start === end) return null;
  if (end < start) end += DAY;
  return { start, end, text: plainText(text!) };
}

export const formatClock = (minutes: number): string =>
  `${pad2(Math.floor(minutes / 60) % 24)}:${pad2(minutes % 60)}`;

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
    const free = laneEnds.findIndex((end) => end <= block.start);
    const lane = free < 0 ? laneEnds.length : free;
    laneEnds[lane] = block.end;
    const left = percent(block.start - from);
    return { block, lane, left, width: percent(Math.min(block.end, to) - block.start) };
  });

  const step = [1, 2, 3, 4].find((hours) => (to - from) / 60 / hours <= MAX_TICKS)! * 60;
  const ticks: number[] = [];
  for (let tick = Math.ceil(from / step) * step; tick < to; tick += step) ticks.push(tick);
  return { from, to, lanes: laneEnds.length, items, ticks };
}
