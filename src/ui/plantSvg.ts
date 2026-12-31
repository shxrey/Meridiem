import { PLANT_HEIGHT, PLANT_WIDTH, growPlant, plantPaths, plantSeed } from '../core/plant';
import type { FocusEntry } from '../core/focus';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svg<Tag extends keyof SVGElementTagNameMap>(
  parent: Element,
  tag: Tag,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[Tag] {
  const el = parent.doc.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  parent.append(el);
  return el;
}

/** Draws a plant in place of whatever is in a group. */
export function drawPlant(group: SVGElement, seed: number, growth: number, isWithered = false): void {
  group.replaceChildren();
  group.classList.toggle('is-withered', isWithered);
  for (const { kind, d } of plantPaths(growPlant(seed, growth, isWithered))) {
    svg(group, 'path', { class: `mr-plant-${kind}`, d });
  }
}

/** The plant a session has become. */
export function drawEntry(group: SVGElement, { at, minutes, planned, status }: FocusEntry): void {
  drawPlant(group, plantSeed(at, planned), minutes / planned, status === 'abandoned');
}

/** A plant on its own, as big as its box. */
export function createPlant(parent: HTMLElement, cls: string): SVGElement {
  return svg(parent, 'svg', {
    class: `mr-plant ${cls}`,
    viewBox: `0 0 ${PLANT_WIDTH} ${PLANT_HEIGHT}`,
    'aria-hidden': 'true',
  });
}
