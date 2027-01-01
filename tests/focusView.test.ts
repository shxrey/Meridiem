import type { WorkspaceLeaf } from 'obsidian';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteContent } from '../src/core/daily';
import { readSections } from '../src/core/sections';
import { MeridiemFocusView } from '../src/ui/focusView';
import type { FakeDocument, FakeEl } from './fakes/dom';
import { newPage, Notice } from './fakes/obsidian';
import { fakeVault } from './fakes/vault';

const TODAY = '2027-01-05';
const NOTE = `Daily/${TODAY}.md`;
const MIN = 60_000;
const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);
let page: FakeDocument;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2027, 0, 5, 10, 0) });
  page = newPage();
  vi.stubGlobal('createSpan', () => page.body.createSpan());
  vi.stubGlobal('createFragment', (fill: (el: FakeEl) => void) => {
    const el = page.body.createDiv();
    fill(el);
    return el;
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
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

async function openRoom() {
  const vault = fakeVault({
    notePathPattern: 'YYYY-MM-DD',
    dailyFolder: 'Daily',
    sections: readSections({ study: true }),
  });
  await vault.plugin.onload();
  await vault.add(NOTE, noteContent(TODAY).replace('## To-Do\n', '## To-Do\n- [ ] Graphs #dsa\n- [ ] Call home\n'));
  vault.getReady();
  const host = { ...vault.host, getAccentFor: () => Promise.resolve({ accent: '', glow: '', rgb: '', paperRgb: '' }) };
  const view = new MeridiemFocusView({ app: vault.plugin.app } as unknown as WorkspaceLeaf, host, vault.plugin);
  await view.onOpen();
  await settle();
  const room = view.contentEl as unknown as FakeEl;
  const [subject, note, add] = ['.mr-room-work input', '.mr-room-add input'].flatMap((where) => room.all(where)) as [
    FakeEl,
    FakeEl,
    FakeEl,
  ];
  return { ...vault, view, room, subject, note, add, desk: vault.plugin.focus };
}

describe('the focus room', () => {
  it('logs a session with the subject that is still being typed', async () => {
    const { desk, subject, note, text } = await openRoom();
    desk.press();
    note.type('BFS');
    subject.focus();
    subject.type(' #DSA');
    await vi.advanceTimersByTimeAsync(50 * MIN + 300);
    expect(page.activeElement).toBe(subject); // Nobody left the field.
    expect(text(NOTE)).toContain('- 50m #dsa BFS\n');
    expect([subject.value, note.value]).toEqual(['dsa', '']);
  });

  it('waits until a character is put together, and tidies up when the field is left', async () => {
    const { desk, view, subject } = await openRoom();
    subject.focus();
    subject.value = 'ग';
    subject.fire('input', { isComposing: true });
    expect(desk.state.subject).toBe('');
    desk.update({ note: 'x' });
    await view.refresh();
    expect(subject.value).toBe('ग');
    subject.value = 'गणित';
    subject.fire('compositionend');
    expect(desk.state.subject).toBe('गणित');
    subject.type('#DSA ');
    expect(desk.state.subject).toBe('#DSA ');
    subject.fire('change');
    expect([desk.state.subject, subject.value]).toEqual(['dsa', 'dsa']);
    subject.type('42');
    subject.fire('change');
    expect([desk.state.subject, subject.value]).toEqual(['', '']);
  });

  it('ticks a task off once, and gives the button back when it couldn’t', async () => {
    const { room, broken, text, plugin, notices } = await openRoom();
    const find = (): FakeEl => room.all('button.mr-room-tick')[0]!;
    const tick = vi.spyOn(plugin.notes, 'completeTask');
    broken.add('notes');
    const button = find();
    button.fire('click');
    expect(button.disabled).toBe(true);
    await settle();
    expect(button.disabled).toBe(false);
    expect(notices.at(-1)).toMatch(/couldn't tick that off/);
    broken.clear();
    find().fire('click');
    find().fire('click');
    await settle();
    expect(tick).toHaveBeenCalledTimes(2);
    expect(text(NOTE)).toContain('- [x] Graphs #dsa\n- [ ] Call home\n');
    expect(room.all('button.mr-room-tick')).toHaveLength(1);
  });

  it('can add a task again that wasn’t saved, next to a new one that is being typed', async () => {
    const { add, broken, text, notices } = await openRoom();
    const send = (): void => add.fire('keydown', { key: 'Enter' });
    broken.add('notes');
    add.type('Buy milk');
    send();
    await settle();
    expect(add.value).toBe('Buy milk'); // Back where it was.
    send();
    add.type('Pay re');
    await settle();
    expect(add.value).toBe('Pay re');
    expect(notices.at(-1)).toBe("Meridiem couldn't add “Buy milk”.");
    broken.clear();
    Notice.button!.fire('click');
    await settle();
    expect(add.value).toBe('Pay re');
    expect(text(NOTE)!.split('- [ ] Buy milk\n')).toHaveLength(2);
  });
});
