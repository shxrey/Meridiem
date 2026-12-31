import { describe, expect, it } from 'vitest';
import {
  answerEdit,
  answerMarkdown,
  cursorAfter,
  readJournal,
  shownAnswer,
  toOneLine,
  writeAnswer,
} from '../src/core/journal';

const NOTE = `# Friday

## Journal
### Morning
- **Intention:** Finish the lab file
- **Gratitude:** 

### Evening
- **Win:** Shipped it
- **Lesson:**
- **Tomorrow:** Start early

## Check-in
`;
const read = (text: string) => readJournal(text.split('\n'));
const shape = (text: string) =>
  read(text).map(({ parts }) => parts.map(({ title, fields }) => [title, ...fields.map(({ prompt }) => prompt)]));
const journal = (body: string): string => `## Journal\n${body}\n\n## Check-in\n`;
const WIN = 'evening\nwin\n0/1';

describe('readJournal', () => {
  it('shows the morning and the evening as one card, from its first line to its last', () => {
    const [card, ...others] = read(NOTE);
    expect(others).toEqual([]);
    expect([card!.first, card!.last]).toEqual([3, 10]);
    expect(card!.parts.map(({ title }) => title)).toEqual(['Morning', 'Evening']);
    expect(card!.parts[1]!.fields).toEqual([
      { key: WIN, prompt: 'Win', text: 'Shipped it', line: 8, from: 11 },
      { key: 'evening\nlesson\n0/1', prompt: 'Lesson', text: '', line: 9, from: 13 },
      { key: 'evening\ntomorrow\n0/1', prompt: 'Tomorrow', text: 'Start early', line: 10, from: 16 },
    ]);
  });

  it('takes prompts of one’s own, with the colon on either side of the bold', () => {
    expect(shape(journal('### Noon\n- **What now?:** a\n* **Next**: b\n+ **Then:**c'))).toEqual([
      [['Noon', 'What now?', 'Next', 'Then']],
    ]);
  });

  it('keeps two of the same prompt apart', () => {
    const [card] = read(journal('### Evening\n- **Win:** a\n- **win:** b'));
    expect(card!.parts[0]!.fields.map(({ key }) => key)).toEqual([
      'evening\nwin\n0/2',
      'evening\nwin\n1/2',
    ]);
  });

  it('keeps two parts with the same title apart', () => {
    const [card] = read(journal('### Evening\n- **Win:** a\n\n### evening\n- **Win:** b'));
    expect(card!.parts.map(({ key }) => key)).toEqual(['evening\n0/2', 'evening\n1/2']);
    expect(card!.parts.flatMap(({ fields }) => fields.map(({ key }) => key))).toEqual([
      'evening\nwin\n0/2',
      'evening\nwin\n1/2',
    ]);
  });

  it('is nothing without a journal, or without prompts in it', () => {
    expect(read('# Friday\n\n## To-Do\n- [ ] a\n')).toEqual([]);
    expect(read(journal('Just some words.'))).toEqual([]);
    expect(read(journal('### Morning\n\n### Evening'))).toEqual([]);
    expect(read(journal('- **Win:** not under a heading of its own'))).toEqual([]);
  });

  it('leaves a list with more than prompts in it to the note', () => {
    for (const more of ['  - nested', '- a plain item', '1. a number', '  goes on here', 'lazily goes on']) {
      expect(shape(journal(`### Morning\n- **Intention:** a\n${more}\n\n### Evening\n- **Win:** b`))).toEqual([
        [['Evening', 'Win']],
      ]);
      expect(shape(journal(`### Morning\n- **Intention:** a\n\n### Evening\n- **Win:** b\n${more}`))).toEqual([
        [['Morning', 'Intention']],
      ]);
    }
    const [card] = read(journal('### Morning\n- **Intention:** a\n\n### Evening\n- **Win:** b\n- c'));
    expect([card!.first, card!.last]).toEqual([1, 2]);
  });

  it('ends a card at a text of its own, and starts another one after it', () => {
    const body = '### Morning\n- **Intention:** a\n\nA free thought.\n\n### Evening\n- **Win:** b';
    expect(shape(journal(body))).toEqual([[['Morning', 'Intention']], [['Evening', 'Win']]]);
  });

  it('ends a card at a heading it can’t show', () => {
    for (const heading of ['#### Smaller', '### With [[a link]]', '### Empty']) {
      const body = `### Morning\n- **Intention:** a\n\n${heading}\n\n### Evening\n- **Win:** b`;
      expect(shape(journal(body))).toEqual([[['Morning', 'Intention']], [['Evening', 'Win']]]);
    }
  });

  it('doesn’t take what is in a comment or in code for a prompt', () => {
    expect(read(journal('### Morning\n%%\n- **Intention:** a\n%%'))).toEqual([]);
    expect(read(journal('### Morning\n```\n- **Intention:** a\n```'))).toEqual([]);
    for (const [open, close] of [['<!--', '-->'], ['%%', '%%']]) {
      const secret = '- **Intention:** ![](https://example.com/secret.png)';
      expect(read(journal(`### Morning\n${open}\n${secret}\n${close}`))).toEqual([]);
      expect(shape(journal(`### Morning\n- **Gratitude:** a\n\n${open}\n${secret}\n${close}`))).toEqual([
        [['Morning', 'Gratitude']],
      ]);
    }
    expect(read(journal('### Morning\n<!-- a\n- **Intention:** b --> c'))).toEqual([]);
    expect(read(journal('### Morning\n- **Inten<!-- a -->tion:** b'))).toEqual([]);
    expect(read('%%\n## Journal\n### Morning\n- **Intention:** a\n%%')).toEqual([]);
  });

  it('goes on below a comment with a heading in it', () => {
    for (const [open, close] of [['%%', '%%'], ['<!--', '-->']]) {
      const body = `### Morning\n- **Intention:** a\n\n${open}\n## Archived\n- **Win:** old\n${close}\n\n### Evening\n- **Win:** b`;
      expect(shape(journal(body))).toEqual([[['Morning', 'Intention']], [['Evening', 'Win']]]);
    }
  });
});

describe('answerEdit', () => {
  const lines = NOTE.split('\n');

  it('changes no more than what is different', () => {
    expect(answerEdit(lines, WIN, 'Shipped all of it')).toEqual({ line: 8, from: 19, to: 19, insert: 'all of ' });
    expect(answerEdit(lines, WIN, 'it')).toEqual({ line: 8, from: 11, to: 19, insert: '' });
    expect(answerEdit(lines, WIN, 'Shipped it')).toEqual({ line: 8, from: 21, to: 21, insert: '' });
  });

  it('puts a space in front of the first word when there is none', () => {
    expect(answerEdit(lines, 'evening\nlesson\n0/1', 'Rest')).toMatchObject({ from: 13, to: 13, insert: ' Rest' });
    expect(answerEdit(lines, 'morning\ngratitude\n0/1', 'Tea')).toMatchObject({ insert: 'Tea' });
  });

  it('is nothing when the prompt is gone', () => {
    expect(answerEdit(lines, 'evening\nmood\n0/1', 'x')).toBeNull();
  });
});

describe('writeAnswer', () => {
  const win = (answer: string, was = 'Shipped it') => ({ key: WIN, was, answer });

  it('writes plain Markdown and leaves every other line alone, also with Windows line ends', () => {
    const after = NOTE.replace('Shipped it', 'Two lines');
    expect(writeAnswer(NOTE, win('Two\nlines'))).toEqual({ text: after, refused: null });
    const windows = NOTE.replace(/\n/g, '\r\n');
    expect(writeAnswer(windows, win('b')).text).toBe(windows.replace('Shipped it', 'b'));
  });

  it('writes nothing when the prompt is gone', () => {
    expect(writeAnswer('# Friday\n', win('x'))).toEqual({ text: '# Friday\n', refused: 'gone' });
  });

  it('never writes over an answer that changed in the meantime', () => {
    expect(writeAnswer(NOTE, win('Mine', 'Older'))).toEqual({ text: NOTE, refused: 'changed' });
    // Unless both say the same by now.
    expect(writeAnswer(NOTE, win('Shipped it', 'Older'))).toEqual({ text: NOTE, refused: null });
  });

  it('finds the right one of two when the other is deleted, or none', () => {
    const both = journal('### Evening\n- **Win:** a\n- **Win:** b');
    const first = { key: 'evening\nwin\n0/2', was: 'a' };
    const second = { key: 'evening\nwin\n1/2', was: 'b' };
    expect(writeAnswer(both, { ...second, answer: 'c' }).text).toBe(both.replace('** b', '** c'));
    const left = both.replace('- **Win:** a\n', '');
    expect(writeAnswer(left, { ...first, answer: 'c' })).toEqual({ text: left, refused: 'gone' });
    expect(writeAnswer(left, { ...second, answer: 'c' })).toEqual({ text: left.replace('** b', '** c'), refused: null });
    // Two that say what it said: nobody can tell which one it was.
    const more = both.replace('- **Win:** b', '- **Win:** b\n- **Win:** b');
    expect(writeAnswer(more, { ...second, answer: 'c' })).toEqual({ text: more, refused: 'gone' });
  });
});

describe('cursorAfter', () => {
  it('goes behind what an undo or a redo changed', () => {
    expect(cursorAfter('one two', 7, 'one ')).toBe(4);
    expect(cursorAfter('one ', 4, 'one two')).toBe(7);
    expect(cursorAfter('abXc', 0, 'abc')).toBe(2);
    expect(cursorAfter('abc', 0, 'abXc')).toBe(3);
  });

  it('stays where the typing was in a row of the same letters', () => {
    expect(cursorAfter('aaa', 3, 'aa')).toBe(2);
    expect(cursorAfter('aa', 2, 'aaa')).toBe(3);
    expect(cursorAfter('aaa', 1, 'aa')).toBe(0);
    expect(cursorAfter('aa', 0, 'aaa')).toBe(1);
  });
});

describe('toOneLine', () => {
  it('turns every kind of line break into a space', () => {
    expect(toOneLine('a\r\nb\rc\nd\u2028e')).toBe('a b c d e');
  });
});

describe('answerMarkdown', () => {
  it('is nothing for plain words', () => {
    expect(answerMarkdown('Shipped it, 2 of 3!')).toBeNull();
    expect(answerMarkdown('# 1 again')).toBeNull();
  });

  it('is the text when there is something to draw', () => {
    for (const text of ['see [[Other note]]', '*so* good', 'read #physics', 'https://example.com']) {
      expect(answerMarkdown(` ${text} `)).toBe(text);
    }
  });

  it('starts no list, heading or quote, which it doesn’t behind a prompt', () => {
    expect(answerMarkdown('1. *a*')).toBe('1\\. *a*');
    expect(answerMarkdown('- *a*')).toBe('\\- *a*');
    expect(answerMarkdown('# *a*')).toBe('\\# *a*');
    expect(answerMarkdown('> *a*')).toBe('\\> *a*');
  });

  it('leaves out comments, and with them what they would load', () => {
    const image = '![](https://example.com/secret.png)';
    expect(answerMarkdown(`<!-- ${image} --> Rest`)).toBe('Rest');
    expect(answerMarkdown(`Rest %% ${image} %%`)).toBe('Rest');
    expect(answerMarkdown(`*Rest* <!-- ${image}`)).toBe('*Rest*');
    expect(answerMarkdown(`<!-- ${image} -->`)).toBe('');
    expect(shownAnswer(' Rest <!-- a --> well ')).toBe('Rest well');
    expect(shownAnswer('`<!--` a')).toBe('`<!--` a');
  });
});
