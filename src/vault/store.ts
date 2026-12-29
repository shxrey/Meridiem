/** Applies a change to a file's properties. In the plugin this is Obsidian's `processFrontMatter`. */
export type FrontmatterWriter<F> = (
  file: F,
  change: (frontmatter: Record<string, unknown>) => void,
) => Promise<void>;

type Patch = Record<string, unknown>;

interface Amendment {
  change: (current: Readonly<Patch>) => Patch;
  resolve: (patch: Patch) => void;
  reject: (error: unknown) => void;
}

interface Entry {
  /** Typed but not yet handed to the writer. */
  pending: Patch;
  /** With the writer now. */
  writing: Patch;
  /** Written, but Obsidian's metadata cache hasn't caught up yet. */
  written: Patch;
  /** Changes that depend on what the file holds, waiting for their turn. */
  amendments: Amendment[];
  timer: ReturnType<typeof setTimeout> | null;
  running: Promise<boolean> | null;
}

export interface StoreOptions<F> {
  write: FrontmatterWriter<F>;
  onError: (file: F, error: unknown) => void;
  delay?: number;
}

/**
 * One queue per file. Keystrokes collect into a single patch, only one write per file runs at a
 * time, and whatever arrives during a write goes into the next one, so nothing is lost and an older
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
    Object.assign(entry.pending, patch);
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
      entry.amendments.push({ change, resolve: (patch) => resolve(patch as P), reject });
      void this.flush(file);
    });
  }

  /** The newest known values that may not be in the metadata cache yet. */
  overlay(file: F): Patch {
    const entry = this.entries.get(file);
    return entry ? { ...entry.written, ...entry.writing, ...entry.pending } : {};
  }

  /** Call when the metadata cache has re-read a file. */
  settle(file: F): void {
    const entry = this.entries.get(file);
    if (!entry) return;
    entry.written = {};
    this.drop(file, entry);
  }

  /** Forgets a deleted file, so a late write can't fail on it. */
  forget(file: F): void {
    const entry = this.entries.get(file);
    if (!entry) return;
    this.stopTimer(entry);
    this.entries.delete(file);
  }

  /**
   * Writes now. Resolves once everything queued for the file, including late arrivals, is saved, or
   * with `false` when a write failed and its values are still waiting.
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
    while (Object.keys(entry.pending).length > 0 || entry.amendments.length > 0) {
      if (Object.keys(entry.pending).length === 0) {
        await this.applyAmendment(file, entry, entry.amendments.shift()!);
        continue;
      }
      this.stopTimer(entry);
      const patch = entry.pending;
      entry.writing = patch;
      entry.pending = {};
      try {
        await this.write(file, (frontmatter) => Object.assign(frontmatter, patch));
        entry.written = { ...entry.written, ...patch };
        entry.writing = {};
      } catch (error) {
        // Keep the values: the next edit or flush retries them, and newer typing still wins.
        entry.pending = { ...patch, ...entry.pending };
        entry.writing = {};
        for (const { reject } of entry.amendments.splice(0)) reject(error);
        entry.running = null;
        this.onError(file, error);
        return false;
      }
    }
    entry.running = null;
    return true;
  }

  private async applyAmendment(file: F, entry: Entry, amendment: Amendment): Promise<void> {
    let patch: Patch = {};
    try {
      await this.write(file, (frontmatter) => {
        patch = amendment.change(frontmatter);
        Object.assign(frontmatter, patch);
      });
      entry.written = { ...entry.written, ...patch };
      amendment.resolve(patch);
    } catch (error) {
      amendment.reject(error);
    }
  }

  private entry(file: F): Entry {
    let entry = this.entries.get(file);
    if (!entry) {
      entry = { pending: {}, writing: {}, written: {}, amendments: [], timer: null, running: null };
      this.entries.set(file, entry);
    }
    return entry;
  }

  private drop(file: F, entry: Entry): void {
    const idle = !entry.running && Object.keys(entry.pending).length === 0;
    if (idle) this.entries.delete(file);
  }

  private stopTimer(entry: Entry): void {
    if (entry.timer !== null) clearTimeout(entry.timer);
    entry.timer = null;
  }
}
