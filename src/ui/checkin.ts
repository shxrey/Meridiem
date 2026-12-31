import { MOOD_VALUES, moodLabel } from '../core/habits';
import { formatNumber } from '../core/metrics';
import { formatCountdown, type TimerSnapshot } from '../core/timer';
import type { DailyFrontmatter, MeridiemSettings, MoodValue } from '../types';
import { ChoiceRow, NumberInput } from './dom';
import type { FieldActions } from './hud';

const DEEP_WORK_PICKS = [0, 2, 4, 6, 8];
const RATINGS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export interface TimerControls {
  getState: () => TimerSnapshot;
  start: () => void;
  pause: () => void;
  resume: () => void;
  finishEarly: () => void;
  cancel: () => void;
}

/** The evening controls under the note's `## Check-in` heading. */
export class CheckinPanel {
  readonly el: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly hours: NumberInput;
  private readonly picks: ChoiceRow<number>;
  private readonly workout: ChoiceRow<boolean>;
  private readonly rating: ChoiceRow<number>;
  private readonly ratingText: HTMLElement;
  private readonly mood: ChoiceRow<MoodValue>;
  private readonly bodyRow: HTMLElement;
  private readonly sleepInput: NumberInput;
  private readonly waterInput: NumberInput;
  private readonly sleepUnit: HTMLElement;
  private readonly waterUnit: HTMLElement;
  private readonly timerRow: HTMLElement;
  private readonly timerReadout: HTMLElement;
  private readonly timerPrimary: HTMLButtonElement;
  private readonly timerFinish: HTMLButtonElement;
  private readonly timerCancel: HTMLButtonElement;

  constructor(
    parent: HTMLElement | DocumentFragment,
    actions: FieldActions,
    private readonly timer: TimerControls,
  ) {
    const choose = (patch: Parameters<FieldActions['save']>[0]): void => {
      actions.save(patch);
      actions.commit();
    };
    this.el = parent.createDiv({ cls: 'mr-checkin', attr: { contenteditable: 'false', hidden: true } });
    this.grid = this.el.createDiv({ cls: 'mr-checkin-grid' });

    // A real label, so the whole row focuses the number.
    const work = this.group('Deep work', 'mr-work', 'label');
    this.hours = new NumberInput(work.head, {
      field: 'deepWorkHours',
      label: 'Deep work hours',
      className: 'mr-small',
      onChange: (value) => actions.save({ deepWorkHours: value }),
      onCommit: actions.commit,
    });
    work.head.createSpan({ cls: 'mr-unit', text: 'h' });
    this.picks = new ChoiceRow(
      work.el,
      'Quick deep work hours',
      'mr-choices',
      DEEP_WORK_PICKS.map((value) => ({ value, label: String(value) })),
      (value) => choose({ deepWorkHours: value }),
    );

    this.timerRow = work.el.createDiv({ cls: 'mr-timer-row' });
    this.timerReadout = this.timerRow.createSpan({ cls: 'mr-timer-readout' });
    this.timerPrimary = this.timerRow.createEl('button', {
      cls: 'mr-timer-btn is-primary',
      attr: { type: 'button' },
    });
    this.timerFinish = this.timerRow.createEl('button', {
      cls: 'mr-timer-btn',
      text: 'Log',
      attr: { type: 'button' },
    });
    this.timerCancel = this.timerRow.createEl('button', {
      cls: 'mr-timer-btn',
      text: 'Reset',
      attr: { type: 'button' },
    });
    this.timerPrimary.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const state = timer.getState();
      if (state.status === 'idle') timer.start();
      else if (state.status === 'running') timer.pause();
      else timer.resume();
    });
    this.timerFinish.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      timer.finishEarly();
    });
    this.timerCancel.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      timer.cancel();
    });
    this.updateTimer(timer.getState());

    const workout = this.group('Workout', 'mr-workout');
    this.workout = new ChoiceRow<boolean>(
      workout.el,
      'Workout',
      'mr-choices',
      [
        { value: true, label: 'Done', tone: 'good' },
        { value: false, label: 'Not yet' },
      ],
      (value) => choose({ workoutDone: value }),
    );

    const rating = this.group('Day rating', 'mr-rating');
    this.ratingText = rating.head.createSpan({ cls: 'mr-rating-text' });
    this.rating = new ChoiceRow(
      rating.el,
      'Day rating from 1 to 10',
      'mr-scale',
      RATINGS.map((value) => ({ value, label: String(value) })),
      (value) => choose({ dayRating: value }),
    );

    const mood = this.group('Mood', 'mr-mood');
    this.mood = new ChoiceRow<MoodValue>(
      mood.el,
      'Mood or energy',
      'mr-choices mr-mood-choices',
      MOOD_VALUES.map((value) => ({ value, label: moodLabel(value) })),
      (value) => choose({ mood: value }),
    );

    this.bodyRow = this.grid.createDiv({ cls: 'mr-group mr-body-metrics' });
    const sleep = this.bodyRow.createEl('label', { cls: 'mr-mini-field' });
    sleep.createSpan({ cls: 'mr-label', text: 'Sleep' });
    this.sleepInput = new NumberInput(sleep, {
      field: 'sleepHours',
      label: 'Sleep hours',
      className: 'mr-small',
      onChange: (value) => actions.save({ sleepHours: value }),
      onCommit: actions.commit,
    });
    this.sleepUnit = sleep.createSpan({ cls: 'mr-unit' });

    const water = this.bodyRow.createEl('label', { cls: 'mr-mini-field' });
    water.createSpan({ cls: 'mr-label', text: 'Water' });
    this.waterInput = new NumberInput(water, {
      field: 'waterL',
      label: 'Water litres',
      className: 'mr-small',
      onChange: (value) => actions.save({ waterL: value }),
      onCommit: actions.commit,
    });
    this.waterUnit = water.createSpan({ cls: 'mr-unit' });
  }

  update(daily: DailyFrontmatter, settings: MeridiemSettings): void {
    this.hours.set(daily.deepWorkHours);
    this.picks.set(daily.deepWorkHours);
    this.workout.set(daily.workoutDone);
    this.sleepInput.set(daily.sleepHours);
    this.waterInput.set(daily.waterL);
    const { dayRating } = daily;
    this.rating.set(dayRating, (option) => dayRating !== null && option <= dayRating);
    this.ratingText.setText(dayRating === null ? '— not rated' : `${dayRating} / 10`);
    this.ratingText.toggleClass('is-blank', dayRating === null);
    this.mood.set(daily.mood);
    this.goal(this.sleepUnit, daily.sleepHours, settings.sleepGoalH, 'h');
    this.goal(this.waterUnit, daily.waterL, settings.waterGoalL, 'L');
    this.bodyRow.toggle(settings.showSleepAndWater);
    this.el.toggleClass('is-body-hidden', !settings.showSleepAndWater);
    this.updateTimer(this.timer.getState());
  }

  updateTimer(state: TimerSnapshot): void {
    const active = state.status !== 'idle';
    this.timerRow.dataset.status = state.status;
    this.timerReadout.setText(formatCountdown(state.remainingSeconds));
    this.timerPrimary.setText(
      state.status === 'idle' ? 'Start focus' : state.status === 'running' ? 'Pause' : 'Resume',
    );
    this.timerFinish.toggle(active);
    this.timerCancel.toggle(active);
  }

  private goal(el: HTMLElement, value: number | null, goal: number | null, unit: string): void {
    el.setText(goal === null ? unit : `/ ${formatNumber(goal)} ${unit}`);
    el.toggleClass('is-good', value !== null && goal !== null && value >= goal);
  }

  private group(
    label: string,
    className: string,
    headTag: 'div' | 'label' = 'div',
  ): { el: HTMLElement; head: HTMLElement } {
    const el = this.grid.createDiv({ cls: `mr-group ${className}` });
    const head = el.createEl(headTag, { cls: 'mr-group-head' });
    head.createSpan({ cls: 'mr-label', text: label });
    return { el, head };
  }
}
