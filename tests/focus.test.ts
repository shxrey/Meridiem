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
  readFocusLog,
  placeTasks,
  findTask,
  countLines,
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
import type { FocusResult } from '../src/core/timer';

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
    const place = { section: 'todo', nth: 1, twins: 2 };
    expect(readCycle({ day: DAY, place }, DAY).place).toEqual(place);
    expect(readCycle({ day: DAY, place: { nth: 'x' } }, DAY).place).toBeNull();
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
    ['Draft %% not this %% now <!-- or this', 'Draft now or this', ''],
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

  it('keeps what looks like markup from becoming any, and reads it back as it was', () => {
    for (const text of [
      '<img src="https://example.org/pixel.png">',
      '![x](https://example.org/pixel.png) and ![[private.png]]',
      '[Click](https://example.org) `$= app.vault` $x$',
      '\\<img src=x> C:\\dev \\\\',
    ]) {
      const line = focusLine(entry({ text }));
      // Every sign that starts something has an odd number of backslashes in front of it.
      for (const [, slashes] of line.matchAll(/(\\*)[<[`$]/g)) expect(slashes!.length % 2).toBe(1);
      expect(studyLine(entry({ text }))).toBe(line.slice(6));
      expect(readFocusLine(`- ${line}`)).toEqual(entry({ text }));
    }
    // A note can still point at another one.
    const linked = entry({ text: 'Graphs – see [[Notes/BFS|BFS]] and [[<b>]]' });
    expect(focusLine(linked)).toContain('see [[Notes/BFS|BFS]] and \\[\\[\\<b>]]');
    expect(readFocusLine(`- ${focusLine(linked)}`)).toEqual(linked);
  });

  it('adds no line twice that is there since it began', () => {
    const both = { study: true, focus: true };
    const note = '## Study\n- 50m #dsa Graphs\n';
    const before = countLines(note, entry());
    expect(before).toEqual({ study: 1, focus: 0 });
    const once = logFocusLines(note, entry(), both, before);
    expect(countLines(once, entry())).toEqual({ study: 2, focus: 1 });
    expect(logFocusLines(once, entry(), both, before)).toBe(once);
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
    const item = { id: 'a', day: DAY, entry: entry({ text: '`<b>`' }), hours: 0.85, from: null };
    const damaged = [null, 'x', { ...item, id: 1 }, { ...item, day: 'x' }, { ...item, hours: '1' }, { ...item, entry: null }, { ...item, entry: { at: 'x' } }];
    expect(readFocusLog({ ...log, pending: [...damaged, item] }, '2027-01-09')).toEqual({ day: '2027-01-09', lines: [], pending: [item] });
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

  it('finds it by its words after it was stamped', () => {
    expect(tick(note, task('gym'))).toBe(note.replace('\t* [ ] Gym', '\t* [x] Gym'));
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
    for (const one of open) expect(findTask(open, one.text, one)).toBe(one);
    // One of them went away, or changed places: it could be any of the others now.
    const fewer = tick(twins, open[1]!);
    expect(tick(fewer, open[1]!)).toBe('gone');
    expect(tick(fewer, open[3]!)).toBe('gone');
    expect(tick(twins.replace('- [ ] Gym\n- [ ] gym', '- [ ] gym\n- [ ] Gym'), open[1]!)).toBe('gone');
    expect(findTask(placeTasks(extractSectionDetails(fewer).unchecked, DAY), 'Gym', open[1]!)).toBeNull();
    // A link only has the words.
    expect(findTask(open, 'gym', null)).toBeNull();
    expect(findTask(open.slice(0, 1), 'GYM', null)).toBe(open[0]);
    expect(findTask([task('Graphs #dsa')], 'graphs', null)).toEqual(task('Graphs #dsa'));
    expect(findTask([task('#dsa')], '#os', null)).toBeNull();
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
