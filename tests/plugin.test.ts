import { resolveObjectURL } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TFile } from 'obsidian';
import { noteContent } from '../src/core/daily';
import { toCsv, toJson } from '../src/core/export';
import { readJournal, writeAnswer } from '../src/core/journal';
import { computeRollup } from '../src/core/rollups';
import { readSections } from '../src/core/sections';
import { DEFAULT_SETTINGS } from '../src/settings';
import type { MeridiemSettings } from '../src/types';
import { fakeVault } from './fakes/vault';

const TODAY = '2027-01-05';
const NOTE = `Daily/${TODAY}.md`;
const settings = { notePathPattern: 'YYYY-MM-DD', dailyFolder: 'Daily' };
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2027, 0, 5, 10, 0) });
  vi.stubGlobal('window', {
    setInterval: (run: () => void, ms: number) => setInterval(run, ms),
    clearInterval: (id: number) => clearInterval(id),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => undefined,
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a start-focus link', () => {
  const minute = 60_000;

  it('continues a paused session when it arrives before Obsidian is ready', async () => {
    const paused = { durationMs: 50 * minute, elapsedMs: 20 * minute, running: false, since: 1 };
    const vault = fakeVault(settings, { 'meridiem-focus-session': paused });
    await vault.plugin.onload();
    vault.link({ do: 'start-focus', minutes: '25' });
    await settle();
    expect(vault.saved['meridiem-focus-session']).toMatchObject({ elapsedMs: 20 * minute });
    vault.getReady();
    await settle();
    expect(vault.timer().getState()).toMatchObject({
      status: 'running',
      durationSeconds: 50 * 60,
      elapsedSeconds: 20 * 60,
    });
    expect(vault.notices).toEqual(['Focus timer resumed (30:00 left).']);
  });

  it('starts a new session when the old one ran out since the last tick', async () => {
    const vault = fakeVault(settings);
    await vault.plugin.onload();
    vault.getReady();
    vault.timer().start(30);
    vi.setSystemTime(Date.now() + 30 * minute); // The clock moved on, but no timer has fired yet.
    vault.link({ do: 'start-focus', minutes: '25' });
    await settle();
    expect(vault.timer().getState()).toMatchObject({ status: 'running', durationSeconds: 25 * 60 });
    expect(vault.notices).toContain('Focus timer started (25 min).');
    expect(vault.text(NOTE)).toContain('deepWorkHours: 0.5');
  });

  it('logs a session that ran out while Obsidian was closed, once the vault is ready', async () => {
    const since = Date.now() - 40 * minute;
    const ended = { durationMs: 30 * minute, elapsedMs: 0, running: true, since };
    const vault = fakeVault(settings, { 'meridiem-focus-session': ended });
    await vault.plugin.onload();
    await settle();
    expect(vault.text(NOTE)).toBeUndefined();
    vault.getReady();
    await settle();
    expect(vault.text(NOTE)).toContain('deepWorkHours: 0.5');
  });
});

describe('the focus command', () => {
  it('starts again instead of pausing a session that is already over', async () => {
    const vault = fakeVault(settings);
    await vault.plugin.onload();
    vault.getReady();
    vault.command('toggle-focus-timer');
    vi.setSystemTime(Date.now() + 50 * 60_000);
    vault.command('toggle-focus-timer');
    await settle();
    expect(vault.notices.filter((text) => text.startsWith('Focus timer'))).toEqual([
      'Focus timer started (50 min).',
      'Focus timer started (50 min).',
    ]);
  });
});

describe('adding tasks from two places at once', () => {
  const recurringTasks = ['Gym', 'Read'].map((text) => ({ text, days: 'daily' as const }));
  const yesterday = noteContent('2027-01-04').replace('## To-Do\n', '## To-Do\n- [ ] Call home\n- [ ] Gym\n');
  const count = (text: string | undefined, task: string): number => text!.split(`] ${task}\n`).length - 1;

  it('pulls yesterday’s tasks in once, whatever else adds them', async () => {
    const vault = fakeVault({ ...settings, recurringTasks });
    await vault.plugin.onload();
    vault.getReady();
    await vault.add('Daily/2027-01-04.md', yesterday);
    await vault.add(NOTE, noteContent(TODAY));
    const { plugin } = vault;
    await Promise.all([plugin.pullRollover(TODAY), plugin.pullRollover(TODAY)]);
    expect(vault.notices).toEqual([
      'Pulled 2 tasks from yesterday.',
      'Yesterday’s tasks are already in this note.',
    ]);
    await Promise.all([plugin.notes.seedRecurring(TODAY), plugin.pullRollover(TODAY)]);
    for (const task of ['Call home', 'Gym', 'Read']) expect(count(vault.text(NOTE), task)).toBe(1);
  });

  it('counts the recurring tasks of a new note only once', async () => {
    const vault = fakeVault({ ...settings, recurringTasks });
    await vault.plugin.onload();
    vault.getReady();
    const { notes } = vault.plugin;
    expect(await Promise.all([notes.seedRecurring(TODAY), notes.seedRecurring(TODAY)])).toEqual([2, 0]);
    expect(count(vault.text(NOTE), 'Gym')).toBe(1);
  });
});

describe('a link that logs a number', () => {
  it('adds to a total written with a comma, and leaves one it cannot read alone', async () => {
    const vault = fakeVault(settings);
    await vault.plugin.onload();
    vault.getReady();
    await vault.add(NOTE, noteContent(TODAY).replace('steps:', 'steps: "8,000"'));
    vault.link({ do: 'log-metric', field: 'steps', value: '20', mode: 'add' });
    await settle();
    expect(vault.text(NOTE)).toContain('steps: 8020\n');
    await vault.plugin.notes.appendTodos(TODAY, ['x']);
    const odd = vault.text(NOTE)!.replace('steps: 8020', 'steps: "about 8000"');
    await vault.plugin.app.vault.process(vault.plugin.notes.find(TODAY)!, () => odd);
    vault.link({ do: 'log-metric', field: 'steps', value: '20', mode: 'add' });
    await settle();
    expect(vault.text(NOTE)).toBe(odd);
    expect(vault.notices.at(-1)).toMatch(/couldn't run that link/);
  });
});

describe('a link that is still waiting for the vault', () => {
  it.each<Record<string, string>>([
    { do: 'add-todo', text: 'Late' },
    { do: 'start-focus' },
  ])('does nothing once the plugin is turned off: %o', async (params) => {
    const vault = fakeVault(settings);
    await vault.plugin.onload();
    vault.link(params);
    await settle();
    vault.plugin.onunload();
    vault.getReady();
    await settle();
    expect(vault.text(NOTE)).toBeUndefined();
    expect(vault.saved['meridiem-focus-session'] ?? null).toBeNull();
    expect(vault.notices).toEqual([]);
  });
});

describe('quick capture', () => {
  it('saves to the day an entry was sent on, also after midnight', async () => {
    const vault = fakeVault(settings);
    await vault.plugin.onload();
    vault.getReady();
    const host = vault.captureHost();
    vi.setSystemTime(new Date(2027, 0, 6, 0, 10));
    const total = host.addExpense('120 groceries', TODAY);
    await settle();
    expect(await total).toBe(120);
    await Promise.all([host.addTodo('Call', TODAY), host.addScratchpad('Idea', '23:59', TODAY), settle()]);
    expect(vault.text(NOTE)).toMatch(/- \[ \] Call\n[\s\S]*- 23:59 Idea\n[\s\S]*- 120 groceries\n/);
    expect(vault.text('Daily/2027-01-06.md')).toBeUndefined();
  });
});

describe('a late message about an older version of a note', () => {
  it('does not bring the old number back on screen', async () => {
    const vault = fakeVault(settings);
    await vault.plugin.onload();
    vault.getReady();
    const old = noteContent(TODAY);
    const file = (await vault.add(NOTE, old)) as unknown as TFile;
    const { notes } = vault.plugin;
    vi.spyOn(vault.plugin.app.metadataCache, 'getFileCache').mockReturnValue({ frontmatter: { steps: 1 } });
    vault.plugin.actionsFor(file).save({ steps: 2 });
    vault.plugin.actionsFor(file).commit();
    await settle();
    vault.reread(NOTE, old);
    await settle();
    expect(notes.read(file).steps).toBe(2);
    vault.reread(NOTE, vault.text(NOTE)!);
    await settle();
    expect(notes.read(file).steps).toBe(1); // From here on, the cache is what counts.
  });
});

describe('new photos', () => {
  /** An image element that opens every file but a broken one, and draws nothing. */
  beforeEach(() => {
    vi.stubGlobal('createEl', () => ({
      src: '',
      naturalWidth: 8,
      naturalHeight: 8,
      async decode(this: { src: string; naturalWidth: number }) {
        const file = resolveObjectURL(this.src)!;
        const text = await file.text();
        const isDrawing = text.startsWith('<svg');
        if (text.includes('broken') || isDrawing !== (file.type === 'image/svg+xml')) throw new Error('Broken');
        if (text.includes('width="0"')) this.naturalWidth = 0;
      },
    }));
  });
  /** What a JPEG starts with, unless it says otherwise. */
  const photo = (name: string, start = '\xff\xd8\xff\xe0'): File =>
    new File([Uint8Array.from(`${start} ${name}`, (char) => char.charCodeAt(0))], name);
  const open = async (more: Partial<MeridiemSettings> = {}) => {
    const vault = fakeVault({ ...settings, ...more });
    await vault.plugin.onload();
    vault.getReady();
    const note = (await vault.add(NOTE, '## Pictures\n')) as unknown as TFile;
    const { files } = vault.plugin.photos;
    return { vault, note, files, add: (...photos: File[]) => files.add(note, photos) };
  };
  const done = { problems: [], unlinked: [] };

  it('go where Obsidian puts attachments, named after the day, and are linked in one go', async () => {
    const { vault, add } = await open();
    const png = photo('image.png', '\x89PNG\r\n\x1a\n');
    expect(await add(photo('Lake (1).JPG'), photo('not really.png'), png)).toEqual(done);
    expect(vault.text(NOTE)).toBe(
      [
        '## Pictures',
        '![[Attachments/2027-01-05-Lake-1.jpg]]',
        '![[Attachments/2027-01-05-not-really.jpg]]',
        '![[Attachments/2027-01-05-1000.png]]',
        '',
        '',
      ].join('\n'),
    );
    expect(vault.text('Attachments/2027-01-05-Lake-1.jpg')).toBe('\xff\xd8\xff\xe0 Lake (1).JPG');
  });

  it('go in the folder from the settings, and never replace a file that is there', async () => {
    const { vault, add } = await open({ photoFolder: 'Life/Photos' });
    for (let time = 0; time < 3; time += 1) expect(await add(photo('a.jpg'))).toEqual(done);
    const saved = ['', '-2', '-3'].map((copy) => `Life/Photos/2027-01-05-a${copy}.jpg`);
    expect(vault.paths()).toEqual([NOTE, ...saved]);
    expect(vault.text(NOTE)).toBe(`## Pictures\n${saved.map((path) => `![[${path}]]\n`).join('')}\n`);
  });

  it('never go outside the vault, whatever the settings file says', async () => {
    for (const photoFolder of ['../elsewhere', 'C:/Photos', '.obsidian/plugins']) {
      const { vault, add } = await open({ photoFolder });
      expect(await add(photo('a.jpg'))).toEqual(done);
      expect(vault.paths()).toEqual([NOTE, 'Attachments/2027-01-05-a.jpg']);
    }
  });

  it('leave no link behind when they cannot be saved', async () => {
    const { vault, add } = await open();
    vault.broken.add('photos');
    expect(await add(photo('a.jpg'), photo(''))).toEqual({
      ...done,
      problems: [
        "“a.jpg” couldn't be saved. Check the photo folder in settings.",
        "That file couldn't be saved. Check the photo folder in settings.",
      ],
    });
    expect(vault.text(NOTE)).toBe('## Pictures\n');
    vault.broken.clear();
    expect(await add(photo('a.jpg'))).toEqual(done); // One that goes wrong doesn't stop the next.
    expect(vault.text(NOTE)).toContain('![[Attachments/2027-01-05-a.jpg]]');
  });

  it('are added without the files beside them that are too large or not photos', async () => {
    const { vault, add } = await open();
    const huge = Object.defineProperty(photo('huge.jpg'), 'size', { value: 51 * 2 ** 20 });
    const { problems } = await add(
      photo('notes.pdf', '%PDF-1.4'),
      photo('broken.heic', 'nothing'),
      huge,
      photo('a.jpg'),
    );
    expect(problems).toEqual([
      "“notes.pdf” isn't a photo.",
      "“broken.heic” can't be opened here. Save it as a JPEG or PNG and try again.",
      '“huge.jpg” is over 50 MB.',
    ]);
    expect(vault.text(NOTE)).toBe('## Pictures\n![[Attachments/2027-01-05-a.jpg]]\n\n');
    expect(vault.paths()).toHaveLength(2);
  });

  it('are refused when there is nothing to see in them, whatever they start like', async () => {
    const { vault, add } = await open();
    const { problems } = await add(
      photo('broken.gif', 'GIF89a'),
      photo('empty.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="0"/>'),
      photo('a.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'),
    );
    expect(problems).toEqual([
      "“broken.gif” can't be opened here. Save it as a JPEG or PNG and try again.",
      "“empty.svg” can't be opened here. Save it as a JPEG or PNG and try again.",
    ]);
    expect(vault.paths()).toEqual([NOTE, 'Attachments/2027-01-05-a.svg']);
    expect(vault.text(NOTE)).toBe('## Pictures\n![[Attachments/2027-01-05-a.svg]]\n\n');
  });

  it('are refused when they have scripts in them', async () => {
    const { vault, add } = await open();
    const drawing = (inside: string): string => `<svg xmlns="http://www.w3.org/2000/svg"${inside}</svg>`;
    const { problems } = await add(
      photo('one.svg', drawing('><script>alert(1)</script>')),
      photo('two.png', drawing(` onload="alert(1)">`)),
      photo('late.svg', drawing(`>${' '.repeat(5000)}<a href="javascript:alert(1)">x</a>`)),
    );
    expect(problems).toEqual(
      ['one.svg', 'two.png', 'late.svg'].map(
        (name) => `“${name}” has scripts in it. Save it as a PNG and try again.`,
      ),
    );
    expect(vault.paths()).toEqual([NOTE]);
    expect(vault.text(NOTE)).toBe('## Pictures\n');
  });

  it('are not counted for a note any longer than they are being added', async () => {
    const { vault, note } = await open();
    const { photos } = vault.plugin;
    const { adding } = photos as unknown as { adding: Map<TFile, number> };
    const both = [photos.add(note, [photo('a.jpg')]), photos.add(note, [photo('b.jpg'), photo('c.jpg')])];
    expect(adding.get(note)).toBe(3);
    await Promise.all(both);
    expect(adding.size).toBe(0);
  });

  it('stay when only the link goes wrong, which can be tried again', async () => {
    const { vault, note, files, add } = await open();
    vault.broken.add('notes');
    const { problems, unlinked } = await add(photo('a.jpg'), photo('b.jpg'));
    expect(problems).toEqual([]);
    expect(unlinked.map(({ path }) => path)).toEqual([
      'Attachments/2027-01-05-a.jpg',
      'Attachments/2027-01-05-b.jpg',
    ]);
    expect(await files.link(note, unlinked)).toBe(false);
    expect(vault.text(NOTE)).toBe('## Pictures\n');
    vault.broken.clear();
    expect(await files.link(note, unlinked)).toBe(true);
    expect(vault.text(NOTE)).toBe(
      '## Pictures\n![[Attachments/2027-01-05-a.jpg]]\n![[Attachments/2027-01-05-b.jpg]]\n\n',
    );
    expect(vault.paths()).toHaveLength(3);
  });

  it('are all linked when two lots are added at once', async () => {
    const { vault, add } = await open({ photoFolder: 'Photos' });
    expect(await Promise.all([add(photo('a.jpg')), add(photo('a.jpg'), photo('b.jpg'))])).toEqual([done, done]);
    expect(vault.text(NOTE)).toBe(
      '## Pictures\n![[Photos/2027-01-05-a.jpg]]\n![[Photos/2027-01-05-a-2.jpg]]\n![[Photos/2027-01-05-b.jpg]]\n\n',
    );
  });

  it('are drawn again when another app changes one', async () => {
    const { vault, add } = await open();
    await add(photo('a.jpg'));
    vi.stubGlobal('window', { ...window, requestAnimationFrame: (run: () => void) => (run(), 0) });
    const drawn = vault.countRefreshes();
    const { thumbnails } = vault.plugin.photos;
    const [link] = await vault.plugin.notes.pictures(vault.plugin.app.vault.getFileByPath(NOTE)!);
    const changed = vault.plugin.app.vault.getFileByPath(link!.target)!;
    const version = thumbnails.versionOf(changed);
    vault.touch(NOTE);
    expect(drawn()).toBe(0); // A note waits until Obsidian has read it again.
    vault.touch('Attachments/2027-01-05-a.jpg'); // Its time can stay the same.
    expect(drawn()).toBe(1);
    expect(thumbnails.versionOf(changed)).not.toBe(version);
  });

  it('are linked as far as it got when the plugin is turned off halfway', async () => {
    const { vault, add } = await open();
    const first = photo('a.jpg');
    const read = first.arrayBuffer.bind(first);
    first.arrayBuffer = () => {
      vault.plugin.photos.destroy();
      return read();
    };
    expect(await add(first, photo('b.jpg'))).toEqual(done);
    expect(vault.paths()).toEqual([NOTE, 'Attachments/2027-01-05-a.jpg']);
    expect(vault.text(NOTE)).toBe('## Pictures\n![[Attachments/2027-01-05-a.jpg]]\n\n');
  });
});

describe('optional sections', () => {
  const sections = readSections(null);
  const note = `${noteContent(TODAY)}
## Schedule
- 09:00-10:02 #os Paging

## Study
- 1h #dsa Graphs

## Expenses
- 120 eggs

## Journal
- **Lesson:** Rest
`;

  it('are still in every export after a profile turned them off', async () => {
    const vault = fakeVault({ ...settings, sections });
    await vault.plugin.onload();
    vault.getReady();
    await vault.add(NOTE, note);
    vault.command('export-json');
    await settle();
    const day = {
      date: TODAY,
      spent: 120,
      studyHours: { dsa: 1 },
      journal: [{ prompt: 'Lesson', text: 'Rest' }],
      schedule: [{ start: '09:00', end: '10:02', text: '#os Paging' }],
    };
    expect(JSON.parse(vault.text(`Reviews/meridiem-export-all-${TODAY}.json`)!)).toMatchObject([day]);

    const { host } = vault;
    const summary = computeRollup(TODAY, 'week', () => null, host.getSettings());
    await host.exportData('json', summary);
    const week = vault.text('Reviews/meridiem-export-week-2027-01-04-to-2027-01-10.json')!;
    expect(JSON.parse(week)).toMatchObject([day]);
  });

  it('go into a saved review as they are now, not as an open one last showed them', async () => {
    const vault = fakeVault({ ...settings, sections });
    await vault.plugin.onload();
    vault.getReady();
    await vault.add(NOTE, note);
    const { host } = vault;
    // Drawn while the journal was off.
    const stale = computeRollup(TODAY, 'week', () => null, host.getSettings());
    vault.plugin.settings.sections = { ...sections, journal: true };
    await host.saveSnapshot(stale);
    const path = 'Reviews/week-2027-01-04-to-2027-01-10.md';
    expect(vault.text(path)).toContain('## Journal\n- **2027-01-05:** **Lesson:** Rest\n');
    expect(vault.text(path)).toContain('| Logged days | 1/7 |');
    // Off and on again: what is saved stays.
    vault.plugin.settings.sections = sections;
    await host.saveSnapshot(stale);
    vault.plugin.settings.sections = { ...sections, journal: true };
    await host.saveSnapshot(stale);
    expect(vault.text(path)).toContain('**Lesson:** Rest');
    expect(vault.text(path)).not.toContain('_No answers logged._');
  });

  it('count a night that two notes have in their schedule once, also in the exports', async () => {
    const vault = fakeVault({ ...settings, sections: { ...sections, schedule: true, study: true } });
    await vault.plugin.onload();
    vault.getReady();
    const plan = (day: string, row: string) => `${noteContent(day)}\n## Schedule\n- ${row}\n`;
    await vault.add('Daily/2027-01-03.md', plan('2027-01-03', '23:00-02:00 #os'));
    await vault.add('Daily/2027-01-04.md', plan('2027-01-04', '00:00-02:00 #os'));
    const hours = async (dates: string[]) =>
      [...(await vault.plugin.notes.loadRange(dates)).values()].map(({ study }) => study);
    const night = [{ subject: 'os', minutes: 180 }];
    expect(await hours(['2027-01-03', '2027-01-04'])).toEqual([night, []]);
    // The week that starts in the middle of it knows as well.
    expect(await hours(['2027-01-04', '2027-01-05'])).toEqual([[]]);
    expect((await vault.plugin.notes.allRecords()).map(({ study }) => study)).toEqual([night, []]);
  });

  it('update an open review when a scheduled block ends', async () => {
    const vault = fakeVault({ ...settings, sections: { ...sections, schedule: true, study: true } });
    await vault.plugin.onload();
    vault.getReady();
    await vault.add(NOTE, note);
    await vi.advanceTimersByTimeAsync(60_000);
    const drawn = vault.countRefreshes();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(drawn()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(drawn()).toBe(1);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(drawn()).toBe(1);
  });
});

describe('the setup guide', () => {
  beforeEach(() => vi.stubGlobal('activeDocument', { querySelector: () => null }));

  /** Starts the plugin, and says whether the guide came up by itself. */
  const start = async (vault: ReturnType<typeof fakeVault>): Promise<boolean> => {
    const open = vi.spyOn(vault.plugin, 'openSetup').mockImplementation(() => undefined);
    await vault.plugin.onload();
    vault.getReady();
    await vi.advanceTimersByTimeAsync(10);
    if (open.mock.calls.length > 0) expect(open).toHaveBeenCalledExactlyOnceWith(true);
    return open.mock.calls.length > 0;
  };

  it('comes up once in a vault that never had Meridiem, whatever else is in it', async () => {
    const vault = fakeVault(null);
    await vault.add('Ideas.md', '# Ideas');
    await vault.add('2026-12-30.md', '# A note with a date, but not one of ours');
    expect(await start(vault)).toBe(true);
    const later = fakeVault(null, vault.saved);
    expect(await start(later)).toBe(false);
  });

  it('stays away from someone who has settings', async () => {
    expect(await start(fakeVault(settings))).toBe(false);
    expect(await start(fakeVault({}))).toBe(false);
  });

  it('stays away when there are settings that can’t be read', async () => {
    const vault = fakeVault(null);
    await vault.add('.obsidian/plugins/m/data.json', '{');
    expect(await start(vault)).toBe(false);
  });

  it('stays away when there are daily notes, though nobody ever changed a setting', async () => {
    const vault = fakeVault(null);
    await vault.add('Old/2026-05-01.md', '---\ndate: 2026-05-01\ntype: meridiem-daily\n---\n# A');
    expect(await start(vault)).toBe(false);
    expect(vault.saved).not.toHaveProperty('meridiem-setup-seen');
  });

  it('knows a daily note that Obsidian hasn’t read yet, and lets one it can’t read count as one', async () => {
    const text = '---\ndate: 2026-05-01\ntype: meridiem-daily\n---\n# A';
    const reads = [() => Promise.resolve(text), () => Promise.reject(new Error('Busy.'))];
    const paths = ['2026-05-01.md', 'Journal/2026/05/01.md', 'Days/May 1, 2026.md'];
    for (const [read, path] of reads.flatMap((item) => paths.map((name) => [item, name] as const))) {
      const vault = fakeVault(null);
      await vault.add(path, text);
      const { metadataCache, vault: files } = vault.plugin.app;
      vi.spyOn(metadataCache, 'getFileCache').mockReturnValue(null);
      vi.spyOn(files, 'cachedRead').mockImplementation(read);
      expect(await start(vault)).toBe(false);
    }
  });
});

describe('what is written in a journal card', () => {
  it('reaches the review, the export and the next day like an answer typed in the note', async () => {
    const vault = fakeVault({ ...settings, sections: { ...DEFAULT_SETTINGS.sections, journal: true } });
    await vault.plugin.onload();
    vault.getReady();
    await vault.plugin.notes.ensure(TODAY);
    const text = vault.text(NOTE)!;
    const fields = readJournal(text.split('\n')).flatMap(({ parts }) => parts.flatMap((part) => part.fields));
    expect(fields.map(({ prompt }) => prompt)).toEqual(['Intention', 'Gratitude', 'Win', 'Lesson', 'Tomorrow']);
    const written = fields.reduce((note, { key, prompt }) => writeAnswer(note, { key, was: '', answer: `My ${prompt}` }).text, text);
    const typed = fields.reduce((note, { prompt }) => note.replace(`**${prompt}:** `, `**${prompt}:** My ${prompt}`), text);
    expect(written).toBe(typed);
    const file = vault.plugin.app.vault.getFileByPath(NOTE)!;
    await vault.plugin.app.vault.process(file, () => written);
    const record = await vault.plugin.notes.readRecord(TODAY);
    expect(record).toMatchObject({ win: 'My Win', tomorrow: 'My Tomorrow' });
    expect(record!.journal).toEqual([
      { prompt: 'Intention', text: 'My Intention' },
      { prompt: 'Gratitude', text: 'My Gratitude' },
      { prompt: 'Lesson', text: 'My Lesson' },
    ]);
    expect(toCsv([record!])).toContain('My Win');
    expect(toJson([record!])).toContain('My Tomorrow');
  });
});
