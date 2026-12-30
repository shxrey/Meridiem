import { Modal, setIcon, type App, type TFile } from 'obsidian';
import type { Picture } from '../core/pictures';

export interface LightboxHost {
  find(picture: Picture): TFile | null;
  /** Opens the picture's own file or address. */
  openFile: (picture: Picture) => void;
  /** Goes to the picture's link in the note, where that can be edited. */
  edit?: (index: number) => void;
  /** Back to the note, from the picture shown last. */
  closed: (index: number) => void;
}

interface Point {
  x: number;
  y: number;
}

const MAX_ZOOM = 8;
/** Further than this, a tap is a drag. */
const TAP = 8;
const SWIPE = 60;

const between = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/** One photo at a time, as large as the window allows, with a closer look on a tap. */
export class Lightbox extends Modal {
  private stage!: HTMLElement;
  private image!: HTMLImageElement;
  private message!: HTMLElement;
  private counter!: HTMLElement;
  private zoomLabel!: HTMLElement;
  private scale = 1;
  /** How far the picture's middle is from the stage's. */
  private offset: Point = { x: 0, y: 0 };
  /** Every finger, or the mouse button, that is down. */
  private readonly pointers = new Map<number, Point>();
  private start: Point = { x: 0, y: 0 };
  /** The gesture so far was more than a tap. */
  private moved = false;
  /** On the way to the photo's file or link, and not back to where it was opened. */
  private leaving = false;

  constructor(
    app: App,
    private readonly host: LightboxHost,
    private readonly pictures: readonly Picture[],
    private index: number,
  ) {
    super(app);
    this.shouldRestoreSelection = false; // `closed` says where the keyboard goes.
  }

  /** Starts on the photo, where Enter does nothing, instead of on the first button. */
  override open(): void {
    super.open();
    this.stage.focus({ preventScroll: true });
  }

  override onOpen(): void {
    this.modalEl.addClass('mr-modal', 'mr-scope', 'mr-lightbox');
    this.stage = this.contentEl.createDiv({ cls: 'mr-lightbox-stage', attr: { tabindex: '-1' } });
    this.image = this.stage.createEl('img', { attr: { draggable: 'false' } });
    this.image.addEventListener('error', () => this.explain("This photo can't be shown here."));
    this.message = this.stage.createDiv({ cls: 'mr-lightbox-message', attr: { role: 'status' } });
    this.listen();

    const bar = this.contentEl.createDiv({ cls: 'mr-lightbox-bar' });
    if (this.pictures.length > 1) {
      this.button(bar, 'chevron-left', 'Previous photo', () => this.step(-1));
      this.counter = bar.createSpan({ cls: 'mr-lightbox-count', attr: { role: 'status' } });
      this.button(bar, 'chevron-right', 'Next photo', () => this.step(1));
      for (const [key, by] of [['ArrowLeft', -1], ['ArrowRight', 1]] as const) {
        this.scope.register([], key, () => {
          this.step(by);
          return false;
        });
      }
    }
    const actions = bar.createDiv({ cls: 'mr-lightbox-actions' });
    this.zoomLabel = this.button(actions, 'zoom-in', 'Zoom in', () => this.toggleZoom());
    const leave = (icon: string, text: string, go: (index: number) => void): void => {
      this.button(actions, icon, text, () => {
        this.leaving = true;
        this.close();
        go(this.index);
      });
    };
    const { openFile, edit } = this.host;
    leave('square-arrow-out-up-right', 'Open file', (index) => openFile(this.pictures[index]!));
    if (edit) leave('pencil', 'Edit link', edit);
    this.show();
  }

  /** On a phone this comes a moment after `close`, once it has slid away. */
  override onClose(): void {
    this.contentEl.empty();
    if (!this.leaving) this.host.closed(this.index);
  }

  private button(parent: HTMLElement, icon: string, text: string, run: () => void): HTMLElement {
    const button = parent.createEl('button', {
      cls: 'mr-btn mr-btn-ghost',
      attr: { type: 'button' },
    });
    setIcon(button.createSpan({ cls: 'mr-icon' }), icon);
    button.addEventListener('click', run);
    return button.createSpan({ cls: 'mr-lightbox-label', text });
  }

  private step(by: number): void {
    const { length } = this.pictures;
    this.index = (this.index + by + length) % length;
    this.show();
  }

  private show(): void {
    const picture = this.pictures[this.index]!;
    const { target, caption, web } = picture;
    const file = this.host.find(picture);
    const name = caption || target.replace(/[?#].*$/, '').replace(/^.*\//, '');
    this.setTitle(name);
    this.counter?.setText(`${this.index + 1} of ${this.pictures.length}`);
    this.image.alt = name;
    this.image.referrerPolicy = 'no-referrer';
    this.message.setText('');
    this.stage.removeClass('is-broken');
    this.zoomTo(1);
    if (file || web) {
      this.image.src = file ? this.app.vault.getResourcePath(file) : target;
    } else {
      this.image.removeAttribute('src'); // Or the photo before it could still report a problem.
      this.explain(`“${target}” isn't in this vault.`);
    }
  }

  private explain(text: string): void {
    this.message.setText(text);
    this.stage.addClass('is-broken');
  }

  private listen(): void {
    const { stage, pointers } = this;
    stage.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      stage.setPointerCapture(event.pointerId);
      const at = this.point(event);
      this.moved = pointers.size > 0;
      if (pointers.size === 0) this.start = at;
      pointers.set(event.pointerId, at);
      stage.addClass('is-moving');
    });
    stage.addEventListener('pointermove', (event) => {
      const from = pointers.get(event.pointerId);
      if (!from) return;
      const to = this.point(event);
      const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
      pointers.set(event.pointerId, to);
      if (Math.hypot(to.x - this.start.x, to.y - this.start.y) > TAP) this.moved = true;
      if (other) {
        // Two fingers zoom around the one that stays, which feels the same as around the middle.
        const apart = Math.hypot(from.x - other.x, from.y - other.y) || 1;
        this.zoomTo((this.scale * Math.hypot(to.x - other.x, to.y - other.y)) / apart, other);
      } else if (this.moved) {
        this.offset = { x: this.offset.x + to.x - from.x, y: this.offset.y + to.y - from.y };
        this.place(this.scale === 1);
      }
    });
    const release = (event: PointerEvent): void => {
      const at = pointers.get(event.pointerId);
      if (!at || !pointers.delete(event.pointerId) || pointers.size > 0) return;
      stage.removeClass('is-moving');
      const across = at.x - this.start.x;
      const swiped = Math.abs(across) > SWIPE && Math.abs(across) > Math.abs(at.y - this.start.y);
      if (event.type === 'pointerup' && !this.moved) this.tap(event);
      else if (this.scale === 1 && swiped && this.counter) this.step(across > 0 ? -1 : 1);
      this.place();
    };
    stage.addEventListener('pointerup', release);
    stage.addEventListener('pointercancel', release);
    stage.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        this.zoomTo(this.scale * Math.exp(-event.deltaY / 400), this.point(event));
      },
      { passive: false },
    );
  }

  /** Where something is, counted from the middle of the stage. */
  private point({ clientX, clientY }: MouseEvent): Point {
    const { left, top, width, height } = this.stage.getBoundingClientRect();
    return { x: clientX - left - width / 2, y: clientY - top - height / 2 };
  }

  private tap(event: PointerEvent): void {
    const { left, right, top, bottom } = this.image.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    const onPhoto = x >= left && x <= right && y >= top && y <= bottom;
    if (onPhoto) this.toggleZoom(this.point(event));
    else this.close();
  }

  /** Between the whole photo and its real size, which is at least twice as large. */
  private toggleZoom(around?: Point): void {
    const real = this.image.naturalWidth / (this.image.offsetWidth || 1);
    this.zoomTo(this.scale > 1 ? 1 : between(real, 2, 4), around);
  }

  /** Changes the size while the spot at `around` stays where it is. */
  private zoomTo(scale: number, around: Point = { x: 0, y: 0 }): void {
    const next = between(scale, 1, MAX_ZOOM);
    const ratio = next / this.scale;
    const move = (axis: 'x' | 'y'): number =>
      around[axis] - (around[axis] - this.offset[axis]) * ratio;
    this.offset = { x: move('x'), y: move('y') };
    this.scale = next;
    this.place();
  }

  /** Draws the photo where it is now, without leaving a gap at its edges unless it is `loose`. */
  private place(loose = false): void {
    const { image, stage, scale } = this;
    if (!loose) {
      const limit = (size: number, room: number): number => Math.max(0, (size * scale - room) / 2);
      const [x, y] = [
        limit(image.offsetWidth, stage.clientWidth),
        limit(image.offsetHeight, stage.clientHeight),
      ];
      this.offset = { x: between(this.offset.x, -x, x), y: between(this.offset.y, -y, y) };
    }
    const { x, y } = this.offset;
    image.setCssStyles({ transform: `translate(${x}px, ${loose ? 0 : y}px) scale(${scale})` });
    stage.toggleClass('is-zoomed', scale > 1);
    this.zoomLabel?.setText(scale > 1 ? 'Zoom out' : 'Zoom in');
  }
}
