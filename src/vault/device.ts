import { requireApiVersion, type App } from 'obsidian';

const GEMINI_SECRET = 'meridiem-gemini-api-key';

type DeviceKey = 'focus-session' | 'focus-room' | 'focus-log' | 'rollover-handled' | 'setup-seen';

/** The same text for the same value, in whatever order its keys are. */
const plain = (value: unknown): string =>
  JSON.stringify(value, (_key, part: unknown) =>
    part && typeof part === 'object' && !Array.isArray(part) ? Object.fromEntries(Object.entries(part).sort()) : part,
  );

/**
 * What belongs to this device and must never reach the vault's own files, where a sync service or a
 * shared repository would carry it along. Older apps simply go without.
 */
export class DeviceStorage {
  constructor(private readonly app: App) {}

  /** Without this, nothing could say that something was shown already. */
  get canRemember(): boolean {
    return requireApiVersion('1.8.7');
  }

  get(key: DeviceKey): unknown {
    if (!requireApiVersion('1.8.7')) return null;
    return this.app.loadLocalStorage(`meridiem-${key}`);
  }

  /** Says whether that is kept now. Obsidian keeps quiet when there is no space for it, so this looks. */
  set(key: DeviceKey, value: unknown): boolean {
    if (!requireApiVersion('1.8.7')) return true;
    this.app.saveLocalStorage(`meridiem-${key}`, value);
    return plain(this.get(key)) === plain(value);
  }

  /** Whether this app has a secret storage at all. Without one there is no meal estimator. */
  get keepsSecrets(): boolean {
    return requireApiVersion('1.11.4');
  }

  get geminiKey(): string {
    if (!requireApiVersion('1.11.4')) return '';
    return this.app.secretStorage.getSecret(GEMINI_SECRET) ?? '';
  }

  /** Returns `false` when this device has nowhere safe to keep it. */
  setGeminiKey(value: string): boolean {
    if (!requireApiVersion('1.11.4')) return false;
    try {
      this.app.secretStorage.setSecret(GEMINI_SECRET, value);
      return true;
    } catch (error) {
      console.error('Meridiem: could not store the Gemini key', error);
      return false;
    }
  }
}
