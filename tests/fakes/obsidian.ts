/** The few parts of Obsidian's API that have to exist at run time for the plugin to load in a test. */
export class TFile {
  path = '';
  basename = '';
  extension = '';
  stat = { mtime: 0 };
  parent = { path: '' };
}

export class Notice {
  static shown: string[] = [];
  constructor(message: string) {
    Notice.shown.push(message);
  }
}

type Handler = (params: Record<string, string>) => void;

export class Plugin {
  readonly commands = new Map<string, () => void>();
  link: Handler = () => undefined;
  constructor(
    readonly app: unknown,
    readonly manifest: unknown,
  ) {}
  addCommand({ id, callback }: { id: string; callback?: () => void }): void {
    if (callback) this.commands.set(id, callback);
  }
  registerObsidianProtocolHandler(_name: string, handler: Handler): void {
    this.link = handler;
  }
  addStatusBarItem(): unknown {
    const nothing = (): void => undefined;
    const names = ['addClass', 'toggleClass', 'addEventListener', 'setText', 'show', 'hide'];
    return Object.fromEntries(names.map((name) => [name, nothing]));
  }
  loadData(): Promise<unknown> {
    return Promise.resolve((this.manifest as { settings?: unknown }).settings);
  }
  saveData(): Promise<void> {
    return Promise.resolve();
  }
  registerView(): void {}
  registerEditorExtension(): void {}
  registerMarkdownPostProcessor(): void {}
  registerEvent(): void {}
  registerDomEvent(): void {}
  registerInterval(): void {}
  register(): void {}
  addSettingTab(): void {}
  addRibbonIcon(): void {}
}

export class Scope {
  register(): void {}
}
export class Component {}
export class ItemView {}
export class MarkdownRenderChild {}
export class MarkdownView {}
export class Modal {}
export class PluginSettingTab {}
export class Setting {}
export const Keymap = {};
export const MarkdownRenderer = {};
export const Platform = {};
export const editorInfoField = {};
export const editorLivePreviewField = {};
export const setIcon = (): void => undefined;
export const requestUrl = (): Promise<never> => Promise.reject(new Error('No network in tests'));
export const requireApiVersion = (): boolean => true;
export const normalizePath = (path: string): string => path.replace(/\/{2,}/g, '/');
export const debounce = (run: () => void): (() => void) & { cancel: () => void } =>
  Object.assign(run, { cancel: () => undefined });
