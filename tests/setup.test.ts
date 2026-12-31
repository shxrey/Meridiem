import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeridiemSettings } from '../src/types';
import type { FakeDocument, FakeEl } from './fakes/dom';
import { newPage, type Plugin } from './fakes/obsidian';
import { fakeVault } from './fakes/vault';

const TODAY = '2027-01-05';
let page: FakeDocument;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2027, 0, 5, 10, 0) });
  page = newPage();
  vi.stubGlobal('activeDocument', page.body);
  vi.stubGlobal('sleep', (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  vi.stubGlobal('createSpan', () => page.body.createSpan());
  vi.stubGlobal('window', {
    setInterval: () => 0,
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

const wait = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const guide = (): FakeEl | null => page.body.querySelector('.mr-setup');
const button = (text: string): FakeEl =>
  guide()!.all('button').find((el) => el.text === text || el.all('span').some((span) => span.text === text))!;
const chosen = (): string[] =>
  guide()!.all('.mr-setup-option').flatMap((el) =>
    el.getAttribute('aria-pressed') === 'true' ? [el.querySelector('.mr-setup-option-name')!.text] : [],
  );

async function start(settings: Partial<MeridiemSettings> | null, before?: () => void) {
  const vault = fakeVault(settings);
  const { plugin } = vault;
  const base = plugin as unknown as Plugin;
  await plugin.onload();
  vi.spyOn(plugin.wallpapers, 'hasPack').mockResolvedValue(false);
  vi.spyOn(plugin.wallpapers, 'forDay').mockReturnValue(new Promise(() => undefined));
  before?.();
  vault.getReady();
  await wait(10);
  return { vault, plugin, base };
}

describe('the setup guide on a new install', () => {
  it('waits until a dialog that someone opened meanwhile is closed', async () => {
    let dialog!: FakeEl;
    const { vault } = await start(null, () => (dialog = page.body.createDiv({ cls: 'modal-container' })));
    await wait(5000);
    expect(guide()).toBeNull();
    expect(dialog.isConnected).toBe(true);
    expect(vault.saved).not.toHaveProperty('meridiem-setup-seen');
    dialog.remove();
    await wait(1000);
    expect(chosen()).toEqual(['Minimal', 'Matte charcoal']);
    expect(vault.saved['meridiem-setup-seen']).toBe(true);
  });

  it('stays away when someone changed a setting while it waited, or turned the plugin off', async () => {
    for (const act of ['save', 'unload']) {
      let dialog!: FakeEl;
      const { plugin } = await start(null, () => (dialog = page.body.createDiv({ cls: 'modal-container' })));
      if (act === 'save') await plugin.saveSettings({ showStatusBar: false });
      else plugin.onunload();
      dialog.remove();
      await wait(1000);
      expect(guide()).toBeNull();
    }
  });

  it('saves what is recommended when nobody chose anything, and opens today', async () => {
    const { base, vault, plugin } = await start(null);
    plugin.settings.showSleepAndWater = true;
    button('Save and open today').fire('click');
    await wait();
    expect(guide()).toBeNull();
    expect(base.data).toMatchObject({ theme: 'dark', showSleepAndWater: false });
    expect(vault.text(`Daily/${TODAY}.md`) ?? vault.paths().join()).toContain(TODAY);
  });
});

describe('a setup that can’t be saved', () => {
  it('stays open with every choice in it, changes nothing, and can be tried again', async () => {
    const { base, plugin, vault } = await start(null);
    const settings = structuredClone(plugin.settings);
    const save = vi.spyOn(base, 'saveData').mockRejectedValueOnce(new Error('Disk full.'));
    button('Student').fire('click');
    button('Light paper').fire('click');
    const open = button('Save and open today');
    open.fire('click');
    expect(open.disabled).toBe(true);
    await wait();
    expect(vault.notices).toEqual(["Meridiem couldn't save your choices. Try again."]);
    expect(plugin.settings).toEqual(settings);
    expect(vault.paths()).toEqual([]);
    expect(chosen()).toEqual(['Student', 'Light paper']);
    expect(open.disabled).toBe(false);
    open.fire('click');
    await wait();
    expect(save).toHaveBeenCalledTimes(2);
    expect(guide()).toBeNull();
    expect(plugin.settings).toMatchObject({ theme: 'light-paper', sections: { schedule: true } });
    expect(vault.paths()).toHaveLength(1);
  });
});

describe('the setup guide opened from Settings', () => {
  const synced = { theme: 'light-paper', sections: { journal: true, pictures: true } };
  const open = async () => {
    const all = await start({ theme: 'dark', logMealHistory: false, showSleepAndWater: false });
    all.plugin.openSetup();
    expect(chosen()).toEqual(['Minimal', 'Matte charcoal']);
    return {
      ...all,
      sync: async () => {
        (all.base.manifest as { settings: unknown }).settings = synced;
        await all.plugin.onExternalSettingsChange();
      },
    };
  };

  it('goes along with settings that come in from another device', async () => {
    const { plugin, base, sync } = await open();
    await sync();
    expect(chosen()).toEqual(['Light paper']);
    expect(guide()!.classes.has('mr-theme-light')).toBe(true);
    button('Save').fire('click');
    await wait();
    for (const settings of [plugin.settings, base.data]) expect(settings).toMatchObject(synced);
  });

  it('changes only what someone chose in it', async () => {
    const { plugin, sync } = await open();
    button('Matte charcoal').fire('click');
    await sync();
    button('Save').fire('click');
    await wait();
    expect(plugin.settings).toMatchObject({ ...synced, theme: 'dark' });
  });
});
