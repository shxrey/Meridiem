import { Scope, type App, type Plugin } from 'obsidian';

/** In a note, in a part of it that is ours, and in the focus room. Other plugins can have fields with these names. */
const FIELDS = ['.mr-alias', '.mr-input', '.mr-answer-input', '.mr-room-input']
  .map((field) => `.workspace-leaf .mr-scope ${field}`)
  .join();
/** Obsidian's own shortcuts for getting around, which leave the note as it is. */
const APP_KEYS = /^(?:[,nopqtw]|tab|f\d+)$/i;

const isField = (el: unknown): boolean => !!(el as Element | null)?.matches?.(FIELDS);

/**
 * Keeps the editor's shortcuts out of the fields we put in a note. Obsidian would run them on the
 * note behind the field, at a cursor nobody can see. Its dialogs keep shortcuts out the same way.
 */
export function keepShortcutsOut(app: App, plugin: Plugin): void {
  const { keymap, workspace } = app;
  const scope = new Scope(app.scope);
  const leave = (): void => keymap.popScope(scope);
  scope.register(null, null, ({ key, view }) => {
    if (isField(view?.document.activeElement)) return APP_KEYS.test(key) ? undefined : true;
    leave(); // The field went away while someone was in it, which no event tells.
    return undefined;
  });
  const heard = new WeakSet<Document>();
  const listen = (doc: Document): void => {
    if (heard.has(doc)) return;
    heard.add(doc);
    plugin.registerDomEvent(doc, 'focusin', ({ target }) => {
      leave();
      if (isField(target)) keymap.pushScope(scope);
    });
    plugin.registerDomEvent(doc, 'focusout', leave);
  };
  listen(workspace.containerEl.doc);
  // Windows that were there before the plugin was turned on, and those that come later.
  workspace.iterateAllLeaves((leaf) => listen(leaf.getContainer().doc));
  plugin.registerEvent(workspace.on('window-open', (_, { document }) => listen(document)));
  plugin.register(leave);
}
