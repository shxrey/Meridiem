import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TFile } from 'obsidian';
import { noteContent } from '../src/core/daily';
import { computeRollup } from '../src/core/rollups';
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

describe('optional sections', () => {
  const sections = { schedule: false, study: false, expenses: false, journal: false };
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
