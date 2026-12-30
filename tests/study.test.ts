import { describe, expect, it } from 'vitest';
import { readStudy, studyOn, sumSubjects, toHours, topSubjects } from '../src/core/study';

describe('readStudy', () => {
  it.each([
    ['- 1.5h #dsa Graphs', 'dsa', 90],
    ['- #dsa 1,5 h Graphs', 'dsa', 90],
    ['- #OS 2 hours', 'os', 120],
    ['- 90m #dbms', 'dbms', 90],
    ['- 45 min #dbms', 'dbms', 45],
    ['- 1h30 #dms', 'dms', 90],
    ['- 1h 30m #dms', 'dms', 90],
    ['- Graphs #cs/dsa/ (2hrs)', 'cs/dsa', 120],
    ['- [x] 1h #os #revision', 'os', 60],
    ['- 09:00-10:30 #os Paging', 'os', 90],
    ['- 09:00-12:00 #os Paging, really 2h', 'os', 120],
    ['- 1h #गणित', 'गणित', 60],
  ])('reads %s', (line, subject, minutes) => {
    expect(readStudy(line, 'study-row')).toEqual({ subject, minutes, plannedUntil: null });
  });

  it.each([
    '- 1.5h Graphs',
    '- #dsa Graphs',
    '- 1.5h #1 Graphs',
    '- [ ] 1.5h #dsa Graphs',
    '- 0h #dsa',
    '- 25h #dsa',
    '- 5hm #dsa',
    '- 2h issue#dsa',
  ])('ignores %s', (line) => {
    expect(readStudy(line, 'study-row')).toBeNull();
  });

  it('looks past the tag that marks a task', () => {
    expect(readStudy('- [x] #task Paging 1h #os', 'todo-row')).toMatchObject({ subject: 'os' });
    expect(readStudy('- [x] #tasks 1h', 'todo-row')).toMatchObject({ subject: 'tasks' });
  });

  it('counts a scheduled block until it ends, and only certain sections', () => {
    const line = '- 09:00-10:30 #os Paging';
    expect(readStudy(line, 'schedule-row')).toEqual({ subject: 'os', minutes: 90, plannedUntil: 630 });
    expect(readStudy(line, 'todo-row')).toBeNull();
    expect(readStudy('- 1h #os', 'expenses-row')).toBeNull();
    expect(readStudy('- 1h #os', null)).toBeNull();
  });
});

describe('totals', () => {
  it('adds up by subject, the most first', () => {
    const entries = [
      { subject: 'os', minutes: 60 },
      { subject: 'dsa', minutes: 90 },
      { subject: 'os', minutes: 45 },
      { subject: 'dbms', minutes: 90 },
    ];
    expect(sumSubjects(entries)).toEqual([
      { subject: 'os', minutes: 105 },
      { subject: 'dbms', minutes: 90 },
      { subject: 'dsa', minutes: 90 },
    ]);
    expect(toHours(105)).toBe(1.75);
    expect(toHours(100)).toBe(1.67);
  });

  it('counts a plan once it is over, unless the subject was logged', () => {
    const entries = [
      { subject: 'os', minutes: 90, plannedUntil: 630 },
      { subject: 'dsa', minutes: 60, plannedUntil: 700 },
      { subject: 'dsa', minutes: 40, plannedUntil: null },
    ];
    const at = (date: string, minutes: number) =>
      studyOn('2027-01-04', entries, { date, minutes }).map(({ subject, minutes: m }) => [subject, m]);
    expect(at('2027-01-04', 629)).toEqual([['dsa', 40]]);
    expect(at('2027-01-04', 630)).toEqual([['os', 90], ['dsa', 40]]);
    expect(at('2027-01-05', 0)).toEqual([['os', 90], ['dsa', 40]]);
    expect(at('2027-01-03', 1439)).toEqual([['dsa', 40]]);
  });

  it('folds what is left after the longest bars into one', () => {
    const subjects = ['a', 'b', 'c', 'd'].map((subject, index) => ({ subject, minutes: 40 - index }));
    expect(topSubjects(subjects, 4).map(({ subject }) => subject)).toEqual(['#a', '#b', '#c', '#d']);
    expect(topSubjects(subjects, 3)).toEqual([
      { subject: '#a', minutes: 40 },
      { subject: '#b', minutes: 39 },
      { subject: '2 others', minutes: 75 },
    ]);
    expect(topSubjects([])).toEqual([]);
  });
});
