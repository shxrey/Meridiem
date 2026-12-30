import { describe, expect, it } from 'vitest';
import {
  extractSectionDetails,
  insertScratchpadLine,
  insertTodoLines,
  tasksToPull,
} from '../src/core/rollover';

const SAMPLE_NOTE = `---
date: 2027-01-04
type: meridiem-daily
---

# Monday, January 4, 2027

## Big 3
- [x] **01** Finish core engine
- [ ] **02** Review PRs
- [ ] **03** 

## To-Do
- [x] Morning walk
- [ ] Buy whey isolate
- [ ] 

## Scratchpad
- 

## Check-in
- **Win:** Zero missed commits
- **Tomorrow:** Polish UI

## Pictures
- **Win:** Ignore this later section line
`;

const NO_EXTRAS = { schedule: [], spent: null, study: [], journal: [], pictures: [] };

describe('extractSectionDetails', () => {
  it('extracts Big 3 counts, unchecked items without Big 3 prefix, and check-in bullets', () => {
    const details = extractSectionDetails(SAMPLE_NOTE);
    expect(details).toEqual({
      win: 'Zero missed commits',
      tomorrow: 'Polish UI',
      big3Done: 1,
      big3Total: 2,
      unchecked: [
        { section: 'big3', text: 'Review PRs', raw: '- [ ] **02** Review PRs' },
        { section: 'todo', text: 'Buy whey isolate', raw: '- [ ] Buy whey isolate' },
      ],
      tasks: ['Finish core engine', 'Review PRs', 'Morning walk', 'Buy whey isolate'],
      ...NO_EXTRAS,
    });
  });

  it('handles missing check-in section, blank check-in values, and code fences inside check-in', () => {
    expect(extractSectionDetails('# Plain\n## Big 3\n- [ ] **01** \n')).toEqual({
      win: '',
      tomorrow: '',
      big3Done: 0,
      big3Total: 0,
      unchecked: [],
      tasks: [],
      ...NO_EXTRAS,
    });

    const withFence = [
      '## Check-in',
      '```md',
      '- **Win:** fenced win',
      '```',
      '- **Win:** real win',
      '- **Win:** duplicate win',
      '- **Tomorrow:** real tomorrow',
      '- **Tomorrow:** duplicate tomorrow',
      '## Pictures',
    ].join('\n');
    expect(extractSectionDetails(withFence)).toMatchObject({
      win: 'real win',
      tomorrow: 'real tomorrow',
    });

    const emptyCheckinEnd = '## Check-in\n- **Win:** Only win\n';
    expect(extractSectionDetails(emptyCheckinEnd)).toMatchObject({
      win: 'Only win',
      tomorrow: '',
    });
  });

  it('ignores non-matching lines gracefully', () => {
    const text = '## Check-in\njust a note\n';
    expect(extractSectionDetails(text)).toMatchObject({ win: '', tomorrow: '' });
  });
});

describe('insertTodoLines', () => {
  it('returns text unchanged when all items are blank', () => {
    expect(insertTodoLines(SAMPLE_NOTE, ['', '   '])).toBe(SAMPLE_NOTE);
  });

  it('inserts items before trailing empty placeholder tasks and preserves LF', () => {
    const updated = insertTodoLines(SAMPLE_NOTE, ['Task A', '  Task B  ', ' ']);
    expect(updated).toContain(
      '- [x] Morning walk\n- [ ] Buy whey isolate\n- [ ] Task A\n- [ ] Task B\n- [ ] \n\n## Scratchpad',
    );
  });

  it('inserts right under an empty To-Do heading and preserves CRLF', () => {
    const crlf = '## To-Do\r\n- [ ] \r\n\r\n## Scratchpad\r\n- \r\n';
    const updated = insertTodoLines(crlf, ['Rollover 1']);
    expect(updated).toBe('## To-Do\r\n- [ ] Rollover 1\r\n- [ ] \r\n\r\n## Scratchpad\r\n- \r\n');
  });

  it('handles To-Do section at end of file with no placeholders', () => {
    expect(insertTodoLines('## To-Do\n', ['Alpha'])).toBe('## To-Do\n- [ ] Alpha\n');
  });

  it('appends a new To-Do section when missing', () => {
    expect(insertTodoLines('', ['First'])).toBe('## To-Do\n- [ ] First\n');
    expect(insertTodoLines('# Note', ['First'])).toBe('# Note\n\n## To-Do\n- [ ] First');
    expect(insertTodoLines('# Note\n', ['First'])).toBe('# Note\n\n## To-Do\n- [ ] First\n');
  });
});

describe('tasksToPull', () => {
  it('leaves out what today already has, ticked or not, and repeats nothing', () => {
    const open = (...texts: string[]) =>
      extractSectionDetails(
        `## To-Do\n${texts.map((text) => `- [ ] ${text}\n`).join('')}`,
      ).unchecked.map(({ text }) => text);
    const { tasks } = extractSectionDetails(SAMPLE_NOTE);
    const yesterday = open('Morning walk', 'Call the bank', 'Review PRs', 'Call the bank');
    expect(tasksToPull(yesterday, tasks)).toEqual(['Call the bank']);
    expect(tasksToPull(yesterday, [...tasks, 'Call the bank'])).toEqual([]);
  });

  it('sees through case, spacing and the dates the Tasks plugin adds by itself', () => {
    for (const present of [
      'review  Flashcards',
      'Review flashcards ✅ 2026-12-30',
      'Review flashcards ➕ 2026-12-29 ❌ 2026-12-30',
      'Review flashcards [completion:: 2026-12-30]',
      'Review flashcards (created:: 2026-12-29)',
    ]) {
      expect(tasksToPull(['Review flashcards'], [present])).toEqual([]);
    }
    expect(tasksToPull(['Gym', 'gym'], [])).toEqual(['Gym']);
  });

  it('keeps tasks apart when their own words or due dates differ', () => {
    expect(tasksToPull(['Pay rent 📅 2027-01-30'], ['Pay rent 📅 2026-12-30'])).toHaveLength(1);
    expect(tasksToPull(['Read [notes]'], ['Read (book)'])).toHaveLength(1);
    expect(tasksToPull(['Read [created:: chapter 1]'], ['Read [created:: chapter 2]'])).toHaveLength(1);
    expect(tasksToPull(['Call [completion:: by Sam]'], ['Call'])).toHaveLength(1);
    expect(tasksToPull(['Pay (due:: 2027-01-30)'], ['Pay (due:: 2026-12-30)'])).toHaveLength(1);
  });
});

describe('text with line breaks', () => {
  const NOTE = '## To-Do\n- [ ] \n\n## Scratchpad\n- \n';

  it('stays one list item, so it cannot start a section of its own', () => {
    for (const text of ['a\n## Check-in\n- b', 'a\r\n## Check-in\r\n- b', 'a\r## Check-in\r- b']) {
      expect(insertTodoLines(NOTE, [text])).toBe(
        '## To-Do\n- [ ] a ## Check-in - b\n- [ ] \n\n## Scratchpad\n- \n',
      );
      expect(insertScratchpadLine(NOTE, text, '09:42')).toBe(
        '## To-Do\n- [ ] \n\n## Scratchpad\n- 09:42 a ## Check-in - b\n',
      );
    }
  });
});

describe('insertScratchpadLine', () => {
  it('fills the blank bullet that Enter left behind, whatever its marker', () => {
    expect(insertScratchpadLine('## Scratchpad\n- one\n- \n\n## Check-in\n', 'two')).toBe(
      '## Scratchpad\n- one\n- two\n\n## Check-in\n',
    );
    expect(insertScratchpadLine('## Scratchpad\n* \n', 'one')).toBe('## Scratchpad\n- one\n');
  });

  it('returns text unchanged for blank lines', () => {
    expect(insertScratchpadLine(SAMPLE_NOTE, '   ')).toBe(SAMPLE_NOTE);
  });

  it('replaces a lone empty dash placeholder and supports optional timestamp', () => {
    expect(insertScratchpadLine(SAMPLE_NOTE, 'Quick thought', '09:42')).toContain(
      '## Scratchpad\n- 09:42 Quick thought\n\n## Check-in',
    );
    expect(insertScratchpadLine(SAMPLE_NOTE, 'Plain thought')).toContain(
      '## Scratchpad\n- Plain thought\n\n## Check-in',
    );
    expect(insertScratchpadLine(SAMPLE_NOTE, 'Blank stamp', '   ')).toContain(
      '## Scratchpad\n- Blank stamp\n\n## Check-in',
    );
  });

  it('appends after existing Scratchpad lines and skips frontmatter/fences when locating heading', () => {
    const text = [
      '---',
      'title: scratchpad',
      '---',
      '```md',
      '## Scratchpad',
      '```',
      '## Scratchpad',
      '- existing entry',
      '',
      '## Check-in',
    ].join('\n');
    expect(insertScratchpadLine(text, 'second')).toContain(
      '## Scratchpad\n- existing entry\n- second\n\n## Check-in',
    );

    const singleNonEmpty = '## Scratchpad\n- filled\n';
    expect(insertScratchpadLine(singleNonEmpty, 'next')).toBe(
      '## Scratchpad\n- filled\n- next\n',
    );
  });

  it('creates Scratchpad when missing and ignores headings inside frontmatter/fences', () => {
    expect(insertScratchpadLine('', 'Idea')).toBe('## Scratchpad\n- Idea\n');
    expect(insertScratchpadLine('# Note', 'Idea')).toBe('# Note\n\n## Scratchpad\n- Idea');
    expect(insertScratchpadLine('# Note\n', 'Idea')).toBe('# Note\n\n## Scratchpad\n- Idea\n');

    const emptyScratchpad = '## Scratchpad\n';
    expect(insertScratchpadLine(emptyScratchpad, 'First')).toBe('## Scratchpad\n- First\n');
  });
});

describe('text with the line breaks only some programs see', () => {
  it('becomes one plain line when it is added', () => {
    for (const mark of ['\u2028', '\u2029', '\u0085', '\v', '\f']) {
      expect(insertTodoLines('## To-Do\n', [`Call${mark}home`])).toBe('## To-Do\n- [ ] Call home\n');
    }
  });

  it('is still read when it is already in a note', () => {
    const note = '## Big 3\n- [x] **01** Ship\u2028it\n\n## To-Do\n- [ ] Call\u2028home\n';
    const { tasks, big3Done, unchecked } = extractSectionDetails(note);
    expect(tasks).toEqual(['Ship\u2028it', 'Call\u2028home']);
    expect(big3Done).toBe(1);
    expect(unchecked).toHaveLength(1);
    expect(tasksToPull(['Call home'], tasks)).toEqual([]);
  });
});

describe('a code fence that is never closed', () => {
  it('gets new lines in front of it, where they are not code', () => {
    const inside = '## To-Do\n- [ ] a\n\n~~~\ncode\n';
    expect(insertTodoLines(inside, ['b'])).toBe('## To-Do\n- [ ] a\n- [ ] b\n\n~~~\ncode\n');
    const above = '# Day\n```js\ncode\n\n## To-Do\n- [ ] a\n';
    expect(insertTodoLines(above, ['b'])).toBe(above.replace('```js', '\n## To-Do\n- [ ] b\n\n```js'));
    expect(insertScratchpadLine('~~~\ncode', 'x')).toBe('## Scratchpad\n- x\n\n~~~\ncode');
  });
});
