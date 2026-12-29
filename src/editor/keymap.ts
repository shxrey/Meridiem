import { completionStatus } from '@codemirror/autocomplete';
import { isolateHistory } from '@codemirror/commands';
import { Prec, type Extension } from '@codemirror/state';
import { keymap, type EditorView } from '@codemirror/view';
import { enterEdit } from '../core/tasks';
import { isDailyDoc } from './document';

/** With Vim keys on, Enter is a motion outside insert mode and must stay one. */
function isVimCommandMode(view: EditorView): boolean {
  const { cm } = view as EditorView & { cm?: { state?: { vim?: { insertMode?: boolean } } } };
  return cm?.state?.vim?.insertMode === false;
}

function handleEnter(view: EditorView): boolean {
  const { state } = view;
  const { main, ranges } = state.selection;
  if (state.readOnly || ranges.length > 1 || !main.empty) return false;
  if (completionStatus(state) !== null || isVimCommandMode(view)) return false;
  if (!isDailyDoc(state.doc)) return false;

  const line = state.doc.lineAt(main.head);
  const position = { line: line.number - 1, ch: main.head - line.from };
  const edit = enterEdit(state.doc.toString().split('\n'), position);
  if (!edit) return false;

  const from = state.doc.line(edit.at.line + 1).from + edit.at.ch;
  const changes = edit.insert === null ? [] : [{ from, insert: edit.insert }];
  const { newDoc } = state.update({ changes });
  view.dispatch({
    changes,
    selection: { anchor: newDoc.line(edit.cursor.line + 1).from + edit.cursor.ch },
    scrollIntoView: true,
    userEvent: edit.insert === null ? 'select' : 'input',
    // Its own history step, so a single undo removes the new task and nothing else.
    annotations: edit.insert === null ? [] : [isolateHistory.of('full')],
  });
  return true;
}

/**
 * A plain Enter for the To-Do and Big 3 sections. The binding never matches Ctrl, Cmd, Alt or Shift,
 * CodeMirror holds key bindings back while an input method is composing, and Obsidian's suggestion
 * popups take Enter before the editor sees it.
 */
export function enterKeymap(): Extension {
  return Prec.highest(keymap.of([{ key: 'Enter', run: handleEnter }]));
}
