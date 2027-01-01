import { Prec, StateField, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import {
  MarkdownRenderChild,
  MarkdownView,
  editorInfoField,
  editorLivePreviewField,
  type MarkdownPostProcessorContext,
  type TFile,
} from 'obsidian';
import { readJournal, type JournalPart } from '../core/journal';
import { readPictures, type Picture } from '../core/pictures';
import { readBlock, type TimeBlock } from '../core/schedule';
import { sectionTotal } from '../core/sections';
import { big3Marker, classifyLines, isDailyText, type LineRole } from '../core/tasks';
import type MeridiemPlugin from '../main';
import { createTimeline, totalInfo } from '../ui/timeline';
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

class StripWidget extends WidgetType {
  private readonly key: string;

  constructor(
    private readonly plugin: MeridiemPlugin,
    private readonly file: TFile,
    private readonly pictures: readonly Picture[],
  ) {
    super();
    this.key = JSON.stringify(pictures);
  }

  override eq(other: StripWidget): boolean {
    return other.file === this.file && other.key === this.key;
  }

  override get estimatedHeight(): number {
    return this.pictures.length > 0 ? 134 : 74;
  }

  override toDOM(): HTMLElement {
    return this.plugin.photos.mount(this.file, this.pictures, true);
  }

  /** Keeps the row as it is, scrolled where it was, when a picture is added or taken away. */
  override updateDOM(dom: HTMLElement): boolean {
    return this.plugin.photos.update(dom, this.file, this.pictures);
  }

  override destroy(dom: HTMLElement): void {
    this.plugin.photos.unmount(dom);
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

class JournalWidget extends WidgetType {
  private readonly key: string;

  constructor(
    private readonly plugin: MeridiemPlugin,
    private readonly file: TFile,
    private readonly parts: readonly JournalPart[],
  ) {
    super();
    this.key = JSON.stringify(
      parts.map(({ key: part, title, fields }) => [part, title, fields.map(({ key, prompt, text }) => [key, prompt, text])]),
    );
  }

  override eq(other: JournalWidget): boolean {
    return other.file === this.file && other.key === this.key;
  }

  override get estimatedHeight(): number {
    return this.parts.reduce((sum, { fields }) => sum + 58 + fields.length * 36, 20);
  }

  override toDOM(): HTMLElement {
    return this.plugin.journals.mount(this.file, this.parts);
  }

  /** Keeps the fields, because someone is typing in one of them. */
  override updateDOM(dom: HTMLElement): boolean {
    return this.plugin.journals.update(dom, this.file, this.parts);
  }

  override destroy(dom: HTMLElement): void {
    this.plugin.journals.unmount(dom);
  }

  override ignoreEvent(): boolean {
    return true;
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
    return createSpan(totalInfo(this.text));
  }
}

interface SectionDecorations {
  /** The settings these were drawn for, and whether anything folds away. */
  look: string;
  all: DecorationSet;
  chips: DecorationSet;
  /** The lines that a strip or a card stands in for, unless the cursor is in them. */
  folds: readonly Span[];
}

interface Span {
  from: number;
  to: number;
}

/** Whether the cursor or a selection reaches into a part of the text. */
const isTouched = (state: EditorState, { from, to }: Span): boolean =>
  state.selection.ranges.some((range) => range.from <= to && range.to >= from);

const touched = (state: EditorState, spans: readonly Span[]): string =>
  spans.map((span) => isTouched(state, span)).join();

/**
 * The note that a strip or a journal card belongs in. Lines fold away for them, so this goes by what
 * the styling goes by: a note with a typo in its properties has no styling, and would show neither.
 */
function foldingNote(state: EditorState, { settings, notes }: MeridiemPlugin): TFile | null {
  const info = state.field(editorInfoField, false);
  const { journal, pictures } = settings.sections;
  // Only a view of its own has room for them. On a canvas, everything stays where it is.
  if (!(journal || pictures) || !(info instanceof MarkdownView)) return null;
  return info.file && notes.isDaily(info.file) ? info.file : null;
}

const lookOf = (state: EditorState, plugin: MeridiemPlugin): string =>
  plugin.sectionLook() + String(foldingNote(state, plugin) !== null);

function build(state: EditorState, plugin: MeridiemPlugin): SectionDecorations {
  const look = lookOf(state, plugin);
  if (!state.field(editorLivePreviewField, false) || !isDailyDoc(state.doc)) {
    return { look, all: Decoration.none, chips: Decoration.none, folds: [] };
  }
  const { sections, currency } = plugin.settings;
  const lines = state.doc.toString().split('\n');
  const roles = classifyLines(lines);
  const all: Range<Decoration>[] = [];
  const chips: Range<Decoration>[] = [];
  const file = state.field(editorInfoField, false)?.file;
  const checkin = roles.indexOf('checkin-heading');
  const rows = (role: LineRole): string[] => lines.filter((_, index) => roles[index] === role);

  roles.forEach((role, index) => {
    if (!role) return;
    const line = state.doc.line(index + 1);
    const isFirst = roles.indexOf(role) === index;
    if (role === 'schedule-heading' && isFirst && sections.schedule) {
      const blocks = rows('schedule-row').flatMap((row) => readBlock(row) ?? []);
      const widget = new TimelineWidget(blocks);
      if (blocks.length > 0) all.push(Decoration.widget({ widget, block: true, side: 1 }).range(line.to));
    }
    const summed =
      role === 'study-heading' && sections.study
        ? 'study-row'
        : role === 'expenses-heading' && sections.expenses
          ? 'expenses-row'
          : null;
    const total = summed && isFirst ? sectionTotal(summed, rows(summed), currency, plugin.notes.doneMarks) : '';
    if (total) {
      all.push(Decoration.widget({ widget: new TotalWidget(total), side: 1 }).range(line.to));
    }
    const rowClass = LINE_CLASS[role];
    if (rowClass) {
      const edges = [
        rowClass,
        roles[index - 1] !== role && 'is-first',
        roles[index + 1] !== role && 'is-last',
      ];
      all.push(Decoration.line({ class: edges.filter(Boolean).join(' ') }).range(line.from));
    }
    const marker = role === 'big3-row' ? big3Marker(line.text) : null;
    if (marker) {
      const chip = Decoration.replace({ widget: new ChipWidget(marker.label) });
      chips.push(chip.range(line.from + marker.from, line.from + marker.to));
    }
    if (index === checkin && file) {
      const widget = new CheckinWidget(plugin, file);
      all.push(Decoration.widget({ widget, block: true, side: 1 }).range(line.to));
    }
  });

  const folds: Span[] = [];
  const note = foldingNote(state, plugin);
  for (const { first, last, parts } of note && sections.journal ? readJournal(lines) : []) {
    const span = { from: state.doc.line(first + 1).from, to: state.doc.line(last + 1).to };
    folds.push(span);
    if (isTouched(state, span)) continue;
    const widget = new JournalWidget(plugin, note!, parts);
    all.push(Decoration.replace({ widget, block: true }).range(span.from, span.to));
  }
  if (note && sections.pictures) {
    const { heading, pictures, blocks, at } = readPictures(lines);
    const unfolded = new Set(at);
    if (heading >= 0) {
      const widget = new StripWidget(plugin, note, pictures);
      all.push(Decoration.widget({ widget, block: true, side: 1 }).range(state.doc.line(heading + 1).to));
    }
    for (const [first, last] of blocks) {
      const span = { from: state.doc.line(first + 1).from, to: state.doc.line(last + 1).to };
      folds.push(span);
      if (isTouched(state, span)) continue;
      all.push(Decoration.replace({ block: true }).range(span.from, span.to));
      for (let index = first; index <= last; index += 1) unfolded.delete(index);
    }
    for (const index of unfolded) {
      all.push(Decoration.line({ class: 'mr-small-pictures' }).range(state.doc.line(index + 1).from));
    }
  }
  return {
    look,
    all: Decoration.set([...all, ...chips], true),
    chips: Decoration.set(chips),
    folds,
  };
}

/** Live Preview: section styling, Big 3 chips and the check-in panel. */
export function sectionDecorations(plugin: MeridiemPlugin): Extension {
  const field = StateField.define<SectionDecorations>({
    create: (state) => build(state, plugin),
    update: (value, transaction) => {
      const modeChanged =
        transaction.startState.field(editorLivePreviewField, false) !==
        transaction.state.field(editorLivePreviewField, false);
      const changed =
        transaction.docChanged ||
        modeChanged ||
        value.look !== lookOf(transaction.state, plugin) ||
        // The cursor went into lines that fold away, or came out of them.
        touched(transaction.startState, value.folds) !== touched(transaction.state, value.folds);
      return changed ? build(transaction.state, plugin) : value;
    },
    provide: (self) => [
      EditorView.decorations.from(self, (value) => value.all),
      // The cursor steps over a chip instead of getting lost inside its hidden characters.
      EditorView.atomicRanges.of((view) => view.state.field(self).chips),
      // Undoing in a journal card must not scroll away from it, to where the editor's cursor is.
      EditorView.scrollHandler.of((view) => view.dom.querySelector('.mr-journal :focus') !== null),
    ],
  });
  return Prec.high(field);
}

/** Lets the editor in a view catch up once the view is styled as a daily note, or no longer is. */
export function nudgeEditor(contentEl: HTMLElement): void {
  EditorView.findFromDOM(contentEl)?.dispatch({});
}

/** Something that is taken down together with the part of the note it is in. */
class ReadingChild extends MarkdownRenderChild {
  constructor(
    el: HTMLElement,
    private readonly unmount: (el: HTMLElement) => void,
  ) {
    super(el);
  }

  override onunload(): void {
    this.unmount(this.containerEl);
    this.containerEl.remove();
  }
}

/** The parts of rendered notes that may fold away, and how to ask which lines they are now. */
const foldable = new Map<HTMLElement, { context: MarkdownPostProcessorContext; note: TFile }>();

/**
 * Folds the pictures that the strip shows and the prompts that a journal card shows, and puts that
 * card where its first line is. Obsidian keeps a part as it is until its own text changes, while the
 * heading above it can come and go, so this looks at all of them again.
 */
export function foldParts({ settings, journals }: MeridiemPlugin): void {
  const { sections } = settings;
  let read = '';
  let { blocks, at } = readPictures([]);
  let cards = readJournal([]);
  for (const [el, { context, note }] of foldable) {
    const info = context.getSectionInfo(el);
    if (!info) continue;
    const { text, lineStart, lineEnd } = info;
    if (text !== read) {
      read = text;
      const lines = text.split('\n');
      ({ blocks, at } = readPictures(sections.pictures ? lines : []));
      cards = readJournal(sections.journal ? lines : []);
    }
    const folds = blocks.some(([first, last]) => lineStart >= first && lineEnd <= last);
    const isSmall = !folds && at.some((line) => line >= lineStart && line <= lineEnd);
    el.toggleClass('mr-picture-block', folds);
    el.toggleClass('mr-small-pictures', isSmall);

    const card = cards.findIndex(({ first, last }) => lineStart >= first && lineEnd <= last);
    const isFirst = card >= 0 && cards[card]!.first === lineStart;
    el.toggleClass('mr-journal-block', card >= 0);
    journals.place(el, note, isFirst ? card : null, isFirst ? cards[card]!.parts : []);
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
    const total = on ? sectionTotal(role, rows(role), currency, plugin.notes.doneMarks) : '';
    if (total) el.createDiv(totalInfo(total));
  }
  const file = plugin.app.vault.getFileByPath(context.sourcePath);
  if (!file) return;
  const mount = (part: HTMLElement, unmount: (part: HTMLElement) => void): void => {
    el.append(part);
    context.addChild(new ReadingChild(part, unmount));
  };
  if (roles.includes('checkin-heading')) {
    mount(plugin.mountCheckin(file), (panel) => plugin.unmountCheckin(panel));
  }
  if (sections.pictures) {
    const { heading, pictures } = readPictures(info.text.split('\n'));
    if (heading >= info.lineStart && heading <= info.lineEnd) {
      mount(plugin.photos.mount(file, pictures, false), (strip) => {
        plugin.photos.unmount(strip);
        foldParts(plugin);
      });
    }
  }
  const canFold = 'img, .internal-embed, h3, li';
  if (!foldable.has(el) && el.querySelector(canFold)) {
    foldable.set(el, { context, note: file });
    const part = new MarkdownRenderChild(el);
    part.register(() => {
      foldable.delete(el);
      plugin.journals.place(el, file, null);
    });
    context.addChild(part);
  }
  foldParts(plugin);
}
