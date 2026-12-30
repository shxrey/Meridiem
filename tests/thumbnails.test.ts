import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App, TFile as VaultFile } from 'obsidian';
import { thumbnail } from '../src/ui/photo';
import { Thumbnails } from '../src/ui/thumbnails';
import { TFile } from './fakes/obsidian';

vi.mock('../src/ui/photo', () => ({ thumbnail: vi.fn() }));

/** An observer that sees what a test tells it to. */
class Observer {
  static last: Observer;
  readonly seen = new Set<unknown>();
  constructor(private readonly tell: (entries: { isIntersecting: boolean; target: unknown }[]) => void) {
    Observer.last = this;
  }
  observe = (target: unknown): void => void this.seen.add(target);
  unobserve = (target: unknown): void => void this.seen.delete(target);
  disconnect = (): void => this.seen.clear();
  show = (target: unknown, isIntersecting = true): void => this.tell([{ isIntersecting, target }]);
}

const settle = (): Promise<unknown> => new Promise((resolve) => setTimeout(resolve));
const image = (): HTMLImageElement =>
  ({ src: '', isConnected: true, parentElement: null, replaceWith: vi.fn() }) as unknown as HTMLImageElement;
const file = (path: string): VaultFile =>
  Object.assign(new TFile(), { path, extension: 'jpg', stat: { mtime: 5 } }) as unknown as VaultFile;

/** Reads that wait until a test lets them go on. */
function open() {
  const reads: ((data: ArrayBuffer) => void)[] = [];
  const readBinary = vi.fn(() => new Promise<ArrayBuffer>((resolve) => reads.push(resolve)));
  const getResourcePath = ({ path }: VaultFile): string => `app://local/${path}?5`;
  const thumbnails = new Thumbnails({ vault: { readBinary, getResourcePath } } as unknown as App);
  const loader = thumbnails.watch({} as HTMLElement);
  const finish = async (): Promise<void> => {
    for (const go of reads.splice(0)) go(new ArrayBuffer(1));
    await settle();
  };
  return { thumbnails, loader, observer: Observer.last, readBinary, finish };
}

let addresses: string[];
beforeEach(() => {
  addresses = [];
  let made = 0;
  vi.stubGlobal('IntersectionObserver', Observer);
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const address = `blob:${(made += 1)}`;
    addresses.push(address);
    return address;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((address) => {
    addresses = addresses.filter((one) => one !== address);
  });
  vi.mocked(thumbnail).mockResolvedValue(new Blob(['small']));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('thumbnails', () => {
  it('are made once for each photo, when it comes near the screen', async () => {
    const { loader, observer, readBinary, finish } = open();
    const [first, second, photo] = [image(), image(), file('a.jpg')];
    loader.add(first, photo);
    expect(readBinary).not.toHaveBeenCalled();
    observer.show(first);
    await finish();
    expect(first.src).toBe('blob:1');
    loader.add(second, photo);
    expect(second.src).toBe('blob:1');
    expect(readBinary).toHaveBeenCalledTimes(1);
  });

  it('hold on to no image that has its photo, or that is off the page', async () => {
    const { loader, observer, readBinary, finish } = open();
    const [shown, dropped, past, waiting] = [image(), image(), image(), image()];
    for (const [at, one] of [shown, past, waiting, dropped].entries()) loader.add(one, file(`${at}.jpg`));
    expect(observer.seen.size).toBe(4);
    observer.show(shown);
    observer.show(waiting);
    expect(observer.seen).toEqual(new Set([past, dropped]));
    observer.show(past); // Two are read at once, so this one has to wait, and is scrolled past.
    observer.show(past, false);
    observer.show(dropped);
    loader.drop(dropped);
    observer.show(dropped); // A last message about it.
    await finish();
    expect(observer.seen).toEqual(new Set([past]));
    expect([shown.src, waiting.src, past.src, dropped.src]).toEqual(['blob:1', 'blob:2', '', '']);
    expect(readBinary).toHaveBeenCalledTimes(2);
  });

  it('stop for good when their page is drawn again or closed', async () => {
    const { loader, observer, readBinary, finish } = open();
    const waiting = [image(), image(), image(), image()];
    waiting.forEach((one, at) => loader.add(one, file(`${at}.jpg`)));
    for (const one of waiting) observer.show(one); // Two are read at once, the others wait.
    expect(readBinary).toHaveBeenCalledTimes(2);
    loader.stop();
    expect(observer.seen.size).toBe(0);
    await finish();
    expect(readBinary).toHaveBeenCalledTimes(2);
    loader.add(waiting[3]!, file('late.jpg'));
    expect(observer.seen.size).toBe(0);
  });

  it('are not made any more once the plugin is turned off, also when one was on its way', async () => {
    const { thumbnails, loader, observer, finish } = open();
    const [done, late] = [image(), image()];
    loader.add(done, file('a.jpg'));
    observer.show(done);
    await finish();
    expect(addresses).toEqual(['blob:1']);
    loader.add(late, file('b.jpg'));
    observer.show(late);
    thumbnails.destroy();
    expect(addresses).toEqual([]);
    await finish();
    expect([late.src, addresses]).toEqual(['', []]);
  });

  it('are made again for another photo with the same name and time', async () => {
    const { thumbnails, loader, observer, finish } = open();
    const [old, next, photo] = [image(), image(), file('a.jpg')];
    const [version, address] = [thumbnails.versionOf(photo), thumbnails.addressOf(photo)];
    loader.add(old, photo);
    observer.show(old);
    await finish();
    thumbnails.forget(photo);
    thumbnails.forget(photo);
    expect(addresses).toEqual([]);
    expect(thumbnails.versionOf(photo)).not.toBe(version);
    expect(thumbnails.addressOf(photo)).not.toBe(address);
    loader.add(next, photo);
    observer.show(next);
    await finish();
    expect(next.src).toBe('blob:2');
    // Deleted and put back, it is another file.
    expect(thumbnails.versionOf(file('a.jpg'))).not.toBe(thumbnails.versionOf(photo));
  });

  it('do not keep the old photo when it is replaced while it is read', async () => {
    const { thumbnails, loader, observer, finish } = open();
    const [old, photo] = [image(), file('a.jpg')];
    loader.add(old, photo);
    observer.show(old);
    thumbnails.forget(photo);
    await finish();
    expect([old.src, addresses]).toEqual(['', []]);
  });
});
