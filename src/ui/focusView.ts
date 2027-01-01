import { Notice, setIcon, type WorkspaceLeaf } from 'obsidian';
import { CaptureQueue } from '../core/capture';
import { addDays, clockTime, localDay } from '../core/dates';
import {
  PRESETS,
  SOUNDSCAPES,
  cleanSubject,
  currentPreset,
  focusTotals,
  formatMinutes,
  readFocusSettings,
  readable,
  recentSubjects,
  taskLabel,
  type FocusEntry,
  type FocusSettings,
  type OpenTask,
} from '../core/focus';
import { PLANT_HEIGHT, PLANT_WIDTH, plantSeed, plantStage, ridge, skyPoint } from '../core/plant';
import { formatCountdown, type TimerSnapshot } from '../core/timer';
import type MeridiemPlugin from '../main';
import type { MeridiemSettings, Soundscape } from '../types';
import { AlmanacView, type AlmanacHost, type Page } from './almanacView';
import { nameControl, redraw, sendField } from './dom';
import type { FocusDesk } from './focusDesk';
import { createPlant, drawEntry, drawPlant, svg } from './plantSvg';
import { SoundPlayer } from './sound';

export const FOCUS_VIEW_TYPE = 'meridiem-focus';

/** The scene, in squares. */
const SCENE = { width: 96, height: 48, ground: 42 };
const STARS = [[9, 9], [21, 17], [30, 5], [41, 12], [58, 6], [69, 15], [79, 8], [88, 19], [15, 27], [84, 29]];
const SUN = 'M-2 -4h4v1h1v1h1v4h-1v1h-1v1h-4v-1h-1v-1h-1v-4h1v-1h1z';
const MOON = 'M-1 -4h3v1h-2v1h-1v4h1v1h2v1h-3v-1h-1v-1h-1v-4h1v-1h1z';
/** How many days back the subjects on offer come from. */
const RECENT_DAYS = 14;

const LENGTHS: readonly { key: keyof FocusSettings; name: string; unit: string }[] = [
  { key: 'defaultFocusMinutes', name: 'Focus', unit: 'min' },
  { key: 'shortBreakMinutes', name: 'Short break', unit: 'min' },
  { key: 'longBreakMinutes', name: 'Long break', unit: 'min' },
  { key: 'longBreakEvery', name: 'Long break after', unit: 'sessions' },
];

interface RoomData {
  settings: MeridiemSettings;
  open: OpenTask[];
  pinned: OpenTask | null;
  garden: FocusEntry[];
  subjects: string[];
}

/** What is there from the start and only ever changed, so that nothing someone is typing is lost. */
interface Parts {
  sky: SVGElement;
  sun: SVGElement;
  plant: SVGElement;
  state: HTMLElement;
  clock: HTMLElement;
  hint: HTMLElement;
  rounds: HTMLElement;
  main: HTMLButtonElement;
  other: HTMLButtonElement;
  presets: HTMLElement;
  lengths: HTMLElement;
  pinned: HTMLElement;
  subject: HTMLInputElement;
  subjects: HTMLElement;
  note: HTMLInputElement;
  target: HTMLElement;
  queue: HTMLElement;
  totals: HTMLElement;
  garden: HTMLElement;
  detail: HTMLElement;
  options: HTMLElement;
}

/** A page to work in: the countdown with a plant that grows by it, today's tasks, and today's garden. */
export class MeridiemFocusView extends AlmanacView {
  private readonly desk: FocusDesk;
  private readonly sound = new SoundPlayer();
  private parts: Parts | null = null;
  private data: RoomData | null = null;
  /** What each part shows, to leave alone what didn't change. */
  private shown = new Map<HTMLElement | SVGElement, string>();
  private isCustom = false;
  private chosen: number | null = null;
  private about = '';
  /** Someone is putting a character together, which nothing may interrupt. */
  private isComposing = false;
  /** What the sound was last told, so that one that can't play isn't tried every second. */
  private heard: Soundscape | null = null;
  private readonly added = new CaptureQueue();

  constructor(
    leaf: WorkspaceLeaf,
    host: AlmanacHost,
    private readonly plugin: MeridiemPlugin,
  ) {
    super(leaf, host);
    this.desk = plugin.focus;
  }

  override getViewType(): string {
    return FOCUS_VIEW_TYPE;
  }

  override getDisplayText(): string {
    return 'Focus room';
  }

  override getIcon(): string {
    return 'sprout';
  }

  override async onOpen(): Promise<void> {
    this.contentEl.addClass('mr-room-view');
    this.register(this.desk.watch((state) => this.tick(state)));
    const wake = (): void => {
      this.sound.wake();
      this.heard = null;
    };
    this.registerDomEvent(this.contentEl, 'pointerdown', wake);
    this.registerDomEvent(this.contentEl, 'keydown', wake);
    this.desk.remind();
    await super.onOpen();
  }

  override onClose(): Promise<void> {
    this.sound.destroy();
    this.parts = null;
    this.shown = new Map();
    // Once the tab is really gone, or shows something else.
    window.setTimeout(() => this.leave(), 0);
    return super.onClose();
  }

  /** Leaving doesn't end a session by itself, and never without a word. */
  private leave(): void {
    const { workspace } = this.app;
    if (this.plugin.unloaded || !this.desk.isFocusing) return;
    if (workspace.getLeavesOfType(FOCUS_VIEW_TYPE).length > 0) return;
    let isStillThere = false;
    workspace.iterateAllLeaves((leaf) => {
      isStillThere ||= leaf === this.leaf;
    });
    if (!isStillThere) return this.desk.confirmEnd();
    const left = formatCountdown(this.desk.timer.getState().remainingSeconds);
    new Notice(`Your focus session goes on (${left} left). The focus room has the rest.`);
  }

  protected override paint(draw: () => void): void {
    draw();
  }

  protected override async page(): Promise<Page> {
    const settings = this.host.getSettings();
    const today = localDay(new Date());
    const days = Array.from({ length: RECENT_DAYS }, (_, index) => addDays(today, -index));
    const [{ open, pinned }, garden, records] = await Promise.all([
      this.desk.tasks(),
      this.desk.garden(),
      this.host.loadRange(days),
    ]);
    const subjects = recentSubjects(
      open.map(({ text }) => taskLabel(text).subject),
      [...garden].reverse().map(({ subject }) => subject),
      days.flatMap((day) => records.get(day)?.study.map(({ subject }) => subject) ?? []),
    );
    const data = { settings, open, pinned, garden, subjects };
    return {
      day: today,
      content: [today, data, this.desk.state],
      draw: () => {
        this.data = data;
        this.parts ??= this.build();
        this.update(this.parts, data);
      },
    };
  }

  /** Redraws one part, if what it shows is different from last time. */
  private part(el: HTMLElement, content: unknown, draw: () => void): void {
    const next = JSON.stringify(content);
    if (this.shown.get(el) === next) return;
    this.shown.set(el, next);
    redraw(el, draw);
  }

  // ---------- What is always there ----------

  private build(): Parts {
    const { contentEl, desk } = this;
    const room = contentEl.createDiv({ cls: 'mr-room' });

    const stage = room.createDiv({ cls: 'mr-card mr-room-stage' });
    const scene = this.buildScene(stage);
    const state = stage.createDiv({ cls: 'mr-room-state', attr: { 'aria-live': 'polite' } });
    const clock = stage.createDiv({ cls: 'mr-room-clock', attr: { role: 'timer' } });
    const hint = stage.createDiv({ cls: 'mr-room-hint' });
    const rounds = stage.createDiv({ cls: 'mr-room-rounds' });
    const buttons = stage.createDiv({ cls: 'mr-room-buttons' });
    const main = this.button(buttons, 'mr-btn mr-btn-primary', '', () => desk.press());
    const other = this.button(buttons, 'mr-btn', '', () =>
      desk.isFocusing ? desk.confirmEnd() : desk.skipBreak(),
    );
    const presets = stage.createDiv({ cls: 'mr-segmented', attr: { role: 'group' } });
    nameControl(presets, 'Lengths of focus and breaks');
    const lengths = stage.createDiv({ cls: 'mr-room-lengths' });

    const work = room.createDiv({ cls: 'mr-card mr-room-work' });
    work.createDiv({ cls: 'mr-label', text: 'Working on' });
    const pinned = work.createDiv({ cls: 'mr-room-pinned' });
    // Kept as it is typed, because a session can end with someone still in the field.
    const subject = this.field(work, 'Subject', 'dsa', '#', (value) => desk.update({ subject: value }));
    subject.addEventListener('change', () => {
      const tag = cleanSubject(subject.value);
      if (!tag && subject.value.trim()) new Notice('A subject is one word with letters in it, such as dsa.');
      subject.value = tag;
      this.pickSubject(tag);
    });
    const subjects = work.createDiv({ cls: 'mr-room-subjects' });
    const note = this.field(work, 'Note', 'Optional', '', (value) => desk.update({ note: value }));
    note.maxLength = 120;
    const target = work.createDiv({ cls: 'mr-modal-hint' });

    const list = room.createDiv({ cls: 'mr-card mr-room-tasks' });
    list.createDiv({ cls: 'mr-label', text: 'Today’s open tasks' });
    const queue = list.createDiv({ cls: 'mr-room-queue' });
    this.buildAdd(list);

    const garden = room.createDiv({ cls: 'mr-card mr-room-garden' });
    const head = garden.createDiv({ cls: 'mr-room-garden-head' });
    head.createDiv({ cls: 'mr-label', text: 'Today’s garden' });
    const totals = head.createDiv({ cls: 'mr-muted' });
    const bed = garden.createDiv({ cls: 'mr-room-bed' });
    const detail = garden.createDiv({ cls: 'mr-room-detail', attr: { 'aria-live': 'polite' } });

    const options = room.createDiv({ cls: 'mr-card mr-room-options' });
    return {
      ...scene,
      ...{ state, clock, hint, rounds, main, other, presets, lengths, pinned, subject, subjects, note },
      ...{ target, queue, totals, garden: bed, detail, options },
    };
  }

  private buildScene(parent: HTMLElement): Pick<Parts, 'sky' | 'sun' | 'plant'> {
    const { width, height, ground } = SCENE;
    const sky = svg(parent, 'svg', {
      class: 'mr-scene',
      viewBox: `0 0 ${width} ${height}`,
      'aria-hidden': 'true',
    });
    const stars = svg(sky, 'g', { class: 'mr-scene-stars' });
    for (const [x, y] of STARS) svg(stars, 'rect', { x: x!, y: y!, width: 1, height: 1 });
    const sun = svg(sky, 'g', { class: 'mr-scene-sun' });
    svg(sun, 'path', { class: 'is-sun', d: SUN });
    svg(sun, 'path', { class: 'is-moon', d: MOON });
    svg(sky, 'path', { class: 'mr-scene-far', d: ridge(3, width, ground, 9) });
    svg(sky, 'path', { class: 'mr-scene-near', d: ridge(11, width, ground, 4) });
    svg(sky, 'rect', { class: 'mr-scene-ground', x: 0, y: ground, width, height: height - ground });
    const left = Math.floor((width - PLANT_WIDTH) / 2);
    const plant = svg(sky, 'g', {
      class: 'mr-plant',
      transform: `translate(${left} ${ground - PLANT_HEIGHT})`,
    });
    return { sky, sun, plant };
  }

  private button(parent: HTMLElement, cls: string, text: string, run: () => void): HTMLButtonElement {
    const button = parent.createEl('button', { cls, text, attr: { type: 'button' } });
    button.addEventListener('click', run);
    return button;
  }

  private field(
    parent: HTMLElement,
    name: string,
    placeholder: string,
    before: string,
    keep: (value: string) => void,
  ): HTMLInputElement {
    const row = parent.createEl('label', { cls: 'mr-room-field' });
    row.createSpan({ cls: 'mr-label', text: name });
    const box = row.createSpan({ cls: 'mr-room-box' });
    if (before) box.createSpan({ cls: 'mr-dim', text: before, attr: { 'aria-hidden': 'true' } });
    const input = box.createEl('input', {
      cls: 'mr-room-input',
      type: 'text',
      placeholder,
      attr: { autocomplete: 'off', enterkeyhint: 'done' },
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) input.blur();
    });
    const listen = (type: 'input' | 'compositionend'): void =>
      input.addEventListener(type, (event) => {
        this.isComposing = (event as InputEvent).isComposing === true;
        if (!this.isComposing) keep(input.value);
      });
    listen('input');
    listen('compositionend'); // Which comes after its last input.
    return input;
  }

  private pickSubject(subject: string): void {
    this.desk.update({ subject });
    void this.refresh();
  }

  private buildAdd(parent: HTMLElement): void {
    const row = parent.createDiv({ cls: 'mr-room-add' });
    const input = row.createEl('input', {
      cls: 'mr-room-input',
      type: 'text',
      placeholder: 'Add a to-do',
      attr: { autocomplete: 'off', enterkeyhint: 'done' },
    });
    nameControl(input, 'Add a to-do');
    const add = async (): Promise<void> => {
      await sendField(this.added, input, (text, day) => this.desk.addTask(text, day));
      await this.refresh();
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) void add();
    });
    this.button(row, 'mr-btn', 'Add', () => void add());
  }

  // ---------- What changes ----------

  private update(parts: Parts, data: RoomData): void {
    const { settings, open, pinned, garden, subjects } = data;
    const { state } = this.desk;
    this.tick(this.desk.timer.getState());
    this.drawPresets(parts, settings);

    this.part(parts.pinned, [pinned, state.task], () => this.drawPinned(parts.pinned, pinned, state.task));
    const tag = cleanSubject(state.subject);
    if (!this.isComposing) {
      for (const [input, value] of [[parts.subject, state.subject], [parts.note, state.note]] as const) {
        if (input.value !== value) input.value = value;
      }
    }
    this.part(parts.subjects, [subjects, tag], () => {
      for (const subject of subjects) {
        const isOn = subject === tag;
        this.button(parts.subjects, 'mr-room-chip', `#${subject}`, () =>
          this.pickSubject(isOn ? '' : subject),
        ).setAttribute('aria-pressed', String(isOn));
      }
    });
    const places = ['Deep work'];
    if (settings.sections.study && tag) places.push('Study');
    if (settings.logFocusHistory) places.push('Focus');
    const last = places.pop()!;
    parts.target.setText(`Logged to ${places.length > 0 ? `${places.join(', ')} and ${last}` : last} in today’s note.`);

    const rest = open.filter((task) => task !== pinned);
    this.part(parts.queue, [rest, open.length], () => {
      for (const task of rest) this.drawTask(parts.queue, task);
      if (rest.length > 0) return;
      parts.queue.createDiv({ cls: 'mr-room-blank', text: pinned ? 'Nothing else is open.' : 'Nothing is open today.' });
    });

    this.part(parts.garden, garden, () => this.drawGarden(parts, garden));
    this.part(parts.options, settings, () => this.drawOptions(parts.options, settings));
  }

  private drawPresets({ presets, lengths }: Parts, settings: MeridiemSettings): void {
    const current = currentPreset(settings);
    const isCustom = this.isCustom || !current;
    this.part(presets, [current, isCustom], () => {
      const add = (name: string, isOn: boolean, run: () => void): void =>
        this.button(presets, 'mr-segment', name, run).setAttribute('aria-pressed', String(isOn));
      for (const { name, ...preset } of PRESETS) {
        add(name, !isCustom && name === current, () => {
          this.isCustom = false;
          void this.plugin.changeSettings(preset).then(() => this.refresh());
        });
      }
      add('Custom', isCustom, () => {
        this.isCustom = true;
        this.drawPresets(this.parts!, this.host.getSettings());
      });
    });
    lengths.toggle(isCustom);
    if (lengths.contains(lengths.doc.activeElement)) return;
    this.part(lengths, LENGTHS.map(({ key }) => settings[key]), () => {
      for (const { key, name, unit } of LENGTHS) {
        const label = lengths.createEl('label', { cls: 'mr-room-length' });
        label.createSpan({ cls: 'mr-label', text: name });
        const input = label.createEl('input', {
          cls: 'mr-room-input',
          type: 'text',
          value: String(settings[key]),
          attr: { inputmode: 'numeric', autocomplete: 'off', enterkeyhint: 'done' },
        });
        label.createSpan({ cls: 'mr-unit', text: unit });
        input.addEventListener('focus', () => input.select());
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' && !event.isComposing) input.blur();
        });
        input.addEventListener('change', () => {
          const now = this.host.getSettings();
          const typed = input.value.trim() === '' ? NaN : Number(input.value);
          const next = readFocusSettings({ ...now, [key]: typed }, now);
          input.value = String(next[key]);
          this.isCustom = true;
          void this.plugin.changeSettings({ [key]: next[key] });
        });
      }
    });
  }

  private drawPinned(el: HTMLElement, pinned: OpenTask | null, task: string): void {
    const { desk } = this;
    if (!task) {
      el.createDiv({ cls: 'mr-room-blank', text: 'Pin one of today’s tasks, or just start.' });
      return;
    }
    // During a session it stays on the page after it was ticked off, or when only a link named it.
    el.createDiv({ cls: 'mr-room-task-name', text: taskLabel(task).label || task });
    const buttons = el.createDiv({ cls: 'mr-room-pinned-buttons' });
    if (pinned) {
      const done = this.button(buttons, 'mr-btn', 'Mark done', () => void this.finish(pinned, done));
    }
    this.button(buttons, 'mr-btn mr-btn-ghost', 'Unpin', () => desk.pin(null));
  }

  private drawTask(parent: HTMLElement, task: OpenTask): void {
    const { label, subject } = taskLabel(task.text);
    const name = label || task.text;
    const row = parent.createDiv({ cls: 'mr-room-task' });
    const tick = this.button(row, 'mr-room-tick', '', () => void this.finish(task, tick));
    nameControl(tick, `Mark done: ${name}`);
    tick.createSpan({ cls: 'mr-room-box-mark' });
    const pin = this.button(row, 'mr-room-pin', '', () => this.desk.pin(task));
    pin.createSpan({ cls: 'mr-room-task-text', text: name });
    if (task.section === 'big3') pin.createSpan({ cls: 'mr-badge is-rating', text: 'Big 3' });
    if (subject) pin.createSpan({ cls: 'mr-badge', text: `#${subject}` });
    setIcon(pin.createSpan({ cls: 'mr-icon', attr: { 'aria-hidden': 'true' } }), 'pin');
  }

  private async finish(task: OpenTask, button: HTMLButtonElement): Promise<void> {
    button.disabled = true;
    await this.desk.completeTask(task);
    await this.refresh();
    button.disabled = false; // Still there when it couldn't be ticked off.
  }

  private drawGarden({ garden: bed, totals, detail }: Parts, garden: readonly FocusEntry[]): void {
    const { grown, withered, minutes } = focusTotals(garden);
    totals.setText(
      garden.length === 0
        ? ''
        : [`${grown} grown`, withered > 0 && `${withered} withered`, formatMinutes(minutes)].filter(Boolean).join(' · '),
    );
    if (this.chosen !== null && this.chosen >= garden.length) this.chosen = null;
    const say = (index: number | null): void => {
      detail.empty();
      const entry = index === null ? undefined : garden[index];
      if (entry) this.drawDetail(detail, entry);
      else detail.setText(garden.length === 0 ? '' : 'Pick a plant to see its session.');
    };
    if (garden.length === 0) {
      bed.createDiv({ cls: 'mr-room-blank', text: 'Nothing planted yet. Each session grows into a plant here.' });
    }
    const buttons = garden.map((entry, index) => {
      const button = this.button(bed, 'mr-room-plot', '', () => {
        this.chosen = this.chosen === index ? null : index;
        mark();
        say(this.chosen);
      });
      nameControl(button, `${STATUS_NAMES[entry.status]} at ${entry.at}, ${entry.minutes} minutes`);
      drawEntry(createPlant(button, 'mr-room-plant'), entry);
      button.addEventListener('mouseenter', () => say(index));
      button.addEventListener('mouseleave', () => say(this.chosen));
      return button;
    });
    const mark = (): void => {
      for (const [index, button] of buttons.entries()) {
        button.setAttribute('aria-pressed', String(index === this.chosen));
      }
    };
    mark();
    say(this.chosen);
  }

  private drawDetail(el: HTMLElement, { at, minutes, planned, status, subject, text }: FocusEntry): void {
    const time = minutes === planned ? `${minutes} min` : `${minutes} of ${planned} min`;
    el.createSpan({ cls: 'mr-mono', text: `${at} · ${time}` });
    if (status !== 'completed') el.createSpan({ cls: 'mr-badge', text: STATUS_NAMES[status] });
    if (subject) el.createSpan({ cls: 'mr-badge is-rating', text: `#${subject}` });
    el.createSpan({ text: readable(text) || 'No task' }).toggleClass('mr-muted', !text);
  }

  private drawOptions(el: HTMLElement, settings: MeridiemSettings): void {
    const sound = el.createDiv({ cls: 'mr-room-option' });
    sound.createDiv({ cls: 'mr-label', text: 'Sound while you focus' });
    const sounds = sound.createDiv({ cls: 'mr-segmented', attr: { role: 'group' } });
    nameControl(sounds, 'Sound while you focus');
    for (const { id, name } of SOUNDSCAPES) {
      this.button(sounds, 'mr-segment', name, () => void this.plugin.changeSettings({ focusSound: id })).setAttribute(
        'aria-pressed',
        String(settings.focusSound === id),
      );
    }
    const toggle = (name: string, about: string, isOn: boolean, run: () => void): void => {
      const button = this.button(el, 'mr-room-switch', '', run);
      button.setAttribute('role', 'switch');
      button.setAttribute('aria-checked', String(isOn));
      const text = button.createSpan({ cls: 'mr-room-switch-text' });
      text.createSpan({ text: name });
      text.createSpan({ cls: 'mr-muted', text: about });
      button.createSpan({ cls: 'mr-room-knob', attr: { 'aria-hidden': 'true' } });
    };
    toggle('Bell', 'A soft bell when a session or a break ends.', settings.focusChime, () =>
      void this.plugin.changeSettings({ focusChime: !settings.focusChime }),
    );
    toggle('Keep going by itself', 'Breaks and the next session start without a press.', settings.autoStartPhases, () =>
      void this.plugin.changeSettings({ autoStartPhases: !settings.autoStartPhases }),
    );
    toggle(
      'Keep the garden in the note',
      'One line for each session under Focus. Off, the garden stays on this device for the day.',
      settings.logFocusHistory,
      () => void this.plugin.hear(this.desk.keepInNote(!settings.logFocusHistory)),
    );
  }

  // ---------- Every second ----------

  private tick(state: TimerSnapshot): void {
    const { parts, data } = this;
    if (!parts || !data) return;
    const { settings, garden } = data;
    const cycle = this.desk.state;
    const { note: _note, subject: _subject, ...about } = cycle;
    const next = JSON.stringify(about);
    if (next !== this.about) {
      // Another task, or a session that ended: more than the clock changes.
      this.about = next;
      void this.refresh();
    }
    const { phase, status, durationSeconds, remainingSeconds, elapsedSeconds } = state;
    const isBreak = phase !== 'focus';
    const isIdle = status === 'idle';
    const sound = !isBreak && status === 'running' ? this.host.getSettings().focusSound : 'off';
    if (sound !== this.heard) this.sound.play(sound);
    this.heard = sound;

    const growth = elapsedSeconds / durationSeconds;
    const set = (el: HTMLElement, text: string): void => {
      if (el.textContent !== text) el.setText(text);
    };
    const breakName = phase === 'long' ? 'Long break' : 'Short break';
    const ended = isIdle && cycle.last ? ENDINGS[cycle.last] : '';
    const every = settings.longBreakEvery;
    set(
      parts.state,
      ended ||
        (status === 'paused'
          ? isBreak
            ? 'Break paused'
            : 'Paused'
          : isBreak
            ? isIdle
              ? 'Time for a break'
              : breakName
            : isIdle
              ? 'Ready when you are'
              : `Focus ${Math.min(cycle.done, every - 1) + 1} of ${every}`),
    );
    set(parts.clock, formatCountdown(remainingSeconds));
    set(
      parts.hint,
      isIdle
        ? isBreak
          ? `Next is a ${breakName.toLowerCase()} of ${durationSeconds / 60} min`
          : `Next is ${durationSeconds / 60} min of focus`
        : isBreak
          ? `Look at something far away. The next session ${settings.autoStartPhases ? 'starts by itself' : 'waits for you'}.`
          : plantStage(growth),
    );
    set(parts.main, status === 'running' ? 'Pause' : status === 'paused' ? 'Resume' : isBreak ? 'Start break' : 'Start focus');
    set(parts.other, isBreak ? 'Skip break' : 'End session');
    parts.other.toggle(isBreak || !isIdle);
    this.part(parts.rounds, [cycle.done, every], () => {
      nameControl(parts.rounds.createSpan({ cls: 'mr-hidden' }), `${cycle.done} of ${every} sessions before a long break`);
      for (let index = 0; index < every; index += 1) {
        parts.rounds.createSpan({ cls: `mr-room-round${index < cycle.done ? ' is-done' : ''}` });
      }
    });

    parts.sky.dataset.time = isBreak ? 'night' : 'day';
    parts.sky.dataset.status = status;
    const { x, y } = skyPoint(isIdle ? 0.12 : growth, SCENE.width, SCENE.ground);
    parts.sun.setAttribute('transform', `translate(${x} ${y})`);

    // While nothing grows, the last plant stands there: whole after a session, withered after a bad one.
    const last = garden.at(-1);
    const resting = isBreak || cycle.last ? last : undefined;
    const isGrowing = !isBreak && !isIdle;
    const at = clockTime(new Date(this.desk.timer.startedAt));
    const plant = isGrowing
      ? [plantSeed(at, durationSeconds / 60), Math.floor(growth * 250) / 250]
      : (resting ?? null);
    const drawn = JSON.stringify(plant);
    if (this.shown.get(parts.plant) === drawn) return;
    this.shown.set(parts.plant, drawn);
    if (isGrowing) drawPlant(parts.plant, ...(plant as [number, number]));
    else if (resting) drawEntry(parts.plant, resting);
    else drawPlant(parts.plant, 0, 0);
  }
}

const STATUS_NAMES = { completed: 'Completed', partial: 'Ended early', abandoned: 'Abandoned' } as const;
const ENDINGS = { completed: 'Session complete', partial: 'Session logged', abandoned: 'Session abandoned' } as const;
