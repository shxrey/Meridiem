import { describe, expect, it } from 'vitest';
import { noteContent } from '../src/core/daily';
import { PROFILES, currentProfile, profileSettings } from '../src/core/profiles';
import { extractSectionDetails, insertBullet } from '../src/core/rollover';
import {
  addSections,
  readPrompts,
  readSections,
  sectionTotal,
  type NotePlan,
} from '../src/core/sections';

const OFF = { schedule: false, study: false, expenses: false, journal: false };
const FULL: NotePlan = {
  sections: { schedule: true, study: true, expenses: true, journal: true },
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
      .replace('**Tomorrow:** ', '**Tomorrow:** Rest');
    expect(extractSectionDetails(note)).toMatchObject({
      win: 'Shipped',
      tomorrow: 'Rest',
      spent: 160,
      study: [
        { subject: 'os', minutes: 90, plannedUntil: 630 },
        { subject: 'dbms', minutes: 60, plannedUntil: null },
        { subject: 'dsa', minutes: 90, plannedUntil: null },
      ],
      journal: [{ prompt: 'Intention', text: 'Calm' }],
    });
  });

  it('prefers the check-in when both places have an answer', () => {
    const note = '## Journal\n- **Win:** Later\n\n## Check-in\n- **Win:** \n- **win:** First\n';
    expect(extractSectionDetails(note)).toMatchObject({ win: 'First', journal: [] });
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
