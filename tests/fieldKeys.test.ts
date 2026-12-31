import type { App, Plugin } from 'obsidian';
import { describe, expect, it } from 'vitest';
import { keepShortcutsOut } from '../src/ui/fieldKeys';
import { FakeDocument, type FakeEl } from './fakes/dom';
import { Plugin as FakePlugin, type Scope } from './fakes/obsidian';

/** A window with a note of ours in it, and fields of others around it. */
function openWindow() {
  const doc = new FakeDocument();
  const leaf = doc.body.createDiv({ cls: 'workspace-leaf' });
  const note = leaf.createDiv({ cls: 'mr-scope' });
  return {
    doc,
    answer: note.createEl('textarea', { cls: 'mr-answer-input' }),
    input: note.createEl('input', { cls: 'mr-input' }),
    stranger: leaf.createEl('input', { cls: 'mr-input' }),
  };
}

function start(docs: FakeDocument[]) {
  const scopes: Scope[] = [];
  let opened: (_: unknown, window: { document: FakeDocument }) => void = () => undefined;
  const workspace = {
    containerEl: { doc: docs[0] },
    iterateAllLeaves: (run: (leaf: unknown) => void) =>
      // Two leaves in every window.
      [...docs, ...docs].forEach((doc) => run({ getContainer: () => ({ doc }) })),
    on: (_name: string, run: typeof opened) => (opened = run),
  };
  const keymap = {
    pushScope: (scope: Scope) => scopes.push(scope),
    popScope: (scope: Scope) => scopes.includes(scope) && scopes.splice(scopes.indexOf(scope), 1),
  };
  const app = { scope: {}, keymap, workspace };
  keepShortcutsOut(app as unknown as App, new FakePlugin(app, {}) as unknown as Plugin);
  return {
    scopes,
    open: (document: FakeDocument) => opened(null, { document }),
    /** Whether a shortcut typed in a field is kept from the note behind it. */
    keeps: (field: FakeEl, key: string): boolean => {
      field.focus();
      const view = { document: field.doc };
      return scopes.length === 1 && scopes[0]!.press({ key, view }) === true;
    },
  };
}

describe('shortcuts typed in a field of ours', () => {
  it('stay out of the note, except for the ones that go somewhere else', () => {
    const { doc, answer, input } = openWindow();
    const { scopes, keeps } = start([doc]);
    expect([keeps(answer, 'l'), keeps(input, 'b')]).toEqual([true, true]);
    expect([keeps(answer, 'p'), keeps(answer, 'Tab')]).toEqual([false, false]);
    answer.blur();
    expect(scopes).toEqual([]);
  });

  it('are heard once in windows that were open before the plugin was turned on, and in new ones', () => {
    const [main, before, after] = [openWindow(), openWindow(), openWindow()];
    const { open, keeps } = start([main.doc, before.doc]);
    expect(keeps(before.answer, 'l')).toBe(true);
    open(before.doc);
    expect(before.doc.listeners).toHaveLength(2);
    before.answer.blur();
    expect(keeps(after.answer, 'l')).toBe(false);
    open(after.doc);
    after.answer.blur();
    expect(keeps(after.answer, 'l')).toBe(true);
  });

  it('are left alone in a field of another plugin that has the same name', () => {
    const { doc, stranger } = openWindow();
    const { scopes, keeps } = start([doc]);
    expect(keeps(stranger, 'l')).toBe(false);
    expect(scopes).toEqual([]);
  });
});
