import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteContent } from '../src/core/daily';
import type { PendingSession } from '../src/core/focus';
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

  it('skips a break that is due and hasn’t started', async () => {
    const { desk, notices } = await open({ longBreakEvery: 1 });
    desk.press();
    await pass(50);
    expect(desk.timer.getState()).toMatchObject({ phase: 'long', status: 'idle' });
    const said = notices.length;
    desk.skipBreak();
    expect(desk.state).toMatchObject({ next: 'focus', done: 0 });
    expect(desk.timer.getState()).toMatchObject({ phase: 'focus', status: 'idle' });
    expect(notices).toHaveLength(said);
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

  it.each([[23.65, '0.35 h of 0.85', 24], [24, '0 h of 0.85', 24], [30, '0 h of 0.85', 30], [22, '0.85', 22.85]])(
    'says how much of it was added to a day of %s h',
    async (before, added, total) => {
      const files = { [NOTE]: EMPTY.replace('deepWorkHours:', `deepWorkHours: ${before}`) };
      const { desk, notices, text } = await open({}, {}, files);
      desk.press();
      await pass(50);
      expect(text(NOTE)).toContain(`deepWorkHours: ${total}\n`);
      const limit = total >= 24 ? ', and a day has no more than 24 h' : '';
      expect(notices.at(-1)).toBe(`Focus complete: +${added} h logged (${total} h today${limit}).`);
    },
  );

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
  type Vault = Awaited<ReturnType<typeof open>>;
  type Step = { files: Files; saved: Saved };
  /** What was on the disk after each step, from a session's end until everything is written. */
  async function record(more: Partial<MeridiemSettings>, minutes: number, end: (vault: Vault) => Promise<unknown>) {
    const saved: Saved = {};
    const steps: Step[] = [];
    let isOn = false;
    const vault = await open(more, saved, undefined, (files) => {
      if (isOn) steps.push(copy({ files, saved }));
    });
    vault.desk.update({ task: 'Graphs #dsa', subject: 'dsa' });
    vault.desk.press();
    await vi.advanceTimersByTimeAsync(minutes * MIN);
    isOn = true;
    await end(vault);
    return { steps, text: vault.text(NOTE)!, garden: await vault.desk.garden(), cycle: vault.desk.state };
  }
  const runOut = (): Promise<unknown> => pass(1);
  const log = ({ desk }: Vault): Promise<unknown> => (desk.end('partial'), settle());
  const abandon = ({ desk }: Vault): Promise<unknown> => (desk.end('abandoned'), settle());
  const waiting = ({ saved }: Step) => (saved['meridiem-focus-log'] as { pending: PendingSession[] }).pending;

  it.each([
    ['ran out', false, 49, runOut, 0.85],
    ['ran out', true, 49, runOut, 0.85],
    ['was kept', false, 20, log, 0.35],
    ['was kept', true, 20, log, 0.35],
    ['was given up', false, 20, abandon, 0],
    ['was given up', true, 20, abandon, 0],
  ] as const)('after it %s is written down once, wherever that was (history: %s)', async (_how, history, minutes, end, hours) => {
    const { steps, text, garden, cycle } = await record({ logFocusHistory: history }, minutes, end);
    expect(garden).toHaveLength(1);
    expect(text).not.toMatch(/Receipt|%%focus/); // Nobody sees how it was done.
    // Between knowing that it is over and clearing the countdown, among others.
    const first = steps[0]!;
    expect(waiting(first)).toHaveLength(1);
    expect(first.saved['meridiem-focus-session']).toMatchObject({ running: true });
    for (const step of steps) {
      const again = await open({ logFocusHistory: history }, step.saved, step.files);
      expect(again.desk.isFocusing).toBe(false);
      if (step.saved['meridiem-focus-session']) expect(again.desk.state).toEqual(cycle);
      // Nothing goes on that could be logged a second time.
      await (step === first ? pass(60) : settle());
      expect(again.text(NOTE)).toBe(text);
      expect(again.text(NOTE)).toMatch(hours ? `deepWorkHours: ${hours}\n` : 'deepWorkHours:\n');
      expect(await again.desk.garden()).toEqual(garden);
      expect(again.plugin.device.get('focus-log')).toMatchObject({ pending: [] });
      expect(again.plugin.device.get('focus-session')).toBeNull();
      expect(again.notices.join()).not.toContain('Obsidian closed');
    }
  });

  it('starts a new cycle when that is found out on another day', async () => {
    const { steps } = await record({}, 20, log);
    vi.setSystemTime(new Date(2027, 0, 6, 9, 0));
    const { desk, text } = await open({}, steps[0]!.saved, steps[0]!.files);
    expect(desk.state).toMatchObject({ day: '2027-01-06', last: null, done: 0 });
    expect(text(NOTE)).toContain('deepWorkHours: 0.35');
  });

  it('is not started again when its countdown could not be cleared', async () => {
    const first = await open();
    const { device } = first.plugin;
    const set = device.set.bind(device);
    vi.spyOn(device, 'set').mockImplementation((key, value) => {
      if (key === 'focus-session' && value === null) throw new Error('Busy.');
      return set(key, value);
    });
    first.desk.press();
    await pass(20);
    first.desk.end('partial');
    await settle();
    expect(first.text(NOTE)).toContain('deepWorkHours: 0.35');
    const again = await open({}, copy(first.saved), { [NOTE]: first.text(NOTE)! });
    await pass(60);
    expect(again.text(NOTE)).toContain('deepWorkHours: 0.35');
    expect(await again.desk.garden()).toHaveLength(1);
    expect(again.plugin.device.get('focus-log')).toMatchObject({ pending: [] });
  });

  describe('while the note changes elsewhere', () => {
    const history = { logFocusHistory: true };
    /** Every moment at which nobody knows if the hours, or the lines, were written. */
    const unsure = async (what: 'from' | 'seen'): Promise<Step[]> => {
      const { steps } = await record(history, 49, runOut);
      const found = steps.filter((step) => waiting(step).some((item) => item[what] !== undefined));
      expect(found.length).toBeGreaterThanOrEqual(2); // Before the write, and after it.
      return found;
    };
    const withoutHours = (text: string): string => text.replace(/^meridiemReceipt:.*\n/m, '');
    const held = (files: Files, hours: number): Files => ({
      [NOTE]: withoutHours(files[NOTE]!).replace(/^deepWorkHours:.*$/m, `deepWorkHours: ${hours}`),
    });

    it.each([['No, add it', 0, 1.7], ['Yes, it’s there', 1, 0.85]])('asks about hours it can’t be sure of: %s', async (name, index, total) => {
      for (const { saved, files } of await unsure('from')) {
        // Someone wrote down exactly what the session comes to, which says nothing about it.
        const { desk, text, notices, plugin } = await open(history, saved, held(files, 0.85));
        expect(text(NOTE)).toContain('deepWorkHours: 0.85\n');
        expect(notices.at(-1)).toMatch(/^Obsidian closed while 0\.85 h of focus was being added .* Is it part of the 0\.85 h there\?$/);
        expect(plugin.device.get('focus-log')).toMatchObject({ pending: [{ hours: 0.85 }] });
        expect(await desk.garden()).toHaveLength(1);
        const button = Notice.buttons[index]!;
        expect(button.text).toBe(name);
        button.fire('click');
        button.fire('click');
        await settle();
        expect(text(NOTE)).toContain(`deepWorkHours: ${total}\n`);
        expect(text(NOTE)).not.toMatch(/Receipt|%%focus/);
        expect(count(text(NOTE), '- 50m #dsa Graphs\n')).toBe(1);
        expect(plugin.device.get('focus-log')).toMatchObject({ pending: [] });
      }
    });

    it('asks again in the room and after a restart, for as long as nobody has answered', async () => {
      const [{ saved, files }] = (await unsure('from')) as [Step];
      const first = await open(history, saved, held(files, 4));
      const asked = (): number => first.notices.filter((text) => text.startsWith('Obsidian closed')).length;
      first.desk.startFocus(25);
      await pass(25);
      expect(asked()).toBe(1);
      first.desk.remind();
      await settle();
      expect(asked()).toBe(2);
      expect(first.text(NOTE)).toContain('deepWorkHours: 4.4\n'); // Only of the session since.
      const again = await open(history, copy(first.saved), { [NOTE]: first.text(NOTE)! });
      expect(again.notices.join()).toContain('Is it part of the 4.4 h there?');
      Notice.buttons[0]!.fire('click');
      await settle();
      expect(again.text(NOTE)).toContain('deepWorkHours: 5.25\n');
    });

    it('knows its lines again after someone has changed their words', async () => {
      const { steps } = await record(history, 49, runOut);
      const written = steps.filter(({ files }) => files[NOTE]!.includes('%%focus:'));
      expect(written.length).toBeGreaterThanOrEqual(2);
      for (const { saved, files } of written) {
        const revised = files[NOTE]!.replaceAll('#dsa Graphs', '#dsa Graphs revised');
        const { desk, text, notices } = await open(history, saved, { [NOTE]: revised });
        expect(text(NOTE)!.match(/^- .*50m.*$/gm)).toEqual(['- 50m #dsa Graphs revised', '- 10:00 50m #dsa Graphs revised']);
        expect(notices.join()).not.toContain('Obsidian closed');
        expect(await desk.garden()).toHaveLength(1);
      }
    });

    it.each([['No, add it', 0, 2], ['Yes, it’s there', 1, 1]])('asks about lines that lost their receipt: %s', async (_name, index, rows) => {
      const steps = (await unsure('seen')).filter(({ files }) => files[NOTE]!.includes('%%focus:'));
      expect(steps.length).toBeGreaterThan(0);
      for (const { saved, files } of steps) {
        const revised = files[NOTE]!.replaceAll(/Graphs %%focus:[\w-]+%%/g, 'Graphs revised');
        const { desk, text, notices, plugin } = await open(history, saved, { [NOTE]: revised });
        expect(count(text(NOTE), '- 50m #dsa')).toBe(1);
        expect(notices.at(-1)).toMatch(/^Obsidian closed while a session was being added .* Is it there\? 10:00 50m #dsa Graphs$/);
        expect(await desk.garden()).toHaveLength(1);
        Notice.buttons[index]!.fire('click');
        await settle();
        expect(count(text(NOTE), '- 50m #dsa')).toBe(rows);
        expect(text(NOTE)).toContain('deepWorkHours: 0.85\n');
        expect(plugin.device.get('focus-log')).toMatchObject({ pending: [] });
      }
    });

    it.each([
      ['Focus', 'Study', 'Add it', 0],
      ['Focus', 'Study', 'Leave it', 1],
      ['Study', 'Focus', 'Add it', 0],
      ['Study', 'Focus', 'Leave it', 1],
    ] as const)('asks about the line under %s when only the one under %s has its receipt: %s', async (lost, kept, name, index) => {
      const steps = (await unsure('seen')).filter(({ files }) => files[NOTE]!.includes('%%focus:'));
      expect(steps.length).toBeGreaterThan(0);
      const row = { Study: /^- 50m #dsa Graphs %%.*\n/m, Focus: /^- 10:00 50m #dsa Graphs %%.*\n/m };
      const line = { Study: '- 50m #dsa Graphs\n', Focus: '- 10:00 50m #dsa Graphs\n' };
      for (const { saved, files } of steps) {
        // One was deleted under Study. The one under Focus says something else now.
        const edited = files[NOTE]!.replace(row[lost], lost === 'Focus' ? '- 10:00 50m #dsa Graphs revised\n' : '');
        const { desk, text, notices, plugin } = await open(history, saved, { [NOTE]: edited });
        expect(notices).toHaveLength(1);
        expect(notices[0]).toContain(`Its line under ${kept} is there. Add the one under ${lost} again? 10:00 50m`);
        expect(text(NOTE)).toBe(withoutHours(edited)); // Those are done, and nothing else is changed.
        expect(plugin.device.get('focus-log')).toMatchObject({ pending: [{ to: { study: true, focus: true } }] });
        expect(await desk.garden()).toHaveLength(1);
        expect(Notice.buttons[index]!.text).toBe(name);
        Notice.buttons[index]!.fire('click');
        await settle();
        expect(count(text(NOTE), line[lost])).toBe(index === 0 ? 1 : 0);
        expect(count(text(NOTE), line[kept])).toBe(1);
        expect(text(NOTE)).not.toMatch(/Receipt|%%focus/);
        expect(await desk.garden()).toHaveLength(lost === 'Focus' && index === 0 ? 2 : 1);
        expect(plugin.device.get('focus-log')).toMatchObject({ lines: [], pending: [] });
      }
    });

    it.each(['\n', '\r\n'])('asks when its receipt is behind something else, and leaves that there: %j', async (end) => {
      const steps = (await unsure('seen')).filter(({ files }) => files[NOTE]!.includes('%%focus:'));
      for (const { saved, files } of steps) {
        const edited = files[NOTE]!.replace(/^- 50m #dsa Graphs (?=%%)/m, '- Reminder ')
          .replace(/^- 10:00 50m #dsa Graphs (?=%%)/m, '- Reminder ')
          .replace(/(?<=\n---\n[^]*)\n/g, end);
        const { text, notices, plugin } = await open(history, saved, { [NOTE]: edited });
        expect(notices.at(-1)).toMatch(/^Obsidian closed while .* Is it there\? 10:00 50m/);
        expect(text(NOTE)).toBe(withoutHours(edited));
        expect(plugin.device.get('focus-log')).toMatchObject({ pending: [{ to: { study: true, focus: true } }] });
        Notice.buttons[0]!.fire('click');
        await settle();
        expect(text(NOTE)!.match(/^- Reminder %%focus:[\w-]+%%\r?$/gm)).toHaveLength(2);
        expect(text(NOTE)!.match(/^- (10:00 )?50m #dsa Graphs\r?$/gm)).toHaveLength(2);
        expect(plugin.device.get('focus-log')).toMatchObject({ pending: [] });
      }
    });

    it.each(['study', 'focus'] as const)('adds the other line only while the one under %s is still there', async (kept) => {
      const steps = (await unsure('seen')).filter(({ files }) => files[NOTE]!.includes('%%focus:'));
      const row = { study: /^- 50m #dsa Graphs %%.*\n/m, focus: /^- 10:00 50m #dsa Graphs %%.*\n/m };
      const words = { study: '- 50m #dsa Graphs revised\n', focus: '- 10:00 50m #dsa Graphs revised\n' };
      for (const { saved, files } of steps) {
        const half = files[NOTE]!.replace(row[kept === 'study' ? 'focus' : 'study'], '');
        const vault = await open(history, saved, { [NOTE]: half });
        const { plugin, notices, text, desk } = vault;
        expect(notices.at(-1)).toContain('Add the one under');
        // It is changed while the question is on screen.
        await plugin.app.vault.process(plugin.app.vault.getFileByPath(NOTE)!, (now) => now.replace(row[kept], words[kept]));
        const before = text(NOTE);
        const [add, leave] = Notice.buttons;
        add!.fire('click');
        leave!.fire('click'); // Too late.
        await settle();
        expect(text(NOTE)).toBe(before);
        expect(notices.at(-1)).toMatch(/Is it there\? 10:00 50m #dsa Graphs$/);
        expect(notices).toHaveLength(2);
        expect(await desk.garden()).toHaveLength(1);
        // It is asked again after a restart, too, and then there is an answer.
        const again = await open(history, copy(vault.saved), { [NOTE]: before! });
        expect(again.notices).toEqual([notices.at(-1)]);
        expect(again.text(NOTE)).toBe(before);
        Notice.buttons[1]!.fire('click');
        await settle();
        expect(again.text(NOTE)).toBe(before);
        expect(again.plugin.device.get('focus-log')).toMatchObject({ pending: [] });
      }
    });

    it.each(['study', 'focus'] as const)('asks again when the one under %s lost its receipt after the other was begun', async (kept) => {
      const steps = (await unsure('seen')).filter(({ files }) => files[NOTE]!.includes('%%focus:'));
      const row = { study: /^- 50m #dsa Graphs %%.*\n/m, focus: /^- 10:00 50m #dsa Graphs %%.*\n/m };
      for (const { saved, files } of steps) {
        const half = files[NOTE]!.replace(row[kept === 'study' ? 'focus' : 'study'], '');
        const after: Step[] = [];
        await open(history, saved, { [NOTE]: half }, (now) => after.push(copy({ files: now, saved })));
        after.length = 0;
        Notice.buttons[0]!.fire('click');
        await settle();
        // It was noted that the other one is on its way, and then Obsidian closed.
        const begun = after.find((step) => waiting(step)[0]?.seen !== undefined)!;
        expect(begun.files[NOTE]).toBe(withoutHours(half));
        const edited = begun.files[NOTE]!.replace(/ %%focus:[\w-]+%%/, '');
        const { text, notices, plugin } = await open(history, begun.saved, { [NOTE]: edited });
        expect(text(NOTE)).toBe(edited);
        expect(notices).toEqual([expect.stringMatching(/Is it there\? 10:00 50m #dsa Graphs$/)]);
        Notice.buttons[1]!.fire('click');
        await settle();
        expect(text(NOTE)).toBe(edited);
        expect(plugin.device.get('focus-log')).toMatchObject({ pending: [] });
      }
    });

    it('asks about a session that an earlier build began to write', async () => {
      const [{ saved, files }] = (await unsure('seen')) as [Step];
      const log = copy(saved['meridiem-focus-log']) as { pending: Saved[] };
      log.pending[0]!.seen = { study: 0, focus: 0 };
      delete log.pending[0]!.to;
      const old = files[NOTE]!.replaceAll(/ %%focus:[\w-]+%%/g, '');
      const { text, notices, plugin } = await open(history, { ...saved, 'meridiem-focus-log': log }, { [NOTE]: old });
      expect(text(NOTE)).toBe(withoutHours(old));
      expect(notices.at(-1)).toMatch(/Is it there\?/);
      Notice.buttons[0]!.fire('click');
      await settle();
      expect(count(text(NOTE), '- 50m #dsa Graphs\n')).toBeGreaterThan(0);
      expect(plugin.device.get('focus-log')).toMatchObject({ pending: [] });
    });

    it('writes its lines without asking when the note is as it was', async () => {
      const [step] = (await unsure('seen')).filter(({ files }) => !files[NOTE]!.includes('%%focus:'));
      const { text, notices } = await open(history, step!.saved, step!.files);
      expect(count(text(NOTE), '- 50m #dsa Graphs\n')).toBe(1);
      expect(notices).toEqual([]);
    });

    it('keeps a plant whose line was written while the note only took study', async () => {
      const { steps } = await record({}, 49, runOut);
      const step = steps.find(({ files }) => files[NOTE]!.includes('%%focus:'))!;
      const { desk, text } = await open(history, step.saved, step.files); // Turned on elsewhere since.
      expect(await desk.garden()).toHaveLength(1);
      await desk.keepInNote(true);
      expect(count(text(NOTE), '- 10:00 50m #dsa Graphs\n')).toBe(1);
    });
  });

  it.each(['focusReceipt: ["personal","work"]', 'focusReceipt: "Client: Q1/2027"', 'meridiemReceipt: "mine"'])(
    'leaves what someone keeps in their note alone: %s',
    async (property) => {
      const code = '```\n- 50m #os Mine %%focus:a%%\n```';
      const note = EMPTY.replace('deepWorkHours:', `${property}\ndeepWorkHours:`).replace('## Scratchpad\n', `## Scratchpad\n${code}\n`);
      expect(note).toContain(code);
      const saved: Saved = {};
      const steps: Step[] = [];
      const first = await open({ logFocusHistory: true }, saved, { [NOTE]: note }, (files) => steps.push(copy({ files, saved })));
      first.desk.update({ subject: 'dsa' });
      first.desk.press();
      await pass(50);
      const text = first.text(NOTE)!;
      expect(text).toContain(`${property}\ndeepWorkHours: 0.85\n`);
      expect(text).toContain(code);
      expect(text.replace(/```[^`]*```/, '')).not.toContain('%%focus');
      for (const step of steps.filter(({ saved: at }) => (at['meridiem-focus-log'] as { pending?: unknown[] })?.pending?.length)) {
        const again = await open({ logFocusHistory: true }, step.saved, step.files);
        // Without a receipt for the hours, someone is asked once they could be there.
        if (again.notices.join().includes('Is it part of')) Notice.buttons[1]!.fire('click');
        await settle();
        expect(again.text(NOTE)).toBe(text);
      }
    },
  );

  describe('by a device that can’t save anything', () => {
    const later = async (saved: Saved) => {
      vi.setSystemTime(Date.now() + 120 * MIN);
      const again = await open({ defaultFocusMinutes: 5 }, copy(saved));
      await settle();
      return { text: again.text(NOTE), garden: await again.desk.garden(), status: again.desk.timer.getState().status };
    };

    it('ends what someone gives up for good, whatever it can save', async () => {
      for (const [seconds, said] of [[30, /^Less than a minute in/], [90, /^Session abandoned\. This device has no space/]] as const) {
        vi.setSystemTime(new Date(2027, 0, 5, 10, 0));
        const { desk, broken, notices, saved } = await open({ defaultFocusMinutes: 5 });
        desk.press();
        await vi.advanceTimersByTimeAsync(seconds * 1000);
        broken.add('device');
        desk.end('abandoned');
        expect(desk.isFocusing).toBe(false);
        expect(notices.some((text) => said.test(text))).toBe(true);
        expect(await later(saved)).toEqual({ text: EMPTY, garden: [], status: 'idle' });
      }
    });

    it('doesn’t let a pause run on after a restart', async () => {
      const { desk, broken, notices, saved, text } = await open({ defaultFocusMinutes: 5 });
      desk.press();
      await vi.advanceTimersByTimeAsync(60_000);
      broken.add('device');
      expect(desk.pause()).toBe(true);
      expect(notices.at(-1)).toMatch(/^Paused, but this device has no space to save that/);
      expect(await later(saved)).toEqual({ text: EMPTY, garden: [], status: 'idle' });
      // Here it goes on from where it was.
      expect(desk.timer.getState()).toMatchObject({ status: 'paused', elapsedSeconds: 60 });
      broken.clear();
      desk.press();
      await pass(4);
      expect(text(NOTE)).toContain('deepWorkHours: 0.1\n');
    });

    it('leaves a session alone that is saved as paused', async () => {
      const since = Date.now() - 5 * MIN;
      const old = { since, running: false, elapsedMs: 20 * MIN, durationMs: 50 * MIN };
      for (const session of [old, { ...old, startedAt: since - 20 * MIN, phase: 'focus', id: 'a-1' }]) {
        const saved: Saved = { 'meridiem-focus-session': session };
        const vault = fakeVault(settings, saved);
        vault.broken.add('device');
        await vault.plugin.onload();
        await vault.add(NOTE, EMPTY);
        vault.getReady();
        await settle();
        expect(vault.notices).toEqual([]);
        expect(saved['meridiem-focus-session']).toBe(session);
        // Nor does a pause that can't be saved take away the one before it.
        const { focus } = vault.plugin;
        focus.press();
        await pass(2);
        expect(focus.pause()).toBe(true);
        expect(saved['meridiem-focus-session']).toBe(session);
        const { desk, text } = await open({}, copy(saved));
        expect(desk.timer.getState()).toMatchObject({ status: 'paused', elapsedSeconds: 20 * 60 });
        desk.press();
        await pass(30);
        expect(text(NOTE)).toContain('deepWorkHours: 0.85\n');
      }
    });

    it('goes by what is saved, in whatever order that is', async () => {
      const { plugin, saved, broken } = await open();
      const log = { day: TODAY, lines: ['a', 'b'], pending: [] };
      plugin.device.set('focus-log', log);
      broken.add('device');
      saved['meridiem-focus-log'] = { pending: [], lines: ['a', 'b'], day: TODAY };
      expect(plugin.device.set('focus-log', log)).toBe(true);
      expect(plugin.device.set('focus-log', { ...log, lines: ['b', 'a'] })).toBe(false);
    });

    it('leaves the timer as it is when not even that can be saved, and says so each time', async () => {
      const { desk, broken, notices, command } = await open({ defaultFocusMinutes: 5 });
      desk.press();
      await vi.advanceTimersByTimeAsync(30_000);
      broken.add('locked');
      desk.end('abandoned');
      expect(desk.pause()).toBe(false);
      command('toggle-focus-timer');
      expect(notices).toEqual(Array(3).fill(expect.stringMatching(/^Meridiem can’t save on this device, so the timer stays as it was/)));
      expect(desk.timer.getState()).toMatchObject({ status: 'running', elapsedSeconds: 30 });
      broken.clear();
      desk.end('abandoned');
      expect(desk.isFocusing).toBe(false);
      desk.timer.start(5, 'short');
      broken.add('locked');
      desk.skipBreak();
      expect(desk.timer.getState()).toMatchObject({ phase: 'short', status: 'running' });
    });

    it('goes on trying when its time is up, says so once, and is logged once it can be', async () => {
      const { desk, broken, notices, text } = await open();
      desk.press();
      await vi.advanceTimersByTimeAsync(49 * MIN);
      broken.add('device');
      await pass(3);
      expect(desk.timer.getState()).toMatchObject({ phase: 'focus', status: 'running', remainingSeconds: 0 });
      expect(desk.state.done).toBe(0);
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatch(/^Meridiem can’t save on this device/);
      expect(await desk.garden()).toEqual([]);
      desk.press();
      desk.startFocus(25); // Neither throws it away.
      desk.end('partial');
      expect(desk.isFocusing).toBe(true);
      broken.clear();
      await pass(1);
      expect(text(NOTE)).toContain('deepWorkHours: 0.85\n');
      expect(await desk.garden()).toMatchObject([{ at: '10:00', minutes: 50 }]);
      expect(desk.state).toMatchObject({ done: 1, next: 'short' });
    });

    it('goes on when it can’t be ended early, and can be ended again', async () => {
      const { desk, broken, notices, text } = await open();
      desk.press();
      await vi.advanceTimersByTimeAsync(20 * MIN);
      broken.add('device');
      desk.end('partial');
      desk.end('partial');
      expect(notices).toHaveLength(2); // Each press is answered.
      expect(desk.timer.getState().status).toBe('running');
      broken.clear();
      desk.end('partial');
      await settle();
      expect(text(NOTE)).toContain('deepWorkHours: 0.35\n');
      expect(await desk.garden()).toHaveLength(1);
    });

    it('writes nothing that it couldn’t note first', async () => {
      const { desk, broken, notices, text } = await open({ logFocusHistory: true });
      desk.press();
      await vi.advanceTimersByTimeAsync(20 * MIN);
      desk.end('partial');
      broken.add('device');
      await settle();
      expect(text(NOTE)).toBe(EMPTY);
      expect(notices.at(-1)).toMatch(/It isn’t lost, and will be tried again\.$/);
      broken.clear();
      Notice.button!.fire('click');
      await settle();
      expect(text(NOTE)).toContain('deepWorkHours: 0.35\n');
      expect(count(text(NOTE), '- 10:00 20/50m\n')).toBe(1);
      expect(text(NOTE)).not.toMatch(/Receipt|%%focus/);
    });

    it('does nothing twice when it stops in the middle', async () => {
      const { desk, broken, text, plugin } = await open({ logFocusHistory: true });
      const add = plugin.addFocusHours.bind(plugin);
      vi.spyOn(plugin, 'addFocusHours').mockImplementationOnce(async (...args) => {
        const total = await add(...args);
        broken.add('device');
        return total;
      });
      desk.press();
      await vi.advanceTimersByTimeAsync(20 * MIN);
      desk.end('partial');
      await settle();
      expect(text(NOTE)).toContain('deepWorkHours: 0.35\n');
      broken.clear();
      Notice.button!.fire('click');
      await settle();
      expect(text(NOTE)).toContain('deepWorkHours: 0.35\n');
      expect(count(text(NOTE), '- 10:00 20/50m\n')).toBe(1);
      expect(text(NOTE)).not.toMatch(/Receipt|%%focus/);
    });

    it('says so when a link wants to log something', async () => {
      const { broken, link, notices, text } = await open();
      broken.add('device');
      link({ do: 'log-focus', minutes: '45' });
      await settle();
      expect(text(NOTE)).toBe(EMPTY);
      expect(notices.at(-1)).toMatch(/^Meridiem couldn't run that link/);
    });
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

describe('the note of a session', () => {
  const OLD = `Journal/${TODAY}.md`;
  const JOURNAL = { dailyFolder: 'Journal', logFocusHistory: true };
  const MOVED = { dailyFolder: 'New/Folder', notePathPattern: 'YYYY/[Day] YYYY-MM-DD', logFocusHistory: true };
  const MOVED_NOTE = `New/Folder/2027/Day ${TODAY}.md`;
  const graphs = { task: 'Graphs #dsa', subject: 'dsa' };
  const pending = (saved: Saved): PendingSession[] => (saved['meridiem-focus-log'] as { pending: PendingSession[] }).pending;
  const isGone = (notice: string): boolean => notice.startsWith('Meridiem couldn') && notice.endsWith(`10:00 50m #dsa Graphs. It isn’t lost, and will be tried again once ${OLD} is back.`);

  const isLeft = (notice: string): boolean => notice.includes(OLD) && notice.includes('receipt') && notice.includes('10:00 50m #dsa Graphs');

  /** What is on the disk at every moment of writing a session down: Obsidian can close at each. */
  async function moments(files: Files = { [OLD]: EMPTY }): Promise<{ saved: Saved; files: Files }[]> {
    const steps: { saved: Saved; files: Files }[] = [];
    const vault = await open(JOURNAL, {}, files, (now) => void steps.push({ saved: copy(vault?.saved ?? {}), files: now }));
    vault.desk.update(graphs);
    vault.desk.press();
    await pass(50);
    expect(pending(vault.saved)).toEqual([]);
    return steps.filter(({ saved }) => saved['meridiem-focus-log'] && pending(saved).length > 0);
  }
  const expectWhole = (text: string | undefined): void => {
    expect(text).toContain('deepWorkHours: 0.85\n');
    expect(count(text, '- 50m #dsa Graphs\n')).toBe(1);
    expect(count(text, '- 10:00 50m #dsa Graphs\n')).toBe(1);
    expect(text).not.toMatch(/Receipt: "|%%focus/);
  };

  it('is saved with it as soon as it is over, before anything is written', async () => {
    const [first] = await moments();
    expect(first!.files).toEqual({ [OLD]: EMPTY });
    expect(pending(first!.saved)).toMatchObject([{ path: OLD, hours: 0.85 }]);
  });

  it.each(['is there', 'is new'])('stays the same one when Obsidian closes at any moment and the folder is another then: one that %s', async (what) => {
    const steps = await moments(what === 'is new' ? {} : undefined);
    expect(steps.length).toBeGreaterThan(5);
    expect(steps.some(({ saved }) => pending(saved)[0]!.hours === 0 && !pending(saved)[0]!.isPlaced)).toBe(true);
    for (const { saved, files } of steps) {
      const vault = await open(MOVED, copy(saved), files);
      expectWhole(vault.text(OLD));
      expect(vault.paths()).toEqual([OLD]);
      expect(pending(vault.saved)).toEqual([]);
      expect(vault.notices.filter((notice) => notice.startsWith('Obsidian closed'))).toEqual([]);
      // The next one goes by the settings of its own time.
      vault.desk.startFocus(10);
      await pass(10);
      expect(vault.text(MOVED_NOTE)).toContain('deepWorkHours: 0.15\n');
      expectWhole(vault.text(OLD));
    }
  });

  it.each(['logFocus', 'clearReceipts'] as const)('stays the same one when another folder is saved right before %s', async (step) => {
    const vault = await open(JOURNAL, {}, { [OLD]: EMPTY });
    const { desk, plugin } = vault;
    const go = plugin.notes[step].bind(plugin.notes) as (...args: unknown[]) => Promise<never>;
    vi.spyOn(plugin.notes, step).mockImplementationOnce(async (...args: unknown[]) => {
      await plugin.saveSettings(MOVED);
      return go(...args);
    });
    desk.update(graphs);
    desk.press();
    await pass(50);
    expect(plugin.settings).toMatchObject(MOVED);
    expect(vault.paths()).toEqual([OLD]);
    expectWhole(vault.text(OLD));
    expect(pending(vault.saved)).toEqual([]);
  });

  it('is never made again once it was written to, and the rest waits until it is back', async () => {
    for (const { saved, files } of await moments()) {
      const [item] = pending(saved);
      const isStarted = item!.from !== undefined || item!.hours === 0;
      const vault = await open(JOURNAL, copy(saved), {});
      if (!isStarted) {
        expectWhole(vault.text(OLD)); // Nothing was in it yet, so a new one will do.
        continue;
      }
      expect(vault.paths()).toEqual([]);
      if (item!.isPlaced) {
        // Only its receipts were left. Those are still looked for, for as long as nobody lets go of it.
        expect(vault.notices).toEqual([expect.toSatisfy(isLeft)]);
        expect(pending(vault.saved)).toMatchObject([{ path: OLD, hours: 0, isPlaced: true }]);
        await vault.add(OLD, files[OLD]!);
        Notice.buttons[0]!.fire('click');
        await settle();
        expectWhole(vault.text(OLD));
        expect(pending(vault.saved)).toEqual([]);
        continue;
      }
      expect(vault.notices).toEqual([expect.toSatisfy(isGone)]);
      expect(pending(vault.saved)).toMatchObject([{ path: OLD, hours: item!.hours }]);
      await vault.add(OLD, files[OLD]!);
      Notice.buttons[0]!.fire('click');
      await settle();
      expectWhole(vault.text(OLD));
      expect(pending(vault.saved)).toEqual([]);
    }
  });

  it.each(['logFocus', 'clearReceipts'] as const)('can also go right before %s', async (step) => {
    const vault = await open(JOURNAL, {}, { [OLD]: EMPTY });
    const { desk, plugin } = vault;
    const go = plugin.notes[step].bind(plugin.notes) as (...args: unknown[]) => Promise<never>;
    vi.spyOn(plugin.notes, step).mockImplementationOnce((...args: unknown[]) => {
      vault.remove(OLD);
      return go(...args);
    });
    desk.update(graphs);
    desk.press();
    await pass(50);
    expect(vault.paths()).toEqual([]);
    expect(vault.notices.filter(step === 'logFocus' ? isGone : isLeft)).toHaveLength(1);
    expect(pending(vault.saved)).toHaveLength(1);
  });

  it('can be gone for good: then someone lets go of its receipts, and is told only once before', async () => {
    const steps = await moments();
    const { saved } = steps.find((step) => pending(step.saved)[0]!.isPlaced)!;
    const vault = await open(JOURNAL, copy(saved), {});
    void vault.desk.flush();
    await settle();
    expect(vault.notices).toEqual([expect.toSatisfy(isLeft)]);
    Notice.buttons[0]!.fire('click'); // Try again: it is still gone.
    await settle();
    expect(vault.notices.filter(isLeft)).toHaveLength(2);
    Notice.buttons.at(-1)!.fire('click');
    await settle();
    expect(pending(vault.saved)).toEqual([]);
    void vault.desk.flush();
    await settle();
    expect(vault.notices).toHaveLength(2);
    expect(vault.paths()).toEqual([]);
  });

  it('can come back right before someone lets go of it, and then all of it is done first', async () => {
    const steps = await moments();
    const { saved, files } = steps.find((step) => pending(step.saved)[0]!.isPlaced)!;
    const vault = await open(JOURNAL, copy(saved), {});
    await vault.add(OLD, files[OLD]!);
    const dismiss = Notice.buttons.at(-1)!;
    const flushed = vault.desk.flush();
    dismiss.fire('click');
    await settle();
    await flushed;
    expectWhole(vault.text(OLD));
    expect(pending(vault.saved)).toEqual([]);
    expect(console.error).toHaveBeenCalledTimes(1); // Only that it was gone.
  });

  it('is never made again when only its lines are in it, and its hours could not be', async () => {
    const vault = await open(JOURNAL, {}, { [OLD]: EMPTY.replace('deepWorkHours:', 'deepWorkHours: bogus') });
    vault.desk.update(graphs);
    vault.desk.press();
    await pass(50);
    const text = vault.text(OLD)!;
    expect(text).toContain('- 50m #dsa Graphs');
    expect(pending(vault.saved)).toMatchObject([{ path: OLD, hours: 0.85, isPlaced: true }]);
    vault.remove(OLD);
    Notice.button!.fire('click');
    await settle();
    expect(vault.paths()).toEqual([]);
    expect(vault.notices.at(-1)).toSatisfy(isGone);
    expect(pending(vault.saved)).toHaveLength(1);
    await vault.add(OLD, text.replace('bogus', '1'));
    Notice.button!.fire('click');
    await settle();
    expect(vault.text(OLD)).toContain('deepWorkHours: 1.85\n');
    expect(count(vault.text(OLD), '- 50m #dsa Graphs\n')).toBe(1);
    expect(pending(vault.saved)).toEqual([]);
  });

  it('is still made when none of it was wanted there yet but its hours', async () => {
    const vault = await open({ ...JOURNAL, logFocusHistory: false }, {}, {});
    vi.spyOn(vault.plugin, 'addFocusHours').mockRejectedValueOnce(new Error('Busy.'));
    vault.desk.press();
    await pass(50);
    expect([vault.paths(), pending(vault.saved)]).toMatchObject([[], [{ hours: 0.85, isPlaced: true }]]);
    Notice.button!.fire('click');
    await settle();
    expect(vault.text(OLD)).toContain('deepWorkHours: 0.85\n');
    expect(pending(vault.saved)).toEqual([]);
  });

  it('isn’t missed either when Focus history was turned off right before its line was written', async () => {
    const vault = await open(JOURNAL, {}, { [OLD]: EMPTY });
    const { plugin } = vault;
    vi.spyOn(plugin, 'addFocusHours').mockRejectedValueOnce(new Error('Busy.'));
    const ensure = plugin.notes.ensureFor.bind(plugin.notes);
    vi.spyOn(plugin.notes, 'ensureFor').mockImplementationOnce(async (item) => {
      const file = await ensure(item);
      await plugin.saveSettings({ logFocusHistory: false });
      return file;
    });
    vault.desk.press();
    await pass(50);
    expect(vault.text(OLD)).toBe(EMPTY);
    expect(pending(vault.saved)).toMatchObject([{ hours: 0.85, isPlaced: true, isBlank: true }]);
    expect(await vault.desk.garden()).toHaveLength(1);
    vault.remove(OLD);
    Notice.button!.fire('click');
    await settle();
    expect(vault.text(OLD)).toContain('deepWorkHours: 0.85\n');
    expect(pending(vault.saved)).toEqual([]);
  });

  it('isn’t missed by a session that was given up and has nothing in it', async () => {
    const vault = await open({ ...JOURNAL, logFocusHistory: false }, {}, {});
    vault.desk.press();
    await pass(12);
    vault.desk.end('abandoned');
    await settle();
    expect([vault.paths(), pending(vault.saved)]).toEqual([[], []]);
    expect(vault.notices).toEqual([expect.stringMatching(/^Session abandoned after 12 min/)]);
  });

  it.each([undefined, '../Elsewhere.md', 'Jour?nal/a.md'])('is never guessed once a session was begun, when the device has %s for it', async (path) => {
    for (const { saved, files } of await moments()) {
      const [item] = pending(saved);
      if (path === undefined) delete item!.path;
      else item!.path = path;
      const isStarted = item!.from !== undefined || item!.hours === 0;
      const vault = await open(MOVED, copy(saved), files);
      if (!isStarted) {
        expectWhole(vault.text(MOVED_NOTE));
        continue;
      }
      expect(vault.paths()).toEqual([OLD]);
      expect(vault.text(OLD)).toBe(files[OLD]);
      expect(vault.notices).toEqual([expect.stringMatching(/^Meridiem can’t tell which note .*10:00 50m #dsa Graphs/)]);
      expect(pending(vault.saved)).toEqual([JSON.parse(JSON.stringify(item))]);
      void vault.desk.flush();
      await settle();
      expect(vault.notices).toHaveLength(1);
      Notice.button!.fire('click');
      await settle();
      expect(pending(vault.saved)).toEqual([]);
      expect(vault.text(OLD)).toBe(files[OLD]);
    }
  });

  it('is only looked for inside the vault, also to clean up', async () => {
    const { plugin } = await open(JOURNAL);
    const look = vi.spyOn(plugin.app.vault, 'getFileByPath');
    const entry = { at: '10:00', minutes: 50, planned: 50, status: 'completed', subject: '', text: '' } as const;
    const item = { id: 'a', day: TODAY, path: '../Journal/a.md', entry, hours: 0, isPlaced: true };
    await expect(plugin.notes.clearReceipts(item, { hours: true, lines: true })).rejects.toThrow();
    expect(look).not.toHaveBeenCalled();
  });

  describe('that Focus history is turned on for later', () => {
    const LINE = '- 10:00 50m #dsa Graphs';
    async function later() {
      const vault = await open({ ...JOURNAL, logFocusHistory: false }, {}, { [OLD]: EMPTY });
      vault.desk.update(graphs);
      vault.desk.press();
      await pass(50);
      expect(vault.saved['meridiem-focus-log']).toMatchObject({ lines: [LINE], pending: [] });
      return vault;
    }

    it.each(['at once', 'after a restart'])('gets its line too, whatever the folder is then: %s', async (when) => {
      let vault = await later();
      if (when === 'after a restart') {
        vault.plugin.onunload();
        const files = { [OLD]: vault.text(OLD)! };
        vault = await open({ ...MOVED, logFocusHistory: false }, copy(vault.saved), files);
      }
      await vault.plugin.saveSettings(MOVED);
      void vault.desk.flush();
      await settle();
      expect(vault.paths()).toEqual([OLD]);
      expectWhole(vault.text(OLD));
      expect(vault.saved['meridiem-focus-log']).toMatchObject({ lines: [], pending: [] });
    });

    it('isn’t made again for that, and can be let go of', async () => {
      const vault = await later();
      vault.remove(OLD);
      await vault.plugin.saveSettings(MOVED);
      void vault.desk.flush();
      await settle();
      expect(vault.paths()).toEqual([]);
      expect(vault.notices.at(-1)).toSatisfy(isGone);
      expect(pending(vault.saved)).toHaveLength(1);
      Notice.buttons.at(-1)!.fire('click');
      await settle();
      expect([vault.paths(), pending(vault.saved)]).toEqual([[], []]);
    });

    it('isn’t let go of by a notice from before its line was in it', async () => {
      const vault = await later();
      const { desk, plugin } = vault;
      const text = vault.text(OLD)!;
      vault.remove(OLD);
      await plugin.saveSettings(JOURNAL);
      await desk.flush();
      const [older] = Notice.buttons.slice(-1);
      // It is back, gets its line, and is gone again before the receipt is taken out.
      await vault.add(OLD, text);
      const clear = plugin.notes.clearReceipts.bind(plugin.notes);
      let landed = '';
      vi.spyOn(plugin.notes, 'clearReceipts').mockImplementationOnce((...args) => {
        landed = vault.text(OLD)!;
        vault.remove(OLD);
        return clear(...args);
      });
      await desk.flush();
      expect(landed).toContain('%%focus:');
      const left = pending(vault.saved);
      expect(left).toMatchObject([{ isPlaced: true }]);
      expect(vault.notices.filter(isLeft)).toHaveLength(1);
      older!.fire('click');
      await settle();
      expect(pending(vault.saved)).toEqual(left);
      expect(vault.notices.filter(isLeft)).toHaveLength(2); // Here is how things stand now.
      await vault.add(OLD, landed);
      await desk.flush();
      expectWhole(vault.text(OLD));
      expect(pending(vault.saved)).toEqual([]);
      const said = vault.notices.length;
      Notice.buttons.at(-1)!.fire('click'); // By now there is nothing to let go of.
      await settle();
      expect(vault.notices).toHaveLength(said);
    });

    it('is the one in the settings if those had no real folder before', async () => {
      const vault = await open({ ...JOURNAL, logFocusHistory: false, dailyFolder: '../Journal' }, {}, {});
      vault.desk.update(graphs);
      vi.spyOn(vault.plugin.notes, 'logFocus').mockResolvedValueOnce(null);
      vault.desk.press();
      await pass(50);
      expect(vault.saved['meridiem-focus-log']).toMatchObject({ lines: [LINE], pending: [{ hours: 0.85 }] });
      await vault.plugin.saveSettings(JOURNAL);
      await vault.desk.flush();
      expect(vault.paths()).toEqual([OLD]);
      expect(vault.text(OLD)).toContain('deepWorkHours: 0.85\n');
      expect(count(vault.text(OLD), `${LINE}\n`)).toBe(1);
      expect(pending(vault.saved)).toEqual([]);
    });

    it('is its own for each of two sessions that read the same', async () => {
      const off = { logFocusHistory: false };
      const vault = await open({ ...JOURNAL, ...off }, {}, { [OLD]: EMPTY });
      const log = { do: 'log-focus', minutes: '45', subject: 'dsa', task: 'Graphs' };
      vault.link(log);
      await settle();
      await vault.plugin.saveSettings({ ...MOVED, ...off });
      vault.link(log);
      await settle();
      const line = '- 09:15 45m #dsa Graphs';
      expect(vault.saved['meridiem-focus-log']).toMatchObject({ lines: [line, line], paths: [OLD, MOVED_NOTE], pending: [] });
      await vault.desk.keepInNote(true);
      await settle();
      expect(vault.paths().sort()).toEqual([OLD, MOVED_NOTE].sort());
      for (const path of [OLD, MOVED_NOTE]) {
        expect(vault.text(path)).toContain('deepWorkHours: 0.75\n');
        expect(count(vault.text(path), '- 45m #dsa Graphs\n')).toBe(1);
        expect(count(vault.text(path), `${line}\n`)).toBe(1);
      }
    });

    it('is the one in the settings for a line that came from an earlier build', async () => {
      const log = { day: TODAY, lines: [LINE], pending: [] };
      const vault = await open(MOVED, { 'meridiem-focus-log': log }, {});
      expect(vault.paths()).toEqual([MOVED_NOTE]);
      expect(vault.text(MOVED_NOTE)).toContain(`## Focus\n${LINE}\n`);
    });
  });

  it('is looked up again when the path on the device isn’t one in the vault', async () => {
    const { saved } = (await moments())[0]!;
    pending(saved)[0]!.path = '../Elsewhere.md';
    const vault = await open(JOURNAL, saved, { [OLD]: EMPTY });
    expectWhole(vault.text(OLD));
    expect(vault.paths()).toEqual([OLD]);
  });

  it('is never outside the vault, whatever the folder in the settings is', async () => {
    const vault = await open({ ...JOURNAL, dailyFolder: '../Journal' }, {}, {});
    vault.desk.press();
    await pass(50);
    expect(vault.paths()).toEqual([]);
    expect(vault.notices.at(-1)).toMatch(/^Meridiem couldn't write all of a session down/);
    expect(pending(vault.saved)).toHaveLength(1);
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

  it('lose their pin when two that say the same trade places', async () => {
    const list = (...days: number[]) => EMPTY.replace('- [ ] Graphs #dsa\n', days.map((day) => `- [ ] Gym ➕ 2027-01-0${day}\n`).join(''));
    const { desk, plugin, text } = await open({}, {}, { [NOTE]: list(1, 2) });
    desk.pin((await desk.tasks()).open[0]!);
    desk.press();
    expect((await desk.tasks()).pinned).toMatchObject({ text: 'Gym ➕ 2027-01-01' });
    await plugin.app.vault.process(plugin.app.vault.getFileByPath(NOTE)!, () => list(2, 1));
    expect((await desk.tasks()).pinned).toBeNull();
    expect(text(NOTE)).toBe(list(2, 1));
  });

  it('are not taken for another one that is the only one left', async () => {
    const list = (first: string, second: string) =>
      EMPTY.replace('- [ ] Graphs #dsa\n', `- [${first}] Gym ➕ 2027-01-01\n- [${second}] Gym ➕ 2027-01-02\n`);
    const { desk, plugin, text, notices } = await open({}, {}, { [NOTE]: list(' ', 'x') });
    const [gym] = (await desk.tasks()).open;
    expect(gym).toMatchObject({ text: 'Gym ➕ 2027-01-01', twins: 1 });
    desk.pin(gym!);
    await plugin.app.vault.process(plugin.app.vault.getFileByPath(NOTE)!, () => list('x', ' '));
    await desk.completeTask(gym!);
    expect(text(NOTE)).toBe(list('x', ' '));
    expect(notices.at(-1)).toMatch(/^That task has changed/);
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
    // Its time counts, whatever mark someone chose for done.
    expect((await plugin.notes.readRecord(TODAY))?.study).toEqual([]);
    await plugin.app.vault.process(plugin.app.vault.getFileByPath(NOTE)!, (now) => now.replace('[d] Graphs', '[d] 2h Graphs').replace(' ✅ 2027-01-05', ''));
    expect((await plugin.notes.readRecord(TODAY))?.study).toEqual([]);
    const customStatuses = [{ symbol: 'd', type: 'DONE' }, { symbol: 'w', type: 'IN_PROGRESS' }, { type: 'DONE' }];
    Object.assign(plugin.app, { plugins: { plugins: { 'obsidian-tasks-plugin': { apiV1, loadData: async () => ({ statusSettings: { customStatuses } }) } } } });
    vi.setSystemTime(Date.now() + 6000);
    expect((await plugin.notes.readRecord(TODAY))?.study).toEqual([{ subject: 'dsa', minutes: 120 }]);
    expect(plugin.notes.doneMarks).toBe('d');
    made = '- [/] Call home';
    await desk.completeTask(call!);
    expect(text(NOTE)).toContain('- [ ] Call home\n');
    expect(notices.at(-1)).toMatch(/^The Tasks plugin has another status/);
    made = undefined;
    await desk.completeTask(call!);
    expect(text(NOTE)).toContain('- [x] Call home\n');
  });
});

describe('the box marks that mean done', () => {
  const tasksPlugin = (loadData: () => Promise<unknown>) => ({ plugins: { plugins: { 'obsidian-tasks-plugin': { loadData } } } });
  const marks = (...symbols: string[]) => ({ statusSettings: { customStatuses: symbols.map((symbol) => ({ symbol, type: 'DONE' })) } });

  it('are known from the start, and draw the notes again when there are others', async () => {
    const vault = fakeVault(settings);
    let now = marks('w');
    const { app } = vault.plugin;
    Object.assign(app, tasksPlugin(async () => now));
    const redraw = vi.spyOn(app.workspace, 'updateOptions');
    await vault.plugin.onload();
    const look = vault.plugin.sectionLook();
    vault.getReady();
    await settle();
    expect(vault.plugin.notes.doneMarks).toBe('w');
    expect(vault.plugin.sectionLook()).not.toBe(look); // What the editor goes by.
    expect(redraw).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 6000);
    await vault.plugin.notes.readDoneMarks();
    expect(redraw).toHaveBeenCalledTimes(1);
    now = marks('w', 'd');
    vi.setSystemTime(Date.now() + 6000);
    await vault.plugin.notes.readDoneMarks();
    expect(redraw).toHaveBeenCalledTimes(2);
  });

  it('never bring back an older text, or older marks', async () => {
    const { plugin } = await open();
    const { app, notes } = plugin;
    const gates: ((marks: unknown) => void)[] = [];
    Object.assign(app, tasksPlugin(() => new Promise((resolve) => gates.push(resolve))));
    vi.setSystemTime(Date.now() + 6000);
    const first = notes.openTasks(TODAY);
    await settle(); // It has its text, and waits for the marks.
    await app.vault.process(app.vault.getFileByPath(NOTE)!, (text) => text.replace('Graphs', 'Trees'));
    vi.setSystemTime(Date.now() + 6000);
    const second = notes.openTasks(TODAY);
    await settle();
    expect(gates).toHaveLength(2);
    gates[1]!(marks('n'));
    expect((await second)[0]!.text).toBe('Trees #dsa');
    gates[0]!(marks('o'));
    expect((await first)[0]!.text).toBe('Trees #dsa');
    expect(notes.doneMarks).toBe('n');
  });
});

describe('a pin', () => {
  const pinFirst = async ({ desk }: Awaited<ReturnType<typeof open>>): Promise<void> => desk.pin((await desk.tasks()).open[0]!);

  it('comes off with its task, and never goes to one that only reads the same', async () => {
    const two = EMPTY.replace('- [ ] Graphs #dsa\n- [ ] Call home\n', '- [ ] Email #work\n- [ ] Email #home\n');
    const vault = await open({}, {}, { [NOTE]: two });
    const { desk, text } = vault;
    await pinFirst(vault);
    desk.press();
    await desk.completeTask((await desk.tasks()).pinned!);
    expect(text(NOTE)).toContain('- [x] Email #work\n- [ ] Email #home\n');
    expect((await desk.tasks()).pinned).toBeNull();
    await pass(50);
    expect(desk.state.task).toBe('');
  });

  it('stays with yesterday’s note at midnight', async () => {
    const tomorrow = 'Daily/2027-01-06.md';
    vi.setSystemTime(new Date(2027, 0, 5, 23, 55));
    const vault = await open({}, {}, { [NOTE]: EMPTY, [tomorrow]: EMPTY });
    const { desk } = vault;
    await pinFirst(vault);
    expect((await desk.tasks()).pinned).toMatchObject({ text: 'Graphs #dsa', day: TODAY });
    desk.press();
    await pass(6);
    const { open: tasks, pinned } = await desk.tasks();
    expect(tasks[0]).toMatchObject({ text: 'Graphs #dsa', day: '2027-01-06' });
    expect(pinned).toBeNull();
    expect(desk.state.task).toBe('Graphs #dsa'); // It is still what the session is for.
  });
});

describe('the garden in the note', () => {
  it('gets what was left on the device when Obsidian closed too soon', async () => {
    const lines = ['- 09:00 25m #dsa Trees', '- 10:00 50m'];
    const first = await open();
    first.plugin.device.set('focus-log', { day: TODAY, lines, pending: [] });
    vi.setSystemTime(new Date(2027, 0, 6, 9, 0));
    const { desk, text, plugin } = await open({ logFocusHistory: true }, copy(first.saved));
    expect(text(NOTE)).toContain(`## Focus\n${lines.join('\n')}\n`);
    expect(text(NOTE)).not.toContain('## Study\n- 25m');
    expect(plugin.device.get('focus-log')).toMatchObject({ lines: [], pending: [] });
    expect(await desk.garden()).toEqual([]); // They are yesterday's.
  });

  it.each(['a session', 'the room', 'a restart'])('gets yesterday’s lines also when the device was full at the start, with %s', async (what) => {
    const lines = ['- 09:00 25m #dsa Trees'];
    const saved: Saved = { 'meridiem-focus-log': { day: TODAY, lines, pending: [] } };
    vi.setSystemTime(new Date(2027, 0, 6, 9, 0));
    const vault = fakeVault({ ...settings, logFocusHistory: true }, saved);
    vault.broken.add('device');
    await vault.plugin.onload();
    await vault.add(NOTE, EMPTY);
    vault.getReady();
    await settle();
    await vault.plugin.focus.garden();
    expect(saved['meridiem-focus-log']).toEqual({ day: TODAY, lines, pending: [] });
    expect(vault.text(NOTE)).toBe(EMPTY);
    vault.broken.clear();
    let { text } = vault;
    if (what === 'the room') vault.plugin.focus.remind();
    if (what === 'a session') vault.link({ do: 'log-focus', minutes: '25' });
    if (what === 'a restart') ({ text } = await open({ logFocusHistory: true }, copy(saved)));
    await settle();
    expect(text(NOTE)).toContain(`## Focus\n${lines[0]}\n`);
  });

  it('gets what this device still had at midnight', async () => {
    const { desk, plugin, text } = await open();
    desk.press();
    await pass(50);
    const base = plugin as unknown as Plugin;
    base.data = { ...((await base.loadData()) as object), logFocusHistory: true };
    await plugin.onExternalSettingsChange();
    vi.setSystemTime(new Date(2027, 0, 6, 9, 0));
    expect(await desk.garden()).toEqual([]);
    desk.remind();
    await settle();
    expect(text(NOTE)).toContain('## Focus\n- 10:00 50m\n');
  });

  it('has everything before Obsidian closes, also when it was only just turned on', async () => {
    const { desk, plugin, quit, text } = await open();
    desk.press();
    await pass(50);
    (plugin as unknown as Plugin).delay = () => new Promise((resolve) => setTimeout(resolve, 20));
    void desk.keepInNote(true);
    let atClose: string | undefined;
    const closing = quit().then(() => (atClose = text(NOTE)));
    await vi.advanceTimersByTimeAsync(10);
    expect(atClose).toBeUndefined();
    await vi.advanceTimersByTimeAsync(20);
    await closing;
    expect(count(atClose, '- 10:00 50m\n')).toBe(1);
    expect(atClose).not.toContain('%%focus');
  });

  it.each(['before', 'while'])('gets no line %s it is turned off, however late that is', async (when) => {
    const { desk, plugin, text } = await open({ logFocusHistory: true });
    const { vault } = plugin.app;
    const process = vault.process.bind(vault);
    let letGo = (): void => undefined;
    const gate = new Promise<void>((resolve) => (letGo = resolve));
    vi.spyOn(vault, 'process').mockImplementationOnce(async (file, change) => {
      await gate;
      return process(file, change);
    });
    desk.update({ subject: 'dsa' });
    desk.press();
    await vi.advanceTimersByTimeAsync(20 * MIN);
    desk.end('partial');
    await settle();
    // Someone turns it off with the write already under way, and saving that can take a moment, too.
    if (when === 'while') (plugin as unknown as Plugin).delay = () => new Promise((resolve) => setTimeout(resolve, 20));
    const off = desk.keepInNote(false);
    await settle();
    letGo();
    await vi.advanceTimersByTimeAsync(30);
    await off;
    expect(text(NOTE)).toContain('- 20m #dsa\n');
    expect(text(NOTE)).not.toContain('## Focus');
    expect(await desk.garden()).toMatchObject([{ at: '10:00', minutes: 20 }]);
    expect(plugin.device.get('focus-log')).toMatchObject({ lines: ['- 10:00 20/50m #dsa'], pending: [] });
  });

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

  it('stays as another device set it, whatever is saved here at that time', async () => {
    for (const delay of [0, 20]) {
      const { plugin } = await open({ logFocusHistory: true, focusChime: true });
      const base = plugin as unknown as Plugin;
      const saved = await base.loadData();
      base.delay = () => new Promise((resolve) => setTimeout(resolve, delay));
      const bell = plugin.saveSettings({ focusChime: false });
      await settle();
      base.data = { ...(saved as object), logFocusHistory: false, dailyFolder: 'Days' };
      const external = plugin.onExternalSettingsChange();
      const presets = plugin.saveSettings({ autoStartPhases: true });
      await vi.advanceTimersByTimeAsync(100);
      await Promise.all([bell, external, presets]);
      const expected = { logFocusHistory: false, dailyFolder: 'Days', autoStartPhases: true };
      expect(base.data).toMatchObject(delay ? { ...expected, focusChime: false } : expected);
      expect(plugin.settings).toMatchObject(expected);
      expect(plugin.settings.focusChime).toBe((base.data as MeridiemSettings).focusChime);
    }
  });

  it('is not turned on again before this device has heard that it is off', async () => {
    const { plugin } = await open({ logFocusHistory: true, focusChime: true });
    const base = plugin as unknown as Plugin;
    base.data = { ...((await base.loadData()) as object), logFocusHistory: false };
    await plugin.saveSettings({ focusChime: false });
    expect(base.data).toMatchObject({ logFocusHistory: false, focusChime: false });
    expect(plugin.settings).toMatchObject({ logFocusHistory: false, focusChime: false });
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

describe('settings', () => {
  type Base = Plugin & { loadData: () => Promise<unknown> };
  const baseOf = (plugin: unknown): Base => plugin as Base;
  const after = (ms: number, error?: Error) => () =>
    new Promise<void>((resolve, reject) => setTimeout(() => (error ? reject(error) : resolve()), ms));

  it('go back to what the file has when a later change can’t be saved', async () => {
    const { desk, plugin } = await open({ logFocusHistory: true });
    const base = baseOf(plugin);
    const waits = [after(10), after(10, new Error('Not enough space.'))];
    base.delay = () => waits.shift()!();
    const off = desk.keepInNote(false);
    const on = desk.keepInNote(true).then(() => 'saved', () => 'failed');
    await vi.advanceTimersByTimeAsync(50);
    await off;
    expect(await on).toBe('failed');
    expect(base.data).toMatchObject({ logFocusHistory: false });
    expect(plugin.settings.logFocusHistory).toBe(false);
  });

  it('count as off for the garden while the last wish is, whatever became of earlier ones', async () => {
    for (const at of [5, 15, 25]) {
      vi.setSystemTime(new Date(2027, 0, 5, 10, 0));
      const { desk, plugin, text } = await open({ logFocusHistory: true });
      desk.press();
      await vi.advanceTimersByTimeAsync(20 * MIN);
      baseOf(plugin).delay = after(10);
      const all = [desk.keepInNote(false), desk.keepInNote(true), desk.keepInNote(false)];
      await vi.advanceTimersByTimeAsync(at);
      // As when the settings tab shows it as on while that is saved.
      plugin.settings.logFocusHistory = true;
      desk.end('partial');
      await vi.advanceTimersByTimeAsync(100);
      await Promise.all(all);
      expect(text(NOTE)).not.toContain('## Focus');
      expect(plugin.settings.logFocusHistory).toBe(false);
      expect(plugin.device.get('focus-log')).toMatchObject({ lines: ['- 10:00 20/50m'], pending: [] });
    }
  });

  it('let no session into the note before the garden, or Study, is saved as on', async () => {
    const { desk, plugin, text } = await open({ sections: readSections({ study: false }) });
    const graphs = { task: 'Graphs #dsa', subject: 'dsa' };
    desk.update(graphs);
    desk.press();
    await pass(50);
    const waits = [after(10), after(20 * MIN, new Error('Not enough space.')), after(10, new Error('Not enough space.'))];
    baseOf(plugin).delay = () => waits.shift()!();
    const other = plugin.saveSettings({ focusChime: true });
    const on = desk.keepInNote(true).then(() => 'saved', () => 'failed');
    const study = plugin.saveSettings({ sections: { study: true } }).then(() => 'saved', () => 'failed');
    desk.update(graphs);
    desk.startFocus(10);
    await pass(10);
    await other;
    expect(plugin.settings.logFocusHistory).toBe(true); // Which is only how it looks.
    await pass(20);
    expect([await on, await study]).toEqual(['failed', 'failed']);
    desk.remind();
    await settle();
    expect(text(NOTE)).toBe(EMPTY.replace(/^deepWorkHours:.*$/m, 'deepWorkHours: 1'));
    const lines = ['- 10:00 50m #dsa Graphs', '- 10:50 10m #dsa Graphs'];
    expect(plugin.device.get('focus-log')).toMatchObject({ lines, pending: [] });
    expect(await desk.garden()).toHaveLength(2);
  });

  describe.each([
    ['the garden', { logFocusHistory: true }, { logFocusHistory: false }],
    ['Study', { sections: readSections({ study: true }) }, { sections: { study: false } }],
  ] as const)('from another device that turn on %s', (what, on, off) => {
    const none = { logFocusHistory: false, sections: readSections({ study: false }) };
    /** A session that has a minute to go, and what the other device does to the file. */
    const begin = async (more: Partial<MeridiemSettings>) => {
      const vault = await open({ ...none, ...more });
      vault.desk.update({ task: 'Graphs #dsa', subject: 'dsa' });
      vault.desk.press();
      await vi.advanceTimersByTimeAsync(49 * MIN);
      const base = baseOf(vault.plugin);
      const write = async (): Promise<void> => void (base.data = { ...((await base.loadData()) as object), ...on });
      const arrive = async (): Promise<Promise<void>[]> => {
        await write();
        return [vault.plugin.onExternalSettingsChange()];
      };
      return { ...vault, base, write, arrive };
    };

    it.each(['saved', 'failed'])('don’t undo that it was just turned off here, once that is %s', async (how) => {
      const { plugin, base, desk, text, arrive } = await begin(on);
      const waits = [after(10), after(20 * MIN, how === 'failed' ? new Error('Not enough space.') : undefined)];
      base.delay = () => waits.shift()!();
      const mine = plugin.saveSettings(off);
      await settle();
      const [first] = await arrive();
      await vi.advanceTimersByTimeAsync(20);
      await mine; // That is in the file now, and both together are on their way.
      const [second] = await arrive();
      await pass(2);
      expect(text(NOTE)).toContain('deepWorkHours: 0.85\n');
      expect(text(NOTE)).not.toContain('50m');
      await pass(20);
      await Promise.all([first, second]);
      desk.remind();
      await settle();
      // What the file has in the end is what counts.
      expect(plugin.settings).toMatchObject(base.data as object);
      if (how === 'saved') {
        expect(plugin.settings).toMatchObject(off);
        expect(text(NOTE)).not.toContain('50m');
      }
    });

    it.each(['before', 'after'])('wait until that is saved with what was changed here just %s', async (when) => {
      const { plugin, base, desk, text, write, arrive } = await begin({});
      const waits = when === 'before' ? [after(10), after(20 * MIN)] : [after(20 * MIN), after(10)];
      base.delay = () => waits.shift()?.() ?? Promise.resolve();
      if (when === 'after') await write(); // Obsidian only says so once this device is saving, too.
      const mine = plugin.saveSettings({ focusChime: false });
      await settle();
      const [other] = when === 'before' ? await arrive() : [plugin.onExternalSettingsChange()];
      await pass(2);
      expect(text(NOTE)).toContain('deepWorkHours: 0.85\n');
      expect(text(NOTE)).not.toContain('50m');
      await pass(60);
      await Promise.all([mine, other]);
      expect(base.data).toMatchObject({ ...on, focusChime: false });
      expect(plugin.settings).toMatchObject({ ...on, focusChime: false });
      desk.update({ task: 'Trees #dsa', subject: 'dsa' });
      desk.startFocus(25);
      await pass(25);
      expect(text(NOTE)).toMatch(what === 'Study' ? '## Study\n- 25m #dsa Trees\n' : /## Focus\n- 10:00 50m #dsa Graphs\n- .* 25m #dsa Trees\n/);
    });
  });

  it.each([{ logFocusHistory: false }, { sections: readSections({ study: false }) }])('from another device that turn something off count at once: %j', async (off) => {
    const both = { logFocusHistory: true, sections: readSections({ study: true }) };
    const { desk, plugin, text } = await open(both);
    desk.update({ task: 'Graphs #dsa', subject: 'dsa' });
    desk.press();
    await vi.advanceTimersByTimeAsync(49 * MIN);
    const base = baseOf(plugin);
    const waits = [after(10), after(20 * MIN)];
    base.delay = () => waits.shift()!();
    const mine = plugin.saveSettings({ focusChime: false });
    await settle();
    base.data = { ...((await base.loadData()) as object), ...off };
    const other = plugin.onExternalSettingsChange();
    await pass(2);
    expect(text(NOTE)!.match(/^- .*50m.*$/gm)).toEqual(['sections' in off ? '- 10:00 50m #dsa Graphs' : '- 50m #dsa Graphs']);
    await pass(20);
    await Promise.all([mine, other]);
    expect(base.data).toMatchObject({ ...both, ...off, focusChime: false });
  });

  it('from an early build hand over its key, also while something else is saved', async () => {
    const { plugin } = await open();
    const base = baseOf(plugin);
    const keep = vi.spyOn(plugin.device, 'setGeminiKey').mockReturnValue(true);
    vi.spyOn(plugin.device, 'geminiKey', 'get').mockReturnValue('');
    base.data = { ...((await base.loadData()) as object), geminiApiKey: 'test-key' };
    await plugin.saveSettings({ focusChime: false });
    expect(keep).toHaveBeenCalledExactlyOnceWith('test-key');
    expect(base.data).not.toHaveProperty('geminiApiKey');
  });

  describe('that can’t be read at the start', () => {
    const DAY = 'Journal/2027-01-06.md';
    const YESTERDAY = `Journal/${TODAY}.md`;
    const lines = ['- 09:00 25m #dsa Trees'];
    const entry = { at: '10:00', minutes: 50, planned: 50, status: 'completed', subject: 'dsa', text: 'Graphs' };
    const item = { id: 'a-1', day: TODAY, entry, hours: 0.85 };
    const log = { day: TODAY, lines, pending: [item] };
    const room = { day: '2027-01-06', done: 1, next: 'focus', last: null, task: 'Call home', place: { day: '2027-01-06', section: 'todo', nth: 0, twins: 1 }, subject: '', note: '' };

    const start = async (more: Partial<MeridiemSettings> = {}) => {
      vi.setSystemTime(new Date(2027, 0, 6, 9, 0));
      const saved: Saved = { 'meridiem-focus-log': copy(log), 'meridiem-focus-room': room };
      const vault = fakeVault({ ...settings, dailyFolder: 'Journal', logFocusHistory: true, ...more }, saved);
      await vault.add('.obsidian/plugins/m/data.json', '{');
      await vault.add(DAY, EMPTY);
      const load = vi.spyOn(baseOf(vault.plugin), 'loadData').mockRejectedValue(new Error('Busy.'));
      await vault.plugin.onload();
      return { ...vault, load, desk: vault.plugin.focus };
    };
    const ready = async ({ getReady }: { getReady: () => void }) => (getReady(), settle());

    it.each(['the room', 'another session', 'another device', 'a setting'])('leave every session where it is, until %s finds them', async (what) => {
      const vault = await start();
      const { desk, plugin, saved, paths, text, load, notices } = vault;
      await ready(vault);
      expect(notices).toEqual([expect.stringMatching(/Focus sessions wait on this device until then\.$/)]);
      expect(saved['meridiem-focus-log']).toEqual(log);
      expect((await desk.tasks()).pinned).toBeNull(); // In the wrong folder.
      desk.startFocus(10);
      await pass(10);
      expect(saved['meridiem-focus-log']).toMatchObject({ ...log, pending: [item, { hours: 0.15 }] });
      expect(await desk.garden()).toMatchObject([{ minutes: 10 }]); // The others are yesterday's.
      expect(desk.state.task).toBe('Call home');
      expect(paths()).toEqual(['.obsidian/plugins/m/data.json', DAY]);
      expect(text(DAY)).toBe(EMPTY);
      load.mockRestore();
      if (what === 'the room') desk.remind();
      if (what === 'another session') {
        desk.startFocus(5);
        await pass(5);
      }
      if (what === 'another device') await plugin.onExternalSettingsChange();
      if (what === 'a setting') await plugin.saveSettings({ focusChime: false });
      await settle();
      expect(paths()).toEqual(['.obsidian/plugins/m/data.json', DAY, YESTERDAY]);
      expect(text(YESTERDAY)).toContain('deepWorkHours: 0.85\n');
      expect(text(YESTERDAY)).toContain('## Study\n- 50m #dsa Graphs\n');
      expect(text(YESTERDAY)).toContain('- 10:00 50m #dsa Graphs\n');
      expect(text(YESTERDAY)).toContain(`${lines[0]}\n`);
      expect(text(DAY)).toMatch(/## Focus\n- 09:00 10m Call home\n/);
      expect(saved['meridiem-focus-log']).toMatchObject({ day: '2027-01-06', lines: [], pending: [] });
    });

    it('are tried again once the vault is ready', async () => {
      const vault = await start();
      vault.load.mockRestore();
      await ready(vault);
      expect(vault.plugin.settings.dailyFolder).toBe('Journal');
      expect(vault.text(YESTERDAY)).toContain('deepWorkHours: 0.85\n');
      expect(vault.paths()).not.toContain(`Daily/${TODAY}.md`);
    });

    it('are not the standard ones because the file is gone for a moment', async () => {
      const vault = await start();
      vault.load.mockResolvedValue(null);
      vi.spyOn(vault.plugin.app.vault.adapter, 'exists').mockResolvedValue(false);
      await ready(vault);
      await vault.plugin.onExternalSettingsChange();
      await settle();
      expect(vault.saved['meridiem-focus-log']).toEqual(log);
      expect(vault.paths()).toHaveLength(2);
      // Unless someone goes on without it.
      await vault.plugin.saveSettings({ dailyFolder: 'New', notePathPattern: 'YYYY-MM-DD' });
      await settle();
      expect(vault.text(`New/${TODAY}.md`)).toContain('deepWorkHours: 0.85\n');
    });

    it('decide where sessions go by what is saved, not by a folder that can’t be', async () => {
      const vault = await start();
      await ready(vault);
      const { plugin, desk, text, paths, load, saved } = vault;
      load.mockRestore();
      const waits = [after(10), after(20 * MIN, new Error('Not enough space.'))];
      baseOf(plugin).delay = () => waits.shift()!();
      const other = plugin.saveSettings({ focusChime: false });
      const folder = plugin.changeSettings({ dailyFolder: 'New', notePathPattern: '[Day] YYYY-MM-DD' });
      await vi.advanceTimersByTimeAsync(50);
      await other;
      expect(plugin.settings.dailyFolder).toBe('New'); // Which is only how it looks.
      const check = (): void => {
        expect(paths()).toEqual(['.obsidian/plugins/m/data.json', DAY, YESTERDAY]);
        expect(text(YESTERDAY)).toContain('deepWorkHours: 0.85\n');
        expect(text(YESTERDAY)).toContain('## Study\n- 50m #dsa Graphs\n');
        expect(text(YESTERDAY)).toContain(`${lines[0]}\n`);
        expect(text(YESTERDAY)).toContain('- 10:00 50m #dsa Graphs\n');
        expect(text(YESTERDAY)).not.toMatch(/Receipt|%%focus/);
        expect(saved['meridiem-focus-log']).toMatchObject({ lines: [], pending: [] });
      };
      check();
      desk.startFocus(10);
      await pass(10);
      expect(text(DAY)).toMatch(/## Focus\n- 09:00 10m/);
      expect(await desk.garden()).toMatchObject([{ minutes: 10 }]);
      await pass(20);
      await folder;
      expect(plugin.settings.dailyFolder).toBe('Journal');
      check();
    });

    it('count as known when only saving fails', async () => {
      const vault = await start();
      await ready(vault);
      vault.load.mockRestore();
      baseOf(vault.plugin).delay = () => Promise.reject(new Error('Not enough space.'));
      await vault.plugin.changeSettings({ dailyFolder: 'New' });
      await settle();
      expect(vault.text(YESTERDAY)).toContain('deepWorkHours: 0.85\n');
      expect(vault.paths()).toHaveLength(3);
    });
  });

  it('change one section or one length, and leave the others as another device has them', async () => {
    const { plugin } = await open({ defaultFocusMinutes: 50, shortBreakMinutes: 10 });
    const base = baseOf(plugin);
    const saved = (await base.loadData()) as MeridiemSettings;
    base.data = { ...saved, sections: { ...saved.sections, journal: true }, shortBreakMinutes: 7 };
    await plugin.saveSettings({ sections: { expenses: true } });
    await plugin.saveSettings({ defaultFocusMinutes: 30 });
    const expected = {
      sections: { schedule: false, study: true, expenses: true, journal: true, pictures: false },
      defaultFocusMinutes: 30,
      shortBreakMinutes: 7,
    };
    expect(base.data).toMatchObject(expected);
    expect(plugin.settings).toMatchObject(expected);
  });

  it('keep a section that another device turned on while one is saved here', async () => {
    const { plugin } = await open();
    const base = baseOf(plugin);
    const saved = (await base.loadData()) as MeridiemSettings;
    base.delay = after(20);
    const mine = plugin.saveSettings({ sections: { expenses: true } });
    await settle();
    base.data = { ...saved, sections: { ...saved.sections, journal: true } };
    const external = plugin.onExternalSettingsChange();
    await vi.advanceTimersByTimeAsync(100);
    await Promise.all([mine, external]);
    expect((base.data as MeridiemSettings).sections).toMatchObject({ study: true, expenses: true, journal: true });
    expect(plugin.settings.sections).toMatchObject({ study: true, expenses: true, journal: true });
  });

  it.each([
    ['nothing', () => Promise.resolve(null)],
    ['half a file', () => Promise.resolve('{')],
    ['an error', () => Promise.reject(new Error('Busy.'))],
  ])('that can’t be read are never written over: %s', async (_what, read) => {
    const vault = fakeVault({ ...settings, dailyFolder: 'Days' });
    await vault.add('.obsidian/plugins/m/data.json', '{');
    const base = baseOf(vault.plugin);
    const load = vi.spyOn(base, 'loadData').mockImplementation(read);
    await vault.plugin.onload();
    const problem = /^Meridiem can’t read its settings in data\.json/;
    expect(vault.notices).toEqual([expect.stringMatching(problem)]);
    await vault.plugin.changeSettings({ focusChime: true });
    expect(vault.notices).toEqual(Array(2).fill(expect.stringMatching(problem)));
    expect(base.data).toBeUndefined();
    expect(vault.plugin.settings.focusChime).toBe(false);
    load.mockRestore(); // It can be read now.
    await vault.plugin.changeSettings({ focusChime: true });
    expect(base.data).toMatchObject({ dailyFolder: 'Days', focusChime: true });
    expect(vault.plugin.settings).toMatchObject({ dailyFolder: 'Days', focusChime: true });
    // Nor does what another device did to the file take away what is in use.
    vi.spyOn(base, 'loadData').mockImplementation(read);
    await vault.plugin.onExternalSettingsChange();
    expect(vault.plugin.settings).toMatchObject({ dailyFolder: 'Days', focusChime: true });
    expect(vault.notices).toHaveLength(3);
  });

  it('wait for a file that is only being written, and let no error escape meanwhile', async () => {
    const { plugin, notices } = await open();
    const escaped = vi.fn();
    const { process } = globalThis as unknown as { process: Record<'on' | 'off', (name: string, run: () => void) => void> };
    process.on('unhandledRejection', escaped);
    const base = baseOf(plugin);
    base.delay = after(20);
    const mine = plugin.saveSettings({ focusChime: true });
    await settle();
    vi.spyOn(base, 'loadData').mockImplementationOnce(() => Promise.reject(new Error('Busy.')));
    const external = plugin.onExternalSettingsChange();
    await vi.advanceTimersByTimeAsync(5);
    vi.useRealTimers();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(escaped).not.toHaveBeenCalled();
    process.off('unhandledRejection', escaped);
    void mine;
    void external;
    expect(notices).toEqual([]);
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
    expect(notices.at(-1)).toMatch(/^The timer changed/);
  });

  it('leave a session paused that was paused while their task was looked for', async () => {
    const vault = await open();
    const { desk, link, notices } = vault;
    const letGo = holdTasks(vault);
    link({ do: 'start-focus', minutes: '30', task: 'graphs' });
    await settle();
    desk.startFocus(25);
    await pass(5);
    desk.press();
    letGo();
    await settle();
    expect(desk.timer.getState()).toMatchObject({ status: 'paused', durationSeconds: 1500 });
    expect(notices.at(-1)).toMatch(/^The timer changed/);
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
