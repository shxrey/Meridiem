import {
  Prec,
  RangeSetBuilder,
  StateField,
  type EditorState,
  type Extension,
} from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import {
  MarkdownRenderChild,
  editorInfoField,
  editorLivePreviewField,
  type MarkdownPostProcessorContext,
  type TFile,
} from 'obsidian';
import { readBlock, type TimeBlock } from '../core/schedule';
import { sectionTotal } from '../core/sections';
import { big3Marker, classifyLines, isDailyText, type LineRole } from '../core/tasks';
import type MeridiemPlugin from '../main';
import { createTimeline } from '../ui/timeline';
import { isDailyDoc } from './document';

const LINE_CLASS: Partial<Record<LineRole, string>> = {
  'big3-row': 'mr-big3-line',
  'todo-row': 'mr-todo-line',
};

/** Shows `**01**` as a number chip. The Markdown underneath stays as it is. */
class ChipWidget extends WidgetType {
  constructor(private readonly label: string) {
    super();
  }

  override eq(other: ChipWidget): boolean {
    return other.label === this.label;
  }

  override toDOM(): HTMLElement {
    return createSpan({ cls: 'mr-chip', text: this.label });
  }
}

class CheckinWidget extends WidgetType {
  constructor(
    private readonly plugin: MeridiemPlugin,
    private readonly file: TFile,
  ) {
    super();
  }

  override eq(other: CheckinWidget): boolean {
    return other.file === this.file;
  }

  override get estimatedHeight(): number {
    return 150;
  }

  override toDOM(): HTMLElement {
    return this.plugin.mountCheckin(this.file);
  }

  override destroy(dom: HTMLElement): void {
    this.plugin.unmountCheckin(dom);
  }

  /** The panel has real inputs; the editor must not treat their events as its own. */
  override ignoreEvent(): boolean {
    return true;
  }
}

class TimelineWidget extends WidgetType {
  private readonly key: string;

  constructor(private readonly blocks: readonly TimeBlock[]) {
    super();
    this.key = JSON.stringify(blocks);
  }

  override eq(other: TimelineWidget): boolean {
    return other.key === this.key;
  }

  override get estimatedHeight(): number {
    return 72;
  }

  override toDOM(): HTMLElement {
    return createTimeline(this.blocks) ?? createDiv();
  }
}

/** What a section adds up to, beside its heading. */
class TotalWidget extends WidgetType {
  constructor(private readonly text: string) {
    super();
  }

  override eq(other: TotalWidget): boolean {
    return other.text === this.text;
  }

  override toDOM(): HTMLElement {
    return createSpan({ cls: 'mr-section-total', text: this.text });
  }
}

interface SectionDecorations {
  /** The settings these were drawn for. */
  look: string;
  all: DecorationSet;
  chips: DecorationSet;
}


function build(state: EditorState, plugin: MeridiemPlugin): SectionDecorations {
  const look = plugin.sectionLook();
  if (!state.field(editorLivePreviewField, false) || !isDailyDoc(state.doc)) {
    return { look, all: Decoration.none, chips: Decoration.none };
  }
  const { sections, currency } = plugin.settings;
  const lines = state.doc.toString().split('\n');
  const roles = classifyLines(lines);
  const all = new RangeSetBuilder<Decoration>();
  const chips = new RangeSetBuilder<Decoration>();
  const checkin = roles.indexOf('checkin-heading');
  const rows = (role: LineRole): string[] => lines.filter((_, index) => roles[index] === role);

  roles.forEach((role, index) => {
    if (!role) return;
    const line = state.doc.line(index + 1);
    const isFirst = roles.indexOf(role) === index;
    if (role === 'schedule-heading' && isFirst && sections.schedule) {
      const blocks = rows('schedule-row').flatMap((row) => readBlock(row) ?? []);
      const widget = new TimelineWidget(blocks);
      if (blocks.length > 0) {
        all.add(line.to, line.to, Decoration.widget({ widget, block: true, side: 1 }));
      }
    }
    const summed =
      role === 'study-heading' && sections.study
        ? 'study-row'
        : role === 'expenses-heading' && sections.expenses
          ? 'expenses-row'
          : null;
    const total = summed && isFirst ? sectionTotal(summed, rows(summed), currency) : '';
    if (total) {
      const widget = new TotalWidget(total);
      all.add(line.to, line.to, Decoration.widget({ widget, side: 1 }));
    }
    const rowClass = LINE_CLASS[role];
    if (rowClass) {
      const edges = [
        rowClass,
        roles[index - 1] !== role && 'is-first',
        roles[index + 1] !== role && 'is-last',
      ];
      const row = Decoration.line({ class: edges.filter(Boolean).join(' ') });
      all.add(line.from, line.from, row);
    }
    const marker = role === 'big3-row' ? big3Marker(line.text) : null;
    if (marker) {
      const chip = Decoration.replace({ widget: new ChipWidget(marker.label) });
      all.add(line.from + marker.from, line.from + marker.to, chip);
      chips.add(line.from + marker.from, line.from + marker.to, chip);
    }
    const file = state.field(editorInfoField, false)?.file;
    if (index === checkin && file) {
      const widget = new CheckinWidget(plugin, file);
      all.add(line.to, line.to, Decoration.widget({ widget, block: true, side: 1 }));
    }
  });
  return { look, all: all.finish(), chips: chips.finish() };
}

/** Live Preview: section styling, Big 3 chips and the check-in panel. */
export function sectionDecorations(plugin: MeridiemPlugin): Extension {
  const field = StateField.define<SectionDecorations>({
    create: (state) => build(state, plugin),
    update: (value, transaction) => {
      const modeChanged =
        transaction.startState.field(editorLivePreviewField, false) !==
        transaction.state.field(editorLivePreviewField, false);
      const changed = transaction.docChanged || modeChanged || value.look !== plugin.sectionLook();
      return changed ? build(transaction.state, plugin) : value;
    },
    provide: (self) => [
      EditorView.decorations.from(self, (value) => value.all),
      // The cursor steps over a chip instead of getting lost inside its hidden characters.
      EditorView.atomicRanges.of((view) => view.state.field(self).chips),
    ],
  });
  return Prec.high(field);
}

class CheckinChild extends MarkdownRenderChild {
  constructor(
    private readonly plugin: MeridiemPlugin,
    panel: HTMLElement,
  ) {
    super(panel);
  }

  override onunload(): void {
    this.plugin.unmountCheckin(this.containerEl);
    this.containerEl.remove();
  }
}

/** Reading view: the same styling and panel, applied to the rendered sections. */
export function decorateReading(
  plugin: MeridiemPlugin,
  el: HTMLElement,
  context: MarkdownPostProcessorContext,
): void {
  const info = context.getSectionInfo(el);
  if (!info || !isDailyText(info.text)) return;
  const lines = info.text.split('\n').slice(info.lineStart, info.lineEnd + 1);
  const roles = classifyLines(info.text.split('\n')).slice(info.lineStart, info.lineEnd + 1);
  const { sections, currency } = plugin.settings;

  if (roles.includes('big3-row')) {
    el.querySelectorAll('ul.contains-task-list').forEach((list) => list.addClass('mr-big3-list'));
  } else if (roles.includes('todo-row')) {
    el.querySelectorAll('ul.contains-task-list').forEach((list) => list.addClass('mr-todo-list'));
  }
  // These hang on the list itself, which is what gets drawn again when a line changes.
  const rows = (role: LineRole): string[] => lines.filter((_, index) => roles[index] === role);
  if (sections.schedule) {
    const timeline = createTimeline(rows('schedule-row').flatMap((row) => readBlock(row) ?? []));
    if (timeline) el.prepend(timeline);
  }
  for (const [role, on] of [['study-row', sections.study], ['expenses-row', sections.expenses]] as const) {
    const total = on ? sectionTotal(role, rows(role), currency) : '';
    if (total) el.createDiv({ cls: 'mr-section-total', text: total });
  }
  if (!roles.includes('checkin-heading')) return;

  const file = plugin.app.vault.getFileByPath(context.sourcePath);
  if (!file) return;
  const panel = plugin.mountCheckin(file);
  el.append(panel);
  context.addChild(new CheckinChild(plugin, panel));
}
