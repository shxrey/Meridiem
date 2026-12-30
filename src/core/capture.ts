/** The parts of a text field that matter here. */
export interface EntryField {
  value: string;
  isConnected: boolean;
}

/**
 * Puts an entry that couldn't be saved back where it was typed. Not when something else has been
 * typed there since: `120 groceries` and `50 bus` on one line would be saved as one entry.
 */
export function putBack(field: EntryField, text: string): boolean {
  if (!field.isConnected || field.value.trim() !== '') return false;
  field.value = text;
  return true;
}
