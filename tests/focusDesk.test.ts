import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteContent } from '../src/core/daily';
import { readSections } from '../src/core/sections';
import type { MeridiemSettings } from '../src/types';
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
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function open(more: Partial<MeridiemSettings> = {}, saved: Record<string, unknown> = {}) {
  const vault = fakeVault({ ...settings, ...more }, saved);
  await vault.plugin.onload();
  vault.getReady();
  await vault.add(NOTE, noteContent(TODAY).replace('## To-Do\n', '## To-Do\n- [ ] Graphs #dsa\n- [ ] Call home\n'));
  await settle();
  return { ...vault, desk: vault.plugin.focus };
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

  it('says so when a line can’t be written, and keeps the plant', async () => {
    const { desk, broken, notices } = await open();
    desk.update({ subject: 'dsa' });
    desk.press();
    broken.add('notes');
    await pass(50);
    expect(notices).toContain("Meridiem couldn't log 0.85 h of focus. Add it to Deep work by hand.");
    expect(notices.at(-1)).toMatch(/^Meridiem couldn't add this line to the note: 10:00 50m #dsa/);
    expect(await desk.garden()).toHaveLength(1);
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

  it('stays on the device when the note can’t be written', async () => {
    const { desk, broken, notices } = await open();
    desk.press();
    await pass(50);
    broken.add('notes');
    await desk.keepInNote(true);
    expect(notices.at(-1)).toMatch(/still in the garden/);
    expect(await desk.garden()).toHaveLength(1);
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
