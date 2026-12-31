import { Scope, type App, type Plugin } from 'obsidian';

const FIELDS = ['.mr-alias', '.mr-input', '.mr-answer-input'].map((field) => `.workspace-leaf ${field}`).join();
/** Obsidian's own shortcuts for getting around, which leave the note as it is. */
const APP_KEYS = /^(?:[,nopqtw]|tab|f\d+)$/i;

const isField = (el: unknown): boolean => !!(el as Element | null)?.matches?.(FIELDS);

/**
 * Keeps the editor's shortcuts out of the fields we put in a note. Obsidian would run them on the
 * note behind the field, at a cursor nobody can see. Its dialogs keep shortcuts out the same way.
 */
export function keepShortcutsOut(app: App, plugin: Plugin): void {
  const scope = new Scope(app.scope);
  const leave = (): void => app.keymap.popScope(scope);
  scope.register(null, null, ({ key, view }) => {
    if (isField(view?.document.activeElement)) return APP_KEYS.test(key) ? undefined : true;
    leave(); // The field went away while someone was in it, which no event tells.
    return undefined;
  });
  const listen = (doc: Document): void => {
    plugin.registerDomEvent(doc, 'focusin', ({ target }) => {
      leave();
      if (isField(target)) app.keymap.pushScope(scope);
    });
    plugin.registerDomEvent(doc, 'focusout', leave);
  };
  listen(app.workspace.containerEl.doc);
  plugin.registerEvent(app.workspace.on('window-open', (_, { document }) => listen(document)));
  plugin.register(leave);
}
