/** Enough of a page, with Obsidian's helpers, to run a panel or a dialog and press its buttons. */
interface Options {
  cls?: string;
  text?: string;
  attr?: Record<string, string | boolean>;
  value?: string;
}
export type FakeEvent = Record<string, unknown> & { target: FakeEl };

export class FakeDocument {
  activeElement: FakeEl | null = null;
  readonly listeners: { type: string; run: (event: FakeEvent) => void }[] = [];
  readonly body: FakeEl = new FakeEl('body', this);
  createElementNS(_namespace: string, tag: string): FakeEl {
    return new FakeEl(tag, this);
  }
}

export class FakeEl {
  value = '';
  text = '';
  disabled = false;
  selectionStart = 0;
  selectionEnd = 0;
  isHidden = false;
  scrollTop = 0;
  clientWidth = 390;
  readonly classList = { toggle: (name: string, on: boolean): void => this.toggleClass(name, on) };
  readonly dataset: Record<string, string> = {};
  readonly attrs = new Map<string, string>();
  readonly classes = new Set<string>();
  children: FakeEl[] = [];
  parentElement: FakeEl | null = null;
  private readonly listeners: { type: string; run: (event: FakeEvent) => void }[] = [];

  constructor(
    readonly tag: string,
    readonly doc: FakeDocument,
  ) {}

  createEl(tag: string, { cls, text, attr, value }: Options = {}): FakeEl {
    const el = new FakeEl(tag, this.doc);
    if (cls) el.addClass(...cls.split(' '));
    el.text = text ?? '';
    el.value = value ?? '';
    for (const [name, value] of Object.entries(attr ?? {})) el.setAttribute(name, String(value));
    this.append(el);
    return el;
  }
  createDiv(options?: Options): FakeEl {
    return this.createEl('div', options);
  }
  createSpan(options?: Options): FakeEl {
    return this.createEl('span', options);
  }
  append(el: FakeEl): void {
    el.remove();
    this.children.push(el);
    el.parentElement = this;
  }
  before(): void {}
  setCssProps(): void {}
  findAll(selector: string): FakeEl[] {
    return this.all(selector);
  }
  replaceChildren(): void {
    this.empty();
  }
  contains(el: FakeEl | null): boolean {
    return el !== null && this.has(el);
  }
  get textContent(): string {
    return this.text;
  }
  empty(): void {
    for (const child of [...this.children]) child.remove();
  }
  remove(): void {
    const { parentElement } = this;
    if (!parentElement) return;
    if (this.doc.activeElement && this.has(this.doc.activeElement)) this.doc.activeElement = null;
    parentElement.children = parentElement.children.filter((child) => child !== this);
    this.parentElement = null;
  }
  private has(el: FakeEl): boolean {
    return el === this || this.children.some((child) => child.has(el));
  }
  get isConnected(): boolean {
    return this.doc.body.has(this);
  }

  addClass(...names: string[]): void {
    for (const name of names) this.classes.add(name);
  }
  removeClass(name: string): void {
    this.classes.delete(name);
  }
  toggleClass(name: string, on: boolean): void {
    if (on) this.classes.add(name);
    else this.classes.delete(name);
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  setText(text: string): void {
    this.text = text;
  }
  toggle(show: boolean): void {
    this.isHidden = !show;
  }
  hide(): void {
    this.toggle(false);
  }
  isShown(): boolean {
    return !this.isHidden && (this.parentElement?.isShown() ?? true);
  }
  setSelectionRange(from: number, to: number): void {
    this.selectionStart = from;
    this.selectionEnd = to;
  }

  addEventListener(type: string, run: (event: FakeEvent) => void): void {
    this.listeners.push({ type, run });
  }
  /** Something someone does here, which everything around it hears of. */
  fire(type: string, more: Record<string, unknown> = {}): void {
    const event = { preventDefault: () => undefined, stopPropagation: () => undefined, ...more, type, target: this };
    this.hear(event);
    for (const listener of this.doc.listeners) if (listener.type === type) listener.run(event);
  }
  private hear(event: FakeEvent & { type: string }): void {
    for (const { type, run } of [...this.listeners]) if (type === event.type) run(event);
    this.parentElement?.hear(event);
  }
  focus(): void {
    this.doc.activeElement?.blur();
    this.doc.activeElement = this;
    this.fire('focusin');
  }
  blur(): void {
    if (this.doc.activeElement !== this) return;
    this.doc.activeElement = null;
    this.fire('blur');
    this.fire('focusout');
  }
  /** Types a whole answer, with the cursor behind it. */
  type(value: string): void {
    this.value = value;
    this.setSelectionRange(value.length, value.length);
    this.fire('input');
  }

  /** Classes and tags, with what they are in: `.a .b, input.c`. */
  matches(selector: string): boolean {
    return selector.split(',').some((one) => {
      const [self, ...around] = one.trim().split(/\s+/).reverse();
      if (!this.is(self!)) return false;
      let el: FakeEl | null = this.parentElement;
      for (const part of around) {
        while (el && !el.is(part)) el = el.parentElement;
        if (!el) return false;
        el = el.parentElement;
      }
      return true;
    });
  }
  private is(simple: string): boolean {
    const [tag, ...classes] = simple.split('.');
    return (!tag || tag === this.tag) && classes.every((name) => this.classes.has(name));
  }
  closest(selector: string): FakeEl | null {
    return this.matches(selector) ? this : (this.parentElement?.closest(selector) ?? null);
  }
  querySelector(selector: string): FakeEl | null {
    return this.all(selector)[0] ?? null;
  }
  all(selector: string): FakeEl[] {
    return this.children.flatMap((child) => [...(child.matches(selector) ? [child] : []), ...child.all(selector)]);
  }
}
