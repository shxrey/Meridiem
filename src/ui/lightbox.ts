import { Modal, setIcon, type App, type TFile } from 'obsidian';
import { PanZoom, type Point } from '../core/panZoom';
import type { Picture } from '../core/pictures';

export interface LightboxHost {
  find(picture: Picture): TFile | null;
  addressOf(file: TFile): string;
  /** Opens the picture's own file or address. */
  openFile: (picture: Picture) => void;
  /** Goes to the picture's link in the note, where that can be edited. */
  edit?: (index: number) => void;
  /** Back to the note, from the picture shown last. */
  closed: (index: number) => void;
}

const ARROWS = [
  ['ArrowLeft', -1, 0],
  ['ArrowRight', 1, 0],
  ['ArrowUp', 0, -1],
  ['ArrowDown', 0, 1],
] as const;

/** One photo at a time, as large as the window allows, with a closer look on a tap. */
export class Lightbox extends Modal {
  private stage!: HTMLElement;
  private image!: HTMLImageElement;
  private message!: HTMLElement;
  private counter!: HTMLElement;
  private zoomLabel!: HTMLElement;
  private readonly pose = new PanZoom(() => ({
    photo: { width: this.image.offsetWidth, height: this.image.offsetHeight },
    view: { width: this.stage.clientWidth, height: this.stage.clientHeight },
  }));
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
    }
    for (const [key, across, down] of ARROWS) {
      this.scope.register([], key, () => this.arrow(across, down));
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

  /** Moves around in a photo that is zoomed in, or else on to the next one. */
  private arrow(across: number, down: number): boolean {
    if (this.pose.scale > 1) {
      this.pose.look(across, down);
      this.place();
    } else if (across !== 0 && this.counter) {
      this.step(across);
    }
    return false;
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
    this.pose.reset();
    this.place();
    if (file || web) {
      this.image.src = file ? this.host.addressOf(file) : target;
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
    const { stage, pose } = this;
    stage.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      stage.setPointerCapture(event.pointerId);
      pose.down(event.pointerId, this.point(event));
      this.place();
    });
    stage.addEventListener('pointermove', (event) => {
      if (!pose.isMoving) return;
      pose.move(event.pointerId, this.point(event));
      this.place();
    });
    stage.addEventListener('pointerup', (event) => {
      const gesture = pose.up(event.pointerId);
      if (gesture === 'tap') this.tap(event);
      else if (gesture && this.counter) this.step(gesture === 'next' ? 1 : -1);
      this.place();
    });
    stage.addEventListener('pointercancel', (event) => {
      pose.up(event.pointerId, true);
      this.place();
    });
    stage.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        pose.zoomTo(pose.scale * Math.exp(-event.deltaY / 400), this.point(event));
        this.place();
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

  private toggleZoom(around?: Point): void {
    this.pose.toggle(this.image.naturalWidth, around);
    this.place();
  }

  /** Draws the photo where it is now. */
  private place(): void {
    const { scale, offset, isMoving } = this.pose;
    this.image.setCssStyles({ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` });
    this.stage.toggleClass('is-moving', isMoving);
    this.stage.toggleClass('is-zoomed', scale > 1);
    this.zoomLabel?.setText(scale > 1 ? 'Zoom out' : 'Zoom in');
  }
}
