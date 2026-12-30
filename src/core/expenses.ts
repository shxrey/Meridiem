import { formatNumber, plainNumber } from './metrics';
import type { IsoDate } from '../types';

/** An amount first, with or without a currency: `120 eggs`, `₹1,840.50 shoes`, `-50 refund`. */
const ROW =
  /^\s*[-*+] (?:\[(.)\] )?([-−]?)\s*(?:\p{L}{0,3}\p{Sc}|[A-Z]{3}(?=[\s\d])|Rs\.?)?\s*(\d[\d,]*?(?:\.\d+)?),?\s?\p{Sc}?(?=\s|$)/u;
const BLANK_ROW = /^\s*[-*+](?: \[.\])?\s*$/;
const MAX_AMOUNT = 1e9;

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** The amount on a line, or `null` when it has none or its box isn't ticked yet. */
export function readExpense(line: string): number | null {
  const match = ROW.exec(line);
  if (!match) return null;
  const [, box, minus, digits] = match as unknown as string[];
  if (box !== undefined && !/x/i.test(box)) return null;
  // `4,50` is a decimal comma; `1,840` and `1,20,000` are groups of digits; `12,34,56` is a slip.
  const value = plainNumber(digits!.replace(/^(\d+),(\d{1,2})$/, '$1.$2'));
  if (value === null || value > MAX_AMOUNT) return null;
  const amount = round2(value);
  return minus ? -amount : amount;
}

/** An open box is something still to buy, not a line that went wrong. */
const OPEN_BOX = /^\s*[-*+] \[[^xX]\]/;

export interface DaySpending {
  /** `null` when nothing was written down, which isn't the same as spending nothing. */
  spent: number | null;
  /** Lines with text that no amount could be read from. */
  skipped: number;
}

export function sumExpenses(rows: readonly string[]): DaySpending {
  const amounts = rows.map(readExpense);
  const counted = amounts.filter((amount) => amount !== null);
  return {
    spent: counted.length > 0 ? sumMoney(counted) : null,
    skipped: rows.filter(
      (row, index) => amounts[index] === null && !BLANK_ROW.test(row) && !OPEN_BOX.test(row),
    ).length,
  };
}

export const sumMoney = (amounts: readonly number[]): number =>
  round2(amounts.reduce((sum, amount) => sum + amount, 0));

/** `₹1,840`, `$4.50` or `CHF 40`. */
export function formatMoney(amount: number, currency: string): string {
  const size = Math.abs(amount);
  const digits = Number.isInteger(size)
    ? formatNumber(size)
    : size.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const gap = /[\p{L}.]$/u.test(currency) ? '\u00A0' : '';
  return `${amount < 0 ? '−' : ''}${currency}${gap}${digits}`;
}

/** A currency symbol or code short enough to sit in front of every number. */
export const readCurrency = (raw: unknown): string =>
  typeof raw === 'string' && raw.trim() !== '' ? raw.trim().slice(0, 5) : '$';

/** What each of a number of days comes to. */
export const eachDay = (amount: number, days: number): number => round2(amount / days);

export interface BudgetBurn {
  /** Percent of the budget spent, rounded away from 100 so only all of it reads as all of it. */
  percent: number;
  /** What is left, or by how much it went over when negative. */
  left: number;
  /** Only while the month is running: how much of it is gone, and what each day left can cost. */
  pace: { percent: number; daysLeft: number; perDay: number } | null;
}

export function budgetBurn(
  spent: number,
  budget: number,
  month: readonly IsoDate[],
  today: IsoDate,
): BudgetBurn {
  const left = round2(budget - spent);
  const percent = Math.floor(round2((spent / budget) * 100));
  const day = month.indexOf(today) + 1;
  const daysLeft = month.length - day + 1;
  return {
    percent: left > 0 ? Math.min(99, percent) : left < 0 ? Math.max(101, percent) : 100,
    left,
    pace:
      day === 0
        ? null
        : {
            percent: Math.round((day / month.length) * 100),
            daysLeft,
            perDay: eachDay(Math.max(0, left), daysLeft),
          },
  };
}

/** How many of the months with spending stayed inside the budget. */
export function budgetMonths(
  days: readonly { date: IsoDate; spent: number | null }[],
  budget: number,
): { within: number; total: number } {
  const months = new Map<string, number[]>();
  for (const { date, spent } of days) {
    const month = date.slice(0, 7);
    if (spent !== null) months.set(month, [...(months.get(month) ?? []), spent]);
  }
  const totals = [...months.values()].map(sumMoney);
  return { within: totals.filter((total) => total <= budget).length, total: totals.length };
}
