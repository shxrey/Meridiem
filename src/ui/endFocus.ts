import { Modal, type App } from 'obsidian';
import { plantStage, plantSeed } from '../core/plant';
import { clockTime } from '../core/dates';
import type { TimerSnapshot } from '../core/timer';
import type { FocusDesk } from './focusDesk';
import { createPlant, drawPlant } from './plantSvg';

/** Asks what to do with a session that isn't over. The countdown goes on until there is an answer. */
export class EndFocusModal extends Modal {
  private stopWatching = (): void => undefined;

  constructor(
    app: App,
    private readonly desk: FocusDesk,
  ) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, desk } = this;
    this.modalEl.addClass('mr-modal', 'mr-scope', 'mr-end-focus');
    this.setTitle('End this session?');
    const row = contentEl.createDiv({ cls: 'mr-end-row' });
    const plant = createPlant(row, 'mr-end-plant');
    const text = row.createEl('p', { cls: 'mr-end-text' });
    const footer = contentEl.createDiv({ cls: 'mr-modal-footer' });
    const add = (label: string, cls: string, run: () => void): HTMLButtonElement => {
      const button = footer.createEl('button', { cls: `mr-btn ${cls}`, text: label, attr: { type: 'button' } });
      button.addEventListener('click', () => {
        this.close();
        run();
      });
      return button;
    };
    const abandon = add('Abandon', 'mr-btn-ghost is-danger', () => desk.end('abandoned'));
    const log = add('Log', '', () => desk.end('partial'));
    add('Keep going', 'mr-btn-primary', () => undefined).focus();

    let shown = -1;
    const show = ({ elapsedSeconds, durationSeconds }: TimerSnapshot): void => {
      if (!desk.isFocusing) return this.close(); // It ran out while this was open.
      const minutes = Math.floor(elapsedSeconds / 60);
      if (minutes === shown) return;
      shown = minutes;
      const growth = elapsedSeconds / durationSeconds;
      const at = clockTime(new Date(desk.timer.startedAt));
      drawPlant(plant, plantSeed(at, durationSeconds / 60), growth);
      text.setText(
        minutes === 0
          ? 'Less than a minute in. There is nothing to log yet, and nothing has grown.'
          : `${minutes} of ${durationSeconds / 60} minutes in, and ${STAGE_TEXT[plantStage(growth)]}. ` +
              'Logging keeps the time and the plant. Abandoning leaves it withered in today’s garden.',
      );
      log.setText(`Log ${minutes} min`);
      log.toggle(minutes > 0);
      abandon.setText(minutes === 0 ? 'Discard' : 'Abandon');
    };
    show(desk.timer.getState());
    this.stopWatching = desk.watch(show);
  }

  override onClose(): void {
    this.stopWatching();
    this.contentEl.empty();
  }
}

const STAGE_TEXT: Record<string, string> = {
  Seed: 'only a seed',
  Sprout: 'already a sprout',
  Sapling: 'already a sapling',
  Canopy: 'nearly a whole tree',
  Bloom: 'about to bloom',
};
