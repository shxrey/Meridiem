import type { HabitStreak } from '../core/metrics';
import type { HabitDef } from '../types';
import { nameControl } from './dom';

export interface HabitDay extends HabitDef {
  value: boolean | null;
  streak: HabitStreak;
}

interface Pill {
  el: HTMLElement;
  name: HTMLElement;
  streak: HTMLElement;
}

/** The extra habits under the metrics: one pill each, pressed to move it to its next state. */
export class HabitBar {
  private readonly el: HTMLElement;
  private readonly pills = new Map<string, Pill>();
  private shown = '';

  constructor(
    parent: HTMLElement,
    private readonly onPress: (id: string) => void,
  ) {
    this.el = parent.createDiv({ cls: 'mr-habits-bar', attr: { role: 'group' } });
    nameControl(this.el, 'Extra habits');
  }

  update(habits: readonly HabitDay[]): void {
    this.el.toggle(habits.length > 0);
    const ids = habits.map(({ id }) => id).join(' ');
    if (ids !== this.shown) {
      this.shown = ids;
      this.el.empty();
      this.pills.clear();
      for (const { id } of habits) this.pills.set(id, this.pill(id));
    }
    // Pills stay in place while their text changes: a new button would lose the keyboard's focus.
    for (const { id, label, value, streak } of habits) {
      const { el, name, streak: count } = this.pills.get(id)!;
      const carried = streak.carried > 0;
      name.setText(label);
      if (value === null) {
        el.dataset.state = 'unlogged';
        count.setText(carried ? `${streak.carried} d*` : '—');
        el.title = `${label}: not logged${carried ? `, ${streak.carried} d so far` : ''}. Click to mark clean.`;
      } else {
        el.dataset.state = value ? 'clean' : 'reset';
        count.setText(value ? `${streak.days} d` : 'Reset');
        el.title = value
          ? `${label}: clean, ${streak.days} d in a row. Click to mark reset.`
          : `${label}: reset. Click to clear.`;
      }
      el.setAttribute('aria-pressed', String(value === true));
    }
  }

  private pill(id: string): Pill {
    const el = this.el.createEl('button', { cls: 'mr-habit-pill', attr: { type: 'button' } });
    el.createSpan({ cls: 'mr-habit-dot', attr: { 'aria-hidden': 'true' } });
    const name = el.createSpan({ cls: 'mr-habit-name' });
    const streak = el.createSpan({ cls: 'mr-habit-streak' });
    el.addEventListener('click', () => this.onPress(id));
    return { el, name, streak };
  }
}
