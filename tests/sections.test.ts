import { describe, expect, it } from 'vitest';
import { insertPictures } from '../src/core/pictures';
import { noteContent } from '../src/core/daily';
import { PROFILES, currentProfile, profileSettings } from '../src/core/profiles';
import { extractSectionDetails, insertBullet, insertTodoLines } from '../src/core/rollover';
import { dayExcerpt } from '../src/core/tasks';
import {
  addSections,
  readPrompts,
  readSections,
  sectionTotal,
  type NotePlan,
} from '../src/core/sections';

const OFF = { schedule: false, study: false, expenses: false, journal: false, pictures: false };
const FULL: NotePlan = {
  sections: { schedule: true, study: true, expenses: true, journal: true, pictures: true },
  morningPrompts: ['Intention', 'Gratitude'],
  eveningPrompts: ['Win', 'Lesson', 'Tomorrow'],
};
const headings = (text: string): string[] => text.match(/^## .+$/gm) ?? [];

describe('noteContent with sections', () => {
  it('is the same note as before with everything off', () => {
    const plan = { ...FULL, sections: OFF };
    expect(noteContent('2027-01-04', null, plan)).toBe(noteContent('2027-01-04'));
  });

  it('puts every section in its place, and asks nothing twice', () => {
    const note = noteContent('2027-01-04', 2200, FULL);
    expect(note.slice(note.indexOf('## Big 3'))).toBe(`## Big 3
- [ ] **01** 
- [ ] **02** 
- [ ] **03** 

## Schedule
- 

## To-Do
- [ ] 

## Study
- 

## Scratchpad
- 

## Expenses
- 

## Journal
### Morning
- **Intention:** 
- **Gratitude:** 

### Evening
- **Win:** 
- **Lesson:** 
- **Tomorrow:** 

## Check-in

## Pictures
`);
  });

  it('leaves the win in the check-in when the journal does not ask for it', () => {
    const note = noteContent('2027-01-04', null, { ...FULL, eveningPrompts: ['tomorrow'] });
    expect(note).toContain('## Check-in\n- **Win:** \n\n');
    expect(note).toContain('### Evening\n- **tomorrow:** \n');
  });

  it('starts a journal without prompts as a plain list', () => {
    const plan = { ...FULL, morningPrompts: [], eveningPrompts: [] };
    expect(noteContent('2027-01-04', null, plan)).toContain('## Journal\n- \n\n## Check-in\n- **Win:** \n');
  });
});

describe('addSections', () => {
  it('adds only what is missing and changes nothing else', () => {
    const before = noteContent('2027-01-04').replace('- **Win:** ', '- **Win:** Shipped');
    const { text, added } = addSections(before, FULL);
    expect(added).toEqual(['Schedule', 'Study', 'Expenses', 'Journal']);
    expect(headings(text)).toEqual(headings(noteContent('2027-01-04', null, FULL)));
    expect(text).toContain('### Evening\n- **Lesson:** \n\n## Check-in\n- **Win:** Shipped\n');
    expect(addSections(text, FULL)).toEqual({ text, added: [] });
  });

  it('only leaves out a prompt that the check-in asks', () => {
    const elsewhere = '## Scratchpad\n- **Gratitude:** x\n\n```\n- **Lesson:** x\n```\n\n## Check-in\n- **Win:** \n- \n';
    const { text } = addSections(elsewhere, FULL);
    expect(text).toContain('### Morning\n- **Intention:** \n- **Gratitude:** \n');
    expect(text).toContain('### Evening\n- **Lesson:** \n- **Tomorrow:** \n\n## Check-in');
  });

  it('stays in front of a code block that nobody closed, and adds nothing twice', () => {
    const open = '## To-Do\n- [ ] x\n\n```\ncode\n\n## Expenses\n- 5 example\n';
    const { text, added } = addSections(open, FULL);
    expect(added).toEqual(['Schedule', 'Study', 'Expenses', 'Journal', 'Pictures']);
    expect(text.endsWith(open.slice(open.indexOf('```')))).toBe(true);
    expect(addSections(text, FULL)).toEqual({ text, added: [] });
    const once = insertBullet(open, 'Expenses', '40 bus');
    const twice = insertBullet(once, 'Expenses', '60 tea');
    expect([once, twice].map((note) => extractSectionDetails(note).spent)).toEqual([40, 100]);
  });

  it('adds a heading for pictures without a blank bullet under it', () => {
    const plan = { ...FULL, sections: { ...OFF, pictures: true } };
    expect(addSections('# Mine\n\nText\n', plan)).toEqual({
      text: '# Mine\n\nText\n\n## Pictures\n',
      added: ['Pictures'],
    });
    expect(addSections(noteContent('2027-01-04'), plan).added).toEqual([]);
  });

  it('does not count a heading for pictures that is in a comment, as nothing else does', () => {
    const plan = { ...FULL, sections: { ...OFF, pictures: true } };
    const hidden = 'Text\n\n%%\n## Pictures\n![[a.png]]\n%%\n';
    const { text, added } = addSections(hidden, plan);
    expect([text, added]).toEqual([`${hidden}\n## Pictures\n`, ['Pictures']]);
    expect(addSections(text, plan).added).toEqual([]);
    expect(insertPictures(text, ['![[b.png]]'])).toBe(`${hidden}\n## Pictures\n![[b.png]]\n\n`);
    expect(addSections('%%\n## Pictures\n', plan).text).toBe('## Pictures\n\n%%\n## Pictures\n');
  });

  it('does not count any other heading in a comment either, nor add to a section there', () => {
    for (const [open, close] of [['%%', '%%'], ['<!--', '-->']]) {
      const hidden = `Text\n\n${open}\n## Journal\n- x\n## Expenses\n- 5 old\n## To-Do\n- [ ] old\n${close}\n`;
      const { text, added } = addSections(hidden, FULL);
      expect(added).toEqual(['Schedule', 'Study', 'Expenses', 'Journal', 'Pictures']);
      expect(text.startsWith(hidden)).toBe(true);
      expect(addSections(text, FULL).added).toEqual([]);
      const more = insertTodoLines(insertBullet(text, 'Expenses', '40 bus'), ['new']);
      expect(more.startsWith(hidden)).toBe(true);
      expect(extractSectionDetails(more)).toMatchObject({ spent: 40, tasks: ['new'] });
    }
  });

  it('puts no section inside a comment', () => {
    const hidden = 'Text\n\n%%\n## Check-in\n## Pictures\n%%\n';
    expect(addSections(hidden, { ...FULL, sections: { ...OFF, expenses: true } }).text).toBe(
      `${hidden}\n## Expenses\n- \n`,
    );
  });

  it('works in a note without any of the headings', () => {
    const plan = { ...FULL, sections: { ...OFF, expenses: true } };
    expect(addSections('# Mine\n', plan).text).toBe('# Mine\n\n## Expenses\n- \n');
    expect(addSections('## 💸 Expenses\n- 40 bus\n', plan).added).toEqual([]);
  });

  it('keeps Windows line endings', () => {
    const before = noteContent('2027-01-04').replace(/\n/g, '\r\n');
    expect(addSections(before, FULL).text).not.toMatch(/[^\r]\n/);
  });
});

describe('insertBullet', () => {
  it('fills the blank line that is waiting, then adds below', () => {
    const note = noteContent('2027-01-04', null, FULL);
    const once = insertBullet(note, 'Expenses', '120 eggs');
    expect(once).toBe(note.replace('## Expenses\n- \n', '## Expenses\n- 120 eggs\n'));
    expect(insertBullet(once, 'Expenses', '40 bus\n## Check-in')).toContain(
      '- 120 eggs\n- 40 bus ## Check-in\n\n## Journal',
    );
  });

  it('writes the section where it belongs when a note has none', () => {
    const text = insertBullet(noteContent('2027-01-04'), 'Expenses', '40 bus');
    expect(text).toContain('\n## Expenses\n- 40 bus\n\n## Check-in\n');
    expect(insertBullet('', 'Expenses', '40 bus')).toBe('## Expenses\n- 40 bus\n');
  });

  it('goes below a comment in its section, or in front of one that is never closed', () => {
    const note = '## Expenses\n- 5 tea\n\n%%\n## Archived\n%%\n\n## Next\n';
    expect(insertBullet(note, 'Expenses', '40 bus')).toBe(note.replace('%%\n\n## N', '%%\n- 40 bus\n\n## N'));
    expect(insertBullet('## Expenses\n- 5 tea\n\n%%\nlater\n', 'Expenses', '40 bus')).toBe(
      '## Expenses\n- 5 tea\n- 40 bus\n\n%%\nlater\n',
    );
  });

  it('goes below a code block in its section, whatever is in it', () => {
    const code = '```\n## Not a heading\n```\n';
    expect(insertBullet(`## Expenses\n${code}\n## Next\n`, 'Expenses', '5 tea')).toBe(
      `## Expenses\n${code}- 5 tea\n\n## Next\n`,
    );
  });

  it('does nothing without text', () => {
    expect(insertBullet('x', 'Expenses', ' \n ')).toBe('x');
  });
});

describe('extractSectionDetails with sections', () => {
  it('reads money, study time and the journal back', () => {
    const note = noteContent('2027-01-04', null, FULL)
      .replace('## Schedule\n- ', '## Schedule\n- 09:00-10:30 #os Paging')
      .replace('## To-Do\n- [ ] ', '## To-Do\n- [x] 1h #dbms Joins\n- [ ] 2h #dbms Later')
      .replace('## Study\n- ', '## Study\n- 1.5h #dsa Graphs')
      .replace('## Expenses\n- ', '## Expenses\n- 120 eggs\n- 40 bus')
      .replace('**Intention:** ', '**Intention:** Calm')
      .replace('**Win:** ', '**Win:** Shipped')
      .replace('**Tomorrow:** ', '**Tomorrow:** Rest')
      .concat('![[Photos/lake.jpg|Dawn]]\n');
    expect(extractSectionDetails(note)).toMatchObject({
      win: 'Shipped',
      tomorrow: 'Rest',
      spent: 160,
      study: [
        { subject: 'os', minutes: 90, planned: { start: 540, end: 630 } },
        { subject: 'dbms', minutes: 60, planned: null },
        { subject: 'dsa', minutes: 90, planned: null },
      ],
      schedule: [{ start: 540, end: 630, text: '#os Paging' }],
      journal: [{ prompt: 'Intention', text: 'Calm' }],
      pictures: [{ target: 'Photos/lake.jpg', caption: 'Dawn', web: false }],
    });
  });

  it('prefers the check-in when both places have an answer, and keeps the other one', () => {
    const note = (win: string): string =>
      `## Journal\n- **Win:** ${win}\n\n## Check-in\n- **Win:** \n- **win:** First\n`;
    expect(extractSectionDetails(note('Later'))).toMatchObject({
      win: 'First',
      journal: [{ prompt: 'Win', text: 'Later' }],
    });
    expect(extractSectionDetails(note('First'))).toMatchObject({ win: 'First', journal: [] });
  });

  it('does not take an answer out of a comment, which would hide the real one', () => {
    const note = (checkin: string): string => `## Journal\n- **Win:** Real\n\n## Check-in\n${checkin}\n`;
    for (const checkin of [
      '%%\n- **Win:** Old\n%%',
      '<!--\n- **Win:** Old\n-->',
      '- **Win:** %% Old %%',
      '- **Win:** <!-- Old -->',
    ]) {
      expect(extractSectionDetails(note(checkin))).toMatchObject({ win: 'Real', journal: [] });
      expect(dayExcerpt(note(checkin)).win).toBe('Real');
    }
    expect(extractSectionDetails(note('- **Win %% a %%:** Shipped <!-- b --> it')).win).toBe('Shipped it');
  });

  it('does not take an answer out of a code block', () => {
    const note = '## Journal\n- **Win:** Real\n\n## Check-in\n```\n- **Win:** Example\n```\n';
    expect(extractSectionDetails(note).win).toBe('Real');
  });

  it('keeps the same question from the morning and the evening apart', () => {
    const note = '## Journal\n### Morning\n- **Thanks:** Tea\n\n### Evening\n- **Thanks:** Sleep\n';
    expect(extractSectionDetails(note).journal).toEqual([
      { prompt: 'Thanks', text: 'Tea' },
      { prompt: 'Thanks', text: 'Sleep' },
    ]);
  });
});

describe('sectionTotal', () => {
  it('adds up money and time', () => {
    expect(sectionTotal('expenses-row', ['- 120 eggs', '- 40 bus'], '₹')).toBe('₹160');
    expect(sectionTotal('study-row', ['- 1.5h #dsa', '- 30m #os', '- notes'], '₹')).toBe('2 h');
  });

  it('points out lines that do not count', () => {
    expect(sectionTotal('expenses-row', ['- 120 eggs', '- bus 40'], '₹')).toBe(
      '₹120 · 1 line doesn’t start with an amount',
    );
    expect(sectionTotal('expenses-row', ['- eggs', '- bus 40'], '₹')).toBe(
      '2 lines don’t start with an amount',
    );
  });

  it('is blank for an empty or any other section', () => {
    expect(sectionTotal('expenses-row', ['- '], '₹')).toBe('');
    expect(sectionTotal('study-row', ['- '], '₹')).toBe('');
    expect(sectionTotal('todo-row', ['- [ ] 1h #dsa'], '₹')).toBe('');
  });
});

describe('saved settings', () => {
  it('reads section switches, off unless they are really on', () => {
    expect(readSections(null)).toEqual(OFF);
    expect(readSections({ schedule: true, study: 'yes', extra: true })).toEqual({
      ...OFF,
      schedule: true,
    });
  });

  it('cleans up prompts', () => {
    expect(readPrompts(undefined, ['Win'])).toEqual(['Win']);
    expect(readPrompts('Win')).toEqual([]);
    expect(readPrompts([' **Win:** ', 'win', '', 3, 'What went\nwell?'])).toEqual([
      'Win',
      'What went well?',
    ]);
    // Emptied on purpose stays empty; a list with nothing readable in it is damaged.
    expect(readPrompts([], ['Win'])).toEqual([]);
    expect(readPrompts([null, 5, ' '], ['Win'])).toEqual(['Win']);
    expect(readPrompts(['Lesson', 5], ['Win'])).toEqual(['Lesson']);
    expect(readPrompts(Array.from({ length: 12 }, (_, index) => `P${index}`))).toHaveLength(8);
  });
});

describe('starter profiles', () => {
  it('are told apart, and noticed once something changes', () => {
    for (const profile of PROFILES) {
      const settings = profileSettings(profile);
      expect(Object.keys(settings).sort()).toEqual(['logMealHistory', 'sections', 'showSleepAndWater']);
      expect(settings.sections).not.toBe(profile.sections);
      expect(currentProfile(settings)).toBe(profile);
    }
    const student = profileSettings(PROFILES[2]!);
    student.sections.journal = true;
    expect(currentProfile(student)).toBeNull();
  });
});
