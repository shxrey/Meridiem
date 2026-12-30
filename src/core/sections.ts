import { formatMoney, sumExpenses } from './expenses';
import { findLevel2Heading, findShownHeading, insertSection } from './markdown';
import { readProse } from './prose';
import { readStudy, toHours } from './study';
import { checkinAsks, type LineRole } from './tasks';
import type { SectionId } from '../types';

export const SECTION_IDS: readonly SectionId[] = [
  'schedule',
  'study',
  'expenses',
  'journal',
  'pictures',
];

/** What a note is written with, besides the parts every note has. */
export interface NotePlan {
  sections: Record<SectionId, boolean>;
  morningPrompts: readonly string[];
  eveningPrompts: readonly string[];
}

const TITLES: Record<SectionId, string> = {
  schedule: 'Schedule',
  study: 'Study',
  expenses: 'Expenses',
  journal: 'Journal',
  pictures: 'Pictures',
};

/** The order sections go in. A new one is put in front of the next of these that a note has. */
const ORDER = [
  'big3',
  'schedule',
  'todo',
  'study',
  'scratchpad',
  'expenses',
  'journal',
  'checkin',
  'meals',
  'pictures',
];
export const sectionsAfter = (key: string): string[] => ORDER.slice(ORDER.indexOf(key) + 1);

const MAX_PROMPTS = 8;

/**
 * Prompts from settings: one line each, without the Markdown they are written with. An empty list
 * was emptied by someone, but one with nothing readable in it is damaged.
 */
export function readPrompts(raw: unknown, fallback: readonly string[] = []): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const prompts = new Map<string, string>();
  for (const item of raw) {
    const text = typeof item === 'string' ? item.replace(/[\s*:]+/g, ' ').trim() : '';
    if (text && !prompts.has(text.toLowerCase())) prompts.set(text.toLowerCase(), text);
  }
  if (prompts.size === 0 && raw.length > 0) return [...fallback];
  return [...prompts.values()].slice(0, MAX_PROMPTS);
}

export function readSections(raw: unknown): Record<SectionId, boolean> {
  const saved = (raw ?? {}) as Partial<Record<SectionId, unknown>>;
  const on = (id: SectionId): boolean => saved[id] === true;
  return {
    schedule: on('schedule'),
    study: on('study'),
    expenses: on('expenses'),
    journal: on('journal'),
    pictures: on('pictures'),
  };
}

function journalLines(plan: NotePlan, text: string): string[] {
  const parts = [
    ['Morning', plan.morningPrompts],
    ['Evening', plan.eveningPrompts],
  ] as const;
  const lines = parts.flatMap(([name, prompts]) => {
    // The check-in may ask for the win and tomorrow already.
    const missing = prompts.filter((prompt) => !checkinAsks(text, prompt));
    return missing.length === 0
      ? []
      : [`### ${name}`, ...missing.map((prompt) => `- **${prompt}:** `), ''];
  });
  return lines.length > 0 ? lines.slice(0, -1) : ['- '];
}

/** Writes the sections that are turned on and that the note doesn't have yet. */
export function addSections(text: string, plan: NotePlan): { text: string; added: string[] } {
  const added: string[] = [];
  let next = text;
  for (const id of SECTION_IDS) {
    if (!plan.sections[id]) continue;
    const lines = next.split(/\r?\n/);
    // Only photos are left out when they are in a comment, so a heading for them doesn't count there.
    const heading =
      id === 'pictures' ? findShownHeading(readProse(lines), id) : findLevel2Heading(lines, id);
    if (heading >= 0) continue;
    const body = id === 'journal' ? journalLines(plan, next) : id === 'pictures' ? [] : ['- '];
    next = insertSection(next, [`## ${TITLES[id]}`, ...body], sectionsAfter(id));
    added.push(TITLES[id]);
  }
  return { text: next, added };
}

/** What a section's lines come to, such as `₹340`, or `''` when there is nothing to add up. */
export function sectionTotal(role: LineRole, rows: readonly string[], currency: string): string {
  if (role === 'study-row') {
    const minutes = rows.reduce((sum, row) => sum + (readStudy(row, role)?.minutes ?? 0), 0);
    return minutes > 0 ? `${toHours(minutes)} h` : '';
  }
  if (role !== 'expenses-row') return '';
  const { spent, skipped } = sumExpenses(rows);
  const parts = spent === null ? [] : [formatMoney(spent, currency)];
  if (skipped > 0) parts.push(`${skipped} ${skipped === 1 ? 'line doesn’t' : 'lines don’t'} start with an amount`);
  return parts.join(' · ');
}
