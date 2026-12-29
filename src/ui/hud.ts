import { calorieGap, formatNumber, stepProgress, weightDelta } from '../core/metrics';
import type { HabitStreak } from '../core/metrics';
import type { DailyFrontmatter, DailyPatch, MeridiemSettings, NumberField } from '../types';
import { ChoiceRow, NumberInput, nameControl } from './dom';

export interface FieldActions {
  save: (patch: DailyPatch) => void;
  commit: () => void;
  openMeals?: () => void;
}

const NOT_LOGGED = 'Not logged';

interface Cell {
  el: HTMLElement;
  value: HTMLElement;
  note: HTMLElement;
}

/** One strip of four metrics. Every number is edited where it is shown. */
export class HeroHud {
  private readonly weight: NumberInput;
  private readonly steps: NumberInput;
  private readonly caloriesIn: NumberInput;
  private readonly caloriesTarget: NumberInput;
  private readonly protein: NumberInput;
  private readonly habit: ChoiceRow<boolean>;
  private readonly cells: Record<'weight' | 'steps' | 'calories' | 'habit', Cell>;
  private readonly habitLabel: HTMLElement;
  private readonly habitDays: HTMLElement;
  private readonly habitUnit: HTMLElement;
  private readonly progress: HTMLElement;
  private readonly gap: HTMLElement;

  constructor(
    parent: HTMLElement,
    private readonly actions: FieldActions,
  ) {
    const strip = parent.createDiv({ cls: 'mr-hud', attr: { role: 'group' } });
    nameControl(strip, 'Daily metrics');
    const weight = this.cell(strip, 'Weight');
    const steps = this.cell(strip, 'Steps');
    const calories = this.cell(strip, 'Calories');
    const habit = this.cell(strip, 'Habit');
    this.cells = { weight, steps, calories, habit };

    this.weight = this.number(weight.value, 'weight', 'Weight', 'mr-figure');
    this.steps = this.number(steps.value, 'steps', 'Steps', 'mr-figure');
    this.progress = steps.el.createDiv({ cls: 'mr-progress', attr: { 'aria-hidden': 'true' } });

    this.caloriesIn = this.number(calories.value, 'caloriesIn', 'Calories eaten', 'mr-figure');
    const target = calories.value.createEl('label', { cls: 'mr-target' });
    target.createSpan({ text: '/' });
    this.caloriesTarget = this.number(target, 'caloriesTarget', 'Calorie target', 'mr-small', 'target');
    this.gap = calories.note.createSpan();
    const proteinRow = calories.el.createDiv({ cls: 'mr-calories-foot' });
    const protein = proteinRow.createEl('label', { cls: 'mr-protein' });
    protein.createSpan({ text: 'Protein' });
    this.protein = this.number(protein, 'proteinG', 'Protein in grams', 'mr-small');
    protein.createSpan({ text: 'g' });
    if (actions.openMeals) {
      const addMeal = proteinRow.createEl('button', {
        cls: 'mr-meal-trigger',
        text: '+ Meal',
        attr: { type: 'button', 'aria-label': 'Log a meal' },
      });
      addMeal.addEventListener('click', (event) => {
        event.stopPropagation();
        actions.openMeals?.();
      });
    }

    this.habitLabel = habit.el.querySelector<HTMLElement>('.mr-label')!;
    this.habitDays = habit.value.createSpan({ cls: 'mr-figure' });
    this.habitUnit = habit.value.createSpan({ cls: 'mr-unit' });
    this.habit = new ChoiceRow<boolean>(
      habit.el,
      'Habit today',
      'mr-choices',
      [
        { value: true, label: 'Clean', tone: 'good' },
        { value: false, label: 'Reset', tone: 'reset' },
      ],
      (value) => {
        actions.save({ habit: value });
        actions.commit();
      },
    );
  }

  update(daily: DailyFrontmatter, streak: HabitStreak, settings: MeridiemSettings): void {
    this.weight.set(daily.weight);
    this.steps.set(daily.steps);
    this.caloriesIn.set(daily.caloriesIn);
    this.caloriesTarget.set(daily.caloriesTarget);
    this.protein.set(daily.proteinG);

    const delta = weightDelta(daily.weight, settings.weightGoal);
    this.note('weight', daily.weight === null ? NOT_LOGGED : (delta?.label ?? 'Logged'));
    this.tone('weight', delta?.kind === 'at-goal' ? 'good' : null);

    const progress = stepProgress(daily.steps, settings.stepGoal);
    const goal = settings.stepGoal === null ? '' : formatNumber(settings.stepGoal);
    let stepNote = progress ? 'Logged' : NOT_LOGGED;
    if (progress?.complete) stepNote = progress.percent === 100 ? 'Goal reached' : `${progress.percent}% of ${goal}`;
    else if (progress && progress.percent !== null) stepNote = `${progress.percent}% of ${goal}`;
    this.note('steps', stepNote);
    this.tone('steps', progress?.complete ? 'good' : null);
    this.progress.setCssProps({ '--mr-fill': String(progress?.fill ?? 0) });
    this.progress.toggleClass('is-hidden', settings.stepGoal === null);

    const gap = calorieGap(daily.caloriesIn, daily.caloriesTarget);
    const missing = daily.caloriesIn === null ? NOT_LOGGED : 'No target set';
    this.gap.setText(gap?.label ?? missing);
    this.tone('calories', gap?.kind === 'on-target' ? 'good' : null);

    this.habitLabel.setText(settings.habitLabel);
    this.habit.name.setText(`${settings.habitLabel} today`);
    this.habit.set(daily.habit);
    this.habitDays.setText(daily.habit === null ? '—' : String(streak.days));
    this.habitDays.toggleClass('is-blank', daily.habit === null);
    this.habitUnit.setText(daily.habit === null ? '' : streak.days === 1 ? 'day' : 'days');
    this.note('habit', this.habitNote(daily.habit, streak));
    this.tone('habit', daily.habit === null ? null : daily.habit ? 'good' : 'reset');
  }

  private habitNote(habit: boolean | null, streak: HabitStreak): string {
    if (habit === true) return 'Current streak';
    if (habit === false) return 'Streak reset';
    return streak.carried > 0 ? `Not logged, ${streak.carried} so far` : NOT_LOGGED;
  }

  private note(cell: keyof typeof this.cells, text: string): void {
    this.cells[cell].note.setText(text);
  }

  private tone(cell: keyof typeof this.cells, tone: 'good' | 'reset' | null): void {
    if (tone) this.cells[cell].el.dataset.tone = tone;
    else delete this.cells[cell].el.dataset.tone;
  }

  private cell(strip: HTMLElement, label: string): Cell {
    const el = strip.createDiv({ cls: 'mr-cell' });
    el.createDiv({ cls: 'mr-label', text: label });
    const value = el.createDiv({ cls: 'mr-value' });
    const note = el.createDiv({ cls: 'mr-note' });
    // The whole upper part of a cell is a target, not only its digits.
    el.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      if (target.closest('button, input, label')) return;
      value.querySelector('input')?.focus();
    });
    return { el, value, note };
  }

  private number(
    parent: HTMLElement,
    field: NumberField,
    label: string,
    className: string,
    placeholder?: string,
  ): NumberInput {
    return new NumberInput(parent, {
      field,
      label,
      className,
      placeholder,
      onChange: (value) => this.actions.save({ [field]: value }),
      onCommit: this.actions.commit,
    });
  }
}
