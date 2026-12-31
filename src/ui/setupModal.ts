import { Modal, type App } from 'obsidian';
import { PROFILES, currentProfile, type Profile } from '../core/profiles';
import type { MeridiemSettings, MeridiemTheme } from '../types';
import { nameControl } from './dom';

export interface SetupHost {
  /** Shown by itself on a new install, and not opened from Settings. */
  isFirstRun: boolean;
  getSettings: () => MeridiemSettings;
  hasWallpapers: () => Promise<boolean>;
  /** Resolves with whether it worked. Someone was told already if it didn't. */
  downloadWallpapers: () => Promise<boolean>;
  /**
   * `null` keeps what the settings say. Resolves with whether it worked. Someone was told already if
   * it didn't, and nothing has changed then.
   */
  apply: (profile: Profile | null, theme: MeridiemTheme | null) => Promise<boolean>;
  openToday: () => Promise<void>;
}

const THEMES: readonly { value: MeridiemTheme; name: string }[] = [
  { value: 'dark', name: 'Matte charcoal' },
  { value: 'light-paper', name: 'Light paper' },
];

interface Option<T> {
  value: T;
  name: string;
  about?: string;
  tag?: string;
}

/** Everything a new install asks, on one page. Nothing is saved until one of the two buttons. */
export class SetupModal extends Modal {
  /** Only what someone chose here. The rest goes by the settings, which another device can change. */
  private chosenProfile: Profile | null = null;
  private chosenTheme: MeridiemTheme | null = null;
  private marks: (() => void)[] = [];
  private buttons: HTMLButtonElement[] = [];

  constructor(
    app: App,
    private readonly host: SetupHost,
  ) {
    super(app);
    if (host.isFirstRun) this.chosenProfile = PROFILES.find(({ isRecommended }) => isRecommended) ?? null;
  }

  get isFirstRun(): boolean {
    return this.host.isFirstRun;
  }

  /** Shows settings that changed while this is open. */
  refresh(): void {
    for (const mark of this.marks) mark();
    this.modalEl.toggleClass('mr-theme-light', this.theme === 'light-paper');
  }

  private get profile(): Profile | null {
    return this.chosenProfile ?? currentProfile(this.host.getSettings());
  }

  private get theme(): MeridiemTheme {
    return this.chosenTheme ?? this.host.getSettings().theme;
  }

  override onOpen(): void {
    const { contentEl, host } = this;
    this.modalEl.addClass('mr-modal', 'mr-scope', 'mr-setup');
    this.setTitle(host.isFirstRun ? 'Welcome to Meridiem' : 'Setup guide');
    contentEl.empty();
    contentEl.createEl('p', {
      cls: 'mr-setup-intro',
      text: 'One plain Markdown note a day. You can change all of this later in Settings.',
    });

    const profiles = this.group('What goes in a new day');
    this.options(
      profiles,
      'mr-setup-profiles',
      PROFILES.map((value) => ({
        value,
        name: value.name,
        about: value.about,
        tag: value.isRecommended ? 'Recommended' : undefined,
      })),
      () => this.profile,
      (profile) => (this.chosenProfile = profile),
    );
    if (!host.isFirstRun) {
      profiles.createDiv({
        cls: 'mr-modal-hint',
        text: 'Notes you already have stay as they are.',
      });
    }
    this.options<MeridiemTheme>(
      this.group('Look'),
      'mr-setup-themes',
      THEMES,
      () => this.theme,
      (theme) => (this.chosenTheme = theme),
    );
    this.wallpapers(this.group('Wallpapers'));

    const footer = contentEl.createDiv({ cls: 'mr-modal-footer' });
    const save = (label: string, cls: string, open: boolean): void => {
      const button = footer.createEl('button', { cls: `mr-btn ${cls}`, text: label, attr: { type: 'button' } });
      button.addEventListener('click', () => void this.finish(open));
      this.buttons.push(button);
    };
    save('Save', 'mr-btn-ghost', false);
    save('Save and open today', 'mr-btn-primary', true);
  }

  override onClose(): void {
    this.contentEl.empty();
  }

  private async finish(open: boolean): Promise<void> {
    const setBusy = (busy: boolean): void => {
      for (const button of this.buttons) button.disabled = busy;
    };
    setBusy(true);
    const worked = await this.host.apply(this.chosenProfile, this.chosenTheme);
    setBusy(false);
    if (!worked) return; // Everything chosen is still here to try again with.
    this.close();
    if (open) await this.host.openToday();
  }

  private group(title: string): HTMLElement {
    const el = this.contentEl.createDiv({ cls: 'mr-setup-group', attr: { role: 'group' } });
    nameControl(el, title);
    el.createDiv({ cls: 'mr-label', text: title, attr: { 'aria-hidden': 'true' } });
    return el;
  }

  /** Buttons of which one is on. */
  private options<T>(
    parent: HTMLElement,
    cls: string,
    options: readonly Option<T>[],
    chosen: () => T | null,
    choose: (value: T) => void,
  ): void {
    const list = parent.createDiv({ cls: `mr-setup-options ${cls}` });
    const buttons = options.map(({ value, name, about, tag }) => {
      const el = list.createEl('button', { cls: 'mr-setup-option', attr: { type: 'button' } });
      const head = el.createDiv({ cls: 'mr-setup-option-head' });
      head.createSpan({ cls: 'mr-setup-option-name', text: name });
      if (tag) head.createSpan({ cls: 'mr-badge is-rating', text: tag });
      if (about) el.createDiv({ cls: 'mr-setup-option-about', text: about });
      el.addEventListener('click', () => {
        choose(value);
        this.refresh();
      });
      return { el, value };
    });
    const mark = (): void => {
      for (const { el, value } of buttons) el.setAttribute('aria-pressed', String(value === chosen()));
    };
    mark();
    this.marks.push(mark);
  }

  private wallpapers(parent: HTMLElement): void {
    const row = parent.createDiv({ cls: 'mr-setup-wallpapers' });
    const about = row.createDiv({
      cls: 'mr-setup-option-about',
      text: 'Seven original images, about 0.5 MB from GitHub. Without them you get a plain gradient.',
    });
    const button = row.createEl('button', { cls: 'mr-btn', text: 'Download', attr: { type: 'button' } });
    const done = (): void => {
      about.setText('All seven are on this device.');
      button.hide();
    };
    button.addEventListener('click', () => {
      button.disabled = true;
      button.setText('Downloading…');
      void this.host.downloadWallpapers().then((worked) => {
        if (worked) return done();
        button.disabled = false;
        button.setText('Download');
      });
    });
    void this.host.hasWallpapers().then((present) => present && done());
  }
}
