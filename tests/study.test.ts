import { describe, expect, it } from 'vitest';
import { extractSectionDetails } from '../src/core/rollover';
import { readStudy, studyOn, sumSubjects, toHours, topSubjects } from '../src/core/study';

/** What the sections of one day come to, long after it or at a certain moment. */
const total = (note: string, now = { date: '2027-01-09', minutes: 0 }): [string, number][] =>
  studyOn('2027-01-04', extractSectionDetails(note).study, now).map(({ subject, minutes }) => [
    subject,
    minutes,
  ]);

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
    expect(readStudy(line, 'study-row')).toMatchObject({ subject, minutes, planned: null });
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
    expect(readStudy('- [x] #TASK, Paging 1h #os', 'todo-row')).toMatchObject({ subject: 'os' });
    for (const tag of ['#task,', '#TASK', '#Task.', '#task/']) {
      expect(readStudy(`- [x] 1h ${tag} Paging`, 'todo-row')).toBeNull();
    }
  });

  it('counts a scheduled block until it ends, and only certain sections', () => {
    const line = '- 09:00-10:30 #os Paging';
    expect(readStudy(line, 'schedule-row')).toMatchObject({
      subject: 'os',
      minutes: 90,
      planned: { start: 540, end: 630 },
    });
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
    const note = '## Schedule\n- 9-10:30 #os\n- 10:40-11:40 #dsa\n\n## Study\n- 40m #dsa\n';
    const at = (date: string, minutes: number) => total(note, { date, minutes });
    expect(at('2027-01-04', 629)).toEqual([['dsa', 40]]);
    expect(at('2027-01-04', 630)).toEqual([['os', 90], ['dsa', 40]]);
    expect(at('2027-01-05', 0)).toEqual([['os', 90], ['dsa', 40]]);
    expect(at('2027-01-03', 1439)).toEqual([['dsa', 40]]);
  });

  it('waits for a block that ends after midnight', () => {
    const note = '## Schedule\n- 23:00-01:00 #os\n';
    expect(total(note, { date: '2027-01-04', minutes: 1439 })).toEqual([]);
    expect(total(note, { date: '2027-01-05', minutes: 59 })).toEqual([]);
    expect(total(note, { date: '2027-01-05', minutes: 60 })).toEqual([['os', 120]]);
  });

  it('counts the same time once, however often it was planned', () => {
    const plan = (...rows: string[]) => total(`## Schedule\n${rows.map((row) => `- ${row}\n`).join('')}`);
    expect(plan('9-11 #os', '9-11 #os')).toEqual([['os', 120]]);
    expect(plan('9-11 #os', '10-12 #os', '13-14 #os')).toEqual([['os', 240]]);
    expect(plan('10-12 #os', '9-11 30m #os')).toEqual([['os', 135]]);
    // Two subjects at once share the hour they have in common.
    expect(plan('9-11 #os', '10-12 #dsa')).toEqual([['dsa', 90], ['os', 90]]);
    expect(plan('9-11 1h #os', '9-11 1h #dsa')).toEqual([['dsa', 60], ['os', 60]]);
    expect(plan('9-10 2h #os')).toEqual([['os', 120]]);
  });

  it('gives a block that is over its time before the one that still runs', () => {
    const note = '## Schedule\n- 10-12 #os\n- 9-11 #os\n';
    expect(total(note, { date: '2027-01-04', minutes: 660 })).toEqual([['os', 120]]);
    expect(total(note, { date: '2027-01-04', minutes: 720 })).toEqual([['os', 180]]);
  });

  it('counts a session once when it is under Study and a ticked task too', () => {
    const day = (big3: string, todo: string, study: string) =>
      total(`## Big 3\n${big3}\n\n## To-Do\n${todo}\n\n## Study\n${study}\n`);
    expect(day('', '- [x] 1.5h #dsa Graphs ✅ 2027-01-04', '- 1.5h #dsa Graphs')).toEqual([['dsa', 90]]);
    expect(day('- [x] **01** Graphs #dsa 90m', '- [x] graphs 1.5h #DSA', '')).toEqual([['dsa', 90]]);
    expect(day('', '- [x] 1.5h #dsa Graphs', '- 1.5h #dsa')).toEqual([['dsa', 90]]);
    // Anything that tells them apart makes them two.
    expect(day('', '- [x] 1h #dsa Set 4', '- 1h #dsa Set 3')).toEqual([['dsa', 120]]);
    expect(day('', '- [x] 1h #dsa Graphs', '- 2h #dsa Graphs')).toEqual([['dsa', 180]]);
    expect(day('', '- [x] 1h #os Graphs', '- 1h #dsa Graphs')).toEqual([['dsa', 60], ['os', 60]]);
    expect(day('', '- [x] 1h #dsa', '- 1h #dsa\n- 1h #dsa')).toEqual([['dsa', 120]]);
    expect(day('', '- [x] 1h #dsa\n- [x] 1h #dsa', '- 1h #dsa')).toEqual([['dsa', 120]]);
  });

  it('ignores a scheduled line without times that make sense', () => {
    expect(total('## Schedule\n- 25:00-26:00 1h #math\n- 1h #math\n- 24:00-00:00 #math\n')).toEqual([]);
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
