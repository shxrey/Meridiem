import { describe, expect, it } from 'vitest';
import { noteContent } from '../src/core/daily';
import {
  big3Marker,
  classifyLines,
  dayExcerpt,
  enterEdit,
  isDailyText,
  type EnterEdit,
} from '../src/core/tasks';

/** Marks the cursor with `|`, presses Enter, and returns the text with the cursor marked again. */
function press(marked: string): string | null {
  const before = marked.slice(0, marked.indexOf('|')).split('\n');
  const text = marked.replace('|', '');
  const cursor = { line: before.length - 1, ch: before.at(-1)!.length };
  const edit = enterEdit(text.split('\n'), cursor);
  if (!edit) return null;
  const lines = apply(text, edit).split('\n');
  const { line, ch } = edit.cursor;
  lines[line] = `${lines[line]!.slice(0, ch)}|${lines[line]!.slice(ch)}`;
  return lines.join('\n');
}

function apply(text: string, { insert, at }: EnterEdit): string {
  const lines = text.split('\n');
  const offset = lines.slice(0, at.line).reduce((sum, line) => sum + line.length + 1, 0) + at.ch;
  return text.slice(0, offset) + (insert ?? '') + text.slice(offset);
}

describe('Enter in To-Do', () => {
  it('adds a task after a filled one and after an empty one', () => {
    expect(press('## To-Do\n- [ ] Read|')).toBe('## To-Do\n- [ ] Read\n- [ ] |');
    expect(press('## To-Do\n- [ ] |')).toBe('## To-Do\n- [ ] \n- [ ] |');
    expect(press('## To-Do\n- [ ]|')).toBe('## To-Do\n- [ ]\n- [ ] |');
  });

  it('starts the new task unchecked, keeping indent and bullet', () => {
    expect(press('## To-Do\n  * [x] Done|')).toBe('## To-Do\n  * [x] Done\n  * [ ] |');
  });

  it('splits a task at the cursor', () => {
    expect(press('## To-Do\n- [ ] Read| notes')).toBe('## To-Do\n- [ ] Read\n- [ ] | notes');
  });

  it('opens a blank task above when the cursor is at the start', () => {
    expect(press('## To-Do\n- [x] |Read')).toBe('## To-Do\n- [ ] \n- [x] |Read');
    expect(press('## To-Do\n|- [x] Read')).toBe('## To-Do\n- [ ] \n- [x] |Read');
  });

  it('never splits the checkbox itself', () => {
    expect(press('## To-Do\n- [| ] ')).toBe('## To-Do\n- [ ] \n- [ ] |');
  });

  it('leaves plain bullets, blank lines and other sections to the editor', () => {
    expect(press('## To-Do\n- plain|')).toBeNull();
    expect(press('## To-Do\n|')).toBeNull();
    expect(press('## Scratchpad\n- [ ] thing|')).toBeNull();
    expect(press('## To-Do\n- [ ] a\n## Later\n- [ ] b|')).toBeNull();
  });
});

describe('classifyLines', () => {
  it('leaves out what is in a comment, and code only when it has a fence', () => {
    const note = '## To-Do\n- [ ] a\n\n        - [ ] deep\n%%\n- [ ] b\n## Later\n%%\n- [ ] c %% d %%\n- [%%x%%] e';
    expect(classifyLines(note.split('\n'))).toEqual([
      'todo-heading',
      'todo-row',
      null,
      'todo-row',
      null,
      null,
      null,
      null,
      'todo-row',
      null,
    ]);
  });
});

describe('Enter in Big 3', () => {
  const note = '## Big 3\n- [ ] **01** Ship\n- [ ] **02** Lift\n- [ ] **03** \n\n## To-Do\n';

  it('steps down the rows without changing the text', () => {
    expect(press(note.replace('Ship', 'Sh|ip'))).toBe(note.replace('Lift', 'Lift|'));
    expect(press(note.replace('Lift', 'Lift|'))).toBe(note.replace('**03** ', '**03** |'));
  });

  it('continues to the first open To-Do, or the first To-Do when all are filled', () => {
    const last = note.replace('**03** ', '**03** |');
    expect(press(`${last}- [ ] a\n- [ ] `)).toBe(`${note}- [ ] a\n- [ ] |`);
    expect(press(`${last}- [ ] a\n- [ ] b`)).toBe(`${note}- [ ] a|\n- [ ] b`);
  });

  it('stays put when there is nowhere to go', () => {
    expect(press(note.replace('**03** ', '**03** |'))).toBe(note.replace('**03** ', '**03** |'));
  });
});

describe('classifyLines', () => {
  it('recognizes the sections of a new note', () => {
    const roles = classifyLines(noteContent('2027-01-01').split('\n'));
    expect(roles.filter(Boolean)).toEqual([
      'big3-heading',
      'big3-row',
      'big3-row',
      'big3-row',
      'todo-heading',
      'todo-row',
      'checkin-heading',
      'checkin-row',
      'checkin-row',
    ]);
  });

  it('forgives heading spelling and keeps sub-headings inside their section', () => {
    expect(classifyLines(['## ✅ To Do ##', '### Today', '- [ ] a', '# New', '- [ ] b'])).toEqual([
      'todo-heading',
      null,
      'todo-row',
      null,
      null,
    ]);
  });

  it('ignores headings and tasks inside code blocks', () => {
    expect(
      classifyLines(['````md', '## To-Do', '```', '- [ ] a', '````', '## To-Do', '~~~', '- [ ] b']),
    ).toEqual([null, null, null, null, null, 'todo-heading', null, null]);
  });

  it('handles an empty document', () => {
    expect(classifyLines([])).toEqual([]);
  });
});

describe('isDailyText', () => {
  it('accepts either marker, in any YAML style', () => {
    expect(isDailyText(noteContent('2027-01-01'))).toBe(true);
    expect(isDailyText('---\ntype: "meridiem-daily"\n---\n')).toBe(true);
    expect(isDailyText('---\r\ncssclasses: [wide, meridiem-daily]\r\n---\r\n')).toBe(true);
    expect(isDailyText('---\ncssclasses:\n  - wide\n  - meridiem-daily\n---')).toBe(true);
  });

  it('rejects everything else', () => {
    expect(isDailyText('')).toBe(false);
    expect(isDailyText('type: meridiem-daily')).toBe(false);
    expect(isDailyText('---\ntype: meridiem-daily\n')).toBe(false);
    expect(isDailyText('---\ntype: note\ntags:\n  - meridiem-daily\n---')).toBe(false);
    expect(isDailyText('---\ntype: meridiem-daily-old\n---\n')).toBe(false);
    expect(isDailyText('---\ntype: note\n---\ntype: meridiem-daily')).toBe(false);
  });
});

describe('big3Marker', () => {
  it('locates the number on a row', () => {
    expect(big3Marker('- [ ] **01** Ship')).toEqual({ from: 6, to: 13, label: '01' });
    expect(big3Marker('- [x] **3**')).toEqual({ from: 6, to: 11, label: '03' });
    expect(big3Marker('- [ ] Ship')).toBeNull();
  });
});

describe('dayExcerpt', () => {
  it('collects the win and the filled Big 3 rows', () => {
    const text = noteContent('2026-01-01')
      .replace('**01** ', '**01** Ship it')
      .replace('- [ ] **02** ', '- [x] **02** Lift')
      .replace('**Win:** ', '**Win:** First commit');
    expect(dayExcerpt(text)).toEqual({
      win: 'First commit',
      big3: [
        { text: 'Ship it', done: false },
        { text: 'Lift', done: true },
      ],
    });
  });

  it('is empty for an untouched note, a missing section or a missing win', () => {
    expect(dayExcerpt(noteContent('2026-01-01'))).toEqual({ win: '', big3: [] });
    expect(dayExcerpt('# Old note\n- **Win:** elsewhere')).toEqual({ win: '', big3: [] });
    expect(dayExcerpt('## Check-in\n- nothing')).toEqual({ win: '', big3: [] });
  });
});
