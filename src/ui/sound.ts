import type { Soundscape } from '../types';

const FADE_S = 0.8;
const NOISE_S = 6;
/** How loud each one is, so that they sound alike. */
const LEVELS = { rain: 0.11, brown: 0.3, drone: 0.12 } as const;
/** A low fifth with an octave over it, each a little out of tune to make it breathe. */
const DRONE = [110, 110.6, 164.8, 220.4];
/** A small bell: its tones, how loud they start and how long they ring. */
const BELL = [
  [660, 0.1, 2.4],
  [1322, 0.045, 1.6],
  [1986, 0.02, 0.9],
] as const;

/** Rain is all frequencies at once. Brown noise wanders, which leaves the low ones. */
function createNoise(context: AudioContext, isBrown: boolean): AudioBufferSourceNode {
  const length = context.sampleRate * NOISE_S;
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const samples = buffer.getChannelData(0);
  const seam = Math.floor(length / 20);
  let level = 0;
  for (let index = 0; index < length; index += 1) {
    const white = Math.random() * 2 - 1;
    level = isBrown ? (level + white * 0.02) / 1.02 : white;
    samples[index] = isBrown ? level * 3.5 : level;
  }
  // The end turns into the start, so going round doesn't click.
  for (let index = 0; index < seam; index += 1) {
    const share = index / seam;
    const at = length - seam + index;
    samples[at] = samples[at]! * (1 - share) + samples[index]! * share;
  }
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.loopStart = seam / context.sampleRate;
  return source;
}

function filter(context: AudioContext, type: BiquadFilterType, frequency: number): BiquadFilterNode {
  const node = context.createBiquadFilter();
  node.type = type;
  node.frequency.value = frequency;
  return node;
}

/** Turns a level up and down slowly, by `depth` around where it is. */
function sway(context: AudioContext, target: AudioParam, seconds: number, depth: number): void {
  const wave = context.createOscillator();
  const amount = context.createGain();
  wave.frequency.value = 1 / seconds;
  amount.gain.value = depth;
  wave.connect(amount).connect(target);
  wave.start();
}

function build(context: AudioContext, kind: Exclude<Soundscape, 'off'>, out: AudioNode): void {
  if (kind === 'drone') {
    const warm = filter(context, 'lowpass', 520);
    warm.connect(out);
    sway(context, warm.frequency, 23, 160);
    for (const [index, frequency] of DRONE.entries()) {
      const tone = context.createOscillator();
      const volume = context.createGain();
      tone.type = 'triangle';
      tone.frequency.value = frequency;
      volume.gain.value = 0.3;
      sway(context, volume.gain, 11 + index * 4, 0.12);
      tone.connect(volume).connect(warm);
      tone.start();
    }
    return;
  }
  const noise = createNoise(context, kind === 'brown');
  if (kind === 'brown') noise.connect(filter(context, 'lowpass', 480)).connect(out);
  else {
    const drops = context.createGain();
    drops.gain.value = 0.8;
    sway(context, drops.gain, 9, 0.2);
    noise
      .connect(filter(context, 'highpass', 700))
      .connect(filter(context, 'lowpass', 5200))
      .connect(drops)
      .connect(out);
  }
  noise.start();
}

const close = (context: AudioContext): void => {
  if (context.state !== 'closed') void context.close();
};

/** Background sound that is made on the spot. Nothing is downloaded, and nothing plays while off. */
export class SoundPlayer {
  private playing: { kind: Soundscape; context: AudioContext; volume: GainNode } | null = null;
  private wanted: Soundscape = 'off';

  play(kind: Soundscape): void {
    if (kind === this.wanted) return;
    this.wanted = kind;
    this.stop();
    if (kind === 'off') return;
    let context: AudioContext | undefined;
    try {
      context = new AudioContext();
      const volume = context.createGain();
      volume.gain.setValueAtTime(0, context.currentTime);
      volume.gain.linearRampToValueAtTime(LEVELS[kind], context.currentTime + FADE_S);
      volume.connect(context.destination);
      this.playing = { kind, context, volume };
      build(context, kind, volume);
      this.wake();
    } catch (error) {
      console.error('Meridiem: could not play', kind, error);
      this.playing = null;
      this.wanted = 'off'; // So that the next try isn't taken for one that already plays.
      if (context) close(context);
    }
  }

  /** After a restart nothing may sound until someone touches the page. */
  wake(): void {
    const { playing } = this;
    if (playing?.context.state === 'suspended') void playing.context.resume().catch(() => undefined);
  }

  /** Lets go of the sound right away, without fading out. */
  destroy(): void {
    if (this.playing) close(this.playing.context);
    this.playing = null;
    this.wanted = 'off';
  }

  private stop(): void {
    const { playing } = this;
    if (!playing) return;
    this.playing = null;
    const { context, volume } = playing;
    const now = context.currentTime;
    volume.gain.cancelScheduledValues(now);
    volume.gain.setTargetAtTime(0, now, FADE_S / 4);
    window.setTimeout(() => close(context), FADE_S * 1000);
  }
}

/** Rings once, and lets go of the sound when it has faded. */
export function ringBell(): void {
  let context: AudioContext | undefined;
  try {
    context = new AudioContext();
    const start = context.currentTime + 0.03;
    for (const [frequency, level, seconds] of BELL) {
      const tone = context.createOscillator();
      const volume = context.createGain();
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(level, start + 0.012);
      volume.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
      tone.connect(volume).connect(context.destination);
      tone.start(start);
      tone.stop(start + seconds);
    }
    window.setTimeout(close, 2800, context);
  } catch (error) {
    console.error('Meridiem: could not ring the bell', error);
    if (context) close(context);
  }
}
