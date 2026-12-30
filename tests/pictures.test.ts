import { describe, expect, it } from 'vitest';
import { noteContent } from '../src/core/daily';
import {
  HEAD_BYTES,
  claimsPicture,
  findPicture,
  insertPictures,
  photoCount,
  pictureName,
  pictureType,
  problemText,
  readPictureFolder,
  readPictures,
  type Picture,
} from '../src/core/pictures';
import { extractSectionDetails } from '../src/core/rollover';

const read = (body: string) => readPictures(`## Pictures\n${body}`.split('\n'));
const targets = (body: string): string[] => read(body).pictures.map(({ target }) => target);
const only = (body: string): Picture | undefined => read(body).pictures[0];

describe('readPictures', () => {
  it('reads Obsidian links with a folder, a caption, a size and a subpath', () => {
    expect(only('![[Attachments/Lake.JPG]]')).toEqual({
      target: 'Attachments/Lake.JPG',
      caption: '',
      web: false,
    });
    expect(only('![[lake.jpg|Morning swim|300x200]]')?.caption).toBe('Morning swim');
    expect(only('![[lake.jpg|300]]')?.caption).toBe('');
    expect(only('![[lake.jpg|One | two]]')?.caption).toBe('One | two');
    expect(only('![[ lake.jpg#left \\| Escaped ]]')).toMatchObject({
      target: 'lake.jpg',
      caption: 'Escaped',
    });
    expect(targets('![[photo (1).jpg]] ![[50%.png]]')).toEqual(['photo (1).jpg', '50%.png']);
  });

  it('does not repeat a file’s own name as its caption', () => {
    expect(only('![[A/lake.jpg|lake.jpg]]')?.caption).toBe('');
    expect(only('![A/lake.jpg](A/lake.jpg)')?.caption).toBe('');
    expect(only('![[lake.jpg|g]]')?.caption).toBe('g');
  });

  it('reads Markdown links the way they are really written', () => {
    expect(only('![Lunch](my%20photo%20(1).png)')).toEqual({
      target: 'my photo (1).png',
      caption: 'Lunch',
      web: false,
    });
    expect(targets('![](<my photo.png>)')).toEqual(['my photo.png']);
    expect(targets('![](../a_b.webp "Title") ![](b.gif \'Title\') ![](c.svg (Title))')).toEqual([
      '../a_b.webp',
      'b.gif',
      'c.svg',
    ]);
    expect(targets('![](a\\(b.jpg) ![](100%.jpg) ![](c.jpg#crop) ![](d%23e.jpg)')).toEqual([
      'a(b.jpg',
      '100%.jpg',
      'c.jpg',
      'd#e.jpg',
    ]);
    expect(only('![A \\] bracket|120](x.bmp)')?.caption).toBe('A ] bracket');
  });

  it('takes pictures from the web, and nothing else that is outside the vault', () => {
    expect(only('![Cat](https://example.com/cat%20one.png?w=2#top)')).toEqual({
      target: 'https://example.com/cat%20one.png?w=2#top',
      caption: 'Cat',
      web: true,
    });
    const elsewhere = [
      'https://example.com/page',
      'https://example.com/?x=.png',
      'data:image/png;base64,AAAA.png',
      'file:///C:/x.png',
      'app://local/x.png',
      'C:/x.png',
      '//example.com/x.png',
    ];
    for (const address of elsewhere) expect(targets(`![](${address})`), address).toEqual([]);
  });

  it('leaves out files that are not pictures, and links that only point at one', () => {
    expect(targets('![[plan.pdf]] ![[Other note]] ![](clip.mp4) [[a.png]] [x](b.png)')).toEqual([]);
  });

  it('does not take pictures out of code, comments or escaped text', () => {
    const body = [
      '`![[a.png]]` ``x ` ![[b.png]]`` \\![[c.png]]',
      '%% ![[d.png]] %% <!-- ![[e.png]] --> ![[yes.png]]',
      '```',
      '![[f.png]]',
      '```',
      '%% never closed',
      '![[g.png]]',
    ].join('\n');
    expect(targets(body)).toEqual(['yes.png']);
    expect(targets('<!-- open\n![[a.png]]')).toEqual([]);
  });

  it('leaves alone what a comment around the whole section hides', () => {
    const hidden = '%%\n## Pictures\n![](https://example.com/secret.png)\n![[a.png]]\n%%';
    const html = '<!-- Not now\n\n## Pictures\n![[a.png]]\n-->';
    for (const note of [hidden, html, `Text\n${hidden}\n\n## Next`, hidden.slice(0, -2)]) {
      expect(readPictures(note.split('\n')), note).toMatchObject({ heading: -1, pictures: [], blocks: [] });
      expect(extractSectionDetails(note).pictures, note).toEqual([]);
    }
    const { heading, pictures } = readPictures(`${hidden}\n\n## Pictures\n![[b.png]]`.split('\n'));
    expect([heading, pictures.map(({ target }) => target)]).toEqual([6, ['b.png']]);
  });

  it('loads nothing from the rest of a line that Obsidian shows as it is', () => {
    expect(targets('<!-- a --> ![](https://example.com/a.png)\nb <!-- c --> ![[b.png]]')).toEqual(['b.png']);
  });

  it('goes on below a comment that hides the next heading', () => {
    expect(targets('%% a\n## Next\n%%\n![[b.png]]\n## Next\n![[c.png]]')).toEqual(['b.png']);
  });

  it('reads captions with brackets', () => {
    expect(only('![Trip [day 1]](trip.jpg)')).toEqual({ target: 'trip.jpg', caption: 'Trip [day 1]', web: false });
    expect(only('![[day [1]] trip](trip.jpg)')?.caption).toBe('[day [1]] trip');
    expect(only('![Trip [day 1](trip.jpg)')?.caption).toBe('Trip [day 1');
    expect(only('![[trip.jpg|Trip [1] by car]]')?.caption).toBe('Trip [1] by car');
    expect(targets('![a] ![b](b.png) [c [d]](e.png)')).toEqual(['b.png']);
  });

  it('takes only the last part of a caption for a size, as Obsidian does', () => {
    expect(only('![Room \\| 42|200](photo.jpg)')?.caption).toBe('Room | 42');
    expect(only('![Room \\| 42](photo.jpg)')?.caption).toBe('Room'); // Drawn 42 pixels wide there.
    expect(only('![[photo.jpg|7|One]]')?.caption).toBe('7 | One');
    expect(only('![[photo.jpg|One|7|300x200]]')?.caption).toBe('One | 7');
  });

  it('reads a caption of up to a thousand characters', () => {
    const long = 'word '.repeat(199).trim();
    expect(only(`![${long}](a.jpg)`)?.caption).toBe(long);
    expect(only(`![[a.jpg|${long}]]`)?.caption).toBe(long);
  });

  it('reads a wikilink that ends in a bracket as it was meant', () => {
    const { pictures, blocks } = read(
      '![[trip.jpg|Trip [1]]]\n![[b.jpg|[1]]] ![[c.jpg|Trip [1]|200]]',
    );
    expect(pictures.map(({ caption }) => caption)).toEqual(['Trip [1]', '[1]', 'Trip [1]']);
    expect(blocks).toEqual([[1, 2]]);
    // A bracket of the text around it stays where it is, and one that is never closed ends nothing.
    expect(read('[![[a.jpg|One]]]')).toMatchObject({ pictures: [{ caption: 'One' }], blocks: [] });
    expect(targets('![[a.jpg|One [1]] ![[b.jpg]]]')).toEqual(['a.jpg', 'b.jpg']);
  });

  it('leaves comments out of captions, and takes nothing with one in its address for a picture', () => {
    expect(only('![Before <!-- private --> After](a.jpg)')?.caption).toBe('Before After');
    expect(only('![[a.jpg|Before %% private %% After]]')?.caption).toBe('Before After');
    expect(only('![%% private %%](a.jpg)')?.caption).toBe('');
    const inAddress =
      '![](%%b%%a.jpg) ![[<!-- b -->a.jpg]] ![](https://example.com/<!-- b -->a.jpg) ![](a%00.jpg)';
    expect(targets(inAddress)).toEqual([]);
    expect(
      JSON.stringify(extractSectionDetails(`## Pictures\n![a <!-- b --> c](d.jpg) ${inAddress}`)),
    ).not.toContain('\\u0000');
  });

  it('does not take examples in a fence for pictures, wherever the fence is', () => {
    expect(targets('- ~~~md\n  ![](https://example.com/secret.png)\n  ~~~\n\n![[b.png]]')).toEqual([
      'b.png',
    ]);
    expect(targets('> ```\n> ![[a.png]]\n> ```\n\n![[b.png]]')).toEqual(['b.png']);
    expect(targets('Like this:\n\n    ~~~\n\n![[b.png]]')).toEqual(['b.png']);
  });

  it('does not take examples that are indented as code for pictures', () => {
    const body = 'Write it like this:\n\n    ![[example.jpg]]\n\t![](example.jpg)\n\n![[real.jpg]]\n- a\n\n  ![[item.jpg]]';
    expect(targets(body)).toEqual(['real.jpg', 'item.jpg']);
    expect(read('    ![[example.jpg]]').blocks).toEqual([]);
  });

  it('only looks under its own heading', () => {
    const note = '![[a.png]]\n\n## 📷 Pictures\n![[b.png]]\n### More\n![[c.png]]\n\n## Next\n![[d.png]]';
    const { heading, end, pictures, at } = readPictures(note.split('\n'));
    expect({ heading, end, at }).toEqual({ heading: 2, end: 7, at: [3, 5] });
    expect(pictures.map(({ target }) => target)).toEqual(['b.png', 'c.png']);
    expect(readPictures(['# Pictures', '![[a.png]]'])).toEqual({
      heading: -1,
      end: 2,
      pictures: [],
      at: [],
      blocks: [],
    });
  });

  it('finds the blocks of text that are nothing but pictures', () => {
    const body = [
      '![[a.png]]', // 1
      '![[b.png]] ![](c.png)',
      '',
      'A caption', // 4
      '![[d.png]]',
      '',
      '- ![[e.png]]', // 7
      '  - ![[f.png]]',
      '### Later',
      '1. ![[g.png]]', // 10
      '',
      '* ![[h.png]]', // 12
      'Text right below',
      '',
      '![[i.png]] %%note%%', // 15
      '',
      '![[j.png]]', // 17
      '```',
      '```',
    ].join('\n');
    const { blocks, at, pictures } = read(body);
    expect(blocks).toEqual([[1, 2], [7, 8], [17, 17]]);
    expect(at).toEqual([1, 2, 2, 5, 7, 8, 10, 12, 15, 17]);
    expect(pictures).toHaveLength(10);
  });

  it('keeps up with a very long section', () => {
    const many = Array.from({ length: 3000 }, (_, index) => `![[photo-${index}.jpg]]`);
    const start = performance.now();
    expect(read(many.join('\n')).blocks).toEqual([[1, 3000]]);
    for (const piece of [
      '![]((',
      '![[a]',
      '![[[',
      '[a][',
      '%% `',
      '<!-- %',
      '![[a.png|[',
      '![a <!--b-->',
      '`',
    ]) {
      expect(read(piece.repeat(6000)).pictures, piece).toEqual([]);
    }
    expect(performance.now() - start).toBeLessThan(5000);
  }, 20_000);
});

describe('insertPictures', () => {
  it('fills the section a new note has', () => {
    const note = noteContent('2027-01-04');
    expect(insertPictures(note, ['![[a.png]]', '![[b.png]]'])).toBe(
      `${note}![[a.png]]\n![[b.png]]\n\n`,
    );
  });

  it('adds below the last picture, in the same kind of list', () => {
    expect(insertPictures('## Pictures\n![[a.png]]\n\nA trip.\n', ['![[b.png]]'])).toBe(
      '## Pictures\n![[a.png]]\n![[b.png]]\n\nA trip.\n',
    );
    expect(insertPictures('## Pictures\n  * ![[a.png]]\n\n## Next\n', ['![[b.png]]', '![[c.png]]'])).toBe(
      '## Pictures\n  * ![[a.png]]\n  * ![[b.png]]\n  * ![[c.png]]\n\n## Next\n',
    );
  });

  it('stays out of a paragraph that is already there', () => {
    expect(insertPictures('## Pictures\nA trip.\n\n\n## Next\n', ['![[a.png]]'])).toBe(
      '## Pictures\nA trip.\n\n![[a.png]]\n\n\n## Next\n',
    );
    expect(insertPictures('## Pictures\n### Trip\n', ['![[a.png]]'])).toBe(
      '## Pictures\n### Trip\n![[a.png]]\n\n',
    );
  });

  it('leaves room for text of its own in the last line of the note', () => {
    expect(insertPictures('## Pictures', ['![[a.png]]'])).toBe('## Pictures\n![[a.png]]\n\n');
    expect(insertPictures('## Pictures\n![[a.png]]', ['![[b.png]]'])).toBe(
      '## Pictures\n![[a.png]]\n![[b.png]]\n\n',
    );
    const twice = insertPictures(insertPictures('## Pictures\n', ['![[a.png]]']), ['![[b.png]]']);
    expect(twice).toBe('## Pictures\n![[a.png]]\n![[b.png]]\n\n');
    expect(readPictures(`${twice}A walk.`.split('\n')).blocks).toEqual([[1, 2]]);
  });

  it('writes the section when a note has none, in front of code that nobody closed', () => {
    expect(insertPictures('# Mine\n', ['![[a.png]]'])).toBe('# Mine\n\n## Pictures\n![[a.png]]\n\n');
    expect(insertPictures('', ['![[a.png]]'])).toBe('## Pictures\n![[a.png]]\n\n');
    expect(insertPictures('Text\n```\ncode', ['![[a.png]]'])).toBe(
      'Text\n\n## Pictures\n![[a.png]]\n\n```\ncode',
    );
  });

  it('never puts a link where a comment hides it', () => {
    const add = (note: string): string => insertPictures(note, ['![[a.png]]']);
    expect(add('## Pictures\n%% later')).toBe('## Pictures\n![[a.png]]\n\n%% later');
    expect(add('## Pictures\nText <!-- later\n\n')).toBe('## Pictures\n![[a.png]]\n\nText <!-- later\n\n');
    expect(add('## Pictures\n![[b.png]]\n%% later\n![[c.png]]\n')).toBe(
      '## Pictures\n![[b.png]]\n![[a.png]]\n\n%% later\n![[c.png]]\n',
    );
    expect(add('## Pictures\n%% a\n## Next\n\nb %%\n')).toBe(
      '## Pictures\n%% a\n## Next\n\nb %%\n\n![[a.png]]\n\n',
    );
    // Not in front of the heading either, when that is where the comment starts.
    expect(add('Text\n\n## Pictures <!-- later\n![[b.png]]\n')).toBe(
      'Text\n\n## Pictures\n![[a.png]]\n\n## Pictures <!-- later\n![[b.png]]\n',
    );
    expect(add('## Pictures <!-- done -->\n')).toBe('## Pictures <!-- done -->\n![[a.png]]\n\n');
    // Without a section of its own, or only with one that is hidden.
    expect(add('Text\n%% later')).toBe('Text\n\n## Pictures\n![[a.png]]\n\n%% later');
    expect(add('%%\n## Pictures\n%%\n')).toBe('%%\n## Pictures\n%%\n\n## Pictures\n![[a.png]]\n\n');
    for (const note of ['## Pictures\n%% a', '## Pictures\n- b\n  %%', '<!-- a', '## Pictures\n```\na', '%%\n%% %%']) {
      const { pictures } = readPictures(add(note).split('\n'));
      expect(pictures.map(({ target }) => target), note).toEqual(['a.png']);
    }
  });

  it('keeps Windows line endings, and every other line as it was', () => {
    const note = '## Pictures\r\n![[a.png]]\r\n\r\n## Next\r\n';
    expect(insertPictures(note, ['![[b.png]]'])).toBe(
      '## Pictures\r\n![[a.png]]\r\n![[b.png]]\r\n\r\n## Next\r\n',
    );
  });
});

describe('findPicture', () => {
  const list = (...links: string[]): Picture[] => read(links.join('\n')).pictures;
  const before = list('![[a.png]]', '![[b.png|One]]', '![[b.png|Two]]', '![[c.png]]');

  it('follows a picture when others come or go in front of it', () => {
    const now = list('![[new.png]]', '![[b.png|One]]', '![[b.png|Two]]', '![[a.png]]');
    expect([0, 1, 2, 3].map((index) => findPicture(before, index, now))).toEqual([
      [3],
      [1],
      [2],
      [],
    ]);
  });

  it('still knows it with another caption', () => {
    expect(findPicture(before, 0, list('![[new.png]]', '![[a.png|New]]'))).toEqual([1]);
    expect(findPicture(before, 2, list('![[b.png]]'))).toEqual([0]);
    expect(findPicture(before, 2, list('![[b.png|One]]', '![[b.png|2nd]]'))).toEqual([1]);
  });

  it('does not take another one for it, also when both were moved and one was renamed', () => {
    const swapped = list('![[b.png|Second]]', '![[b.png|One]]');
    expect([1, 2].map((index) => findPicture(before, index, swapped))).toEqual([[1], [0]]);
    expect(findPicture(before, 2, list('![[b.png|One]]'))).toEqual([]);
    expect(findPicture(before, 2, list('![[b.png|One]]', '![[b.png|One]]'))).toEqual([1]);
  });

  it('says every place it can be when nothing tells which one it is', () => {
    // Of two that were the same, one got a caption.
    const twins = list('![[a.png]]', '![[a.png]]');
    const one = list('![[a.png|New]]', '![[a.png]]');
    expect([0, 1].map((index) => findPicture(twins, index, one))).toEqual([
      [0, 1],
      [0, 1],
    ]);
    // Of two with a caption, one is gone and the other one has a new caption.
    const three = list('![[a.png|1]]', '![[a.png|2]]', '![[a.png|3]]');
    expect(findPicture(three, 1, list('![[a.png|1]]', '![[a.png|New]]'))).toEqual([1, 0]);
    expect(findPicture(three, 1, list('![[x.png]]', '![[a.png|New]]'))).toEqual([1]);
    const now = list('![[new.png]]', '![[b.png|1st]]', '![[b.png|2nd]]');
    expect([1, 2].map((index) => findPicture(before, index, now))).toEqual([
      [1, 2],
      [1, 2],
    ]);
  });

  it('tells the same picture apart by which one it was', () => {
    const twice = list('![[a.png]]', '![[b.png]]', '![[a.png]]');
    expect(findPicture(twice, 2, list('![[x.png]]', '![[a.png]]', '![[a.png]]'))).toEqual([2]);
    expect(findPicture(twice, 2, list('![[a.png]]'))).toEqual([0]);
    expect(findPicture(twice, 0, [])).toEqual([]);
  });
});

describe('pictureType', () => {
  const bytes = (text: string): Uint8Array => Uint8Array.from(text, (char) => char.charCodeAt(0));
  const type = (text: string): string | null => pictureType(bytes(text));

  it('knows every kind of picture Obsidian shows by how it starts', () => {
    expect(type('\x89PNG\r\n\x1a\n…')).toBe('png');
    expect(type('\xff\xd8\xff\xe1')).toBe('jpg');
    expect(type('GIF89a')).toBe('gif');
    expect(type('RIFF\x10\x00\x00\x00WEBPVP8 ')).toBe('webp');
    expect(type('BM\x36\x10\x00\x00\x00\x00\x00\x00\x36')).toBe('bmp');
    expect(type('\0\0\0\x20ftypavif\0\0\0\0')).toBe('avif');
    expect(type('\0\0\0\x20ftypmif1\0\0\0\0mif1avif')).toBe('avif');
    expect(type('<svg xmlns="http://www.w3.org/2000/svg">')).toBe('svg');
    expect(
      type(
        '\xef\xbb\xbf<?xml version="1.0"?>\n<!-- Made by hand -->\n<!DOCTYPE svg PUBLIC "a" "b" [ <!ENTITY c "d"> ]>\n<svg>',
      ),
    ).toBe('svg');
    expect(type('<?xml version="1.0"?><!-- a --><!---->\n<!DOCTYPE svg><!-- b -->\n<SVG\n>')).toBe(
      'svg',
    );
  });

  it('goes past any number of comments at once', () => {
    const start = performance.now();
    for (const comments of [
      '<!---->'.repeat(140),
      '<!--a--> '.repeat(110),
      `${'<!---->'.repeat(100)}<!--`,
    ]) {
      expect(type(`${comments}<p>`), comments).toBeNull();
      expect(type(`${comments}${' '.repeat(HEAD_BYTES)}<svg>`), comments).toBeNull();
    }
    expect(type(`${'<!---->'.repeat(140)}<svg>`)).toBe('svg');
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('is not fooled by anything else', () => {
    const others = ['', 'hello', '%PDF-1.7', 'MZ\x90', 'PK\x03\x04', 'BMW is a car', 'RIFF1234WAVE'];
    const pages = ['<html><svg>', '<!DOCTYPE html><svg>', '\0\0\0\x18ftypheic\0\0\0\0mif1heic'];
    for (const text of [...others, ...pages]) expect(type(text), text).toBeNull();
    expect(type(`${' '.repeat(HEAD_BYTES)}<svg>`)).toBeNull();
  });
});

describe('claimsPicture', () => {
  it('goes by the type, or by the name when a phone gave no type', () => {
    expect(claimsPicture({ name: 'x', type: 'image/heic' })).toBe(true);
    expect(claimsPicture({ name: 'IMG_1.HEIC', type: '' })).toBe(true);
    expect(claimsPicture({ name: 'a.webp', type: '' })).toBe(true);
    expect(claimsPicture({ name: 'plan.pdf', type: 'application/pdf' })).toBe(false);
  });
});

describe('pictureName', () => {
  const name = (original: string): string => pictureName(original, '2027-01-04', '09:41', 'jpg');

  it('puts the day first and keeps what the file was called', () => {
    expect(name('IMG_2031.HEIC')).toBe('2027-01-04-IMG_2031.jpg');
    expect(name('Lunch: rice & dal (1).png')).toBe('2027-01-04-Lunch-rice-dal-1.jpg');
    expect(name('दिल्ली की सुबह.jpg')).toBe('2027-01-04-दिल्ली-की-सुबह.jpg');
    expect(name('2027-01-04 beach.jpg')).toBe('2027-01-04-beach.jpg');
  });

  it('uses the time when a name says nothing', () => {
    for (const plain of ['image.png', 'Image (2).png', 'blob', '', '???.png', 'photo-3.jpg', '12.jpg']) {
      expect(name(plain), plain).toBe('2027-01-04-0941.jpg');
    }
  });

  it('leaves nothing that a path or a link could trip over', () => {
    expect(name('../../.obsidian/app|x#y^z[1]].png')).toBe('2027-01-04-obsidian-app-x-y-z-1.jpg');
    expect(name('a\u202Egnp.exe\u0000.jpg')).toBe('2027-01-04-a-gnp-exe.jpg');
    expect(name(`${'😀'.repeat(20)}${'é'.repeat(90)}`)).toBe(`2027-01-04-${'é'.repeat(47)}.jpg`);
  });
});

describe('readPictureFolder', () => {
  it('tidies a plain folder in the vault', () => {
    expect(readPictureFolder(' Attachments / Daily// ')).toBe('Attachments/Daily');
    expect(readPictureFolder('Media\\Photos')).toBe('Media/Photos');
    expect(readPictureFolder('फ़ोटो 2027')).toBe('फ़ोटो 2027');
    for (const blank of ['', '  ', undefined, 5]) expect(readPictureFolder(blank)).toBe('');
  });

  it('refuses anything that could leave the vault, hide the photos or break a link', () => {
    const bad = [
      '../Photos', 'a/../../b', './a', '/etc', '\\\\server\\share', '~/Photos', 'C:\\Photos', 'C:/x',
      '.obsidian/plugins', 'a/.hidden', 'a/b.', 'a?b', 'a*', 'a|b', 'a#b', 'a^b', 'a[1]', 'a<b>', 'a"b',
      'a:b', 'a\u0000b', 'CON', 'x/nul.jpg', 'lpt1',
    ];
    for (const folder of bad) expect(readPictureFolder(folder), folder).toBeNull();
    expect(readPictureFolder('Console/Auxiliary')).toBe('Console/Auxiliary');
  });
});

describe('what people are told', () => {
  it('names a few problems and counts the rest', () => {
    expect(problemText(['a', 'b'])).toBe('a\nb');
    expect(problemText(['a', 'b', 'c', 'd', 'e'])).toBe('a\nb\nc\nAnd 2 more.');
  });

  it('counts photos', () => {
    expect([photoCount(1), photoCount(3)]).toEqual(['1 photo', '3 photos']);
  });
});
