import { describe, expect, it } from 'vitest';
import { readProse } from '../src/core/prose';

/** What is left of a note to read, with `·` for each comment. */
const prose = (note: string): string[] =>
  readProse(note.split('\n')).lines.map((line) => line.replaceAll('\0', '·'));
const end = (note: string): number => readProse(note.split('\n')).end;

// Checked against Obsidian 1.16.2: whatever its Reading view hides is hidden here too.
describe('comments', () => {
  it('hide whole lines from the start of one, over blank lines and headings', () => {
    expect(prose('a\n\n%%\n## Pictures\n\n![[a.png]]\n%% b\n\nc')).toEqual([
      'a', '', '·', '·', '·', '·', '· b', '', 'c',
    ]);
    expect(prose('text\n   %% note\nx\nend %% b')).toEqual(['text', '   ·', '·', '· b']);
  });

  it('only close in their own line when they start within one', () => {
    expect(prose('a %% b %% c %% d')).toEqual(['a · c %% d']);
    expect(prose('costs 100%% now\n\nb')).toEqual(['costs 100%% now', '', 'b']);
    expect(prose('a %% b\nc %% d')).toEqual(['a %% b', 'c %% d']);
    expect(prose('## Pictures %% b\nc\n%%\nd')).toEqual(['## Pictures %% b', 'c', '·', '·']);
    expect(prose('%% a %% b %%\nc')).toEqual(['· b %%', 'c']);
  });

  it('take more than two signs for something else, unless they close in the same line', () => {
    expect(prose('%%%\na\n%%%\nb')).toEqual(['%%%', 'a', '%%%', 'b']);
    expect(prose('%%%%\na')).toEqual(['·', 'a']);
  });

  it('are not found in code or behind a backslash, and hide code inside them', () => {
    expect(prose('`%%` a `%%`\n\\%% b %%')).toEqual(['`%%` a `%%`', '\\%% b %%']);
    expect(prose('```\n%%\n```\na')).toEqual(['', '', '', 'a']);
    expect(prose('%%\n```\n%%\na')).toEqual(['·', '·', '·', 'a']);
    expect(prose('%% `%%` a')).toEqual(['·` a']);
  });

  it('in a list run on over the lines right below, and end with their item', () => {
    expect(prose('- a\n  %%\n  b\n\n  c\n- d')).toEqual(['- a', '  ·', '·', '·', '·', '- d']);
    expect(prose('- %% a\n- b\n1. %%\n   c\n   %%\n2. d')).toEqual([
      '- ·', '- b', '1. ·', '·', '·', '2. d',
    ]);
    expect(prose('- %% a\nb\n\nc')).toEqual(['- ·', '·', '·', 'c']);
    expect(prose('- %% a\n## b')).toEqual(['- ·', '## b']);
    // Two marks in one line are text, so the first one closes it. A single one starts anew.
    expect(prose('- %% a\n%% b %%')).toEqual(['- ·', '· b %%']);
    expect(end('- %% a\n%% b')).toBe(1);
    expect(prose('> %%\n> a\n> %%\nb')).toEqual(['> ·', '·', '·', 'b']);
  });

  it('end a list they are not part of', () => {
    expect(prose('- a\n%%\nb\n- c %%\n\n    d')).toEqual(['- a', '·', '·', '·', '', '']);
  });

  it('of HTML start anywhere, and run on until they close', () => {
    expect(prose('a <!-- b\n\n## Pictures\n--> c <!-- d --> e')).toEqual(['a ·', '·', '·', '· c · e']);
    expect(prose('- a <!-- b\nc --> d')).toEqual(['- a ·', '· d']);
    expect(prose('a <!-- %% --> b\n%% <!-- %% c')).toEqual(['a · b', '· c']);
  });

  it('of HTML at the start of a line take the rest of their last line with them', () => {
    expect(prose('<!-- a --> b\n    c')).toEqual(['·', '']);
    expect(prose('- <!-- a\n--> b %% c\nd')).toEqual(['- ·', '·', 'd']);
  });

  it('of HTML within a text never close once one of several lines starts in them', () => {
    for (const note of ['a <!-- b\n%%\nc -->\n\nd', '- a\n<!-- b\n%%\nc -->\n\nd', '- <!-- b\n%%\nc -->\n\nd']) {
      expect(end(note), note).toBe(note.split('\n').findIndex((line) => line.includes('<!--')));
    }
    for (const note of ['<!-- b\n%%\nc -->\n\nd', 'a\n<!-- b\n%%\nc -->\n\nd', '- a\n  <!-- b\n  %%\n  c -->\n\nd']) {
      expect(end(note), note).toBe(note.split('\n').length);
      expect(prose(note).at(-1), note).toBe('d');
    }
  });

  it('end their list item for what comes after them too', () => {
    expect(prose('- a\n  %%\n\nb\n  %%\n\nc')).toEqual(['- a', '  ·', '·', 'b', '  ·', '·', '·']);
  });

  it('are found next to backticks of which one is escaped', () => {
    expect(prose('\\``` <!-- a --> b')).toEqual(['\\``` · b']);
    expect(prose('\\``` <!-- a --> `` b')).toEqual(['\\``` <!-- a --> `` b']);
  });

  it('are found in one go, however many there are in a line', () => {
    for (const part of [
      'a <!--x-->',
      '<!--x-->',
      '%%x%%',
      'a %%x%% ',
      '> ',
      '- ',
      '`',
      '`a``',
      '%% `',
      '``` ',
    ]) {
      const line = part.repeat(20_000);
      const start = performance.now();
      const { lines } = readProse([line, `> ${line}`, `<!-- ${line}`, 'end -->']);
      expect(lines, part).toHaveLength(4);
      expect(performance.now() - start, part).toBeLessThan(1500);
    }
    expect(prose('a <!--x-->'.repeat(3))).toEqual(['a ·a ·a ·']);
  });

  it('that are never closed hide what follows, which is where a note ends', () => {
    expect(end('a\n%% b\n\nc')).toBe(1);
    expect(end('a\nb <!-- c\nd')).toBe(1);
    expect(end('a\n%% b %%\nc')).toBe(3);
    expect(end('a\n```\nb')).toBe(1);
    expect(end('%% a\n%%\n```\n%%\nb')).toBe(2);
    expect(end('---\na: b')).toBe(2);
  });
});

describe('code', () => {
  it('starts four spaces in, or a tab, below a blank line, a heading or a divider', () => {
    expect(prose('a\n\n    b\n\n    c\n   d')).toEqual(['a', '', '', '', '', '   d']);
    expect(prose('a\n\n\tb\n \tc\nd')).toEqual(['a', '', '', '', 'd']);
    expect(prose('## Pictures\n    a\nb')).toEqual(['## Pictures', '', 'b']);
    expect(prose('***\n    a')).toEqual(['***', '']);
    expect(prose('- - -\n    a')).toEqual(['- - -', '']);
    expect(prose('```\n```\n    a')).toEqual(['', '', '']);
    expect(prose('- a\n## b\n    c')).toEqual(['- a', '## b', '']);
  });

  it('starts right below a comment of its own, but not below text beside one', () => {
    expect(prose('%%\n%%\n    a')).toEqual(['·', '·', '']);
    expect(prose('<!-- a -->\n    b')).toEqual(['·', '']);
    expect(prose('%%\n%% a\n    b')).toEqual(['·', '· a', '    b']);
    expect(prose('a <!-- b -->\n    c')).toEqual(['a ·', '    c']);
    expect(prose('%% a %%\n    b')).toEqual(['·', '    b']);
  });

  it('in a fence can start in a list item, and ends with it', () => {
    expect(prose('- ~~~md\n  a\n  ~~~\nb')).toEqual(['', '', '', 'b']);
    expect(prose('1. - ```js\n     a\n     ```\n   b')).toEqual(['', '', '', '   b']);
    expect(prose('- a\n  ~~~\n  b\n  ~~~~\nc')).toEqual(['- a', '', '', '', 'c']);
    expect(prose('- ~~~\n  a\n\nb')).toEqual(['', '', '', 'b']);
    expect(prose('- ~~~\n  a\n- b')).toEqual(['', '', '- b']);
    // Right below the code, a line is still in it. A fence further out starts another one.
    expect(prose('- ~~~\n  a\nb\n> c')).toEqual(['', '', '', '']);
    expect(end('- ~~~\n  a\n~~~\n\nb')).toBe(2);
    expect(prose('- ``` a`b\n  c')).toEqual(['- ``` a`b', '  c']);
  });

  it('in a fence can be in a quote, and ends with it', () => {
    expect(prose('> ~~~\n> a\n> ~~~\n> b')).toEqual(['', '', '', '> b']);
    expect(prose('- > - ~~~\n  >   a\n  >   ~~~\n  > b')).toEqual(['', '', '', '  > b']);
    expect(prose('> ~~~\n> a\nb\n\nc')).toEqual(['', '', '', '', 'c']);
    expect(prose('> ~~~\n> a\n## b')).toEqual(['', '', '## b']);
    expect(prose('- > ~~~\n- > a')).toEqual(['', '- > a']);
    expect(end('> a\n> ~~~\n> b')).toBe(1);
  });

  it('goes on below a comment of HTML in a list item, and not in a quote', () => {
    expect(prose('- ~~~\n<!--\n\na')).toEqual(['', '', '', 'a']);
    expect(prose('> ~~~\n<!--\n\na')).toEqual(['', '·', '·', '·']);
    expect(prose('- %%\n<!--\na %% b')).toEqual(['- ·', '·', '· b']);
  });

  it('is not started by a fence that is itself code or part of a text', () => {
    expect(prose('a\n\n    ~~~\n\nb')).toEqual(['a', '', '', '', 'b']);
    expect(prose('a\n    ~~~\nb')).toEqual(['a', '    ~~~', 'b']);
    expect(prose('- a\n\n      ~~~\nb')).toEqual(['- a', '', '', 'b']);
    expect(prose('- a\n\n    ~~~\n    b\n    ~~~\nc')).toEqual(['- a', '', '', '', '', 'c']);
    // Nor ended by one.
    expect(prose('~~~\na\n    ~~~\nb')).toEqual(['', '', '', '']);
  });

  it('is four further in within a quote as well, and right after a bullet', () => {
    expect(prose('>     a\n> b\n>     c')).toEqual(['', '> b', '>     c']);
    expect(prose('> a\n    b\nc')).toEqual(['> a', '', 'c']);
    expect(prose('-     a\n  b')).toEqual(['', '  b']);
    expect(prose('- > a\n>     b')).toEqual(['- > a', '>     b']);
  });

  it('is read the same way however deep lists and quotes go', () => {
    expect(prose(`${'- '.repeat(30)}a`)).toEqual([`${'- '.repeat(30)}a`]);
    expect(prose(`${'> '.repeat(30)}a`)).toEqual([`${'> '.repeat(30)}a`]);
  });

  it('does not start right below text', () => {
    expect(prose('a\n    b')).toEqual(['a', '    b']);
    expect(prose('- a\n        b')).toEqual(['- a', '        b']);
    expect(prose('a\n    - b\n\n    c')).toEqual(['a', '    - b', '', '']);
  });

  it('is four further in than the text of a list item', () => {
    expect(prose('- a\n\n    b\n\n      c')).toEqual(['- a', '', '    b', '', '']);
    expect(prose('1. a\n\n    b\n\n       c')).toEqual(['1. a', '', '    b', '', '']);
    expect(prose('- a\n    - b\n        - c\n    - d')).toEqual(['- a', '    - b', '        - c', '    - d']);
    expect(prose('-\n  a\n\n      b')).toEqual(['-', '  a', '', '']);
    expect(prose('-\n      a')).toEqual(['-', '']);
  });

  it('counts from the edge again once a list is over', () => {
    expect(prose('- a\n\nb\n\n    c')).toEqual(['- a', '', 'b', '', '']);
    expect(prose('a\n\n    - b')).toEqual(['a', '', '']);
    expect(prose('- a\nb\n\n    c')).toEqual(['- a', 'b', '', '    c']);
  });
});
