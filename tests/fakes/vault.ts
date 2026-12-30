import type { App } from 'obsidian';
import { vi } from 'vitest';
import MeridiemPlugin from '../../src/main';
import type { MeridiemSettings } from '../../src/types';
import type { AlmanacHost } from '../../src/ui/almanacView';
import type { CaptureHost } from '../../src/ui/captureModal';
import type { FocusTimer } from '../../src/ui/timer';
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

/** Enough of a vault to run the whole plugin: files, properties, and a layout that gets ready. */
export function fakeVault(settings: Partial<MeridiemSettings> = {}, saved: Values = {}) {
  const files = new Map<string, { file: TFile; text: string }>();
  const folders = new Set<string>();
  const waiting: (() => void)[] = [];
  const listeners = new Map<string, (...args: unknown[]) => void>();
  let ready = false;
  /** Like a real disk, every step takes a moment, so two callers can get in each other's way. */
  const moment = (): Promise<void> => new Promise((resolve) => queueMicrotask(resolve));
  const at = (file: TFile) => files.get(file.path)!;
  const process = async (file: TFile, change: (text: string) => string): Promise<string> => {
    await moment();
    const entry = at(file);
    entry.text = change(entry.text);
    file.stat = { mtime: file.stat.mtime + 1 };
    return entry.text;
  };
  const on = (name: string, run: (...args: unknown[]) => void) => listeners.set(name, run);
  const app = {
    vault: {
      configDir: '.obsidian',
      on,
      process,
      getFileByPath: (path: string) => files.get(path)?.file ?? null,
      getFolderByPath: (path: string) => (folders.has(path) ? {} : null),
      createFolder: async (path: string) => void folders.add(path),
      getMarkdownFiles: () => [...files.values()].map(({ file }) => file),
      cachedRead: async (file: TFile) => {
        await moment();
        return at(file).text;
      },
      create: async (path: string, text: string) => {
        await moment();
        if (files.has(path)) throw new Error('File already exists.');
        const file = Object.assign(new TFile(), { path, basename: path.replace(/^.*\/|\.md$/g, '') });
        files.set(path, { file, text });
        return file;
      },
    },
    fileManager: {
      processFrontMatter: (file: TFile, change: (values: Values) => void) =>
        process(file, (text) => {
          const values = readValues(text);
          change(values);
          return writeValues(text, readValues(text), values);
        }),
    },
    metadataCache: { on, getFileCache: (file: TFile) => ({ frontmatter: readValues(at(file).text) }) },
    workspace: {
      on,
      containerEl: { doc: {} },
      getLeavesOfType: () => [],
      getLeaf: () => ({ openFile: () => Promise.resolve() }),
      onLayoutReady: (run: () => void) => void (ready ? run() : waiting.push(run)),
    },
    loadLocalStorage: (key: string) => saved[key] ?? null,
    saveLocalStorage: (key: string, value: unknown) => void (saved[key] = value),
  };
  Notice.shown = [];
  const plugin = new MeridiemPlugin(app as unknown as App, { version: '0', id: 'm', settings } as never);
  const base = plugin as unknown as Plugin;
  return {
    plugin,
    saved,
    notices: Notice.shown,
    timer: () => (plugin as unknown as { timer: FocusTimer }).timer,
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
    add: async (path: string, text: string) => app.vault.create(path, text),
    text: (path: string) => files.get(path)?.text,
    /** What Obsidian says once it has read a file again. */
    reread: (path: string, text: string) => listeners.get('changed')!(files.get(path)!.file, text),
  };
}
