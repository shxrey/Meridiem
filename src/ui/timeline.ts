import { formatClock, layOut, type TimeBlock } from '../core/schedule';

const percent = (value: number): string => `${Math.round(value * 100) / 100}%`;

/** The day's blocks as one bar. Screen readers get the list below it, which says the same. */
export function createTimeline(blocks: readonly TimeBlock[]): HTMLElement | null {
  const day = layOut(blocks);
  if (!day) return null;
  const el = createDiv({ cls: 'mr-timeline', attr: { 'aria-hidden': 'true' } });
  const place = (item: HTMLElement, left: number): HTMLElement => {
    item.setCssProps({ '--mr-left': percent(left) });
    return item;
  };
  const track = el.createDiv({ cls: 'mr-timeline-track' });
  track.setCssProps({ '--mr-lanes': String(day.lanes) });
  const axis = el.createDiv({ cls: 'mr-timeline-axis' });
  for (const tick of day.ticks) {
    const left = ((tick - day.from) / (day.to - day.from)) * 100;
    place(track.createDiv({ cls: 'mr-timeline-line' }), left);
    place(axis.createSpan({ text: formatClock(tick) }), left);
  }
  for (const { block, lane, left, width } of day.items) {
    const item = place(track.createDiv({ cls: 'mr-timeline-block' }), left);
    item.setCssProps({ '--mr-width': percent(width), '--mr-lane': String(lane) });
    item.createSpan({ text: block.text || formatClock(block.start) });
  }
  return el;
}
