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
      habits: { read: true },
      mood: 'locked-in',
      caloriesIn: 2100,
      caloriesTarget: 2200,
      proteinG: 160,
      carbsG: 210,
      fatG: 70,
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
    spent: 160.5,
    study: [
      { subject: 'dsa', minutes: 90 },
      { subject: 'os', minutes: 20 },
    ],
    journal: [{ prompt: 'Lesson', text: 'Sleep, then code' }],
    schedule: [{ start: 1380, end: 1500, text: 'Late shift' }],
    pictures: [{ target: 'Photos/lake.jpg', caption: 'Lake, at dawn', web: false }],
  },
  {
    date: '2027-01-05',
    data: {
      date: '2027-01-05',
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
    },
    win: '',
    tomorrow: '',
    big3Done: 0,
    big3Total: 0,
    spent: null,
    study: [],
    journal: [],
    schedule: [],
    pictures: [],
  },
];

describe('toCsv', () => {
  it('writes RFC-4180 escaped CSV with the documented header order and honest blanks', () => {
    const csv = toCsv(SAMPLE);
    expect(csv).toBe(
      '\uFEFF' +
      [
        'date,alias,weight,steps,habit,caloriesIn,caloriesTarget,proteinG,carbsG,fatG,waterL,sleepHours,deepWorkHours,workoutDone,dayRating,big3Done,big3Total,win,tomorrow,mood,habits,spent,studyHours,journal,schedule,photos',
        '2027-01-04,"Day ""One"", Start",76,15000,true,2100,2200,160,210,70,5,7.5,4.25,true,8,2,3,"Line 1\nLine 2",Ship it,locked-in,"{""read"":true}",160.5,"{""dsa"":1.5,""os"":0.33}","[{""prompt"":""Lesson"",""text"":""Sleep, then code""}]","[{""start"":""23:00"",""end"":""01:00"",""text"":""Late shift""}]","[{""file"":""Photos/lake.jpg"",""caption"":""Lake, at dawn""}]"',
        '2027-01-05,,,,,,,,,,,,,,,0,0,,,,,,,,,',
      ].join('\r\n'),
    );
  });

  it('writes only the header row when given no records', () => {
    expect(toCsv([])).toBe(
      '\uFEFFdate,alias,weight,steps,habit,caloriesIn,caloriesTarget,proteinG,carbsG,fatG,waterL,sleepHours,deepWorkHours,workoutDone,dayRating,big3Done,big3Total,win,tomorrow,mood,habits,spent,studyHours,journal,schedule,photos',
    );
  });
});

describe('spreadsheet safety', () => {
  it('stops text from running as a formula, and leaves numbers alone', () => {
    const [record] = SAMPLE as [DayRecord];
    const plain = { ...record, spent: null, study: [], journal: [], schedule: [], pictures: [] };
    const cells = (win: string): string => toCsv([{ ...plain, win }]).split('8,2,3,')[1]!;
    expect(cells('=HYPERLINK("http://x","y")')).toBe(
      `"'=HYPERLINK(""http://x"",""y"")",Ship it,locked-in,"{""read"":true}",,,,,`,
    );
    for (const start of ['+', '-', '@', '\t']) {
      expect(cells(`${start}1`)).toBe(`'${start}1,Ship it,locked-in,"{""read"":true}",,,,,`);
    }
    expect(cells('\r1')).toBe(`"'\r1",Ship it,locked-in,"{""read"":true}",,,,,`);
    expect(cells('5 - 3')).toBe('5 - 3,Ship it,locked-in,"{""read"":true}",,,,,');
    const data = { ...record.data, weight: -1 };
    expect(toCsv([{ ...record, data }])).toContain(',-1,15000,');
  });
});

describe('toJson', () => {
  it('keeps both answers when the morning and the evening ask the same', () => {
    const journal = [
      { prompt: 'Thanks', text: 'Tea' },
      { prompt: 'Thanks', text: 'Sleep' },
    ];
    const day = { ...SAMPLE[1]!, journal };
    expect(JSON.parse(toJson([day]))).toMatchObject([{ journal }]);
    expect(toCsv([day])).toContain('""Tea""');
    expect(toCsv([day])).toContain('""Sleep""');
  });

  it('ends a full day at 24:00, not where it began', () => {
    const schedule = [{ start: 0, end: 1440, text: 'Offline' }];
    const day = { ...SAMPLE[1]!, schedule };
    const written = [{ start: '00:00', end: '24:00', text: 'Offline' }];
    expect(JSON.parse(toJson([day]))).toMatchObject([{ schedule: written }]);
    expect(toCsv([day])).toContain('""end"":""24:00""');
  });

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
        carbsG: 210,
        fatG: 70,
        waterL: 5,
        sleepHours: 7.5,
        deepWorkHours: 4.25,
        workoutDone: true,
        dayRating: 8,
        big3Done: 2,
        big3Total: 3,
        win: 'Line 1\nLine 2',
        tomorrow: 'Ship it',
        mood: 'locked-in',
        habits: { read: true },
        spent: 160.5,
        studyHours: { dsa: 1.5, os: 0.33 },
        journal: [{ prompt: 'Lesson', text: 'Sleep, then code' }],
        schedule: [{ start: '23:00', end: '01:00', text: 'Late shift' }],
        photos: [{ file: 'Photos/lake.jpg', caption: 'Lake, at dawn' }],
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
        carbsG: null,
        fatG: null,
        waterL: null,
        sleepHours: null,
        deepWorkHours: null,
        workoutDone: null,
        dayRating: null,
        big3Done: 0,
        big3Total: 0,
        win: '',
        tomorrow: '',
        mood: null,
        habits: null,
        spent: null,
        studyHours: null,
        journal: null,
        schedule: null,
        photos: null,
      },
    ]);
  });
});

describe('text that a spreadsheet could run', () => {
  const alias = (text: string): string => {
    const row = { ...SAMPLE[1]!, data: { ...SAMPLE[1]!.data, alias: text } };
    return toCsv([row]).split('2027-01-05,')[1]!;
  };

  it('is marked as text, even behind spaces', () => {
    for (const text of ['=1+1', ' =1+1', '\u00a0+1', '\n-1', '\t@SUM(A1)', '＝1+1']) {
      expect(alias(text)).toMatch(/^"?'/);
    }
    expect(alias('a = b')).toMatch(/^a = b,/);
  });
});
