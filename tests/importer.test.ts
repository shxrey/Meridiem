import { describe, expect, it } from 'vitest';
import { readImport } from '../src/core/importer';

const DAY = '2026-12-29';
const values = (text: string, day = DAY): unknown => readImport(text, day)?.values;

describe('exports from real apps', () => {
  it('reads a Cronometer daily summary, using total carbs rather than net', () => {
    const csv = [
      'Date,Energy (kcal),Alcohol (g),Water (g),Net Carbs (g),Carbs (g),Fiber (g),Fat (g),Saturated (g),Protein (g),Completed',
      '2026-12-27,1900.55,0.00,1800.00,180.1,210.25,30.1,60.2,20,118.4,true',
      '2026-12-28,2104.61,0.00,2345.60,190.1,221.50,31.4,70.6,22,131.7,true',
    ].join('\r\n');
    expect(readImport(csv, DAY)).toEqual({
      values: { caloriesIn: 2105, proteinG: 132, carbsG: 222, fatG: 71, waterL: 2.35 },
      date: '2026-12-28',
      dateText: '2026-12-28',
    });
  });

  it("adds up a MyFitnessPal day's meals before rounding, and skips a totals line", () => {
    const csv = [
      '"Date","Meal","Calories","Fat (g)","Saturated Fat","Carbohydrates (g)","Fiber","Protein (g)","Note"',
      '"2026-12-28","Dinner","900","30","9","80","4","50",""',
      '"2026-12-29","Breakfast","400.4","10.4","2","50","4","20","Oats, ""big"" bowl"',
      '"2026-12-29","Lunch","600.4","20.4","4","70","6","35","Two\nlines"',
      '"2026-12-29","Totals","1000.8","30.8","6","120","10","55",""',
    ].join('\n');
    expect(readImport(csv, DAY)).toMatchObject({
      values: { caloriesIn: 1001, fatG: 31, carbsG: 120, proteinG: 55 },
      date: DAY,
    });
  });

  it('reads HealthifyMe-style names and dates', () => {
    const csv = 'Day,Calories Consumed,Proteins (g),Fats (g),Carbs (g)\n27 Dec 2026,1700,80,50,200\n28 Dec 2026,"1,850",95,55,230';
    expect(readImport(csv, DAY)).toEqual({
      values: { caloriesIn: 1850, proteinG: 95, fatG: 55, carbsG: 230 },
      date: '2026-12-28',
      dateText: '28 Dec 2026',
    });
  });

  it('reads Health Connect names and ignores calories burned', () => {
    const tsv = 'start_time\ttotal_calories_burned\tsteps\tsleep_duration_minutes\thydration_volume_ml\tweight_kg\n2026-12-28T00:00:00Z\t2600\t9123\t455\t2500\t71.4';
    expect(readImport(tsv, DAY)).toMatchObject({
      values: { steps: 9123, sleepHours: 7.58, waterL: 2.5, weight: 71.4 },
      date: '2026-12-28',
    });
  });

  it('reads Apple Health columns, with their units', () => {
    const csv = [
      'Date/Time,Active Energy (kJ),Dietary Energy (kJ),Dietary Water (mL),Protein (g),Sleep Analysis [Total] (hr),Step Count (count),Total Fat (g),Body Mass (lb),Carbohydrates (g)',
      '2026-12-29 00:00:00,2100,7740.4,1500,120.5,7.25,10432,61,158.4,190',
    ].join('\n');
    expect(values(csv)).toEqual({
      caloriesIn: 1850, waterL: 1.5, proteinG: 121, sleepHours: 7.25, steps: 10432, fatG: 61,
      weight: 158.4, carbsG: 190,
    });
    expect(values('Date,Dietary Water (fl_oz_us)\n2026-12-29,64')).toEqual({ waterL: 1.89 });
  });
});

describe('choosing the row', () => {
  it('prefers the day being logged, then the latest one, whatever the order', () => {
    const csv = 'Date,Steps\n2026-12-29,3\n2026-12-28,2\n2026-12-27,1';
    expect(values(csv)).toEqual({ steps: 3 });
    expect(values(csv, '2026-12-27')).toEqual({ steps: 1 });
    expect(values(csv, '2026-01-01')).toEqual({ steps: 3 });
  });

  it('skips empty and zero rows, which mean nothing was logged', () => {
    const csv = 'Date,Steps,Weight\n2026-12-27,4000,71\n2026-12-28,0,\n2026-12-29,,\nAverage,2000,71';
    expect(readImport(csv, DAY)).toMatchObject({
      values: { steps: 4000, weight: 71 },
      date: '2026-12-27',
    });
    expect(readImport('Date,Steps\n2026-12-29,0', DAY)).toBeNull();
  });

  it('takes the last reading of a day, and keeps one weight for a day of meals', () => {
    expect(values('Date,Steps\n2026-12-29,100\n2026-12-29,900')).toEqual({ steps: 900 });
    expect(values('Meal,Calories,Weight\nLunch,500,71\nDinner,600,70')).toEqual({
      caloriesIn: 1100,
      weight: 70,
    });
  });

  it('works out day and month order from the other rows, or admits it can not', () => {
    const dates = (...cells: string[]): unknown => {
      const found = readImport(`Date,Steps\n${cells.map((cell, i) => `${cell},${i + 1}`).join('\n')}`, DAY);
      return [found?.date, found?.dateText, found?.values.steps];
    };
    expect(dates('03/12/2026', '28/12/2026')).toEqual(['2026-12-28', '28/12/2026', 2]);
    expect(dates('12/28/2026', '12/03/2026')).toEqual(['2026-12-28', '12/28/2026', 1]);
    expect(dates('03/04/2026', '02/04/2026')).toEqual([null, '02/04/2026', 2]);
    expect(dates('2026/12/28')).toEqual(['2026-12-28', '2026/12/28', 1]);
    expect(dates('"Mon, December 28, 2026"')).toEqual(['2026-12-28', 'Mon, December 28, 2026', 1]);
    expect(dates('28 Foo 2026')).toEqual([null, '28 Foo 2026', 1]);
  });

  it("adds up only the last day's meals when dates can't be read", () => {
    const csv = 'Date,Meal,Calories\n03/04/2026,Lunch,500\n04/04/2026,Lunch,300\n04/04/2026,Dinner,400';
    expect(readImport(csv, DAY)).toEqual({
      values: { caloriesIn: 700 },
      date: null,
      dateText: '04/04/2026',
    });
  });
});

describe('table details', () => {
  it('finds the header under a title, and handles semicolons with decimal commas', () => {
    expect(values('\uFEFFMy export\nDate;Weight (kg);Energy (kcal)\n29.12.2026;71,4;1.850,5')).toEqual({
      weight: 71.4,
      caloriesIn: 1851,
    });
    expect(values('Date;Weight\n2026-12-29;71,400')).toEqual({ weight: 71.4 });
  });

  it('uses the first of two columns for the same thing, and ignores shares of the total', () => {
    expect(values('Protein (%),Protein (g),Protein,Energy (kcal),Energy (kJ)\n30,120,1,2000,8368')).toEqual({
      proteinG: 120,
      caloriesIn: 2000,
    });
  });

  it('copes with short rows and quotes inside a cell', () => {
    expect(values('Food,Calories,Protein\nOats,400\n6" sub,500,30')).toEqual({
      caloriesIn: 900,
      proteinG: 30,
    });
  });

  it('refuses numbers a note could not hold', () => {
    expect(values('Date,Steps,Calories\n2026-12-29,5000000,1800')).toEqual({ caloriesIn: 1800 });
    expect(readImport('Date,Steps\n2026-12-29,5000000', DAY)).toBeNull();
    expect(readImport('Date,Steps\n2026-12-29,-5', DAY)).toBeNull();
  });
});

describe('Key: value text', () => {
  it('reads every field by its property name', () => {
    const text = 'date: 2026-12-28\ncaloriesIn: 1850\nproteinG: 120\ncarbsG: 210\nfatG: 60\nsteps: 9,000\nweight: 71.4\nsleepHours: 7.5\nwaterL: 2.5';
    expect(readImport(text, DAY)).toEqual({
      values: {
        caloriesIn: 1850, proteinG: 120, carbsG: 210, fatG: 60, waterL: 2.5, steps: 9000,
        weight: 71.4, sleepHours: 7.5,
      },
      date: '2026-12-28',
      dateText: '2026-12-28',
    });
  });

  it('reads one line, JSON, bullets and bold', () => {
    const expected = { caloriesIn: 1850, proteinG: 120 };
    expect(values('Calories: 1,850, Protein: 120 g')).toEqual(expected);
    expect(values('{"caloriesIn": 1850, "proteinG": 120}')).toEqual(expected);
    expect(values('{\n  "caloriesIn": 1850,\n  "proteinG": 120\n}')).toEqual(expected);
    expect(values('- **Calories:** 1850 kcal\n- Protein = 120g\nJust a line')).toEqual(expected);
    expect(values('Calories,1850\nProtein,120')).toEqual(expected);
    expect(values('Calories\t1850\nProtein\t120')).toEqual(expected);
  });

  it('understands units and clock-style sleep', () => {
    expect(values('Water: 2500 ml')).toEqual({ waterL: 2.5 });
    expect(values('Water: 2500')).toEqual({ waterL: 2.5 });
    expect(values('Energy: 7740 kJ')).toEqual({ caloriesIn: 1850 });
    for (const sleep of ['7h 30m', '7:30', '7 hr 30 min', '450 min', '450', '27000 s', '7,5']) {
      expect(values(`Sleep: ${sleep}`), sleep).toEqual({ sleepHours: 7.5 });
    }
  });

  it('leaves out what it can not be sure of', () => {
    expect(readImport('', DAY)).toBeNull();
    expect(readImport('Had dal and rice.', DAY)).toBeNull();
    expect(readImport('Protein: lots\nFat: 30 %\nCalories burned: 500\nSteps: 1.2.3', DAY)).toBeNull();
  });
});
