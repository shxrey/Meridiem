import type { Text } from '@codemirror/state';
import { isDailyText } from '../core/tasks';

/**
 * Judges a document by its own frontmatter rather than Obsidian's metadata cache, which is still
 * empty for the first moments after a restart.
 */
export function isDailyDoc(doc: Text): boolean {
  if (doc.line(1).text.trimEnd() !== '---') return false;
  for (let number = 2; number <= doc.lines; number += 1) {
    const line = doc.line(number);
    if (line.text.trimEnd() === '---') return isDailyText(doc.sliceString(0, line.to));
  }
  return false;
}
