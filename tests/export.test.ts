import { describe, expect, it } from 'vitest';
import { toCsv, toJson } from '../src/core/export';
import type { DayRecord } from '../src/core/rollups';

const SAMPLE: DayRecord[] = [
  {
    date: '2027-01-04',
    data: {
      date: '2027-01-04',
      alias: 'Day "One", Start',
      weight: 76,
      steps: 15_000,
      habit: true,
      caloriesIn: 2100,
      caloriesTarget: 2200,
      proteinG: 160,
      waterL: 5,
      sleepHours: 7.5,
      deepWorkHours: 4.25,
      workoutDone: true,
      dayRating: 8,
    },
    win: 'Line 1\nLine 2',
    tomorrow: 'Ship it',
    big3Done: 2,
    big3Total: 3,
  },
  {
    date: '2027-01-05',
    data: {
      date: '2027-01-05',
      alias: '',
      weight: null,
      steps: null,
      habit: null,
      caloriesIn: null,
      caloriesTarget: null,
      proteinG: null,
      waterL: null,
      sleepHours: null,
      deepWorkHours: null,
      workoutDone: null,
      dayRating: null,
    },
    win: '',
    tomorrow: '',
    big3Done: 0,
    big3Total: 0,
  },
];

describe('toCsv', () => {
  it('writes RFC-4180 escaped CSV with the documented header order and honest blanks', () => {
    const csv = toCsv(SAMPLE);
    expect(csv).toBe(
      [
        'date,alias,weight,steps,habit,caloriesIn,caloriesTarget,proteinG,waterL,sleepHours,deepWorkHours,workoutDone,dayRating,big3Done,big3Total,win,tomorrow',
        '2027-01-04,"Day ""One"", Start",76,15000,true,2100,2200,160,5,7.5,4.25,true,8,2,3,"Line 1\nLine 2",Ship it',
        '2027-01-05,,,,,,,,,,,,,0,0,,',
      ].join('\r\n'),
    );
  });

  it('writes only the header row when given no records', () => {
    expect(toCsv([])).toBe(
      'date,alias,weight,steps,habit,caloriesIn,caloriesTarget,proteinG,waterL,sleepHours,deepWorkHours,workoutDone,dayRating,big3Done,big3Total,win,tomorrow',
    );
  });
});

describe('toJson', () => {
  it('serializes clean 2-space indented JSON matching the CSV fields', () => {
    const json = toJson(SAMPLE);
    expect(json).toBe(JSON.stringify(JSON.parse(json), null, 2));
    expect(JSON.parse(json)).toEqual([
      {
        date: '2027-01-04',
        alias: 'Day "One", Start',
        weight: 76,
        steps: 15_000,
        habit: true,
        caloriesIn: 2100,
        caloriesTarget: 2200,
        proteinG: 160,
        waterL: 5,
        sleepHours: 7.5,
        deepWorkHours: 4.25,
        workoutDone: true,
        dayRating: 8,
        big3Done: 2,
        big3Total: 3,
        win: 'Line 1\nLine 2',
        tomorrow: 'Ship it',
      },
      {
        date: '2027-01-05',
        alias: '',
        weight: null,
        steps: null,
        habit: null,
        caloriesIn: null,
        caloriesTarget: null,
        proteinG: null,
        waterL: null,
        sleepHours: null,
        deepWorkHours: null,
        workoutDone: null,
        dayRating: null,
        big3Done: 0,
        big3Total: 0,
        win: '',
        tomorrow: '',
      },
    ]);
  });
});
