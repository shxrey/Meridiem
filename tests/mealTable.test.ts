import { describe, expect, it } from 'vitest';
import { noteContent } from '../src/core/daily';
import { insertLines } from '../src/core/markdown';
import { addMealRow, readMealRows } from '../src/core/mealTable';
import { insertTodoLines } from '../src/core/rollover';
import type { MealEntry } from '../src/core/nutrition';

const HEAD = '| Time | Meal | kcal | P | C | F |\n| --- | --- | ---: | ---: | ---: | ---: |';
const DAL: MealEntry = { label: 'Dal, 2 rotis', calories: 450, proteinG: 18, carbsG: 62, fatG: 14 };
const plain = (label: string, calories = 100): MealEntry => ({
  label,
  calories,
  proteinG: 0,
  carbsG: null,
  fatG: null,
});

describe('insertLines', () => {
  it('keeps the ending of every other line, even in a file that mixes them', () => {
    expect(insertLines('a\r\nb\nc', 1, ['x'])).toBe('a\r\nx\r\nb\nc');
    expect(insertLines('a\nb', 2, ['x', 'y'])).toBe('a\nb\nx\ny');
    expect(insertLines('a\nb\n', 0, ['x'])).toBe('x\na\nb\n');
  });
});

describe('addMealRow', () => {
  it('writes the section before Pictures in a new note', () => {
    const note = noteContent('2027-01-04');
    const next = addMealRow(note, DAL, '13:05');
    expect(next).toBe(
      note.replace(
        '## Pictures\n',
        `## Meals\n${HEAD}\n| 13:05 | Dal, 2 rotis | 450 | 18 | 62 | 14 |\n\n## Pictures\n`,
      ),
    );
  });

  it('adds later meals to the same table and touches nothing else', () => {
    const once = addMealRow(noteContent('2027-01-04'), DAL, '13:05');
    const twice = addMealRow(once, plain('Chai', 90), '17:30');
    expect(twice).toBe(once.replace('| 14 |\n', '| 14 |\n| 17:30 | Chai | 90 |  |  |  |\n'));
    expect(insertTodoLines(twice, ['Later'])).toContain('- [ ] Later\n');
  });

  it('keeps Windows line endings', () => {
    const note = noteContent('2027-01-04').replace(/\n/g, '\r\n');
    const next = addMealRow(addMealRow(note, DAL, '08:00'), DAL, '13:05');
    expect(next.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(readMealRows(next)).toHaveLength(2);
  });

  it('escapes pipes, backslashes and HTML, and flattens line breaks', () => {
    const label = 'Roti | sabzi \\ dal\n<b>x</b>';
    const next = addMealRow('', plain(label), '');
    expect(next).toBe(`## Meals\n${HEAD}\n|  | Roti \\| sabzi \\\\ dal \\<b>x\\</b> | 100 |  |  |  |\n`);
    expect(readMealRows(next)[0]?.meal).toBe('Roti | sabzi \\ dal <b>x</b>');
  });

  it('goes at the end of a note without Pictures', () => {
    const row = '|  | A | 100 |  |  |  |';
    expect(addMealRow('Hello', plain('A'), '')).toBe(`Hello\n\n## Meals\n${HEAD}\n${row}`);
    expect(addMealRow('Hello\n', plain('A'), '')).toBe(`Hello\n\n## Meals\n${HEAD}\n${row}\n`);
    expect(addMealRow('Hello\n\n', plain('A'), '')).toBe(`Hello\n\n## Meals\n${HEAD}\n${row}\n`);
  });

  it('leaves a blank line around the section when Pictures has none before it', () => {
    const section = `## Meals\n${HEAD}\n|  | A | 100 |  |  |  |\n\n`;
    expect(addMealRow('Text\n## Pictures\n', plain('A'), '')).toBe(
      `Text\n\n${section}## Pictures\n`,
    );
    expect(addMealRow('## Pictures\n', plain('A'), '')).toBe(`${section}## Pictures\n`);
  });

  it('starts a table in a Meals section that has none', () => {
    const table = `${HEAD}\n|  | A | 100 |  |  |  |`;
    expect(addMealRow('## Meals\n\n## Next\n', plain('A'), '')).toBe(
      `## Meals\n${table}\n\n## Next\n`,
    );
    expect(addMealRow('## Meals\n## Next\n', plain('A'), '')).toBe(
      `## Meals\n${table}\n\n## Next\n`,
    );
    expect(addMealRow('## Meals\nAte out.\n\n', plain('A'), '')).toBe(
      `## Meals\nAte out.\n\n${table}\n\n`,
    );
    expect(addMealRow('## Meals', plain('A'), '')).toBe(`## Meals\n${table}`);
  });

  it('follows the columns of a table someone rearranged', () => {
    const own = '## Meals\n\n| Food | Protein | Mood | Calories |\n|:--|--:|---|--|\n| Egg | 6 | ok | 78 |\n\nNotes | here\n';
    expect(addMealRow(own, DAL, '13:05')).toBe(
      own.replace('| 78 |\n', '| 78 |\n| Dal, 2 rotis | 18 |  | 450 |\n'),
    );
  });

  it('skips a table about something else, and headings inside code', () => {
    const other = '```\n## Meals\n```\n\n## Meals\n| Plan | Day |\n| --- | --- |\n| Fish | Fri |\n';
    const next = addMealRow(other, plain('A'), '');
    expect(next).toBe(`${other}\n${HEAD}\n|  | A | 100 |  |  |  |\n`);
    expect(readMealRows(next)).toHaveLength(1);
  });
});

describe('readMealRows', () => {
  it('is empty without a section or a table', () => {
    expect(readMealRows('# Day\n')).toEqual([]);
    expect(readMealRows('## Meals\nNothing yet\n')).toEqual([]);
  });

  it('reads hand-edited rows and leaves out empty ones', () => {
    const rows = readMealRows(
      `## Meals\n${HEAD}\n| 8:00 | Oats | 1,350 kcal | 12.5 g | ? |\n|  |  |  |  |  |  |\n Tea | x\n|  |  | 90 | | | |\n`,
    );
    expect(rows).toEqual([
      { time: '8:00', meal: 'Oats', calories: 1350, proteinG: 12.5, carbsG: null, fatG: null },
      { time: 'Tea', meal: 'x', calories: null, proteinG: null, carbsG: null, fatG: null },
      { time: '', meal: '', calories: 90, proteinG: null, carbsG: null, fatG: null },
    ]);
  });

  it('gives back what was logged', () => {
    const note = addMealRow(noteContent('2027-01-04'), { ...DAL, carbsG: 0 }, '13:05');
    expect(readMealRows(note)).toEqual([
      { time: '13:05', meal: 'Dal, 2 rotis', calories: 450, proteinG: 18, carbsG: 0, fatG: 14 },
    ]);
  });
});

describe('a note with a code fence nobody closed', () => {
  it('keeps the meals in one table in front of it', () => {
    const lunch = { label: 'Lunch', calories: 500, proteinG: 30, carbsG: null, fatG: null };
    const once = addMealRow('# Day\n\n```\ncode\n', lunch, '13:00');
    const twice = addMealRow(once, lunch, '14:00');
    expect(readMealRows(twice)).toHaveLength(2);
    expect(twice.match(/## Meals/g)).toHaveLength(1);
    expect(twice.endsWith('\n\n```\ncode\n')).toBe(true);
  });
});

describe('a meals table in a comment', () => {
  it('is left alone, and gets no meals that nobody would see', () => {
    const lunch = { label: 'Lunch', calories: 500, proteinG: 30, carbsG: null, fatG: null };
    const hidden = `%%\n${addMealRow('', lunch, '13:00')}%%\n`;
    expect(readMealRows(hidden)).toEqual([]);
    const text = addMealRow(hidden, lunch, '14:00');
    expect(text.startsWith(hidden)).toBe(true);
    expect(readMealRows(text)).toMatchObject([{ time: '14:00' }]);
  });
});
