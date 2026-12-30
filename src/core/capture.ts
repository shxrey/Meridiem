import type { IsoDate } from '../types';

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

/** Saves entries one after another, in the order they were sent. */
export class CaptureQueue {
  private last: Promise<unknown> = Promise.resolve();

  /**
   * Resolves with whether it was saved. If not, `failed` gets a way to try again, which still saves
   * it to the `day` it was sent on: by then it can be after midnight.
   */
  send(
    day: IsoDate,
    save: (day: IsoDate) => Promise<void>,
    failed: (error: unknown, retry: () => void) => void,
  ): Promise<boolean> {
    const saved = this.last.then(async () => {
      try {
        await save(day);
        return true;
      } catch (error) {
        failed(error, () => void this.send(day, save, failed));
        return false;
      }
    });
    this.last = saved;
    return saved;
  }
}
