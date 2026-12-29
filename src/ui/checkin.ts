import type { DailyFrontmatter } from '../types';
import { ChoiceRow, NumberInput } from './dom';
import type { FieldActions } from './hud';

const DEEP_WORK_PICKS = [0, 2, 4, 6, 8];
const RATINGS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** The evening controls under the note's `## Check-in` heading. */
export class CheckinPanel {
  readonly el: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly hours: NumberInput;
  private readonly picks: ChoiceRow<number>;
  private readonly workout: ChoiceRow<boolean>;
  private readonly rating: ChoiceRow<number>;
  private readonly ratingText: HTMLElement;

  constructor(parent: HTMLElement | DocumentFragment, actions: FieldActions) {
    const choose = (patch: Parameters<FieldActions['save']>[0]): void => {
      actions.save(patch);
      actions.commit();
    };
    this.el = parent.createDiv({ cls: 'mr-checkin', attr: { contenteditable: 'false' } });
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
  }

  update(daily: DailyFrontmatter): void {
    this.hours.set(daily.deepWorkHours);
    this.picks.set(daily.deepWorkHours);
    this.workout.set(daily.workoutDone);
    const { dayRating } = daily;
    this.rating.set(dayRating, (option) => dayRating !== null && option <= dayRating);
    this.ratingText.setText(dayRating === null ? '— not rated' : `${dayRating} / 10`);
    this.ratingText.toggleClass('is-blank', dayRating === null);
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
