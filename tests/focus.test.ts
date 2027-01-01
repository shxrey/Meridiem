import { describe, expect, it } from 'vitest';
import {
  afterBreak,
  afterFocus,
  cleanSubject,
  completeTask,
  currentPreset,
  focusLine,
  focusTotals,
  formatMinutes,
  isLive,
  labelText,
  logFocusLines,
  loggedElsewhere,
  newCycle,
  phaseMinutes,
  readCycle,
  readFocusLine,
  isBegun,
  isNotePath,
  readFocusLog,
  placeTasks,
  findByWords,
  findPinned,
  clearReceipts,
  findReceipts,
  lineReceipt,
  noteState,
  readable,
  readReceipts,
  writeReceipts,
  type OpenTask,
  readFocusSettings,
  readSoundscape,
  recentSubjects,
  studyLine,
  taskLabel,
  toEntry,
  type FocusEntry,
  type FocusSettings,
} from '../src/core/focus';
import { readSection } from '../src/core/markdown';
import { extractSectionDetails } from '../src/core/rollover';
import { elapsedToHours, type FocusResult } from '../src/core/timer';

const MIN = 60_000;
const settings: FocusSettings = {
  defaultFocusMinutes: 50,
  shortBreakMinutes: 10,
  longBreakMinutes: 20,
  longBreakEvery: 2,
};
const DAY = '2027-01-05';
const at = (hour: number, minute: number): number => new Date(2027, 0, 5, hour, minute).getTime();
const result = (minutes: number, planned = 50): FocusResult => ({
  id: 'a',
  phase: 'focus',
  seconds: minutes * 60 + 20,
  plannedSeconds: planned * 60,
  startedAt: at(9, 5),
  endedAt: at(9, 5) + minutes * MIN,
});
const entry = (more: Partial<FocusEntry> = {}): FocusEntry => ({
  at: '09:05',
  minutes: 50,
  planned: 50,
  status: 'completed',
  subject: 'dsa',
  text: 'Graphs',
  ...more,
});

describe('focus settings', () => {
  it('keeps every length in its limits, and what cannot be read as it was', () => {
    expect(readFocusSettings({}, settings)).toEqual(settings);
    expect(
      readFocusSettings(
        { defaultFocusMinutes: 500, shortBreakMinutes: 0, longBreakMinutes: 15.4, longBreakEvery: 40 },
        settings,
      ),
    ).toEqual({ defaultFocusMinutes: 240, shortBreakMinutes: 1, longBreakMinutes: 15, longBreakEvery: 12 });
    const damaged = { defaultFocusMinutes: NaN, shortBreakMinutes: '5' as never, longBreakEvery: null as never };
    expect(readFocusSettings(damaged, settings)).toEqual(settings);
  });

  it('knows a preset by its lengths, whatever the rhythm', () => {
    expect(currentPreset({ ...settings, longBreakEvery: 7 })).toBe('50 / 10');
    expect(currentPreset({ ...settings, shortBreakMinutes: 5 })).toBeUndefined();
    expect(currentPreset({ ...settings, longBreakMinutes: 5 })).toBeUndefined();
    expect((['focus', 'short', 'long'] as const).map((phase) => phaseMinutes(settings, phase))).toEqual([50, 10, 20]);
  });

  it('stays silent for a sound it does not know', () => {
    expect(readSoundscape('rain')).toBe('rain');
    expect(readSoundscape('whales')).toBe('off');
  });
});

describe('the focus cycle', () => {
  const start = { ...newCycle(DAY), task: 'Graphs #dsa', subject: 'dsa' };

  it('goes from focus to short breaks, and to a long one after enough of them', () => {
    const first = afterFocus(start, 'completed', settings);
    expect(first).toMatchObject({ done: 1, next: 'short', last: 'completed', task: 'Graphs #dsa' });
    const rested = afterBreak(first, 'short');
    expect(rested).toMatchObject({ done: 1, next: 'focus', last: null });
    const second = afterFocus(rested, 'completed', settings);
    expect(second).toMatchObject({ done: 2, next: 'long' });
    expect(afterBreak(second, 'long')).toMatchObject({ done: 0, next: 'focus' });
  });

  it('gives no break for a session that ended early', () => {
    for (const status of ['partial', 'abandoned'] as const) {
      expect(afterFocus({ ...start, done: 1 }, status, settings)).toMatchObject({ done: 1, next: 'focus', last: status });
    }
  });

  it('leaves out a break that would be over by now', () => {
    expect(afterFocus(start, 'completed', settings, 9 * MIN).next).toBe('short');
    expect(afterFocus(start, 'completed', settings, 10 * MIN)).toMatchObject({ next: 'focus', done: 1 });
    expect(afterFocus({ ...start, done: 1 }, 'completed', settings, 20 * MIN)).toMatchObject({ next: 'focus', done: 0 });
  });

  it('knows whether someone was there when it ended', () => {
    expect(isLive(result(50), result(50).endedAt + 59_000)).toBe(true);
    expect(isLive(result(50), result(50).endedAt + 60_000)).toBe(false);
  });

  it('reads back what was saved, and starts over with anything else', () => {
    const saved = { ...start, done: 1, next: 'long', last: 'partial', note: 'BFS' };
    expect(readCycle(JSON.parse(JSON.stringify(saved)), '2027-01-09')).toEqual(saved);
    expect(readCycle({ ...saved, next: 'short' }, DAY).next).toBe('short');
    expect(readCycle(null, DAY)).toEqual(newCycle(DAY));
    expect(readCycle({ day: DAY, done: -1, next: 'x', last: 'x', task: 4, subject: '!' }, DAY)).toEqual(newCycle(DAY));
    expect(readCycle({ day: DAY, done: 1.5 }, DAY).done).toBe(0);
    const place = { day: DAY, section: 'todo', nth: 1, twins: 2 };
    expect(readCycle({ day: DAY, place }, DAY).place).toEqual(place);
    for (const damaged of [{ nth: 'x' }, { ...place, day: undefined }, { ...place, twins: 1.5 }]) {
      expect(readCycle({ day: DAY, place: damaged }, DAY).place).toBeNull();
    }
  });
});

describe('what a session is for', () => {
  it('makes a tag of whatever was typed', () => {
    expect(cleanSubject(' #DSA ')).toBe('dsa');
    expect(cleanSubject('Operating Systems')).toBe('operating-systems');
    expect(cleanSubject('गणित')).toBe('गणित');
    expect(cleanSubject('a:b*c')).toBe('abc');
    for (const text of ['', '#', '2026', '!?', 'task']) expect(cleanSubject(text)).toBe('');
  });

  it.each([
    ['Graph traversal #dsa', 'Graph traversal', 'dsa'],
    ['#task Read #OS chapter 4', 'Read chapter 4', 'os'],
    ['Compare #dsa with #graphs', 'Compare with #graphs', 'dsa'],
    ['Print the *lab file* and **bind** it', 'Print the lab file and bind it', ''],
    ['Keep snake_case and 2*3*4', 'Keep snake_case and 2*3*4', ''],
    ['[[Notes/Paging|Paging]] notes', 'Paging notes', ''],
    ['Gym 🔁 every week 📅 2027-01-05 ⏫', 'Gym', ''],
    ['Pay rent 🔼 🆔 ab12 ⛔ cd34,ef56 ➕ 2027-01-01 ^rent', 'Pay rent', ''],
    ['Call [priority:: high] home (repeat:: every day)', 'Call home', ''],
    ['Draft %% not this %% now <!-- or this', 'Draft now', ''],
    ['Draft <!-- #secret', 'Draft', ''],
    ['Draft %% #secret', 'Draft', ''],
    ['Draft %%#secret%% letter #law', 'Draft letter', 'law'],
  ])('reads %s', (text, label, subject) => {
    expect(taskLabel(text)).toEqual({ label, subject });
  });

  it('puts the note after the task', () => {
    expect(labelText({ task: 'Graphs #dsa', subject: '', note: ' BFS\nhalf ' })).toBe('Graphs – BFS half');
    expect(labelText({ task: '', subject: '', note: 'Reading' })).toBe('Reading');
    expect(labelText({ task: '', subject: '', note: '' })).toBe('');
    // What it was meant to take would only be in the way of what it took.
    for (const task of ['1h #dsa Graphs', 'Graphs (1h30) #dsa', '45 min: Graphs #dsa', 'Graphs #dsa 2h 📅 2027-01-05']) {
      expect(labelText({ task, subject: 'dsa', note: '' })).toBe('Graphs');
    }
    expect(labelText({ task: '1h', subject: '', note: '10m break in it' })).toBe('10m break in it');
  });
});

describe('lines about sessions', () => {
  it.each<[string, Partial<FocusEntry>]>([
    ['09:05 50m #dsa Graphs', {}],
    ['09:05 20/50m #dsa Graphs', { minutes: 20, status: 'partial' }],
    ['09:05 abandoned 12/50m #dsa Graphs', { minutes: 12, status: 'abandoned' }],
    ['09:05 abandoned 50m Graphs', { status: 'abandoned', subject: '' }],
    ['09:05 50m', { subject: '', text: '' }],
    ['09:05 50m #dsa', { text: '' }],
  ])('writes and reads %s', (line, more) => {
    expect(focusLine(entry(more))).toBe(line);
    expect(readFocusLine(`- ${line}`)).toEqual(entry(more));
  });

  it('takes what someone wrote by hand, and leaves the rest alone', () => {
    expect(readFocusLine('  * 9:05 50m  #2026 plans ')).toEqual(entry({ subject: '', text: '#2026 plans' }));
    for (const line of ['- 50m #dsa', '- 25:00 50m', '- 09:61 5m', '- 09:05 0m', '- 09:05 0/25m', '- 09:05 abandoned 0/25m #dsa', '- 09:05 300m', '- 09:05 60/50m', '- 09:05 50min', 'x']) {
      expect(readFocusLine(line)).toBeNull();
    }
  });

  it.each([
    '<img src="https://example.org/pixel.png">',
    '![x](https://example.org/pixel.png) and ![[private.png]]',
    '[Click](https://example.org) `$= app.vault` $x$',
    '\\<img src=x> C:\\dev \\\\',
    // Taking the marks out of these puts a link, a comment, a tag or an address together.
    '[**[Other note]**] and !_[_[x.png]]',
    'a %**% b %%% c',
    'a #**b** #x#y #c#d #e',
    '**#**x and *#y*',
    'https:**//**example.org www**.**example.org HTTPS://example.org',
  ])('keeps a task from becoming anything but text: %s', (task) => {
    const text = labelText({ task, subject: 'dsa', note: '' });
    // Every sign that starts something has an odd number of backslashes in front of it.
    for (const [, slashes] of text.matchAll(/(\\*)[<[`$]/g)) expect(slashes!.length % 2).toBe(1);
    expect(text).not.toMatch(/%%|(^|\s)#[a-z]|[^\\]:\/\/|www\./i);
    // Read back and written again, it is still the same.
    const line = focusLine(entry({ text }));
    expect(studyLine(entry({ text }))).toBe(line.slice(6));
    expect(focusLine(readFocusLine(`- ${line}`)!)).toBe(line);
  });

  it('shows a task as it reads', () => {
    const text = labelText({ task: 'Set [3] of `C:\\dev` at https://example.org', subject: '', note: '' });
    expect(readable(text)).toBe('Set [3] of C:\\dev at https://example.org');
    expect(labelText({ task: '[**[Other note]**]', subject: '', note: '' })).toBe('\\[\\[Other note]]');
  });

  it('lets a note point at another one, and nothing else', () => {
    const text = labelText({ task: 'Graphs', subject: '', note: 'see [[Notes/BFS|BFS]], ![[x.png]] and [[<b>]]' });
    expect(text).toBe('Graphs – see [[Notes/BFS|BFS]], !\\[\\[x.png]] and \\[\\[\\<b>]]');
    expect(readFocusLine(`- ${focusLine(entry({ text }))}`)).toEqual(entry({ text }));
    expect(labelText({ task: '', subject: '', note: '#dsa' })).toBe('\\#dsa'); // It would be the subject.
  });

  const ALL = { hours: true, lines: true };

  it('puts receipts behind its lines, reads past them, and takes only its own out', () => {
    const both = { study: true, focus: true };
    const [mine, other] = [lineReceipt('a-1'), lineReceipt('b')];
    const note = logFocusLines('---\nmood: 3\n---\n', entry(), both, mine);
    expect(note).toContain('- 50m #dsa Graphs %%focus:a-1%%\n');
    expect(findReceipts(note, 'a-1')).toEqual(both);
    expect(findReceipts(note, 'a')).toEqual({ study: false, focus: false });
    expect(readFocusLine(`- ${focusLine(entry())}${mine}`)).toEqual(entry());
    expect(extractSectionDetails(note).study).toEqual(extractSectionDetails(note.replaceAll(mine, '')).study);
    const two = logFocusLines(note, entry(), both, other).replace('mood: 3', 'mood: 3\nmeridiemReceipt: v1:a-1 v1:b\nweight: 60');
    expect(clearReceipts(two, 'a-1', { hours: false, lines: false })).toBe(two);
    const cleared = clearReceipts(two, 'a-1', ALL);
    expect(cleared).toBe(two.replaceAll(mine, '').replace('v1:a-1 v1:b', 'v1:b'));
    expect(clearReceipts(cleared, 'b', ALL)).toBe(
      logFocusLines(logFocusLines('---\nmood: 3\nweight: 60\n---\n', entry(), both), entry(), both),
    );
    for (const quote of ['"', "'"]) {
      expect(clearReceipts(`---\r\nmeridiemReceipt: ${quote}v1:a${quote}\r\n---\r\n`, 'a', ALL)).toBe('---\r\n---\r\n');
    }
  });

  it.each([
    'focusReceipt: ["personal","work"]',
    'focusReceipt: "Client: Q1/2027"',
    'focusReceipt: a',
    'meridiemReceipt: ["a","work"]',
    'meridiemReceipt:\n  - v1:a',
    'meridiemReceipt: a',
    'meridiemReceipt: v1:a for the client',
    'meridiemReceipt: v1:a\n  and more',
    'meridiemReceipt: v2:a',
    'meridiemReceipt:',
  ])('never touches a property that isn’t its own: %s', (property) => {
    const note = `---\nmood: 3\n${property}\n---\n`;
    expect(clearReceipts(note, 'a', ALL)).toBe(note);
  });

  it('never touches anything outside its rows, whatever that looks like', () => {
    const mine = lineReceipt('a');
    const text = [
      `---\nabout: x${mine}\n---\n# Day${mine}\nmeridiemReceipt: v1:a\n\n## Study`,
      `\`\`\`md\n- 50m #dsa Graphs${mine}\n\`\`\``,
      `Prose${mine}\n- It writes${mine} behind a row\n- \`- 50m${mine}\``,
      `%%\n- 50m #dsa${mine}\n%%\n\n## Focus\n- 09:05 50m${mine}0\n\n## Scratchpad\n- 50m #dsa${mine}\n`,
    ].join('\n');
    expect(findReceipts(text, 'a')).toEqual({ study: false, focus: false });
    expect(clearReceipts(text, 'a', ALL)).toBe(text);
    const logged = logFocusLines(text, entry(), { study: true, focus: true }, mine);
    expect(findReceipts(logged, 'a')).toEqual({ study: true, focus: true });
    expect(clearReceipts(logged, 'a', ALL)).toBe(logFocusLines(text, entry(), { study: true, focus: true }));
  });

  it.each(['\n', '\r\n'])('takes a receipt behind anything but a session for none: %j', (end) => {
    const mine = lineReceipt('a');
    const note = (study: string, focus: string): string => ['## Study', study, '', '## Focus', focus, ''].join(end);
    for (const other of ['- Reminder', '- [ ] Reminder', '- 50m', '- 50 pages #dsa', '- 25:00 50m', '- 10:00 Reminder']) {
      const text = note(other + mine, other + mine);
      expect(findReceipts(text, 'a'), other).toEqual({ study: false, focus: false });
      expect(clearReceipts(text, 'a', ALL), other).toBe(text);
      // Nor is the note what it was before someone put it there.
      expect(noteState(text), other).not.toBe(noteState(note(other, other)));
    }
    const moved = note(`- 50m #dsa Graphs revised${mine}`, `- Reminder${mine}`);
    expect(findReceipts(moved, 'a')).toEqual({ study: true, focus: false });
    expect(clearReceipts(moved, 'a', ALL)).toBe(note('- 50m #dsa Graphs revised', `- Reminder${mine}`));
  });

  it('knows which values of its property it wrote', () => {
    expect(readReceipts(undefined)).toEqual([]);
    expect(readReceipts(writeReceipts(['a-1', 'b']))).toEqual(['a-1', 'b']);
    for (const held of [null, '', 12, 'a b', 'v1:a ', ['v1:a'], 'Client: Q1/2027']) expect(readReceipts(held)).toBeNull();
  });

  it('finds its rows again in any note it writes them to', () => {
    const parts = ['## Study', '## Focus', '## Notes', '- ', '- 1h #os', '```', '~~~', '%%', '<!--', '-->', '<div>', '', '', '> a', '    x', '- [x] `a', '1. b'];
    let seed = 7;
    const next = (): number => (seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 8;
    for (let round = 0; round < 1500; round += 1) {
      const note = Array.from({ length: 1 + (next() % 12) }, () => parts[next() % parts.length]).join('\n');
      const text = labelText({ task: '`a` %% 50% $x$ <b>', subject: '', note: '[[b]] %' });
      const both = { study: true, focus: true };
      const logged = logFocusLines(note, entry({ text }), both, lineReceipt('a'));
      expect(findReceipts(logged, 'a'), note).toEqual(both);
      expect(clearReceipts(logged, 'a', ALL), note).toBe(logFocusLines(note, entry({ text }), both));
    }
  });

  it('reads past a comment in a line', () => {
    const [line, other] = readSection('## Focus\n- 09:05 50m #dsa Graphs %%later%%\n- 09:05 50m %%a%% #dsa Graphs <!-- b --> BFS\n', 'focus');
    expect(readFocusLine(line!)).toEqual(entry());
    expect(readFocusLine(other!)).toEqual(entry({ text: 'Graphs BFS' }));
  });

  it('knows the text of a note again, whatever its properties and receipts are', () => {
    const note = '---\nmood: 3\n---\n## Study\n- 50m #dsa\n';
    expect(noteState(note.replace('mood: 3', 'deepWorkHours: 4'))).toBe(noteState(note));
    expect(noteState(note.replace('#dsa', `#dsa${lineReceipt('b')}`))).toBe(noteState(note));
    expect(noteState(note.replace('50m', '51m'))).not.toBe(noteState(note));
  });

  it('turns a result into an entry', () => {
    const label = { task: 'Graphs #dsa', subject: 'dsa', note: '' };
    expect(toEntry(result(50), 'completed', label)).toEqual(entry());
    expect(toEntry(result(20), 'partial', label)).toEqual(entry({ minutes: 20, status: 'partial' }));
  });

  it('logs time from elsewhere as if it ended just now', () => {
    const label = { task: 'Paging', subject: 'os', note: '' };
    const paging = entry({ subject: 'os', text: 'Paging' });
    const log = (minutes: number, status: 'completed' | 'abandoned') =>
      loggedElsewhere(minutes, status, label, settings, at(9, 5) + minutes * MIN);
    expect(log(45, 'completed')).toEqual({ day: DAY, entry: { ...paging, minutes: 45, planned: 45 } });
    // How long it was meant to be isn't known, so it is held against a usual one.
    expect(log(12, 'abandoned').entry).toEqual({ ...paging, minutes: 12, status: 'abandoned' });
    expect(log(70, 'abandoned').entry).toMatchObject({ minutes: 70, planned: 70 });
  });

  it('writes under Study and Focus only what belongs there', () => {
    const note = '## To-Do\n- [ ] x\n\n## Scratchpad\n- y\n';
    const both = { study: true, focus: true };
    expect(logFocusLines(note, entry(), both)).toBe(
      '## To-Do\n- [ ] x\n\n## Study\n- 50m #dsa Graphs\n\n## Focus\n- 09:05 50m #dsa Graphs\n\n## Scratchpad\n- y\n',
    );
    expect(logFocusLines(note, entry(), { study: false, focus: false })).toBe(note);
    expect(logFocusLines(note, entry({ subject: '' }), { study: true, focus: false })).toBe(note);
    const abandoned = logFocusLines(note, entry({ status: 'abandoned', minutes: 12 }), both);
    expect(abandoned).not.toContain('## Study');
    expect(readSection(abandoned, 'focus')).toEqual(['- 09:05 abandoned 12/50m #dsa Graphs', '']);
    expect(readSection(note, 'focus')).toEqual([]);
  });

  it('counts a session once in the day’s study, wherever else it is written', () => {
    const note = '## To-Do\n- [x] Graphs #dsa 1h\n';
    const logged = logFocusLines(logFocusLines(note, entry(), { study: true, focus: true }), entry(), { study: true, focus: true });
    const study = extractSectionDetails(logged).study.filter(({ role }) => role === 'study-row');
    expect(study.map(({ minutes, subject }) => [minutes, subject])).toEqual([[50, 'dsa'], [50, 'dsa']]);
    expect(studyLine(entry({ minutes: 20 }))).toBe('20m #dsa Graphs');
  });

  it('keeps a day’s lines on the device for that day only', () => {
    const log = { day: DAY, lines: ['- 09:05 50m', 4] };
    expect(readFocusLog(log, DAY)).toEqual({ day: DAY, lines: ['- 09:05 50m'], pending: [] });
    expect(readFocusLog(log, '2027-01-06').lines).toEqual([]);
    expect(readFocusLog({ day: DAY, lines: 'x' }, DAY).lines).toEqual([]);
    expect(readFocusLog(null, DAY)).toEqual({ day: DAY, lines: [], pending: [] });
    // What still has to be written stays, whatever day it is, if it can be made sense of.
    const item = { id: 'a', day: DAY, entry: entry({ text: 'x' }), hours: 0.85, from: null, seen: '4-12', isPlaced: false };
    expect(readFocusLog({ ...log, pending: [item] }, '2027-01-09')).toEqual({ day: '2027-01-09', lines: [], pending: [item] });
    // One that is there twice would be written twice.
    expect(readFocusLog({ ...log, pending: [item, { ...item, hours: 0 }] }, DAY).pending).toEqual([item]);
  });

  it.each<[string, object]>([
    ['an id', { id: 1 }],
    ['an id that is one word', { id: 'a b' }],
    ['a day', { day: 'x' }],
    ['hours', { hours: '1' }],
    ['hours within a day', { hours: 25 }],
    ['a finite number of hours', { hours: NaN }],
    ['an entry', { entry: null }],
    ['a time', { entry: entry({ at: '9:5' }) }],
    ['whole minutes', { entry: entry({ minutes: 4.5, status: 'partial' }) }],
    ['no more minutes than planned', { entry: entry({ minutes: 60 }) }],
    ['all its minutes, if it was completed', { entry: entry({ minutes: 20 }) }],
    ['a status', { entry: entry({ status: 'x' as never }) }],
    ['no hours for what was given up', { entry: entry({ status: 'abandoned' }) }],
    ['no hours for what only moves', { isMoving: true }],
    ['a clean subject', { entry: entry({ subject: '#dsa os' }) }],
    ['text', { entry: entry({ text: 4 as never }) }],
    ['one line of text', { entry: entry({ text: 'a\n## Focus' }) }],
    ['what deep work was', { from: '1' }],
    ['the state of the note', { seen: {} }],
    ['the parts it goes to', { to: { study: true } }],
    ['any parts', { to: null }],
    ['a day that there is', { day: '2027-02-31' }],
    ['a day by itself', { day: [DAY] }],
    ['a time by itself', { entry: entry({ at: ['09:05'] as never }) }],
    ['the hours of its minutes', { entry: entry({ minutes: 1, planned: 1 }), hours: 24 }],
    ['all of its hours', { hours: 0.8 }],
    ['a yes or no', { isPlaced: {} }],
    ['a yes or no here, too', { isMoving: 1 }],
    ['a yes or no about its note', { isBlank: 1 }],
  ])('drops a session on the device that has not %s', (_what, damage) => {
    const item = { id: 'a', day: DAY, entry: entry(), hours: 0.85 };
    expect(readFocusLog({ pending: [item] }, DAY).pending).toHaveLength(1);
    expect(readFocusLog({ pending: [null, 'x', { ...item, ...damage }] }, DAY).pending).toEqual([]);
  });

  it('takes only the path of a note in the vault for one', () => {
    for (const path of ['2027-01-05.md', 'Daily/2027/Day #1 (v1.2).MD', 'Journal/Jänner 5.md']) expect(isNotePath(path)).toBe(true);
    const bad = ['', 4, null, ['a.md'], 'a', 'a.txt', '/a.md', '//a/b.md', 'a//b.md', '../a.md', 'a/../b.md', './a.md'];
    const worse = ['.obsidian/a.md', 'a/.md', 'C:/a.md', 'c:a.md', 'a\\b.md', 'a\n.md', 'a\0.md', ' a.md', 'a /b.md', 'a/ b.md', 'a.md '];
    const names = [':', '?', '*', '|', '<', '>', '"', '\u007f'].flatMap((mark) => [`a${mark}b.md`, `a${mark}/b.md`]);
    const ends = ['a./b.md', 'a/b /c.md', 'a/b./c.md', '..md'];
    for (const path of [...bad, ...worse, ...names, ...ends]) expect(isNotePath(path)).toBe(false);
  });

  it('knows whether a session’s note was there', () => {
    const item = { id: 'a', day: DAY, entry: entry(), hours: 0.85 };
    const withered = { ...item, entry: entry({ minutes: 9, status: 'abandoned' }), hours: 0 };
    const moving = { ...item, hours: 0, isMoving: true };
    for (const fresh of [item, withered, moving]) expect(isBegun(fresh)).toBe(false);
    const begun = [{ hours: 0 }, { from: null }, { seen: '' }, { to: { study: true, focus: false } }, { keeps: 'study' }, { isPlaced: true }, { isBlank: false }] as const;
    expect(isBegun({ ...item, isPlaced: true, isBlank: true })).toBe(false); // No line was wanted.
    for (const change of begun) expect(isBegun({ ...item, ...change })).toBe(true);
  });

  it('keeps the note of each line on the device, if it is one', () => {
    const log = { day: DAY, lines: ['- 09:05 50m', '- 09:05 50m', '- 10:05 50m'], pending: [] };
    const paths = ['Daily/a.md', 'New/a.md', '../a.md', 'Daily/b.md'];
    const kept = { ...log, paths: ['Daily/a.md', 'New/a.md', null] };
    expect(readFocusLog({ ...log, paths }, DAY)).toEqual(kept);
    // One that isn’t a line takes its own path along, and no other.
    const torn = { ...log, lines: [4, ...log.lines], paths: ['Daily/x.md', ...paths] };
    expect(readFocusLog(torn, DAY)).toEqual(kept);
    for (const none of [undefined, null, 4, 'x', [4], { '- 09:05 50m': 'a.md' }]) expect(readFocusLog({ ...log, paths: none }, DAY)).toEqual(log);
    expect(readFocusLog({ ...log, paths }, '2027-01-06')).toEqual({ day: '2027-01-06', lines: [], pending: [] });
  });

  it('keeps every length of a session with the hours it comes to', () => {
    for (let seconds = 60; seconds < 50 * 60; seconds += 1) {
      const item = { id: 'a', day: DAY, entry: entry({ minutes: Math.floor(seconds / 60), status: 'partial' }), hours: elapsedToHours(seconds) };
      expect(readFocusLog({ pending: [item] }, DAY).pending).toEqual([item]);
    }
  });

  it('asks about a session that an earlier build began to write', () => {
    const item = { id: 'a', day: DAY, entry: entry(), hours: 0 };
    const old = { ...item, seen: { study: 0, focus: 0 } };
    expect(readFocusLog({ pending: [old] }, DAY).pending).toEqual([{ ...item, seen: 'unknown' }]);
  });

  it('adds up a garden without the time that was given up', () => {
    const garden = [entry(), entry({ minutes: 20, status: 'partial' }), entry({ minutes: 12, status: 'abandoned' })];
    expect(focusTotals(garden)).toEqual({ grown: 2, withered: 1, minutes: 70 });
    expect([0, 45, 60, 125].map(formatMinutes)).toEqual(['0 min', '45 min', '1 h', '2 h 5 min']);
    expect(recentSubjects(['dsa', '', 'os'], ['os', 'dbms'], ['a', 'b', 'c', 'd'])).toEqual(['dsa', 'os', 'dbms', 'a', 'b', 'c']);
  });
});

describe('ticking a task off', () => {
  const note = [
    '## Big 3',
    '- [ ] **01** Graphs #dsa',
    '- [ ] **02** ',
    '## To-Do',
    '- [x] Email',
    '- [ ] Email',
    '\t* [ ] Gym ➕ 2027-01-01',
    '## Scratchpad',
    '- [ ] Email',
  ].join('\r\n');
  const task = (text: string, more: Partial<OpenTask> = {}): OpenTask => ({
    text,
    raw: `- [ ] ${text}`,
    section: 'todo',
    day: DAY,
    nth: 0,
    twins: 1,
    ...more,
  });
  /** The note afterwards, or what was in the way. */
  const tick = (...args: Parameters<typeof completeTask>): string => {
    const done = completeTask(...args);
    return 'text' in done ? done.text : done.problem;
  };

  it('changes that one box and nothing else', () => {
    const graphs = task('Graphs #dsa', { raw: '- [ ] **01** Graphs #dsa', section: 'big3' });
    expect(tick(note, graphs)).toBe(note.replace('- [ ] **01**', '- [x] **01**'));
    expect(tick(note, task('Email'))).toBe(note.replace('- [ ] Email', '- [x] Email'));
  });

  it('only takes the very line, also when it is the only one left that says the same', () => {
    const list = (first: string, second: string) => `## To-Do\n- [${first}] Gym ➕ 2027-01-01\n- [${second}] Gym ➕ 2027-01-02\n`;
    expect(tick(list(' ', 'x'), task('Gym ➕ 2027-01-01'))).toBe(list('x', 'x'));
    expect(tick(list('x', ' '), task('Gym ➕ 2027-01-01'))).toBe('gone');
    expect(tick(note, task('Gym'))).toBe('gone'); // It was stamped since.
  });

  it('gives up on one that is gone, done, or in another part of the note', () => {
    expect(tick(note, task('Nap'))).toBe('gone');
    expect(tick('## To-Do\n- [x] Email', task('Email'))).toBe('gone');
    expect(tick('## Scratchpad\n- [ ] Email', task('Email'))).toBe('gone');
    expect(tick(note, task('Graphs #dsa'))).toBe('gone'); // It is one of the Big 3, not a to-do.
  });

  it('knows which one it is among several that say the same', () => {
    const twins = '## Big 3\n- [ ] **01** Gym\n## To-Do\n- [ ] Gym\n- [ ] gym\n- [ ] Gym\n';
    const open = placeTasks(extractSectionDetails(twins).unchecked, DAY);
    expect(open.map(({ section, nth, twins: of }) => [section, nth, of])).toEqual([
      ['big3', 0, 1],
      ['todo', 0, 3],
      ['todo', 1, 3],
      ['todo', 2, 3],
    ]);
    expect(open.map((one) => tick(twins, one).split('\n').findIndex((line) => line.includes('[x]')))).toEqual([1, 3, 4, 5]);
    for (const one of open) expect(findPinned(open, one.text, one)).toBe(one);
    // One of them went away, or changed places: it could be any of the others now.
    const fewer = tick(twins, open[1]!);
    expect(tick(fewer, open[1]!)).toBe('gone');
    expect(tick(fewer, open[3]!)).toBe('gone');
    expect(tick(twins.replace('- [ ] Gym\n- [ ] gym', '- [ ] gym\n- [ ] Gym'), open[1]!)).toBe('gone');
    expect(findPinned(placeTasks(extractSectionDetails(fewer).unchecked, DAY), 'Gym', open[1]!)).toBeNull();
    // The same place in another day's note is another task.
    expect(findPinned(placeTasks(extractSectionDetails(twins).unchecked, '2027-01-06'), 'Gym', open[0]!)).toBeNull();
    // A link only has the words.
    expect(findByWords(open, 'gym')).toBeNull();
    expect(findByWords(open.slice(0, 1), 'GYM')).toBe(open[0]);
    expect(findByWords([task('Graphs #dsa')], 'graphs')).toEqual(task('Graphs #dsa'));
    expect(findByWords([task('#dsa')], '#os')).toBeNull();
  });

  it('does not take another task for a pinned one because its words are the same without tags', () => {
    expect(findPinned([task('Email #home')], 'Email #work', task('Email #work'))).toBeNull();
    expect(findByWords([task('Email #home')], 'Email')).toEqual(task('Email #home'));
  });

  it('does not take one for the other once two that say the same have traded places', () => {
    const list = (...days: string[]) =>
      placeTasks(extractSectionDetails(`## To-Do\n${days.map((day) => `- [ ] Gym ➕ ${day}\n`).join('')}`).unchecked, DAY);
    const [first] = list('2027-01-01', '2027-01-02');
    expect(findPinned(list('2027-01-01', '2027-01-02'), first!.text, first!)).toEqual(first);
    expect(findPinned(list('2027-01-02', '2027-01-01'), first!.text, first!)).toBeNull();
    // One is open and the other is done, and then the other way round.
    const [only] = list('2027-01-01');
    expect(findPinned(list('2027-01-02'), only!.text, only!)).toBeNull();
  });

  it('takes a number for part of a to-do, and only for a place among the Big 3', () => {
    const numbered = '## Big 3\n- [ ] **01** Read\n\n## To-Do\n- [ ] **01** Read\n- [ ] Read\n';
    const open = placeTasks(extractSectionDetails(numbered).unchecked, DAY);
    expect(open.map(({ text, twins }) => [text, twins])).toEqual([['Read', 1], ['**01** Read', 1], ['Read', 1]]);
    expect(open.map((one) => tick(numbered, one).split('\n').findIndex((line) => line.includes('[x]')))).toEqual([1, 4, 5]);
  });

  it('looks at each of a thousand tasks a few times, not a thousand', () => {
    let reads = 0;
    const many = Array.from({ length: 1000 }, (_, index) => ({
      section: 'todo' as const,
      raw: '',
      get text() {
        reads += 1;
        return `Gym ${index % 10}`;
      },
    }));
    expect(placeTasks(many, DAY).at(-1)).toMatchObject({ text: 'Gym 9', nth: 99, twins: 100 });
    expect(reads).toBeLessThanOrEqual(3000);
  });

  it('lets the Tasks plugin tick it, with the next one of a repeat', () => {
    const repeat = (line: string): string => `${line}\n${line.replace('[ ]', '[x]')} ✅ 2027-01-05`;
    const gym = task('Gym ➕ 2027-01-01', { raw: '\t* [ ] Gym ➕ 2027-01-01' });
    expect(tick(note, gym, repeat)).toBe(
      note.replace(gym.raw, `${gym.raw}\r\n\t* [x] Gym ➕ 2027-01-01 ✅ 2027-01-05`),
    );
    expect(tick('## To-Do\n- [ ] Gym', task('Gym'), repeat)).toBe('## To-Do\n- [ ] Gym\n- [x] Gym ✅ 2027-01-05');
  });

  it('keeps whatever the Tasks plugin makes of it', () => {
    const plain = '## To-Do\n- [ ] Gym\n- [ ] Nap\n';
    const as = (line: string): string => tick(plain, task('Gym'), () => line);
    expect(as('- [d] Gym ✅ 2027-01-05')).toBe('## To-Do\n- [d] Gym ✅ 2027-01-05\n- [ ] Nap\n');
    // Gone once it is done, with or without another one in its place.
    expect(as('')).toBe('## To-Do\n- [ ] Nap\n');
    expect(as('- [ ] Gym 🔁 every day 📅 2027-01-06')).toBe('## To-Do\n- [ ] Gym 🔁 every day 📅 2027-01-06\n- [ ] Nap\n');
    expect(tick('## To-Do\n- [ ] Gym', task('Gym'), () => '')).toBe('## To-Do\n');
    // Not done after all.
    for (const status of ['/', '-', '>', '<']) expect(as(`- [${status}] Gym`)).toBe('status');
  });

  it('ticks it itself when that plugin did not', () => {
    expect(tick('## To-Do\n- [ ] Gym', task('Gym'), (line) => line)).toBe('## To-Do\n- [x] Gym');
  });
});
