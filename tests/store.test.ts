import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FrontmatterStore } from '../src/vault/store';

type Disk = Record<string, unknown>;

function setup(writeMs = 50) {
  const file = { disk: { weight: null, note: 'kept' } as Disk };
  const calls: Disk[] = [];
  const errors: unknown[] = [];
  let active = 0;
  let failNext = false;
  const store = new FrontmatterStore<typeof file>({
    delay: 400,
    onError: (_file, error) => errors.push(error),
    write: async (target, change) => {
      active += 1;
      expect(active).toBe(1); // Writes to one file must never overlap.
      const next = { ...target.disk };
      await new Promise((resolve) => setTimeout(resolve, writeMs));
      active -= 1;
      if (failNext) {
        failNext = false;
        throw new Error('disk busy');
      }
      change(next);
      target.disk = next;
      calls.push({ ...next });
    },
  });
  return { file, store, calls, errors, fail: () => (failNext = true) };
}

const current = () => Promise.resolve(true);
const outdated = () => Promise.resolve(false);

describe('FrontmatterStore', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('turns a burst of keystrokes into one write with every digit', async () => {
    const { file, store, calls } = setup();
    for (const typed of [1, 12, 124, 1243, 12431]) {
      store.set(file, { steps: typed });
      await vi.advanceTimersByTimeAsync(40);
    }
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toHaveLength(1);
    expect(file.disk).toEqual({ weight: null, note: 'kept', steps: 12431 });
  });

  it('keeps typing that arrives during a slow write', async () => {
    const { file, store, calls } = setup(1000);
    store.set(file, { steps: 12 });
    await vi.advanceTimersByTimeAsync(600); // The first write is now in flight.
    store.set(file, { steps: 12431, weight: 71.4 });
    const saved = store.flush(file);
    await vi.advanceTimersByTimeAsync(5000);
    await saved;
    expect(calls).toHaveLength(2);
    expect(file.disk).toMatchObject({ steps: 12431, weight: 71.4 });
  });

  it('never loses the last value under random typing and slow disks', async () => {
    let seed = 7;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 25; round += 1) {
      const { file, store } = setup(Math.floor(random() * 900));
      const last: Disk = {};
      for (let key = 0; key < 60; key += 1) {
        const field = ['weight', 'steps', 'caloriesIn'][Math.floor(random() * 3)]!;
        last[field] = Math.floor(random() * 100000);
        store.set(file, { [field]: last[field] });
        if (random() < 0.1) void store.flush(file);
        await vi.advanceTimersByTimeAsync(Math.floor(random() * 700));
      }
      expect(store.overlay(file)).toMatchObject(last);
      const saved = store.flushAll();
      await vi.advanceTimersByTimeAsync(5000);
      await saved;
      expect(file.disk).toMatchObject(last);
    }
  });

  it('shows the newest value until the metadata cache catches up', async () => {
    const { file, store } = setup();
    expect(store.overlay(file)).toEqual({});
    store.set(file, { steps: 5 });
    expect(store.overlay(file)).toEqual({ steps: 5 });
    await vi.advanceTimersByTimeAsync(420);
    expect(store.overlay(file)).toEqual({ steps: 5 });
    await vi.advanceTimersByTimeAsync(100);
    expect(store.overlay(file)).toEqual({ steps: 5 });
    await store.settle(file, current);
    expect(store.overlay(file)).toEqual({});
  });

  it('keeps unsaved typing when the cache settles early', async () => {
    const { file, store } = setup();
    store.set(file, { steps: 5 });
    await store.settle(file, current);
    expect(store.overlay(file)).toEqual({ steps: 5 });
  });

  it('reports a failed write, keeps the value and saves it on the next flush', async () => {
    const { file, store, errors, fail } = setup();
    fail();
    store.set(file, { steps: 5 });
    await vi.advanceTimersByTimeAsync(500);
    expect(errors).toHaveLength(1);
    expect(store.overlay(file)).toEqual({ steps: 5 });
    const saved = store.flush(file);
    await vi.advanceTimersByTimeAsync(100);
    await saved;
    expect(file.disk).toMatchObject({ steps: 5 });
  });

  it('drops a deleted file’s queue and ignores files it has never seen', async () => {
    const { file, store, calls } = setup();
    store.set(file, { steps: 5 });
    store.forget(file);
    store.forget(file);
    await store.settle(file, current);
    await store.flush(file);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(0);
  });

  it('keeps files independent', async () => {
    const { file, store } = setup();
    const other = { disk: {} as Disk };
    store.set(file, { steps: 1 });
    store.set(other, { steps: 2 });
    await vi.advanceTimersByTimeAsync(40);
    const saved = store.flush(file);
    await vi.advanceTimersByTimeAsync(60);
    await saved;
    expect(file.disk).toMatchObject({ steps: 1 });
    expect(other.disk).toEqual({});
  });

  it('uses a short default delay', async () => {
    const write = vi.fn(() => Promise.resolve());
    const store = new FrontmatterStore<object>({ write, onError: vi.fn() });
    store.set({}, { steps: 1 });
    await vi.advanceTimersByTimeAsync(400);
    expect(write).toHaveBeenCalledOnce();
  });

  it('adds to what the file holds now, after anything already typed', async () => {
    const { file, store, calls } = setup();
    const add = (amount: number) =>
      store.amend(file, (now) => ({ caloriesIn: Number(now.caloriesIn ?? 0) + amount }));
    file.disk.caloriesIn = 1800; // Synced in from a phone; no cache knows about it yet.
    store.set(file, { steps: 5 });
    const both = Promise.all([add(450), add(200)]);
    await vi.advanceTimersByTimeAsync(300);
    expect(await both).toEqual([{ caloriesIn: 2250 }, { caloriesIn: 2450 }]);
    expect(file.disk).toMatchObject({ steps: 5, caloriesIn: 2450 });
    expect(calls).toHaveLength(3);
    expect(store.overlay(file)).toEqual({ steps: 5, caloriesIn: 2450 });
  });

  it('says so when an addition could not be saved, and does not retry it later', async () => {
    const { file, store, errors, fail } = setup();
    fail();
    const failed = expect(store.amend(file, () => ({ caloriesIn: 1 }))).rejects.toThrow('disk busy');
    await vi.advanceTimersByTimeAsync(100);
    await failed;
    expect(errors).toHaveLength(0); // The caller reports it.
    await store.flush(file);
    expect(file.disk).not.toHaveProperty('caloriesIn');
  });

  it('gives up on an addition when the typing before it cannot be saved', async () => {
    const { file, store, fail } = setup();
    fail();
    store.set(file, { steps: 5 });
    const failed = expect(store.amend(file, () => ({ caloriesIn: 1 }))).rejects.toThrow('disk busy');
    await vi.advanceTimersByTimeAsync(100);
    await failed;
    expect(store.overlay(file)).toEqual({ steps: 5 });
  });

  it('tells the caller whether a flush saved everything', async () => {
    const { file, store, fail } = setup();
    expect(await store.flush(file)).toBe(true);
    fail();
    store.set(file, { steps: 5 });
    const first = store.flush(file);
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toBe(false);
    const second = store.flush(file);
    await vi.advanceTimersByTimeAsync(100);
    expect(await second).toBe(true);
  });

  it('writes a change that arrives just as the last one finishes', async () => {
    for (let gap = 0; gap < 8; gap += 1) {
      const saved: Record<string, unknown> = {};
      const store = new FrontmatterStore<object>({
        write: (_file, change) => Promise.resolve(change(saved)),
        onError: () => undefined,
      });
      const file = {};
      await store.amend(file, () => ({ first: 1 }));
      for (let step = 0; step < gap; step += 1) await Promise.resolve();
      store.set(file, { typed: 1 });
      void store.amend(file, () => ({ second: 2 }));
      for (let step = 0; step < 40; step += 1) await Promise.resolve();
      expect(saved, `${gap} steps later`).toEqual({ first: 1, typed: 1, second: 2 });
    }
  });

  it('writes in the order things were asked for, so a value typed after an addition wins', async () => {
    const { file, store } = setup();
    file.disk.steps = 50;
    const busy = store.amend(file, () => ({ weight: 70 })); // Something else is being written.
    const added = store.amend(file, (now) => ({ steps: Number(now.steps) + 20 }));
    store.set(file, { steps: 100 });
    expect(store.overlay(file)).toMatchObject({ steps: 100 });
    const later = store.amend(file, (now) => ({ steps: Number(now.steps) + 1 }));
    await vi.advanceTimersByTimeAsync(1000);
    await busy;
    expect(await added).toEqual({ steps: 70 });
    expect(await later).toEqual({ steps: 101 });
    expect(file.disk).toMatchObject({ steps: 101 });
  });

  it('keeps later typing on top when an earlier write fails', async () => {
    const { file, store, fail } = setup();
    fail();
    store.set(file, { steps: 1, weight: 70 });
    const added = expect(store.amend(file, () => ({ caloriesIn: 1 }))).rejects.toThrow('disk busy');
    store.set(file, { steps: 2 });
    await vi.advanceTimersByTimeAsync(100);
    await added;
    expect(store.overlay(file)).toEqual({ steps: 2, weight: 70 });
    void store.flush(file);
    await vi.advanceTimersByTimeAsync(100);
    expect(file.disk).toEqual({ steps: 2, weight: 70, note: 'kept' });
  });

  it('keeps a newer value on screen when the cache reports an older version of the file', async () => {
    const { file, store } = setup();
    store.set(file, { steps: 1 });
    void store.flush(file);
    await vi.advanceTimersByTimeAsync(100);
    store.set(file, { steps: 2 });
    void store.flush(file);
    await vi.advanceTimersByTimeAsync(100);
    await store.settle(file, outdated); // About the first write, but late.
    expect(store.overlay(file)).toEqual({ steps: 2 });
    await store.settle(file, current);
    expect(store.overlay(file)).toEqual({});
  });

  it('keeps a value that is written while the cache is being compared', async () => {
    const { file, store } = setup();
    store.set(file, { steps: 1 });
    void store.flush(file);
    await vi.advanceTimersByTimeAsync(100);
    const settled = store.settle(file, async () => {
      store.set(file, { steps: 2 });
      await store.flush(file);
      return true;
    });
    await vi.advanceTimersByTimeAsync(100);
    await settled;
    expect(store.overlay(file)).toEqual({ steps: 2 });
  });

  it('says a flush failed when an addition in it could not be saved', async () => {
    const { file, store, fail } = setup();
    fail();
    const failed = expect(store.amend(file, () => ({ caloriesIn: 1 }))).rejects.toThrow('disk busy');
    store.set(file, { steps: 5 });
    const flushed = store.flush(file);
    await vi.advanceTimersByTimeAsync(200);
    await failed;
    expect(await flushed).toBe(false);
    expect(file.disk).toMatchObject({ steps: 5 });
    expect(await store.flush(file)).toBe(true);
  });

  it('stops writing to a file that was deleted, and says so to whoever is waiting', async () => {
    const { file, store, calls, errors } = setup();
    const first = store.amend(file, () => ({ caloriesIn: 1 }));
    const second = expect(store.amend(file, () => ({ caloriesIn: 2 }))).rejects.toThrow('deleted');
    store.set(file, { steps: 5 });
    const flushed = store.flush(file);
    await vi.advanceTimersByTimeAsync(10); // The first write is under way.
    store.forget(file);
    await vi.advanceTimersByTimeAsync(1000);
    await first;
    await second;
    expect(await flushed).toBe(false);
    expect(calls).toHaveLength(1);
    expect(errors).toEqual([]);
    expect(store.overlay(file)).toEqual({});
  });

  it('does not report or keep a write that failed because its file was deleted', async () => {
    const { file, store, errors, fail } = setup();
    fail();
    store.set(file, { steps: 5 });
    const flushed = store.flush(file);
    await vi.advanceTimersByTimeAsync(10);
    store.forget(file);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await flushed).toBe(false);
    expect(errors).toEqual([]);
  });
});
