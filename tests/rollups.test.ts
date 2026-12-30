import { describe, expect, it } from 'vitest';
import {
  computeRollup,
  type DayRecord,
  hasEntry,
  heatmapLevel,
  linearWeightTrend,
  monthGrid,
  periodRange,
  periodSlug,
  planText,
  renderReviewMarkdown,
  shiftPeriod,
  shownRecord,
  updateReview,
} from '../src/core/rollups';
import type { DailyFrontmatter } from '../src/types';

function makeData(overrides: Partial<DailyFrontmatter> = {}): DailyFrontmatter {
  return {
    date: '2027-01-04',
    alias: '',
    weight: null,
    steps: null,
    habit: null,
    habits: {},
    mood: null,
    caloriesIn: null,
    caloriesTarget: null,
    proteinG: null,
    carbsG: null,
    fatG: null,
    waterL: null,
    sleepHours: null,
    deepWorkHours: null,
    workoutDone: null,
    dayRating: null,
    ...overrides,
  };
}

function makeRecord(
  date: string,
  overrides: Partial<DailyFrontmatter> = {},
  extra: Partial<Omit<DayRecord, 'date' | 'data'>> = {},
): DayRecord {
  return {
    date,
    data: makeData({ date, ...overrides }),
    win: '',
    tomorrow: '',
    big3Done: 0,
    big3Total: 0,
    schedule: [],
    spent: null,
    study: [],
    journal: [],
    pictures: [],
    ...extra,
  };
}

const ON = { schedule: true, study: true, expenses: true, journal: true, pictures: true };
const OFF = { schedule: false, study: false, expenses: false, journal: false, pictures: false };

const look = (habitLabel: string, monthlyBudget: number | null = null, sections = ON) => ({
  habitLabel,
  currency: '₹',
  monthlyBudget,
  sections,
});

describe('periodRange', () => {
  it('computes ISO week range and formats same-month, cross-month, and cross-year labels', () => {
    const sameMonth = periodRange('2027-01-06', 'week');
    expect(sameMonth.start).toBe('2027-01-04');
    expect(sameMonth.end).toBe('2027-01-10');
    expect(sameMonth.dates).toHaveLength(7);
    expect(sameMonth.label).toBe('Week 01 · Jan 4–10, 2027');

    const crossMonth = periodRange('2027-01-29', 'week');
    expect(crossMonth.start).toBe('2027-01-25');
    expect(crossMonth.end).toBe('2027-01-31');
    expect(crossMonth.label).toBe('Week 04 · Jan 25–31, 2027');

    const spanMonth = periodRange('2027-02-03', 'week');
    expect(spanMonth.start).toBe('2027-02-01');
    expect(spanMonth.end).toBe('2027-02-07');

    const realCrossMonth = periodRange('2026-01-29', 'week');
    expect(realCrossMonth.start).toBe('2026-01-26');
    expect(realCrossMonth.end).toBe('2026-02-01');
    expect(realCrossMonth.label).toBe('Week 05 · Jan 26–Feb 1, 2026');

    const crossYear = periodRange('2026-12-30', 'week');
    expect(crossYear.start).toBe('2026-12-28');
    expect(crossYear.end).toBe('2027-01-03');
    expect(crossYear.label).toBe('Week 53 · Dec 28, 2026–Jan 3, 2027');
  });

  it('computes month and year ranges including leap years', () => {
    const feb2024 = periodRange('2024-02-15', 'month');
    expect(feb2024.start).toBe('2024-02-01');
    expect(feb2024.end).toBe('2024-02-29');
    expect(feb2024.dates).toHaveLength(29);
    expect(feb2024.label).toBe('February 2024');

    const leapYear = periodRange('2024-06-10', 'year');
    expect(leapYear.start).toBe('2024-01-01');
    expect(leapYear.end).toBe('2024-12-31');
    expect(leapYear.dates).toHaveLength(366);
    expect(leapYear.label).toBe('2024');
  });
});

describe('shiftPeriod', () => {
  it('shifts weeks, months with day clamping, and years with Feb 29 clamping', () => {
    expect(shiftPeriod('2027-01-04', 'week', 1)).toBe('2027-01-11');
    expect(shiftPeriod('2027-01-04', 'week', -2)).toBe('2026-12-21');

    expect(shiftPeriod('2027-01-31', 'month', 1)).toBe('2027-02-28');
    expect(shiftPeriod('2024-01-31', 'month', 1)).toBe('2024-02-29');
    expect(shiftPeriod('2027-01-15', 'month', -1)).toBe('2026-12-15');
    expect(shiftPeriod('2027-01-15', 'month', -13)).toBe('2025-12-15');

    expect(shiftPeriod('2024-02-29', 'year', 1)).toBe('2025-02-28');
    expect(shiftPeriod('2024-02-29', 'year', 4)).toBe('2028-02-29');
  });
});

describe('linearWeightTrend', () => {
  it('returns null when fewer than 2 distinct dates are provided', () => {
    expect(linearWeightTrend([], 70)).toBeNull();
    expect(linearWeightTrend([{ date: '2027-01-01', weight: 76 }], 70)).toBeNull();
    expect(
      linearWeightTrend(
        [
          { date: '2027-01-01', weight: 76 },
          { date: '2027-01-01', weight: 75.5 },
        ],
        70,
      ),
    ).toBeNull();
  });

  it('computes OLS slope, intercept, and projects goal date when heading toward goal', () => {
    const trend = linearWeightTrend(
      [
        { date: '2027-01-08', weight: 75.3 },
        { date: '2027-01-01', weight: 76.0 },
      ],
      70,
    );
    expect(trend).not.toBeNull();
    expect(trend!.slopePerDay).toBeCloseTo(-0.1, 6);
    expect(trend!.slopePerWeek).toBeCloseTo(-0.7, 6);
    expect(trend!.intercept).toBeCloseTo(76.0, 6);
    expect(trend!.projectedGoalDate).toBe('2027-03-02');
  });

  it('suppresses projection when goal is null, flat, wrong direction, or out of 1..1825 day range', () => {
    const down = [
      { date: '2027-01-01', weight: 76 },
      { date: '2027-01-08', weight: 75.3 },
    ];
    expect(linearWeightTrend(down, null)?.projectedGoalDate).toBeNull();
    expect(linearWeightTrend(down, 80)?.projectedGoalDate).toBeNull();
    expect(linearWeightTrend(down, 75.29)?.projectedGoalDate).toBeNull();

    const flat = [
      { date: '2027-01-01', weight: 76 },
      { date: '2027-01-10', weight: 76 },
    ];
    expect(linearWeightTrend(flat, 70)?.projectedGoalDate).toBeNull();

    const slow = [
      { date: '2027-01-01', weight: 76 },
      { date: '2027-01-11', weight: 75.9 },
    ];
    expect(linearWeightTrend(slow, 50)?.projectedGoalDate).toBeNull();

    const gain = [
      { date: '2027-01-01', weight: 70 },
      { date: '2027-01-08', weight: 70.7 },
    ];
    expect(linearWeightTrend(gain, 75)?.projectedGoalDate).toBe('2027-02-20');
  });
});

describe('canExport', () => {
  it('goes by everything a day has, also in sections that are turned off', () => {
    const goals = { weightGoal: null, stepGoal: null };
    const picture = { target: 'a.png', caption: '', web: false };
    const month = (record: DayRecord | null) =>
      computeRollup('2027-01-04', 'month', (date) => (date === '2027-01-04' ? record : null), { ...goals, sections: OFF });
    const photosOnly = month(makeRecord('2027-01-04', {}, { pictures: [picture] }));
    expect([photosOnly.loggedDays, photosOnly.canExport]).toEqual([0, true]);
    expect(month(makeRecord('2027-01-04', {}, { spent: 5 })).canExport).toBe(true);
    expect(month(makeRecord('2027-01-04')).canExport).toBe(false);
    expect(month(null).canExport).toBe(false);
  });
});

describe('hasEntry', () => {
  it('does not count an untouched note, even with a default calorie target', () => {
    expect(hasEntry(makeRecord('2027-01-04'))).toBe(false);
    expect(hasEntry(makeRecord('2027-01-04', { caloriesTarget: 2200 }))).toBe(false);
    expect(hasEntry(makeRecord('2027-01-04', { habit: false }))).toBe(true);
    expect(hasEntry(makeRecord('2027-01-04', { steps: 0 }))).toBe(true);
    expect(hasEntry(makeRecord('2027-01-04', { alias: 'Named' }))).toBe(true);
    expect(hasEntry(makeRecord('2027-01-04', {}, { tomorrow: 'Rest' }))).toBe(true);
    expect(hasEntry(makeRecord('2027-01-04', {}, { big3Total: 1 }))).toBe(true);
    expect(hasEntry(makeRecord('2027-01-04', { mood: 'steady' }))).toBe(true);
    expect(hasEntry(makeRecord('2027-01-04', { habits: { read: true } }))).toBe(true);
    expect(hasEntry(makeRecord('2027-01-04', { habits: {} }))).toBe(false);
  });

  it('keeps untouched notes out of a summary', () => {
    const summary = computeRollup(
      '2027-01-04',
      'week',
      (date) => makeRecord(date, date === '2027-01-05' ? { steps: 10 } : { caloriesTarget: 2200 }),
      { weightGoal: null, stepGoal: null, sections: ON },
    );
    expect(summary.loggedDays).toBe(1);
    expect(summary.days.map((day) => day.date)).toEqual(['2027-01-05']);
  });
});

describe('computeRollup', () => {
  it('returns honest nulls for an entirely unlogged period', () => {
    const summary = computeRollup('2027-01-06', 'week', () => null, {
      weightGoal: 70,
      stepGoal: 15_000,
      sections: ON,
    });
    expect(summary).toMatchObject({
      period: 'week',
      start: '2027-01-04',
      end: '2027-01-10',
      totalDays: 7,
      loggedDays: 0,
      avgWeight: null,
      startWeight: null,
      endWeight: null,
      weightDelta: null,
      weightTrend: null,
      totalSteps: 0,
      avgSteps: null,
      stepGoalDays: 0,
      habitCleanDays: 0,
      habitResetDays: 0,
      habitLoggedDays: 0,
      habitRate: null,
      longestStreak: 0,
      avgCaloriesIn: null,
      avgCaloriesGap: null,
      totalCaloriesGap: null,
      avgProteinG: null,
      totalDeepWork: 0,
      avgDeepWork: null,
      workoutDays: 0,
      avgRating: null,
      avgWaterL: null,
      avgSleepH: null,
      big3Done: 0,
      big3Total: 0,
      days: [],
    });
  });

  it('aggregates all metrics accurately and handles gaps, streaks, and partial calories', () => {
    const records = new Map<string, DayRecord>([
      [
        '2027-01-04',
        makeRecord(
          '2027-01-04',
          {
            weight: 76.0,
            steps: 15_000,
            habit: true,
            caloriesIn: 2000,
            caloriesTarget: 2200,
            proteinG: 160,
      carbsG: 210,
      fatG: 70,
            deepWorkHours: 3.5,
            workoutDone: true,
            dayRating: 8,
            waterL: 4.5,
            sleepHours: 7.5,
          },
          { win: 'Hit PR', tomorrow: 'Read OS', big3Done: 2, big3Total: 3 },
        ),
      ],
      [
        '2027-01-05',
        makeRecord(
          '2027-01-05',
          {
            weight: 75.8,
            steps: 12_000,
            habit: true,
            caloriesIn: 2400,
            caloriesTarget: null,
            proteinG: 150,
            deepWorkHours: 2.25,
            workoutDone: false,
            dayRating: 7,
            waterL: 5.0,
            sleepHours: 8.0,
          },
          { win: '', tomorrow: '', big3Done: 3, big3Total: 3 },
        ),
      ],
      [
        '2027-01-06',
        makeRecord('2027-01-06', {
          habit: false,
          caloriesIn: 1800,
          caloriesTarget: 2200,
        }),
      ],
      [
        '2027-01-08',
        makeRecord('2027-01-08', {
          weight: 75.2,
          steps: 16_000,
          habit: true,
          deepWorkHours: 4.0,
          workoutDone: true,
          dayRating: 9,
        }),
      ],
      [
        '2027-01-09',
        makeRecord('2027-01-09', {
          habit: null,
        }),
      ],
    ]);

    const summary = computeRollup('2027-01-06', 'week', (date) => records.get(date) ?? null, {
      weightGoal: 70,
      stepGoal: 15_000,
      sections: ON,
    });

    expect(summary.loggedDays).toBe(4); // The 9th has a note, but nothing in it.
    expect(summary.days.map((d) => d.date)).toEqual([
      '2027-01-04',
      '2027-01-05',
      '2027-01-06',
      '2027-01-08',
    ]);
    expect(summary.startWeight).toBe(76.0);
    expect(summary.endWeight).toBe(75.2);
    expect(summary.weightDelta).toBe(-0.8);
    expect(summary.avgWeight).toBe(75.67);
    expect(summary.weightTrend).not.toBeNull();
    expect(summary.totalSteps).toBe(43_000);
    expect(summary.avgSteps).toBe(14_333);
    expect(summary.stepGoalDays).toBe(2);
    expect(summary.habitCleanDays).toBe(3);
    expect(summary.habitResetDays).toBe(1);
    expect(summary.habitLoggedDays).toBe(4);
    expect(summary.habitRate).toBe(75);
    expect(summary.longestStreak).toBe(2);
    expect(summary.avgCaloriesIn).toBe(2067);
    expect(summary.totalCaloriesGap).toBe(-600);
    expect(summary.avgCaloriesGap).toBe(-300);
    expect(summary.avgProteinG).toBe(155);
    expect(summary.totalDeepWork).toBe(9.75);
    expect(summary.avgDeepWork).toBe(3.25);
    expect(summary.workoutDays).toBe(2);
    expect(summary.avgRating).toBe(8);
    expect(summary.avgWaterL).toBe(4.75);
    expect(summary.avgSleepH).toBe(7.75);
    expect(summary.big3Done).toBe(5);
    expect(summary.big3Total).toBe(6);
  });

  it('tracks longestStreak when a later streak beats an earlier one and skips step goals when unset', () => {
    const records = new Map<string, DayRecord>([
      ['2027-01-04', makeRecord('2027-01-04', { habit: true, steps: 20_000 })],
      ['2027-01-06', makeRecord('2027-01-06', { habit: true })],
      ['2027-01-07', makeRecord('2027-01-07', { habit: true })],
      ['2027-01-08', makeRecord('2027-01-08', { habit: true })],
    ]);
    const summary = computeRollup('2027-01-04', 'week', (d) => records.get(d) ?? null, {
      weightGoal: null,
      stepGoal: null,
      sections: ON,
    });
    expect(summary.longestStreak).toBe(3);
    expect(summary.stepGoalDays).toBe(0);
  });
});

describe('heatmapLevel', () => {
  const s = { stepGoal: 10_000 };

  it('returns 0 for null records', () => {
    expect(heatmapLevel(null, 'rating', s)).toBe(0);
  });

  it('scales rating levels', () => {
    expect(heatmapLevel(makeRecord('2027-01-04', { dayRating: null }), 'rating', s)).toBe(0);
    expect(heatmapLevel(makeRecord('2027-01-04', { dayRating: 3 }), 'rating', s)).toBe(1);
    expect(heatmapLevel(makeRecord('2027-01-04', { dayRating: 6 }), 'rating', s)).toBe(2);
    expect(heatmapLevel(makeRecord('2027-01-04', { dayRating: 8 }), 'rating', s)).toBe(3);
    expect(heatmapLevel(makeRecord('2027-01-04', { dayRating: 10 }), 'rating', s)).toBe(4);
  });

  it('scales steps levels and defaults null/non-positive goal to 10000', () => {
    expect(heatmapLevel(makeRecord('2027-01-04', { steps: null }), 'steps', s)).toBe(0);
    expect(heatmapLevel(makeRecord('2027-01-04', { steps: 4999 }), 'steps', { stepGoal: null })).toBe(1);
    expect(heatmapLevel(makeRecord('2027-01-04', { steps: 5000 }), 'steps', { stepGoal: 0 })).toBe(2);
    expect(heatmapLevel(makeRecord('2027-01-04', { steps: 8000 }), 'steps', s)).toBe(3);
    expect(heatmapLevel(makeRecord('2027-01-04', { steps: 10_000 }), 'steps', s)).toBe(4);
  });

  it('maps habit and workout booleans to 4, -1, and 0', () => {
    expect(heatmapLevel(makeRecord('2027-01-04', { habit: true }), 'habit', s)).toBe(4);
    expect(heatmapLevel(makeRecord('2027-01-04', { habit: false }), 'habit', s)).toBe(-1);
    expect(heatmapLevel(makeRecord('2027-01-04', { habit: null }), 'habit', s)).toBe(0);

    expect(heatmapLevel(makeRecord('2027-01-04', { habits: { read: true } }), 'habit:read', s)).toBe(4);
    expect(heatmapLevel(makeRecord('2027-01-04', { habits: { read: false } }), 'habit:read', s)).toBe(-1);
    expect(heatmapLevel(makeRecord('2027-01-04', { habits: {} }), 'habit:read', s)).toBe(0);

    expect(heatmapLevel(makeRecord('2027-01-04', { workoutDone: true }), 'workout', s)).toBe(4);
    expect(heatmapLevel(makeRecord('2027-01-04', { workoutDone: false }), 'workout', s)).toBe(-1);
    expect(heatmapLevel(makeRecord('2027-01-04', { workoutDone: null }), 'workout', s)).toBe(0);
  });

  it('scales deepWork levels', () => {
    expect(heatmapLevel(makeRecord('2027-01-04', { deepWorkHours: null }), 'deepWork', s)).toBe(0);
    expect(heatmapLevel(makeRecord('2027-01-04', { deepWorkHours: 0 }), 'deepWork', s)).toBe(0);
    expect(heatmapLevel(makeRecord('2027-01-04', { deepWorkHours: 1.5 }), 'deepWork', s)).toBe(1);
    expect(heatmapLevel(makeRecord('2027-01-04', { deepWorkHours: 3 }), 'deepWork', s)).toBe(2);
    expect(heatmapLevel(makeRecord('2027-01-04', { deepWorkHours: 5.9 }), 'deepWork', s)).toBe(3);
    expect(heatmapLevel(makeRecord('2027-01-04', { deepWorkHours: 6 }), 'deepWork', s)).toBe(4);
  });

  it('scales calories adherence levels', () => {
    expect(
      heatmapLevel(makeRecord('2027-01-04', { caloriesIn: 2000, caloriesTarget: null }), 'calories', s),
    ).toBe(0);
    expect(
      heatmapLevel(makeRecord('2027-01-04', { caloriesIn: null, caloriesTarget: 2000 }), 'calories', s),
    ).toBe(0);
    expect(
      heatmapLevel(makeRecord('2027-01-04', { caloriesIn: 2050, caloriesTarget: 2000 }), 'calories', s),
    ).toBe(4);
    expect(
      heatmapLevel(makeRecord('2027-01-04', { caloriesIn: 2250, caloriesTarget: 2000 }), 'calories', s),
    ).toBe(3);
    expect(
      heatmapLevel(makeRecord('2027-01-04', { caloriesIn: 2500, caloriesTarget: 2000 }), 'calories', s),
    ).toBe(2);
    expect(
      heatmapLevel(makeRecord('2027-01-04', { caloriesIn: 2501, caloriesTarget: 2000 }), 'calories', s),
    ).toBe(1);
  });
});

describe('monthGrid', () => {
  it('builds Monday-first 7-column rows padded with nulls', () => {
    // February 2027 starts on Monday and has 28 days (exact 4x7 grid).
    const feb = monthGrid(2027, 2);
    expect(feb).toHaveLength(4);
    expect(feb[0]?.[0]).toBe('2027-02-01');
    expect(feb[3]?.[6]).toBe('2027-02-28');

    // January 2027 starts on Friday (4 leading nulls) and ends on Sunday (0 trailing nulls).
    const jan = monthGrid(2027, 1);
    expect(jan).toHaveLength(5);
    expect(jan[0]).toEqual([null, null, null, null, '2027-01-01', '2027-01-02', '2027-01-03']);

    // March 2027 starts on Monday and has 31 days (4 trailing nulls).
    const mar = monthGrid(2027, 3);
    expect(mar).toHaveLength(5);
    expect(mar[4]).toEqual(['2027-03-29', '2027-03-30', '2027-03-31', null, null, null, null]);
  });
});

describe('renderReviewMarkdown', () => {
  it('renders pure Markdown for populated summaries with and without projected goal date', () => {
    const records = new Map<string, DayRecord>([
      [
        '2027-01-04',
        makeRecord(
          '2027-01-04',
          {
            weight: 76,
            steps: 15_000,
            habit: true,
            caloriesIn: 2250,
            caloriesTarget: 2200,
            proteinG: 165,
            deepWorkHours: 4,
            workoutDone: true,
            dayRating: 8,
            waterL: 5,
            sleepHours: 7.5,
          },
          { win: 'Shipped core', tomorrow: 'Write UI', big3Done: 3, big3Total: 3 },
        ),
      ],
      [
        '2027-01-05',
        makeRecord('2027-01-05', {
          weight: 75.8,
          habit: true,
        }),
      ],
    ]);

    const withGoal = computeRollup('2027-01-04', 'week', (d) => records.get(d) ?? null, {
      weightGoal: 70,
      stepGoal: 15_000,
      sections: ON,
    });
    const md = renderReviewMarkdown(withGoal, look('Clean streak'));
    expect(md).toContain('type: meridiem-review');
    expect(md).toContain('period: week');
    expect(md).toContain('start: 2027-01-04');
    expect(md).toContain('end: 2027-01-10');
    expect(md).toContain('| Clean streak | 2/2 (100% · best streak 2) |');
    expect(md).toContain('goal projected');
    expect(md).toContain('avg +50 · total +50');
    expect(md).toContain('- **2027-01-04:** Shipped core');
    expect(md).toContain('- **2027-01-04:** Write UI');

    const noGoal = computeRollup('2027-01-04', 'week', (d) => records.get(d) ?? null, {
      weightGoal: null,
      stepGoal: 15_000,
      sections: ON,
    });
    const mdNoGoal = renderReviewMarkdown(noGoal, look('Clean streak'));
    expect(mdNoGoal).not.toContain('goal projected');
    expect(mdNoGoal).toContain('-1.4/wk');
  });

  it('renders honest dashes and empty placeholders when nothing is logged', () => {
    const empty = computeRollup('2027-01-04', 'week', () => null, {
      weightGoal: 70,
      stepGoal: 15_000,
      sections: ON,
    });
    const md = renderReviewMarkdown(empty, look('Focus'));
    expect(md).toContain('| Weight range | — |');
    expect(md).toContain('| Weight trend | — |');
    expect(md).toContain('| Focus | — |');
    expect(md).toContain('_No wins logged._');
    expect(md).toContain('_No notes logged._');
  });

  it('renders positive weight trend sign correctly', () => {
    const records = new Map<string, DayRecord>([
      ['2027-01-04', makeRecord('2027-01-04', { weight: 70 })],
      ['2027-01-05', makeRecord('2027-01-05', { weight: 70.2 })],
    ]);
    const gain = computeRollup('2027-01-04', 'week', (d) => records.get(d) ?? null, {
      weightGoal: null,
      stepGoal: null,
      sections: ON,
    });
    const md = renderReviewMarkdown(gain, look('Habit'));
    expect(md).toContain('70 → 70.2 (+0.2)');
    expect(md).toContain('+1.4/wk');
  });
});

describe('spending, study and journal', () => {
  const goals = { weightGoal: null, stepGoal: null, sections: ON };
  const days = new Map<string, DayRecord>([
    [
      '2027-01-04',
      makeRecord('2027-01-04', {}, {
        spent: 160.1,
        study: [{ subject: 'os', minutes: 90 }],
        schedule: [
          { start: 540, end: 630, text: 'Paging' },
          { start: 600, end: 660, text: 'Call' },
        ],
      }),
    ],
    [
      '2027-01-05',
      makeRecord('2027-01-05', {}, {
        spent: 0.2,
        study: [
          { subject: 'dsa', minutes: 100 },
          { subject: 'os', minutes: 30 },
        ],
        journal: [
          { prompt: 'Intention', text: 'Calm' },
          { prompt: 'Lesson', text: 'Rest' },
        ],
      }),
    ],
  ]);
  const rollup = (period: 'week' | 'month') =>
    computeRollup('2027-01-05', period, (date) => days.get(date) ?? null, goals);

  it('counts as an entry on its own', () => {
    expect(hasEntry(makeRecord('2027-01-04'))).toBe(false);
    expect(hasEntry(makeRecord('2027-01-04', {}, { spent: 0 }))).toBe(true);
    const schedule = [{ start: 540, end: 600, text: 'Lab' }];
    expect(hasEntry(makeRecord('2027-01-04', {}, { schedule }))).toBe(true);
    expect(hasEntry(makeRecord('2027-01-04', {}, { study: [{ subject: 'os', minutes: 5 }] }))).toBe(true);
    expect(hasEntry(makeRecord('2027-01-04', {}, { journal: [{ prompt: 'A', text: 'b' }] }))).toBe(true);
    const pictures = [{ target: 'a.png', caption: '', web: false }];
    expect(hasEntry(makeRecord('2027-01-04', {}, { pictures }))).toBe(true);
    expect(shownRecord(makeRecord('2027-01-04', {}, { pictures }), { ...ON, pictures: false }).pictures).toEqual([]);
  });

  it('adds up over the period', () => {
    expect(rollup('week')).toMatchObject({
      spent: 160.3,
      spendingDays: 2,
      planned: { blocks: 2, minutes: 120 },
      study: [
        { subject: 'os', minutes: 120 },
        { subject: 'dsa', minutes: 100 },
      ],
    });
    expect(computeRollup('2027-01-05', 'week', () => null, goals)).toMatchObject({
      spent: null,
      spendingDays: 0,
      planned: { blocks: 0, minutes: 0 },
      study: [],
    });
  });

  it('counts a planned hour once when a block runs into the next day', () => {
    const plan = (start: number, end: number) => ({ schedule: [{ start, end, text: 'Lab' }] });
    const night = new Map([
      ['2027-01-04', makeRecord('2027-01-04', {}, plan(1380, 1560))],
      ['2027-01-05', makeRecord('2027-01-05', {}, plan(0, 120))],
      ['2027-01-06', makeRecord('2027-01-06', {}, plan(0, 1440))],
    ]);
    const week = computeRollup('2027-01-04', 'week', (date) => night.get(date) ?? null, goals);
    expect(week.planned).toEqual({ blocks: 3, minutes: 180 + 1440 });
  });

  it('goes into a saved review, with the budget only for a month', () => {
    const week = renderReviewMarkdown(rollup('week'), look('Habit', 3000));
    expect(week).toContain(
      '| Schedule | 2 blocks, 2 h |\n| Spending | ₹160.30 (2 days) |\n| Study | 3.67h total (os 2h, dsa 1.67h) |\n\n## Wins',
    );
    expect(week).toContain('\n## Journal\n- **2027-01-05:** **Intention:** Calm · **Lesson:** Rest\n');
    expect(renderReviewMarkdown(rollup('month'), look('Habit', 3000))).toContain(
      '| Spending | ₹160.30 / ₹3,000 (2 days) |',
    );
    expect(renderReviewMarkdown(rollup('month'), look('Habit'))).toContain('| ₹160.30 (2 days) |');
  });

  it('says one day for one day', () => {
    const one = computeRollup('2027-01-04', 'week', (date) => (date === '2027-01-04' ? days.get(date)! : null), goals);
    expect(renderReviewMarkdown(one, look('Habit'))).toContain('| ₹160.10 (1 day) |');
  });

  it('is left out while it is turned off, and says so when there is nothing yet', () => {
    const none = computeRollup('2027-01-04', 'week', () => null, goals);
    const off = /Schedule|Spending|Study|Journal/;
    expect(renderReviewMarkdown(none, look('Habit', 3000, OFF))).not.toMatch(off);
    const on = renderReviewMarkdown(none, look('Habit', 3000));
    expect(on).toContain('| Schedule | — |\n| Spending | — |\n| Study | — |\n');
    expect(on).toContain('\n## Journal\n_No answers logged._\n');
    expect(planText(1, 45)).toBe('1 block, 0.75 h');
  });

  it('is hidden while it is turned off, but still in the day itself', () => {
    const week = (sections: typeof ON) =>
      computeRollup('2027-01-05', 'week', (date) => days.get(date) ?? null, { ...goals, sections });
    expect(week(OFF)).toMatchObject({ loggedDays: 0, spent: null, study: [], days: [] });
    expect(week({ ...OFF, expenses: true })).toMatchObject({ loggedDays: 2, spent: 160.3, study: [] });
    const record = days.get('2027-01-05')!;
    expect(shownRecord(record, OFF)).toEqual(makeRecord('2027-01-05'));
    expect(shownRecord(record, ON)).toEqual(record);
    expect(hasEntry(record)).toBe(true);
  });
});

describe('saved reviews', () => {
  const settings = { weightGoal: null, stepGoal: null, sections: OFF };
  const review = (wins: Record<string, string>, tomorrow: Record<string, string> = {}): string =>
    renderReviewMarkdown(
      computeRollup(
        '2027-01-04',
        'week',
        (date) => makeRecord(date, {}, { win: wins[date] ?? '', tomorrow: tomorrow[date] ?? '' }),
        settings,
      ),
      look('Habit', null, OFF),
    );

  it('names files after their period', () => {
    const slug = (period: 'week' | 'month'): string =>
      periodSlug(computeRollup('2027-01-06', period, () => null, settings));
    expect(slug('week')).toBe('week-2027-01-04-to-2027-01-10');
    expect(slug('month')).toBe('month-2027-01-01');
  });

  it('keeps a pipe in the habit name from breaking the table', () => {
    const summary = computeRollup('2027-01-04', 'week', () => null, settings);
    expect(renderReviewMarkdown(summary, look('No sugar | soda'))).toContain('| No sugar \\| soda | — |');
  });

  it('is unchanged by saving the same numbers again', () => {
    const text = review({ '2027-01-04': 'One' });
    expect(updateReview(text, text)).toBe(text);
    expect(updateReview(text.replace(/\n/g, '\r\n'), text)).toBe(text);
  });

  it('replaces the numbers and keeps everything someone added', () => {
    const edited = review({ '2027-01-04': 'One' })
      .replace('period: week', 'period: week\ntags: [good]')
      .replace('\n| Metric', '\nA calm week.\n\n| Metric')
      .replace('\n## Wins', '\nSlept well after Tuesday.\n\n## Wins')
      .replace('** One', '** One\n  - took all morning')
      .replace('\n## Tomorrow notes', '\nMore of this.\n\n## Tomorrow notes')
      .concat('\n## My notes\n- **2027-01-04:** mine\n| my | table |\n');
    const next = updateReview(edited, review({ '2027-01-04': 'One', '2027-01-05': 'Two' }));
    expect(next).toContain('period: week\ntags: [good]\n');
    expect(next).toContain('\nA calm week.\n\n| Metric | Value |\n| :--- | :--- |\n| Logged days | 2/7 |');
    expect(next).not.toContain('| Logged days | 1/7 |');
    expect(next).toContain('\n\nSlept well after Tuesday.\n\n## Wins\n');
    expect(next).toContain(
      '## Wins\n- **2027-01-04:** One\n  - took all morning\n- **2027-01-05:** Two\n\nMore of this.\n\n## Tomorrow notes\n_No notes logged._\n',
    );
    expect(next.endsWith('\n\n## My notes\n- **2027-01-04:** mine\n| my | table |\n')).toBe(true);
    expect(updateReview(next, review({ '2027-01-04': 'One', '2027-01-05': 'Two' }))).toBe(next);
  });

  it('keeps notes under a day whose win is gone', () => {
    const edited = review({ '2027-01-04': 'One' }).replace(
      '** One',
      '** One\n  - first thought\n  - second thought',
    );
    expect(updateReview(edited, review({}))).toContain(
      '## Wins\n_No wins logged._\n\n  - first thought\n  - second thought\n\n## Tomorrow',
    );
  });

  it('adds back parts that are missing, and survives a file that was emptied or cut short', () => {
    const fresh = review({ '2027-01-04': 'One' });
    const table = fresh.slice(fresh.indexOf('| Metric'), fresh.indexOf('\n\n## Wins'));
    expect(updateReview('Only my words', fresh)).toBe(
      `Only my words\n\n${table}\n\n## Wins\n- **2027-01-04:** One\n\n## Tomorrow notes\n_No notes logged._\n`,
    );
    expect(updateReview('', fresh)).toContain('| Logged days | 1/7 |');
    expect(updateReview('| Metric | Value |\n| old | 1 |', fresh).startsWith(`${table}\n`)).toBe(true);
  });
});

describe('a saved review and the optional sections', () => {
  const answers = (journal: DayRecord['journal']) => (date: string) =>
    date === '2027-01-05'
      ? makeRecord(date, {}, { win: 'Up', journal, spent: 40, study: [{ subject: 'os', minutes: 60 }] })
      : null;
  const review = (journal: DayRecord['journal'], sections = ON): string =>
    renderReviewMarkdown(
      computeRollup('2027-01-04', 'week', answers(journal), { weightGoal: null, stepGoal: null, sections }),
      look('Habit', null, sections),
    );
  const tea = [{ prompt: 'Thanks', text: 'Tea' }];

  it('keeps a journal someone wrote by hand, dates and all', () => {
    const own = '## Journal\n- **2027-01-05:** Went to the sea\n  - Cold!\n- **2027-01-06:** Note: rain\n';
    const before = `${review([], OFF)}\n${own}`;
    const merged = updateReview(before, review(tea));
    expect(merged).toContain(
      '## Journal\n- **2027-01-05:** **Thanks:** Tea\n\n- **2027-01-05:** Went to the sea\n  - Cold!\n- **2027-01-06:** Note: rain\n',
    );
    expect(updateReview(merged, review(tea))).toBe(merged);
    // Without answers, or with the journal turned off, only their own words are left as they were.
    expect(updateReview(before, review([]))).toContain(own);
    expect(updateReview(before, review([], OFF))).toContain(own);
  });

  it('forgets an answer that was taken back', () => {
    const cleared = updateReview(review(tea), review([]));
    expect(cleared).toBe(review([]));
    expect(cleared).toContain('## Journal\n_No answers logged._\n');
    expect(updateReview(cleared, review(tea))).toBe(review(tea));
  });

  describe('with answers from before prompts were bold', () => {
    const DAY_LINE = '- **2027-01-05:** ';
    /** The same review as it used to be written. */
    const old = (text: string): string => text.replace(/\*\*([^*:\d]+):\*\*(?= )/g, '$1:');
    const two = [
      { prompt: 'Intention', text: 'Calm' },
      { prompt: 'Lesson', text: 'Rest' },
    ];
    const journalOf = (text: string): string => text.slice(text.indexOf('## Journal\n') + 11);

    it('replaces the old line with the new one, and keeps what was added under it', () => {
      const before = old(review(two));
      expect(before).toContain(`## Journal\n${DAY_LINE}Intention: Calm · Lesson: Rest\n`);
      expect(updateReview(before, review(two))).toBe(review(two));
      const noted = before.replace('Lesson: Rest\n', 'Lesson: Rest\n  - and water\n');
      expect(journalOf(updateReview(noted, review(two)))).toBe(
        `${DAY_LINE}**Intention:** Calm · **Lesson:** Rest\n  - and water\n`,
      );
    });

    it('knows it by one answer that is still the same', () => {
      const changed = [two[0]!, { prompt: 'Lesson', text: 'Rest more' }];
      expect(updateReview(old(review(two)), review(changed))).toBe(review(changed));
    });

    it('clears one that was left beside the new line by an earlier save', () => {
      const line = `${DAY_LINE}Intention: Calm · Lesson: Rest\n`;
      const both = review(two).replace('## Journal\n', `## Journal\n${line}`);
      expect(both).toContain(`${line}${DAY_LINE}**Intention:**`);
      expect(updateReview(both, review(two))).toBe(review(two));
      expect(updateReview(both, review([]))).toBe(review([]));
    });

    it('keeps lines someone wrote themselves, also when they look like an answer', () => {
      const own = [
        `${DAY_LINE}Went to the sea`,
        `${DAY_LINE}Lesson: pack a coat`,
        '- **2027-01-06:** Lesson: Rest',
        '- **2027-01-06:** Note: rain',
      ].join('\n');
      const mixed = old(review(two)).replace(/\n$/, `\n${own}\n`);
      const next = updateReview(mixed, review(two));
      expect(journalOf(next)).toBe(`${DAY_LINE}**Intention:** Calm · **Lesson:** Rest\n\n${own}\n`);
      expect(updateReview(next, review(two))).toBe(next);
      expect(journalOf(updateReview(next, review([])))).toBe(`${own}\n`);
    });
  });

  describe('with a habit that is named like a section', () => {
    const named = (habit: string, study: boolean, minutes = 60): string => {
      const sections = { ...OFF, study };
      const lookup = (date: string) =>
        makeRecord(date, { habit: date < '2027-01-07' }, { study: [{ subject: 'os', minutes }] });
      const goals = { weightGoal: null, stepGoal: null, sections };
      return renderReviewMarkdown(computeRollup('2027-01-04', 'week', lookup, goals), look(habit, null, sections));
    };
    const rows = (text: string): string[] => text.match(/^\| (Study|No sugar) .*/gm)!;
    const HABIT = '3/7 (43% · best streak 3) |';

    it('keeps the row of the section when it is turned off', () => {
      const saved = named('Study', true);
      expect(rows(saved)).toEqual([`| Study | ${HABIT}`, '| Study | 7h total (os 7h) |']);
      expect(updateReview(saved, named('Study', false))).toBe(saved);
      expect(updateReview(saved, named('Study', true, 120))).toBe(named('Study', true, 120));
    });

    it('does not take the row of the habit for the section', () => {
      const saved = named('Study', false);
      expect(updateReview(saved, named('No sugar', false))).toBe(named('No sugar', false));
      expect(rows(updateReview(saved, named('Study', true)))).toHaveLength(2);
    });
  });

  it('keeps what it says about a section that was turned off since', () => {
    const saved = review(tea);
    expect(updateReview(saved, review(tea, OFF))).toBe(saved);
    const half = updateReview(saved, review(tea, { ...OFF, study: true }));
    expect(half.match(/^\| (Schedule|Spending|Study) .*/gm)).toEqual([
      '| Study | 1h total (os 1h) |',
      '| Schedule | — |',
      '| Spending | ₹40 (1 day) |',
    ]);
  });
});
