import { describe, expect, it } from 'vitest';
import {
  budgetBurn,
  budgetMonths,
  eachDay,
  formatMoney,
  readCurrency,
  readExpense,
  sumExpenses,
} from '../src/core/expenses';
import { periodRange } from '../src/core/rollups';

describe('readExpense', () => {
  it.each([
    ['- 120 eggs + chai', 120],
    ['- ₹120 eggs', 120],
    ['- ₹ 1,840.50 shoes', 1840.5],
    ['- 1,20,000 laptop', 120000],
    ['- US$4.50 tea', 4.5],
    ['- 4,50 € Kaffee', 4.5],
    ['- 4,50€ Kaffee', 4.5],
    ['- INR 40 bus', 40],
    ['- Rs. 40 bus', 40],
    ['- Rs 40 bus', 40],
    ['- -50 refund', -50],
    ['- −₹50 refund', -50],
    ['* 40', 40],
    ['  - [x] 40 bus', 40],
    ['- 0 free lunch', 0],
    ['- 0.1 + 0.2', 0.1],
    ['- 120, eggs', 120],
    ['- 12,34,567 car', 1234567],
  ])('reads %s', (line, amount) => {
    expect(readExpense(line)).toBe(amount);
  });

  it.each([
    '- eggs 120',
    '- ',
    '- [ ] 500 shoes',
    '- 2x eggs',
    '- 10:30 bus',
    '- 5% tip',
    '- 9999999999 typo',
    '- 12,34,56 shoes',
    '- 1,,250 shoes',
    '- 1,2500 shoes',
    '- 1,250,, shoes',
    '120 eggs',
  ])('finds no amount in %s', (line) => {
    expect(readExpense(line)).toBeNull();
  });
});

describe('sumExpenses', () => {
  it('adds without floating point crumbs and points out lines it could not read', () => {
    expect(sumExpenses(['- 0.1 a', '- 0.2 b', '- eggs 120', '- ', '- [ ] 500 later'])).toEqual({
      spent: 0.3,
      skipped: 1,
    });
  });

  it('tells nothing written from nothing spent', () => {
    expect(sumExpenses(['- '])).toEqual({ spent: null, skipped: 0 });
    expect(sumExpenses(['- 0 stayed in'])).toEqual({ spent: 0, skipped: 0 });
  });
});

describe('formatMoney', () => {
  it('groups digits, and shows cents only when there are some', () => {
    expect(formatMoney(1840, '₹')).toBe('₹1,840');
    expect(formatMoney(4.5, '$')).toBe('$4.50');
    expect(formatMoney(-50, '€')).toBe('−€50');
    expect(formatMoney(40, 'CHF')).toBe('CHF\u00A040');
    expect(formatMoney(40, 'Rs.')).toBe('Rs.\u00A040');
  });
});

describe('readCurrency', () => {
  it('keeps a short symbol and falls back to a dollar', () => {
    expect([' ₹ ', 'rupees', '', '  ', 5, undefined].map(readCurrency)).toEqual([
      '₹',
      'rupee',
      '$',
      '$',
      '$',
      '$',
    ]);
  });
});

describe('budgetBurn', () => {
  const { dates } = periodRange('2026-12-15', 'month');

  it('says what is left and what each day left can cost', () => {
    expect(budgetBurn(1840, 3000, dates, '2026-12-19')).toEqual({
      percent: 61,
      left: 1160,
      pace: { percent: 61, daysLeft: 13, perDay: 89.23 },
    });
    expect(budgetBurn(2999.9, 3000, dates, '2026-12-31')).toEqual({
      percent: 99,
      left: 0.1,
      pace: { percent: 100, daysLeft: 1, perDay: 0.1 },
    });
  });

  it('never reads as all of it, or as inside it, when it is not', () => {
    const percent = (spent: number, budget: number): number =>
      budgetBurn(spent, budget, dates, '2026-12-19').percent;
    expect([percent(1005, 1000), percent(1000.01, 1000), percent(1000, 1000)]).toEqual([101, 101, 100]);
    expect(budgetBurn(1005, 1000, dates, '2026-12-19').left).toBe(-5);
    for (let spent = 1; spent < 100; spent += 1) {
      expect(percent(spent, 100)).toBe(spent);
      expect(percent(spent / 100, 1)).toBe(spent);
    }
  });

  it('has nothing to spend once it is over, and no pace in another month', () => {
    expect(budgetBurn(3240, 3000, dates, '2026-12-19')).toMatchObject({
      percent: 108,
      left: -240,
      pace: { perDay: 0 },
    });
    expect(budgetBurn(100, 3000, dates, '2027-01-02').pace).toBeNull();
  });
});

describe('budgetMonths', () => {
  it('counts only months with spending', () => {
    const days = [
      { date: '2026-01-05', spent: 60 },
      { date: '2026-01-20', spent: 40 },
      { date: '2026-02-01', spent: null },
      { date: '2026-03-01', spent: 100.5 },
    ];
    expect(budgetMonths(days, 100)).toEqual({ within: 1, total: 2 });
  });
});

describe('eachDay', () => {
  it('keeps the cents, so a small average is not shown as nothing', () => {
    expect(formatMoney(eachDay(0.98, 2), '$')).toBe('$0.49');
    expect(formatMoney(eachDay(100, 3), '$')).toBe('$33.33');
    expect(formatMoney(eachDay(100, 4), '$')).toBe('$25');
  });
});
