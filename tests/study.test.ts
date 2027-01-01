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
    // With what the Tasks plugin adds.
    ['- [x] 1.5h Paging #os 📅 2026-12-31 ✅ 2026-12-31', 'os', 90],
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
    // A comment isn't there to be read.
    expect(readStudy('- [x] Graphs %%2h #secret%% 1h #dsa', 'todo-row')).toMatchObject({ subject: 'dsa', minutes: 60 });
    expect(readStudy('- [x] 1h Graphs %%#secret%%', 'todo-row')).toBeNull();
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

  it('goes by what was timed for a task, and not by the time in the task as well', () => {
    const day = (todo: string, ...study: string[]) =>
      total(`## To-Do\n- [x] ${todo}\n\n## Study\n${study.map((row) => `- ${row}\n`).join('')}`);
    expect(day('1h #dsa Graphs', '50m #dsa Graphs')).toEqual([['dsa', 50]]);
    expect(day('2h #dsa Graphs', '50m #dsa Graphs – BFS', '20m #dsa Graphs')).toEqual([['dsa', 70]]);
    // A task that only starts with the same words is another one.
    expect(day('1h #dsa Set 3', '25m #dsa Set 3 extensions')).toEqual([['dsa', 85]]);
    expect(day('25m #dsa Set 3', '25m #dsa Set 3 extensions')).toEqual([['dsa', 50]]);
    expect(day('25m #dsa Set 3', '25m #dsa Set 3 – extensions')).toEqual([['dsa', 25]]);
    for (const note of [' – extensions', ' — extensions', ' - extensions', ': extensions']) {
      expect(day('1h #dsa Set 3', `25m #dsa Set 3${note}`)).toEqual([['dsa', 25]]);
    }
    expect(day('1h #dsa Read – part 2', '25m #dsa Read – part 2 – slowly')).toEqual([['dsa', 25]]);
    expect(day('1h #dsa Read – part 2', '25m #dsa Read')).toEqual([['dsa', 85]]);
    // Whatever plugins and links add to it, on either side.
    expect(day('Graphs (1h) #dsa 🔁 every week ⏫ 📅 2027-01-09 ✅ 2027-01-04 ^g1', '50m #dsa Graphs')).toEqual([['dsa', 50]]);
    expect(day('[[Notes/Graphs|Graphs]] 1h #dsa [priority:: high] %% 3h #os %%', '50m #dsa Graphs')).toEqual([['dsa', 50]]);
    // Another task, another subject, or no words to know it by.
    expect(day('1h #dsa Trees', '50m #dsa Graphs')).toEqual([['dsa', 110]]);
    expect(day('1h #os Graphs', '50m #dsa Graphs')).toEqual([['os', 60], ['dsa', 50]]);
    expect(day('1h #dsa', '50m #dsa Graphs')).toEqual([['dsa', 110]]);
  });

  it('takes a status of someone’s own for done when the Tasks plugin does', () => {
    const entry = { subject: 'dsa', minutes: 60 };
    expect(readStudy('- [d] 1h #dsa ✅ 2027-01-04', 'todo-row')).toMatchObject(entry);
    expect(readStudy('- [d] 1h #dsa [completion:: 2027-01-04]', 'todo-row')).toMatchObject(entry);
    expect(readStudy('- [d] 1h #dsa', 'todo-row', '✓d')).toMatchObject(entry);
    expect(readStudy('- [d] 1h #dsa', 'todo-row')).toBeNull();
    for (const status of [' ', '/', '-', '<', '>']) {
      expect(readStudy(`- [${status}] 1h #dsa ✅ 2027-01-04`, 'todo-row', status)).toBeNull();
    }
  });

  it('only goes by a date of completion that is a date, and that can be seen', () => {
    for (const date of [
      '[completion::]', '(completion:: soon)', '[completion:: 2027-01-04', '[completion:: 2027-01-04)', '✅ 2027-', '✅ 2027-01',
      '✅ 2027-02-31', '✅ 2027-01-041', '%% ✅ 2027-01-04 %%', '<!-- [completion:: 2027-01-04] -->', '%% ✅ 2027-01-04', '<!-- ✅ 2027-01-04',
    ]) {
      expect(readStudy(`- [w] 1h #dsa Graphs ${date}`, 'todo-row'), date).toBeNull();
    }
    for (const date of ['✅ 2027-01-04', '✅\uFE0F 2028-02-29 ^id', '(completion::2027-01-04)', '%% a %% ✅ 2027-01-04', '✅ 2027-02-31 ✅ 2027-01-04']) {
      expect(readStudy(`- [w] 1h #dsa Graphs ${date}`, 'todo-row'), date).toMatchObject({ subject: 'dsa', minutes: 60 });
    }
  });

  it('never counts what a comment hides, however many lines it has', () => {
    for (const [open, close] of [['<!--', '-->'], ['%%', '%%']] as const) {
      expect(total(`## Study\n- 1h Draft ${open} #secret\n  2h #secret ${close}\n`)).toEqual([]);
      expect(total(`## Study\n- Draft ${open} #secret\n2h #secret ${close}\n- 30m #os\n`)).toEqual([['os', 30]]);
      expect(total(`## Study\n- 1h #law\n\n${open}\n- 2h #secret\n${close}\n\n- 30m #os\n`)).toEqual([['law', 60], ['os', 30]]);
      expect(total(`## To-Do\n- [x] 1h #law Draft ${open} 5h #secret\n`)).toEqual([['law', 60]]);
    }
  });

  it('reads a line with a thousand dashes without keeping every part of it', () => {
    const line = (count: number): string => `- 25m #dsa Set${' – a'.repeat(count)}`;
    const ends = [...readStudy(line(1000), 'study-row')!.taskEnds!];
    expect(ends).toHaveLength(1001);
    expect(ends.slice(0, 3)).toEqual([5, 7, 9]); // Just how long each one is.
    const start = performance.now();
    expect(readStudy(line(50_000), 'study-row')!.taskEnds!.size).toBe(50_001); // Gigabytes, as text.
    expect(performance.now() - start).toBeLessThan(2000);
    expect(total(`## To-Do\n- [x] 1h #dsa Set${' – a'.repeat(999)}\n\n## Study\n${line(1000)}\n`)).toEqual([['dsa', 25]]);
  });

  it('tells sessions apart by the order of their words, and by dates that are part of them', () => {
    const both = (todo: string, study: string) => total(`## To-Do\n- [x] ${todo}\n\n## Study\n- ${study}\n`);
    expect(both('1h #lang English to French', '1h #lang French to English')).toEqual([['lang', 120]]);
    expect(both('1h #lang English to French', '1h #lang english  to French, orally')).toEqual([['lang', 60]]);
    expect(both('1h #dsa Set 31', '1h #dsa Set 3')).toEqual([['dsa', 120]]);
    expect(both('1h #hist Events 1947-08-15', '1h #hist Events 1950-01-26')).toEqual([['hist', 120]]);
    expect(both('1h #hist Events 1947-08-15 ✅ 2027-01-04', '1h #hist Events 1947-08-15')).toEqual([['hist', 60]]);
  });

  it.each([
    '➕ 2027-01-01',
    '✅ 2027-01-04',
    '❌ 2027-01-04',
    '📅 2027-01-04',
    '🗓️ 2027-01-04',
    '🛫 2027-01-02 ⏳ 2027-01-03',
    '[due:: 2027-01-04]',
    '(completion:: 2027-01-04)',
  ])('looks past %s, which the Tasks plugin keeps in a task', (dates) => {
    const note = `## To-Do\n- [x] 1h #hist ${dates} Partition ${dates}\n\n## Study\n- 1h #hist Partition ch 2\n`;
    expect(total(note)).toEqual([['hist', 60]]);
  });

  it('neither makes nor loses time when subjects share a minute', () => {
    const plan = (...tags: string[]) => total(`## Schedule\n${tags.map((tag) => `- 9:00-9:01 ${tag}\n`).join('')}`);
    const sum = (day: [string, number][]) => day.reduce((all, [, minutes]) => all + minutes, 0);
    expect(plan('#a', '#b')).toEqual([['a', 0.5], ['b', 0.5]]);
    expect(sum(plan('#a', '#b', '#c'))).toBeCloseTo(1, 9);
    expect(sum(plan('#a', '#b', '#c', '#d', '#e', '#f', '#g'))).toBeCloseTo(1, 9);
    const odd = total('## Schedule\n- 9:00-10:31 #a\n- 10:30-12:00 #b\n');
    expect(odd).toEqual([['a', 90.5], ['b', 89.5]]);
    expect(toHours(sum(odd))).toBe(3);
  });

  describe('a block that runs past midnight', () => {
    const later = { date: '2027-01-09', minutes: 0 };
    const read = (rows: string) => extractSectionDetails(rows).study;
    /** What each of the days comes to, knowing the ones around it. */
    const days = (notes: string[], now = later) => {
      const entries = notes.map(read);
      return entries.map((entry, index) =>
        studyOn(`2027-01-0${4 + index}`, entry, now, {
          before: entries[index - 1],
          after: entries[index + 1],
        }).map(({ subject, minutes }) => `${subject} ${minutes}`),
      );
    };
    const plan = (...rows: string[]) => `## Schedule\n${rows.map((row) => `- ${row}\n`).join('')}`;

    it('counts the time it has in common with the next day once', () => {
      expect(days([plan('23:00-02:00 #os'), plan('00:00-02:00 #os')])).toEqual([['os 180'], []]);
      expect(days([plan('23:00-03:00 #os'), plan('00:00-02:00 #os')])).toEqual([['os 120'], ['os 120']]);
      expect(days([plan('23:00-01:00 #os'), plan('00:00-02:00 #os')])).toEqual([['os 120'], ['os 60']]);
    });

    it('shares it between two subjects', () => {
      expect(days([plan('23:00-02:00 #os'), plan('00:00-02:00 #dsa')])).toEqual([['os 120'], ['dsa 60']]);
    });

    it('is seen the same from every day in a row of them', () => {
      const night = plan('22:00-02:00 #os', '01:00-02:00 #dsa');
      const all = days([night, night, night]);
      expect(all).toEqual([['os 210', 'dsa 60'], ['os 210', 'dsa 30'], ['os 240', 'dsa 30']]);
      // An hour and three nights of four have a block in them.
      expect(all.flat().reduce((sum, text) => sum + Number(text.split(' ')[1]), 0)).toBe(13 * 60);
    });

    it('leaves the next day alone when it does not reach it, or has the subject logged', () => {
      expect(days([plan('22:00-24:00 #os'), plan('00:00-02:00 #os')])).toEqual([['os 120'], ['os 120']]);
      const logged = `${plan('23:00-02:00 #os')}\n## Study\n- 1h #os\n`;
      expect(days([logged, plan('00:00-02:00 #os')])).toEqual([['os 60'], ['os 120']]);
    });

    it('still waits for its end', () => {
      const notes = [plan('23:00-03:00 #os'), plan('00:00-02:00 #os')];
      expect(days(notes, { date: '2027-01-05', minutes: 119 })).toEqual([[], []]);
      expect(days(notes, { date: '2027-01-05', minutes: 120 })).toEqual([[], ['os 120']]);
      expect(days(notes, { date: '2027-01-05', minutes: 180 })).toEqual([['os 120'], ['os 120']]);
    });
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
