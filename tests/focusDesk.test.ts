import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteContent } from '../src/core/daily';
import { readSections } from '../src/core/sections';
import type { MeridiemSettings } from '../src/types';
import { newPage, Notice, type Plugin } from './fakes/obsidian';
import { fakeVault } from './fakes/vault';

const TODAY = '2027-01-05';
const NOTE = `Daily/${TODAY}.md`;
const MIN = 60_000;
const settings = {
  notePathPattern: 'YYYY-MM-DD',
  dailyFolder: 'Daily',
  sections: readSections({ study: true }),
};
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);
const pass = (minutes: number): Promise<unknown> => vi.advanceTimersByTimeAsync(minutes * MIN + 300);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2027, 0, 5, 10, 0) });
  vi.stubGlobal('window', {
    setInterval: (run: () => void, ms: number) => setInterval(run, ms),
    clearInterval: (id: number) => clearInterval(id),
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => undefined,
  });
  const page = newPage();
  vi.stubGlobal('createFragment', (fill: (el: unknown) => void) => {
    const el = page.body.createDiv();
    fill(el);
    return el;
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const EMPTY = noteContent(TODAY).replace('## To-Do\n', '## To-Do\n- [ ] Graphs #dsa\n- [ ] Call home\n');
type Saved = Record<string, unknown>;
type Files = Record<string, string>;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const count = (text: string | undefined, part: string): number => (text ?? '').split(part).length - 1;

async function open(
  more: Partial<MeridiemSettings> = {},
  saved: Saved = {},
  files: Files = { [NOTE]: EMPTY },
  onDisk?: (files: Files) => void,
) {
  const vault = fakeVault({ ...settings, ...more }, saved, onDisk);
  await vault.plugin.onload();
  for (const [path, text] of Object.entries(files)) await vault.add(path, text);
  vault.getReady();
  await settle();
  return { ...vault, desk: vault.plugin.focus };
}

/** Holds up everything that reads the note's tasks, until it is let go. */
function holdTasks(vault: Awaited<ReturnType<typeof open>>): () => void {
  const { notes } = vault.plugin;
  const read = notes.openTasks.bind(notes);
  let letGo = (): void => undefined;
  const gate = new Promise<void>((resolve) => (letGo = resolve));
  vi.spyOn(notes, 'openTasks').mockImplementationOnce(async (day) => {
    await gate;
    return read(day);
  });
  return letGo;
}

describe('a session in the focus room', () => {
  it('is written down once: hours, a line under Study, and a plant', async () => {
    const { desk, text } = await open();
    const { open: tasks } = await desk.tasks();
    desk.pin(tasks.find((task) => task.text.startsWith('Graphs'))!);
    desk.update({ note: 'BFS' });
    desk.press();
    await pass(50);
    expect(text(NOTE)).toContain('deepWorkHours: 0.85');
    expect(text(NOTE)).toContain('## Study\n- 50m #dsa Graphs – BFS\n');
    expect(text(NOTE)).not.toContain('## Focus');
    expect(await desk.garden()).toMatchObject([{ at: '10:00', minutes: 50, status: 'completed', subject: 'dsa' }]);
    expect(desk.state).toMatchObject({ next: 'short', last: 'completed', done: 1, note: '', subject: 'dsa' });
    expect(desk.timer.getState()).toMatchObject({ phase: 'short', status: 'idle', durationSeconds: 600 });
  });

  it('takes a pin off once its task is ticked, but not while it is worked on', async () => {
    const { desk, text } = await open();
    const [graphs] = (await desk.tasks()).open;
    desk.pin(graphs!);
    desk.press();
    await desk.completeTask(graphs!);
    expect(text(NOTE)).toContain('- [x] Graphs #dsa');
    await desk.tasks();
    expect(desk.state.task).toBe('Graphs #dsa');
    await pass(50);
    expect(text(NOTE)).toContain('- 50m #dsa Graphs\n');
    expect(desk.state).toMatchObject({ task: '', subject: '' });
  });

  it('logs what someone keeps, withers what they give up, and drops less than a minute', async () => {
    const { desk, text, notices } = await open();
    desk.press();
    await pass(20);
    desk.end('partial');
    await settle();
    expect(text(NOTE)).toContain('deepWorkHours: 0.35');
    desk.press();
    await pass(12);
    desk.end('abandoned');
    await settle();
    desk.press();
    await vi.advanceTimersByTimeAsync(30_000);
    desk.end('abandoned');
    await settle();
    expect(text(NOTE)).toContain('deepWorkHours: 0.35');
    expect((await desk.garden()).map(({ status, minutes }) => [status, minutes])).toEqual([
      ['partial', 20],
      ['abandoned', 12],
    ]);
    expect(notices.at(-1)).toMatch(/^Less than a minute in/);
    expect(desk.state).toMatchObject({ next: 'focus', done: 0, last: null });
  });

  it('logs nothing for a break, whether it runs out or is skipped', async () => {
    const { desk, text } = await open({ logFocusHistory: true });
    desk.press();
    await pass(50);
    const logged = text(NOTE);
    desk.press();
    await pass(10);
    expect(desk.timer.getState()).toMatchObject({ phase: 'focus', status: 'idle' });
    desk.startFocus(25);
    await pass(25);
    desk.press();
    await pass(3);
    const twice = text(NOTE);
    desk.skipBreak();
    await settle();
    expect(await desk.garden()).toHaveLength(2);
    expect(logged).toContain('deepWorkHours: 0.85');
    expect(twice).toContain('deepWorkHours: 1.25');
    expect(text(NOTE)).toBe(twice);
  });

  it('starts what comes next by itself only when asked to, and only when someone is there', async () => {
    const { desk } = await open({ autoStartPhases: true });
    desk.press();
    await pass(50);
    expect(desk.timer.getState()).toMatchObject({ phase: 'short', status: 'running' });
    await pass(10);
    expect(desk.timer.getState()).toMatchObject({ phase: 'focus', status: 'running' });
    vi.setSystemTime(Date.now() + 55 * MIN); // The laptop was asleep.
    await vi.advanceTimersByTimeAsync(300);
    expect(desk.timer.getState()).toMatchObject({ phase: 'short', status: 'idle' });
  });

  it('goes on after a restart, with everything it was for', async () => {
    const first = await open();
    first.desk.update({ task: 'Graphs #dsa', subject: 'dsa' });
    first.desk.press();
    await pass(10);
    first.plugin.onunload();
    vi.setSystemTime(Date.now() + 15 * MIN);
    const second = await open({}, JSON.parse(JSON.stringify(first.saved)) as Record<string, unknown>);
    expect(Math.round(second.desk.timer.getState().elapsedSeconds / 60)).toBe(25);
    await pass(25);
    expect(second.text(NOTE)).toContain('- 50m #dsa Graphs\n');
  });

  it('belongs to the day it ended on, and keeps the break past midnight', async () => {
    const { desk, text } = await open({ logFocusHistory: true });
    vi.setSystemTime(new Date(2027, 0, 5, 23, 40));
    desk.update({ task: 'Graphs #dsa', subject: 'dsa' });
    desk.startFocus();
    await pass(50);
    const next = text('Daily/2027-01-06.md');
    expect(next).toContain('deepWorkHours: 0.85');
    expect(next).toContain('## Study\n- 50m #dsa Graphs\n');
    expect(next).toContain('## Focus\n- 23:40 50m #dsa Graphs\n');
    expect(text(NOTE)).not.toContain('## Focus');
    expect(desk.state).toMatchObject({ day: '2027-01-06', next: 'short', done: 1, task: '', subject: '' });
  });

  it('starts the cycle over on a new day', async () => {
    const { desk } = await open();
    desk.press();
    await pass(50);
    vi.setSystemTime(new Date(2027, 0, 6, 9, 0));
    expect(desk.state).toMatchObject({ day: '2027-01-06', done: 0, next: 'focus', last: null });
    expect(await desk.garden()).toEqual([]);
  });

  it.each([false, true])('keeps all of a session that can’t be written until it can (history: %s)', async (history) => {
    const { desk, broken, notices, text } = await open({ logFocusHistory: history });
    desk.update({ subject: 'dsa' });
    desk.press();
    broken.add('notes');
    await pass(50);
    expect(notices.at(-1)).toMatch(/^Meridiem couldn't write all of a session down: 10:00 50m #dsa\. It isn’t lost/);
    expect(await desk.garden()).toHaveLength(1);
    Notice.button!.fire('click');
    await settle();
    expect(await desk.garden()).toHaveLength(1);
    expect(text(NOTE)).toBe(EMPTY);
    broken.clear();
    Notice.button!.fire('click');
    Notice.button!.fire('click');
    await settle();
    expect(await desk.garden()).toHaveLength(1);
    expect(text(NOTE)).toContain('deepWorkHours: 0.85');
    expect(count(text(NOTE), '- 50m #dsa\n')).toBe(1);
    expect(count(text(NOTE), '- 10:00 50m #dsa\n')).toBe(history ? 1 : 0);
  });

  it('never writes over deep work that isn’t a number', async () => {
    const files = { [NOTE]: EMPTY.replace('deepWorkHours:', 'deepWorkHours: 2h 30m') };
    const vault = await open({}, {}, files);
    const { desk, link, notices, text } = vault;
    link({ do: 'log-focus', minutes: '45', subject: 'os' });
    await settle();
    expect(text(NOTE)).toContain('deepWorkHours: 2h 30m\n');
    expect(notices.at(-1)).toMatch(/^Deep work isn’t a number in the note today, so 0\.75 h of focus wasn’t added/);
    expect(count(text(NOTE), '- 45m #os\n')).toBe(1);
    expect(await desk.garden()).toHaveLength(1);
    // Once it is one, trying again adds the hours and nothing else.
    await vault.plugin.app.vault.process(vault.plugin.app.vault.getFileByPath(NOTE)!, (now) =>
      now.replace('2h 30m', '2.5'),
    );
    Notice.button!.fire('click');
    await settle();
    expect(text(NOTE)).toContain('deepWorkHours: 3.25');
    expect(count(text(NOTE), '- 45m #os\n')).toBe(1);
  });

  it('writes down the subject and note that are still being typed when it ends', async () => {
    const { desk, text } = await open();
    desk.press();
    desk.update({ subject: ' #DSA ', note: 'BF' });
    await pass(50);
    expect(text(NOTE)).toContain('- 50m #dsa BF\n');
    expect(desk.state).toMatchObject({ subject: 'dsa', note: '' });
  });

  it('keeps its time when the clock is set back', async () => {
    const { desk, text } = await open();
    desk.press();
    await pass(20);
    vi.setSystemTime(Date.now() - 45 * MIN);
    await vi.advanceTimersByTimeAsync(300);
    expect(Math.round(desk.timer.getState().elapsedSeconds / 60)).toBe(20);
    await pass(30);
    expect(text(NOTE)).toContain('deepWorkHours: 0.85');
    expect(await desk.garden()).toMatchObject([{ minutes: 50, status: 'completed' }]);
  });
});

describe('a session that is cut off', () => {
  /** What was on the disk after each step, from a session's start until everything is written. */
  async function record(more: Partial<MeridiemSettings>, end: (desk: Awaited<ReturnType<typeof open>>) => Promise<unknown>) {
    const saved: Saved = {};
    const steps: { files: Files; saved: Saved }[] = [];
    let isOn = false;
    const vault = await open(more, saved, undefined, (files) => {
      if (isOn) steps.push(copy({ files, saved }));
    });
    vault.desk.update({ task: 'Graphs #dsa', subject: 'dsa' });
    vault.desk.press();
    await vi.advanceTimersByTimeAsync(49 * MIN);
    isOn = true;
    await end(vault);
    return { steps, text: vault.text(NOTE), garden: await vault.desk.garden() };
  }

  it.each([
    ['ran out', false, () => pass(1)],
    ['ran out', true, () => pass(1)],
    ['was kept', true, async ({ desk }: { desk: { end: (status: 'partial') => void } }) => (desk.end('partial'), settle())],
  ] as const)('after it %s is written down once, wherever that was (history: %s)', async (_how, history, end) => {
    const { steps, text, garden } = await record({ logFocusHistory: history }, end);
    expect(steps.length).toBeGreaterThan(5);
    expect(garden).toHaveLength(1);
    for (const step of steps) {
      const again = await open({ logFocusHistory: history }, step.saved, step.files);
      await settle();
      if (again.desk.isFocusing) continue; // Nothing had happened yet.
      expect(again.text(NOTE)).toBe(text);
      expect(await again.desk.garden()).toEqual(garden);
      expect(again.plugin.device.get('focus-log')).toMatchObject({ pending: [] });
    }
  });

  it('is finished before Obsidian closes', async () => {
    const { desk, quit, text } = await open({ logFocusHistory: true });
    desk.update({ subject: 'dsa' });
    desk.press();
    await vi.advanceTimersByTimeAsync(20 * MIN);
    desk.end('partial');
    expect(text(NOTE)).toBe(EMPTY);
    await quit();
    expect(text(NOTE)).toContain('deepWorkHours: 0.35');
    expect(text(NOTE)).toContain('- 20m #dsa\n');
    expect(text(NOTE)).toContain('- 10:00 20/50m #dsa\n');
  });

  it('waits for the next start when the plugin is turned off in between', async () => {
    const first = await open({ logFocusHistory: true });
    first.desk.press();
    await vi.advanceTimersByTimeAsync(20 * MIN);
    first.desk.end('partial');
    first.plugin.onunload();
    await settle();
    expect(first.text(NOTE)).toBe(EMPTY);
    const second = await open({ logFocusHistory: true }, copy(first.saved));
    expect(second.text(NOTE)).toContain('deepWorkHours: 0.35');
    expect(second.text(NOTE)).toContain('- 10:00 20/50m\n');
  });

  it('asks to look when deep work was changed in between', async () => {
    const entry = { at: '10:00', minutes: 50, planned: 50, status: 'completed', subject: '', text: '' };
    const log = { day: TODAY, lines: [], pending: [{ id: 'a', day: TODAY, entry, hours: 0.85, from: null }] };
    const first = await open();
    first.plugin.device.set('focus-log', log);
    const files = { [NOTE]: EMPTY.replace('deepWorkHours:', 'deepWorkHours: 4') };
    const { text, notices } = await open({}, copy(first.saved), files);
    expect(text(NOTE)).toContain('deepWorkHours: 4\n');
    expect(notices.join()).toMatch(/Deep work changed while a session of 0\.85 h was being logged/);
  });

  it('leaves a break that ended meanwhile behind, however short that was', async () => {
    const first = await open({ autoStartPhases: true });
    first.desk.press();
    await pass(50);
    expect(first.desk.timer.getState()).toMatchObject({ phase: 'short', status: 'running' });
    first.plugin.onunload();
    vi.setSystemTime(Date.now() + 10 * MIN + 5000); // Five seconds after it ended.
    const { desk } = await open({ autoStartPhases: true }, copy(first.saved));
    expect(desk.timer.getState()).toMatchObject({ phase: 'focus', status: 'idle' });
  });
});

describe('today’s tasks', () => {
  const TWINS = EMPTY.replace('- [ ] **01**', '- [ ] **01** Gym').replace('- [ ] Call home\n', '- [ ] Gym\n- [ ] Gym\n');

  it('are ticked off where they were pressed, once', async () => {
    const { desk, text, notices } = await open({}, {}, { [NOTE]: TWINS });
    const { open: tasks } = await desk.tasks();
    const gyms = tasks.filter((task) => task.text === 'Gym');
    expect(gyms.map(({ section, nth }) => [section, nth])).toEqual([['big3', 0], ['todo', 0], ['todo', 1]]);
    const last = gyms[2]!;
    await Promise.all([desk.completeTask(last), desk.completeTask(last)]); // A double click.
    expect(text(NOTE)).toBe(TWINS.replace('- [ ] Gym\n- [ ] Gym\n', '- [ ] Gym\n- [x] Gym\n'));
    expect(notices).toEqual([]);
    await desk.completeTask(gyms[1]!); // From a list that is out of date.
    expect(text(NOTE)).toBe(TWINS.replace('- [ ] Gym\n- [ ] Gym\n', '- [ ] Gym\n- [x] Gym\n'));
    expect(notices.at(-1)).toMatch(/^That task has changed/);
  });

  it('are pinned as the one that was picked', async () => {
    const { desk } = await open({}, {}, { [NOTE]: TWINS });
    const { open: tasks } = await desk.tasks();
    const picked = tasks.filter((task) => task.text === 'Gym')[1]!;
    desk.pin(picked);
    expect((await desk.tasks()).pinned).toEqual(picked);
    await desk.completeTask(tasks.filter((task) => task.text === 'Gym')[2]!);
    expect((await desk.tasks()).pinned).toBeNull(); // Which of the two is left can't be told.
    expect(desk.state.task).toBe('');
  });

  it('of yesterday are left alone after midnight', async () => {
    const tomorrow = 'Daily/2027-01-06.md';
    const { desk, text, notices } = await open({}, {}, { [NOTE]: EMPTY, [tomorrow]: EMPTY });
    const [graphs] = (await desk.tasks()).open;
    vi.setSystemTime(new Date(2027, 0, 6, 0, 1));
    await desk.completeTask(graphs!);
    desk.pin(graphs!);
    expect([text(NOTE), text(tomorrow)]).toEqual([EMPTY, EMPTY]);
    expect(desk.state.task).toBe('');
    expect(notices).toEqual(Array(2).fill('It’s a new day, so that task is in yesterday’s note now.'));
  });

  it('keep what the Tasks plugin makes of them', async () => {
    const { desk, plugin, text, notices } = await open();
    let made: unknown = '- [d] Graphs #dsa ✅ 2027-01-05';
    const apiV1 = { executeToggleTaskDoneCommand: () => made };
    Object.assign(plugin.app, { plugins: { plugins: { 'obsidian-tasks-plugin': { apiV1 } } } });
    const [graphs, call] = (await desk.tasks()).open;
    await desk.completeTask(graphs!);
    expect(text(NOTE)).toContain('- [d] Graphs #dsa ✅ 2027-01-05\n');
    made = '- [/] Call home';
    await desk.completeTask(call!);
    expect(text(NOTE)).toContain('- [ ] Call home\n');
    expect(notices.at(-1)).toMatch(/^The Tasks plugin has another status/);
    made = undefined;
    await desk.completeTask(call!);
    expect(text(NOTE)).toContain('- [x] Call home\n');
  });
});

describe('the garden in the note', () => {
  it('takes today’s sessions with it when it is turned on, each once', async () => {
    const { desk, text } = await open();
    desk.press();
    await pass(50);
    await Promise.all([desk.keepInNote(true), desk.keepInNote(true)]);
    expect(text(NOTE)).toContain('## Focus\n- 10:00 50m\n\n');
    expect(await desk.garden()).toHaveLength(1);
    desk.startFocus(25);
    await pass(25);
    expect(await desk.garden()).toHaveLength(2);
    await desk.keepInNote(false);
    expect(await desk.garden()).toHaveLength(2);
  });

  it('stays on the device until the note has it', async () => {
    const { desk, broken, notices, text, saved } = await open();
    desk.press();
    await pass(50);
    broken.add('notes');
    await desk.keepInNote(true);
    expect(notices.at(-1)).toMatch(/It isn’t lost/);
    expect(await desk.garden()).toHaveLength(1);
    // Not even a restart loses it.
    const again = await open({ logFocusHistory: true }, copy(saved), { [NOTE]: text(NOTE)! });
    expect(again.text(NOTE)).toContain('## Focus\n- 10:00 50m\n');
    expect(again.text(NOTE)).toContain('deepWorkHours: 0.85');
    expect(await again.desk.garden()).toHaveLength(1);
  });

  it.each([0, 1, 2, 3, 5, 8, 13])('gets a session that ends while it is turned on (%i steps in)', async (steps) => {
    const { desk, text } = await open();
    desk.press();
    await pass(50);
    desk.startFocus(25);
    await vi.advanceTimersByTimeAsync(20 * MIN);
    desk.end('partial');
    for (let step = 0; step < steps; step += 1) await Promise.resolve();
    await desk.keepInNote(true);
    await settle();
    expect(count(text(NOTE), '- 10:00 50m\n')).toBe(1);
    expect(count(text(NOTE), '- 10:50 20/25m\n')).toBe(1);
    expect(await desk.garden()).toHaveLength(2);
    expect(text(NOTE)).toContain('deepWorkHours: 1.2');
  });

  it('is not turned off again by another setting that is saved at the same time', async () => {
    const { desk, plugin } = await open({ logFocusHistory: true, focusChime: true });
    const base = plugin as unknown as Plugin;
    const waits = [30, 5, 1];
    base.delay = () => new Promise((resolve) => setTimeout(resolve, waits.shift() ?? 0));
    const all = [
      desk.keepInNote(false),
      plugin.saveSettings({ focusChime: false }),
      plugin.saveSettings({ autoStartPhases: true }),
    ];
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all(all);
    expect(base.data).toMatchObject({ logFocusHistory: false, focusChime: false, autoStartPhases: true });
    expect(plugin.settings).toMatchObject({ logFocusHistory: false, focusChime: false, autoStartPhases: true });
  });

  it('goes on saving settings after one that failed', async () => {
    const { plugin } = await open({ focusChime: true });
    const base = plugin as unknown as Plugin;
    base.delay = () => Promise.reject(new Error('Not enough space.'));
    const lost = plugin.saveSettings({ focusChime: false });
    await expect(lost).rejects.toThrow('Not enough space.');
    base.delay = () => Promise.resolve();
    await plugin.saveSettings({ autoStartPhases: true });
    expect(base.data).toMatchObject({ focusChime: true, autoStartPhases: true });
  });
});

describe('focus links', () => {
  it('start on a task that is in the note, by its words', async () => {
    const { desk, link } = await open();
    link({ do: 'start-focus', minutes: '30', task: 'graphs' });
    await settle();
    expect(desk.state).toMatchObject({ task: 'Graphs #dsa', subject: 'dsa' });
    expect(desk.timer.getState()).toMatchObject({ phase: 'focus', durationSeconds: 1800 });
  });

  it('give way to a session that starts while their task is looked for', async () => {
    const vault = await open();
    const { desk, link, notices } = vault;
    const letGo = holdTasks(vault);
    link({ do: 'start-focus', minutes: '30', task: 'graphs' });
    await settle();
    desk.update({ task: 'Call home', subject: 'home' });
    desk.startFocus(25);
    letGo();
    await settle();
    expect(desk.state).toMatchObject({ task: 'Call home', subject: 'home' });
    expect(desk.timer.getState().durationSeconds).toBe(1500);
    expect(notices.at(-1)).toMatch(/already running/);
  });

  it('give way to a break, too, and to the plugin being turned off', async () => {
    const vault = await open();
    const { desk, link, notices, plugin } = vault;
    desk.press();
    await pass(50);
    let letGo = holdTasks(vault);
    link({ do: 'start-focus', task: 'graphs' });
    await settle();
    desk.press(); // The break.
    letGo();
    await settle();
    expect(desk.timer.getState()).toMatchObject({ phase: 'short', status: 'running' });
    expect(notices.at(-1)).toMatch(/^The timer changed/);
    letGo = holdTasks(vault);
    link({ do: 'start-focus', task: 'graphs' });
    await settle();
    const before = copy(vault.saved);
    const said = notices.length;
    plugin.onunload();
    letGo();
    await settle();
    expect(desk.isFocusing).toBe(false);
    expect(vault.saved).toEqual(before);
    expect(notices).toHaveLength(said);
  });

  it('can’t put anything but text in the note', async () => {
    const { link, text } = await open({ logFocusHistory: true });
    const image = '<img src="https://example.org/pixel.png">';
    link({ do: 'log-focus', minutes: '45', subject: 'os', task: `${image} ![x](https://example.org/y.png) ![[z.png]]\n# Head` });
    await settle();
    const lines = text(NOTE)!.split('\n').filter((line) => line.includes('45m'));
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toContain('\\<img');
      expect(line).not.toMatch(/(^|[^\\])[<[`]|\]\(/);
    }
    expect(text(NOTE)).not.toMatch(/^# Head/m);
  });

  it('take the place of a break, and leave a running session as it is', async () => {
    const { desk, link, notices } = await open();
    desk.press();
    await pass(50);
    desk.press();
    expect(desk.timer.getState().phase).toBe('short');
    link({ do: 'start-focus' });
    await settle();
    expect(desk.isFocusing).toBe(true);
    link({ do: 'start-focus', subject: 'os' });
    await settle();
    expect(desk.state.subject).toBe('');
    expect(notices.at(-1)).toMatch(/already running/);
  });

  it('log time from elsewhere, or a session that was given up', async () => {
    const { desk, link, text, notices } = await open();
    link({ do: 'log-focus', minutes: '45', subject: 'os', task: 'Paging' });
    await settle();
    expect(text(NOTE)).toContain('deepWorkHours: 0.75');
    expect(text(NOTE)).toContain('- 45m #os Paging\n');
    link({ do: 'log-focus', minutes: '12', subject: 'os', status: 'abandoned' });
    await settle();
    expect(text(NOTE)).toContain('deepWorkHours: 0.75');
    expect((await desk.garden()).map(({ at, status }) => [at, status])).toEqual([
      ['09:15', 'completed'],
      ['09:48', 'abandoned'],
    ]);
    expect(notices.at(-1)).toMatch(/abandoned after 12 min/);
  });
});
