/** The few parts of Obsidian's API that have to exist at run time for the plugin to load in a test. */
import { FakeDocument, type FakeEl, type FakeEvent } from './dom';

export class TFile {
  path = '';
  basename = '';
  extension = '';
  stat = { mtime: 0 };
  parent = { path: '' };
}

export class Notice {
  static shown: string[] = [];
  /** The buttons of the last notice that had any, and the first of them. */
  static buttons: FakeEl[] = [];
  static get button(): FakeEl | undefined {
    return Notice.buttons[0];
  }
  isHidden = false;
  constructor(message: string | FakeEl) {
    if (typeof message !== 'string') Notice.buttons = message.all('button');
    Notice.shown.push(typeof message === 'string' ? message : message.children[0]!.text);
  }
  hide(): void {
    this.isHidden = true;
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
  /** What the file has: what was saved last, or what another device put there. */
  loadData(): Promise<unknown> {
    const saved = this.data ?? (this.manifest as { settings?: unknown }).settings;
    return Promise.resolve(structuredClone(saved));
  }
  /** What was saved last, unless saving goes wrong. */
  data: unknown = undefined;
  /** How long saving takes from now on. */
  delay: () => Promise<void> = () => Promise.resolve();
  async saveData(data: unknown): Promise<void> {
    await this.delay();
    this.data = data;
    this.landed();
  }
  /** What else happens to the file once it is written, before Obsidian says that it is. */
  landed: () => void = () => undefined;
  registerView(): void {}
  registerEditorExtension(): void {}
  registerMarkdownPostProcessor(): void {}
  registerEvent(): void {}
  registerDomEvent({ listeners }: Partial<FakeDocument>, type: string, run: (event: FakeEvent) => void): void {
    listeners?.push({ type, run });
  }
  registerInterval(): void {}
  register(): void {}
  addSettingTab(): void {}
  addRibbonIcon(): void {}
}

export class Scope {
  press: (event: unknown) => unknown = () => undefined;
  register(_modifiers: null, _key: null, press: (event: unknown) => unknown): void {
    this.press = press;
  }
}
export class Component {
  load(): void {}
  unload(): void {}
}
export class MarkdownRenderChild {}
export class MarkdownView {}
/** The page that dialogs open in. */
let page = new FakeDocument();
export const newPage = (): FakeDocument => (page = new FakeDocument());
export class ItemView extends Component {
  readonly contentEl: FakeEl = page.body.createDiv();
  readonly app: unknown;
  constructor(readonly leaf: { app: unknown }) {
    super();
    this.app = leaf.app;
  }
  register(): void {}
  registerDomEvent(el: FakeEl, type: string, run: (event: FakeEvent) => void): void {
    el.addEventListener(type, run);
  }
}
export class Modal {
  readonly containerEl: FakeEl = page.body.createDiv({ cls: 'modal-container' });
  readonly modalEl: FakeEl = this.containerEl.createDiv({ cls: 'modal' });
  readonly contentEl: FakeEl = this.modalEl.createDiv();
  constructor(readonly app: unknown) {
    this.containerEl.remove();
  }
  setTitle(): void {}
  onOpen(): void {}
  onClose(): void {}
  open(): void {
    page.body.append(this.containerEl);
    this.onOpen();
  }
  close(): void {
    this.containerEl.remove();
    this.onClose();
  }
}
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
