/** Pure logic for looking at a photo up close: where it is, how large, and what fingers do to it. */

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/** What a gesture turns out to be once the last finger is up. */
export type Gesture = 'tap' | 'next' | 'previous' | null;

const MAX_ZOOM = 8;
/** Further than this, a tap is a drag. */
const TAP = 8;
const SWIPE = 60;
/** How much of the view an arrow key moves by. */
const KEY_STEP = 0.2;

const between = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

const distance = (from: Point, to: Point): number => Math.hypot(to.x - from.x, to.y - from.y);

/** Every place is counted from the middle of the view. */
export class PanZoom {
  scale = 1;
  /** How far the photo's middle is from the view's. */
  offset: Point = { x: 0, y: 0 };
  /** Every finger, or the mouse button, that is down. */
  private readonly pointers = new Map<number, Point>();
  private start: Point = { x: 0, y: 0 };
  /** The gesture so far was more than a tap. */
  private moved = false;
  /** Only one finger took part in it, and it was never taken over by something else. */
  private alone = true;

  /** Sizes are asked for when they are needed: of the photo as it fits the view, and of the view. */
  constructor(private readonly sizes: () => { photo: Size; view: Size }) {}

  get isMoving(): boolean {
    return this.pointers.size > 0;
  }

  /** Back to the whole photo. Fingers that are still down belong to the photo before it. */
  reset(): void {
    this.pointers.clear();
    this.scale = 1;
    this.offset = { x: 0, y: 0 };
  }

  down(id: number, at: Point): void {
    if (this.pointers.size === 0) {
      this.start = at;
      this.moved = false;
      this.alone = true;
    } else {
      this.alone = false;
    }
    this.pointers.set(id, at);
  }

  move(id: number, to: Point): void {
    const from = this.pointers.get(id);
    if (!from) return;
    this.pointers.set(id, to);
    const other = [...this.pointers].find(([one]) => one !== id)?.[1];
    if (other) {
      // Two fingers zoom around the one that stays, which feels the same as around the middle.
      this.zoomTo((this.scale * distance(to, other)) / (distance(from, other) || 1), other);
      return;
    }
    if (distance(this.start, to) > TAP) this.moved = true;
    const isWhole = this.scale === 1;
    if (!this.moved || (isWhole && !this.alone)) return;
    this.offset.x += to.x - from.x;
    // The whole photo follows a swipe to the side, and only that.
    if (!isWhole) {
      this.offset.y += to.y - from.y;
      this.settle();
    }
  }

  /** A cancelled finger was taken over by the system, so whatever it did meant nothing. */
  up(id: number, isCancelled = false): Gesture {
    const at = this.pointers.get(id);
    if (!at) return null;
    this.pointers.delete(id);
    if (isCancelled) this.alone = false;
    if (this.isMoving) return null;
    this.settle();
    if (!this.alone) return null;
    if (!this.moved) return 'tap';
    const [across, down] = [at.x - this.start.x, at.y - this.start.y];
    if (this.scale > 1 || Math.abs(across) <= Math.max(SWIPE, Math.abs(down))) return null;
    return across > 0 ? 'previous' : 'next';
  }

  /** Changes the size while the spot at `around` stays where it is. */
  zoomTo(scale: number, around: Point = { x: 0, y: 0 }): void {
    const next = between(scale, 1, MAX_ZOOM);
    const ratio = next / this.scale;
    this.offset = {
      x: around.x - (around.x - this.offset.x) * ratio,
      y: around.y - (around.y - this.offset.y) * ratio,
    };
    this.scale = next;
    this.settle();
  }

  /** Between the whole photo and its real size, which counts as at least twice as large. */
  toggle(realWidth: number, around?: Point): void {
    const { photo } = this.sizes();
    this.zoomTo(this.scale > 1 ? 1 : between(realWidth / (photo.width || 1), 2, 4), around);
  }

  /** Looks further to one side of a photo that is zoomed in, which a keyboard has no other way to. */
  look(across: number, down: number): void {
    const { view } = this.sizes();
    this.offset.x -= across * view.width * KEY_STEP;
    this.offset.y -= down * view.height * KEY_STEP;
    this.settle();
  }

  /** Leaves no gap at the photo's edges. */
  settle(): void {
    const { photo, view } = this.sizes();
    const x = Math.max(0, (photo.width * this.scale - view.width) / 2);
    const y = Math.max(0, (photo.height * this.scale - view.height) / 2);
    this.offset = { x: between(this.offset.x, -x, x), y: between(this.offset.y, -y, y) };
  }
}
