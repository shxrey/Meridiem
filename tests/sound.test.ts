import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SoundPlayer, ringBell } from '../src/ui/sound';

/** A context that can fail right after it was made, and remembers whether it was let go of. */
class FakeContext {
  static made: FakeContext[] = [];
  static isBroken = false;
  state = 'running';
  sampleRate = 100;
  currentTime = 0;
  destination = {};
  constructor() {
    FakeContext.made.push(this);
  }
  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
  private node(): object {
    const param = (): object => ({
      value: 0,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
      setTargetAtTime: vi.fn(),
    });
    const node = { gain: param(), frequency: param(), start: vi.fn(), stop: vi.fn(), connect: (to: object) => to };
    return node;
  }
  createGain(): object {
    if (FakeContext.isBroken) throw new Error('No sound card.');
    return this.node();
  }
  createOscillator = (): object => this.node();
  createBiquadFilter = (): object => this.node();
}
const states = (): string[] => FakeContext.made.map(({ state }) => state);

beforeEach(() => {
  FakeContext.made = [];
  FakeContext.isBroken = true;
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal('window', { setTimeout: (run: (value: unknown) => void, ms: number, value: unknown) => setTimeout(run, ms, value) });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sound that can’t start', () => {
  it('lets go of what it had, and can be tried again', () => {
    const player = new SoundPlayer();
    player.play('drone');
    expect(states()).toEqual(['closed']);
    FakeContext.isBroken = false;
    player.play('drone');
    player.play('drone'); // It already plays.
    expect(states()).toEqual(['closed', 'running']);
    player.play('off');
    vi.runAllTimers();
    expect(states()).toEqual(['closed', 'closed']);
  });

  it('does the same for the bell', () => {
    ringBell();
    expect(states()).toEqual(['closed']);
    FakeContext.isBroken = false;
    ringBell();
    expect(states()).toEqual(['closed', 'running']);
    vi.runAllTimers();
    expect(states()).toEqual(['closed', 'closed']);
  });
});
