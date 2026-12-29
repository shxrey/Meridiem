/** Applies a change to a file's properties. In the plugin this is Obsidian's `processFrontMatter`. */
export type FrontmatterWriter<F> = (
  file: F,
  change: (frontmatter: Record<string, unknown>) => void,
) => Promise<void>;

type Patch = Record<string, unknown>;

interface Entry {
  /** Typed but not yet handed to the writer. */
  pending: Patch;
  /** With the writer now. */
  writing: Patch;
  /** Written, but Obsidian's metadata cache hasn't caught up yet. */
  written: Patch;
  timer: ReturnType<typeof setTimeout> | null;
  running: Promise<void> | null;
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

  /** Writes now. Resolves once everything queued for the file, including late arrivals, is saved. */
  flush(file: F): Promise<void> {
    const entry = this.entries.get(file);
    if (!entry) return Promise.resolve();
    this.stopTimer(entry);
    entry.running ??= this.drain(file, entry).finally(() => {
      entry.running = null;
    });
    return entry.running;
  }

  async flushAll(): Promise<void> {
    await Promise.all([...this.entries.keys()].map((file) => this.flush(file)));
  }

  private async drain(file: F, entry: Entry): Promise<void> {
    while (Object.keys(entry.pending).length > 0) {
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
        this.onError(file, error);
        return;
      }
    }
  }

  private entry(file: F): Entry {
    let entry = this.entries.get(file);
    if (!entry) {
      entry = { pending: {}, writing: {}, written: {}, timer: null, running: null };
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
