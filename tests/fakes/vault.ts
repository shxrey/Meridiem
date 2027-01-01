import type { App } from 'obsidian';
import { vi } from 'vitest';
import MeridiemPlugin from '../../src/main';
import type { MeridiemSettings } from '../../src/types';
import type { AlmanacHost } from '../../src/ui/almanacView';
import type { CaptureHost } from '../../src/ui/captureModal';
import { Notice, TFile, type Plugin } from './obsidian';

type Values = Record<string, unknown>;

/** Reads and writes `key: value` lines, which is all these tests need of YAML. */
const readValues = (text: string): Values => {
  const block = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
  const pairs = [...block.matchAll(/^(\w+):[ ]?(.*)$/gm)].map(([, key, value]): [string, unknown] => {
    try {
      return [key!, value === '' ? null : JSON.parse(value!)];
    } catch {
      return [key!, value];
    }
  });
  return Object.fromEntries(pairs);
};

const writeValues = (text: string, before: Values, after: Values): string => {
  let next = text;
  for (const [key, value] of Object.entries(after)) {
    if (JSON.stringify(before[key]) === JSON.stringify(value)) continue;
    const line = `${key}: ${JSON.stringify(value)}`;
    const old = new RegExp(`^${key}:.*$`, 'm');
    next = old.test(next) ? next.replace(old, line) : next.replace(/\n---/, `\n${line}\n---`);
  }
  return next;
};

/**
 * Enough of a vault to run the whole plugin: files, properties, and a layout that gets ready.
 * Without settings it is a vault that never had any.
 */
export function fakeVault(
  settings: Partial<MeridiemSettings> | null = {},
  saved: Values = {},
  /** Called whenever something reaches the disk, which is when everything can also end. */
  onDisk: (files: Record<string, string>) => void = () => undefined,
) {
  const files = new Map<string, { file: TFile; text: string }>();
  const folders = new Set<string>();
  const waiting: (() => void)[] = [];
  /** What goes wrong from now on. A full `device` can still clear things, and a `locked` one can't. */
  const broken = new Set<'photos' | 'notes' | 'device' | 'locked'>();
  const listeners = new Map<string, (...args: unknown[]) => void>();
  let ready = false;
  /** Like a real disk, every step takes a moment, so two callers can get in each other's way. */
  const moment = (): Promise<void> => new Promise((resolve) => queueMicrotask(resolve));
  const dump = () => Object.fromEntries([...files].map(([path, { text }]) => [path, text]));
  const at = (file: TFile) => files.get(file.path)!;
  const process = async (file: TFile, change: (text: string) => string): Promise<string> => {
    await moment();
    if (broken.has('notes')) throw new Error('Not enough space.');
    const entry = at(file);
    entry.text = change(entry.text);
    file.stat = { mtime: file.stat.mtime + 1 };
    onDisk(dump());
    return entry.text;
  };
  const read = async (file: TFile): Promise<string> => {
    await moment();
    return at(file).text;
  };
  const create = async (path: string, text: string): Promise<TFile> => {
    await moment();
    if (files.has(path)) throw new Error('File already exists.');
    const [folder, name] = [path.replace(/\/?[^/]*$/, ''), path.replace(/^.*\//, '')];
    const [, basename, extension] = /^(.*)\.(\w+)$/.exec(name)!;
    const file = Object.assign(new TFile(), { path, basename, extension, parent: { path: folder } });
    files.set(path, { file, text });
    return file;
  };
  const on = (name: string, run: (...args: unknown[]) => void) => listeners.set(name, run);
  const app = {
    vault: {
      configDir: '.obsidian',
      on,
      process,
      create,
      createBinary: (path: string, data: ArrayBuffer) =>
        broken.has('photos')
          ? Promise.reject(new Error('Not enough space.'))
          : create(path, new TextDecoder('latin1').decode(data)),
      adapter: { exists: (path: string) => Promise.resolve(files.has(path)) },
      getFileByPath: (path: string) => files.get(path)?.file ?? null,
      getFolderByPath: (path: string) => (folders.has(path) ? {} : null),
      createFolder: async (path: string) => void folders.add(path),
      getMarkdownFiles: () =>
        [...files.values()].map(({ file }) => file).filter(({ path }) => path.endsWith('.md')),
      read,
      cachedRead: read,
    },
    fileManager: {
      getAvailablePathForAttachment: (name: string) => Promise.resolve(`Attachments/${name}`),
      generateMarkdownLink: ({ path }: TFile) => `[[${path}]]`,
      processFrontMatter: (file: TFile, change: (values: Values) => void) =>
        process(file, (text) => {
          const values = readValues(text);
          change(values);
          return writeValues(text, readValues(text), values);
        }),
    },
    metadataCache: { on, getFileCache: (file: TFile) => ({ frontmatter: readValues(at(file).text) }) },
    workspace: {
      get layoutReady() {
        return ready;
      },
      on,
      containerEl: { doc: {} },
      iterateAllLeaves: () => undefined,
      updateOptions: () => undefined,
      getLeavesOfType: () => [],
      getActiveViewOfType: () => null,
      getLeaf: () => ({ openFile: () => Promise.resolve() }),
      onLayoutReady: (run: () => void) => void (ready ? run() : waiting.push(run)),
    },
    loadLocalStorage: (key: string) => saved[key] ?? null,
    saveLocalStorage: (key: string, value: unknown) => {
      // Like Obsidian, which doesn't say that there was no space.
      if (broken.has('locked') || (broken.has('device') && value !== null)) return;
      saved[key] = JSON.parse(JSON.stringify(value));
      onDisk(dump());
    },
  };
  Notice.shown = [];
  const plugin = new MeridiemPlugin(app as unknown as App, { version: '0', id: 'm', settings } as never);
  const base = plugin as unknown as Plugin;
  return {
    plugin,
    saved,
    broken,
    paths: () => [...files.keys()],
    notices: Notice.shown,
    timer: () => plugin.focus.timer,
    /** What the Review and the sidebar are given to work with. */
    host: (plugin as unknown as { buildAlmanacHost: () => AlmanacHost }).buildAlmanacHost(),
    /** What Quick capture saves with. */
    captureHost: () => (plugin as unknown as { buildCaptureHost: () => CaptureHost }).buildCaptureHost(),
    /** Counts how often open reviews are told to look again, from now on. */
    countRefreshes: () => {
      const inside = plugin as unknown as { refreshViews: () => void };
      const spy = vi.spyOn(inside, 'refreshViews');
      return () => spy.mock.calls.length;
    },
    link: (params: Record<string, string>) => base.link(params),
    command: (id: string) => base.commands.get(id)!(),
    getReady: () => {
      ready = true;
      for (const run of waiting.splice(0)) run();
    },
    add: create,
    remove: (path: string) => files.delete(path),
    /** What Obsidian waits for before it closes. */
    quit: () => {
      const waits: Promise<unknown>[] = [];
      listeners.get('quit')!({ addPromise: (promise: Promise<unknown>) => waits.push(promise) });
      return Promise.all(waits);
    },
    text: (path: string) => files.get(path)?.text,
    /** What Obsidian says when a file changes on disk. */
    touch: (path: string) => listeners.get('modify')!(files.get(path)!.file),
    /** What Obsidian says once it has read a file again. */
    reread: (path: string, text: string) => listeners.get('changed')!(files.get(path)!.file, text),
  };
}
