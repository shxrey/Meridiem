/** Applies a change to a file's properties. In the plugin this is Obsidian's `processFrontMatter`. */
export type FrontmatterWriter<F> = (
  file: F,
  change: (frontmatter: Record<string, unknown>) => void,
) => Promise<void>;

type Patch = Record<string, unknown>;

/** Values as someone typed them. */
interface Typed {
  values: Patch;
}

/** A change that depends on what the file holds when its turn comes. */
interface Amendment {
  change: (current: Readonly<Patch>) => Patch;
  resolve: (patch: Patch) => void;
  reject: (error: unknown) => void;
}

interface Entry {
  /** Not yet handed to the writer, in the order it was asked for. */
  queue: (Typed | Amendment)[];
  /** With the writer now. */
  writing: Patch;
  /** Written, but Obsidian's metadata cache hasn't caught up yet. Replaced, never changed in place. */
  written: Patch;
  timer: ReturnType<typeof setTimeout> | null;
  running: Promise<boolean> | null;
}

export interface StoreOptions<F> {
  write: FrontmatterWriter<F>;
  onError: (file: F, error: unknown) => void;
  delay?: number;
}

const typedValues = ({ queue }: Entry): Patch =>
  Object.assign({}, ...queue.map((step) => ('values' in step ? step.values : {}))) as Patch;

/**
 * One queue per file. Keystrokes collect into a single patch, only one write per file runs at a
 * time, and everything is written in the order it was asked for, so nothing is lost and an older
 * value can never land on top of a newer one.
 */
export class FrontmatterStore<F extends object> {
  private readonly entries = new Map<F, Entry>();
  private readonly write: FrontmatterWriter<F>;
  private readonly onError: (file: F, error: unknown) => void;
  private readonly delay: number;

  constructor({ write, onError, delay = 400 }: StoreOptions<F>) {
    this.write = write;
    this.onError = onError;
    this.delay = delay;
  }

  /** Queues a change and restarts the file's short typing pause. */
  set(file: F, patch: Patch): void {
    const entry = this.entry(file);
    const last = entry.queue.at(-1);
    if (last && 'values' in last) Object.assign(last.values, patch);
    else entry.queue.push({ values: { ...patch } });
    this.stopTimer(entry);
    entry.timer = setTimeout(() => void this.flush(file), this.delay);
  }

  /**
   * Adds to what the file holds at the moment of writing. A total worked out from Obsidian's cache
   * can be based on an old value, and would then overwrite a newer one. Resolves with the new
   * values, and rejects when they could not be saved.
   */
  amend<P extends Patch>(file: F, change: (current: Readonly<Patch>) => P): Promise<P> {
    const entry = this.entry(file);
    return new Promise<P>((resolve, reject) => {
      entry.queue.push({ change, resolve: (patch) => resolve(patch as P), reject });
      void this.flush(file);
    });
  }

  /** The newest known values that may not be in the metadata cache yet. */
  overlay(file: F): Patch {
    const entry = this.entries.get(file);
    return entry ? { ...entry.written, ...entry.writing, ...typedValues(entry) } : {};
  }

  /**
   * Call when the metadata cache has re-read a file. What it read can be older than the last write,
   * so `isCurrent` says whether the file still holds it. When it doesn't, another call is coming.
   */
  async settle(file: F, isCurrent: () => Promise<boolean>): Promise<void> {
    const entry = this.entries.get(file);
    if (!entry) return;
    const { written } = entry;
    if (!(await isCurrent()) || entry.written !== written) return;
    entry.written = {};
    if (!entry.running && entry.queue.length === 0) this.entries.delete(file);
  }

  /** Forgets a deleted file: whatever still waits is dropped, so a late write can't fail on it. */
  forget(file: F): void {
    const entry = this.entries.get(file);
    if (!entry) return;
    this.stopTimer(entry);
    this.entries.delete(file);
    this.rejectWaiting(entry, new Error('The file was deleted'));
    entry.queue = [];
  }

  /**
   * Writes now. Resolves once everything queued for the file, including late arrivals, is saved, or
   * with `false` when something couldn't be. Typed values are then still waiting.
   */
  flush(file: F): Promise<boolean> {
    const entry = this.entries.get(file);
    if (!entry) return Promise.resolve(true);
    this.stopTimer(entry);
    entry.running ??= this.drain(file, entry);
    return entry.running;
  }

  async flushAll(): Promise<void> {
    await Promise.all([...this.entries.keys()].map((file) => this.flush(file)));
  }

  /**
   * Clears `running` in the same step as its last look for work. Later, and a change could arrive in
   * between that nobody would write.
   */
  private async drain(file: F, entry: Entry): Promise<boolean> {
    await Promise.resolve(); // `running` has to be set before it can be cleared.
    let saved = true;
    for (let step = entry.queue.shift(); step; step = entry.queue.shift()) {
      if (!('values' in step)) {
        saved = (await this.applyAmendment(file, entry, step)) && saved;
        continue;
      }
      this.stopTimer(entry);
      const { values } = step;
      entry.writing = values;
      try {
        await this.write(file, (frontmatter) => Object.assign(frontmatter, values));
        entry.written = { ...entry.written, ...values };
        entry.writing = {};
      } catch (error) {
        entry.writing = {};
        entry.running = null;
        if (this.isForgotten(file, entry)) return false;
        // Keep the values: the next edit or flush retries them, and newer typing still wins.
        this.rejectWaiting(entry, error);
        entry.queue = [{ values: { ...values, ...typedValues(entry) } }];
        this.onError(file, error);
        return false;
      }
    }
    entry.running = null;
    return saved && !this.isForgotten(file, entry);
  }

  private async applyAmendment(file: F, entry: Entry, amendment: Amendment): Promise<boolean> {
    let patch: Patch = {};
    try {
      await this.write(file, (frontmatter) => {
        patch = amendment.change(frontmatter);
        Object.assign(frontmatter, patch);
      });
      entry.written = { ...entry.written, ...patch };
      amendment.resolve(patch);
      return true;
    } catch (error) {
      amendment.reject(error);
      return false;
    }
  }

  private rejectWaiting(entry: Entry, error: unknown): void {
    for (const step of entry.queue) if (!('values' in step)) step.reject(error);
  }

  private isForgotten(file: F, entry: Entry): boolean {
    return this.entries.get(file) !== entry;
  }

  private entry(file: F): Entry {
    let entry = this.entries.get(file);
    if (!entry) {
      entry = { queue: [], writing: {}, written: {}, timer: null, running: null };
      this.entries.set(file, entry);
    }
    return entry;
  }

  private stopTimer(entry: Entry): void {
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
  }
}
