import { dayNumber, formatDate, localDay, weekdayIndex } from '../core/dates';
import { habitValue } from '../core/habits';
import { formatNumber } from '../core/metrics';
import { heatmapLevel, monthGrid, type DayRecord, type LinearTrend } from '../core/rollups';
import type { BudgetBurn } from '../core/expenses';
import { toHours, topSubjects, type SubjectTime } from '../core/study';
import type { HeatmapMetric, IsoDate, MeridiemSettings } from '../types';

const SVG_NS = 'http://www.w3.org/2000/svg';
const WEEKDAY_INITIALS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;

let svgIdSeq = 0;

function nextSvgId(prefix: string): string {
  svgIdSeq += 1;
  return `mr-${prefix}-${svgIdSeq}`;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attrs?: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = doc.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      el.setAttribute(key, String(value));
    }
  }
  return el;
}

function compactNumber(value: number): string {
  if (value >= 1000) {
    const k = value / 1000;
    return `${Number.isInteger(k) ? k : Math.round(k * 10) / 10}k`;
  }
  return formatNumber(Math.round(value));
}

function roundedTopBarPath(x: number, y: number, w: number, h: number, r: number): string {
  const radius = Math.max(0, Math.min(r, w / 2, h));
  const base = y + h;
  if (radius === 0) {
    return `M${x},${base} L${x},${y} L${x + w},${y} L${x + w},${base} Z`;
  }
  return [
    `M${x},${base}`,
    `L${x},${y + radius}`,
    `Q${x},${y} ${x + radius},${y}`,
    `L${x + w - radius},${y}`,
    `Q${x + w},${y} ${x + w},${y + radius}`,
    `L${x + w},${base}`,
    'Z',
  ].join(' ');
}

function renderEmptyChart(parent: HTMLElement, cls: string, message: string): HTMLElement {
  const wrap = parent.createDiv({ cls: `mr-chart ${cls} is-empty` });
  wrap.createDiv({ cls: 'mr-chart-empty', text: message });
  return wrap;
}

/** One drawing unit per screen pixel, so labels keep their size however narrow the pane is. */
function chartWidth(el: HTMLElement): number {
  return Math.min(960, Math.max(220, el.clientWidth || 640));
}

const HEAT_STEPS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

/** Makes the days one stop for the Tab key, with the arrow keys moving between them. */
function arrowKeys(grid: HTMLElement, across: boolean): void {
  const cells = grid.findAll('button');
  const start = cells.find((cell) => cell.hasClass('is-today')) ?? cells[0];
  for (const cell of cells) cell.tabIndex = cell === start ? 0 : -1;
  grid.addEventListener('keydown', (event) => {
    let step = HEAT_STEPS[event.key];
    if (step === undefined) return;
    // The year runs down each week and then across, so its arrows are swapped.
    if (!across) step = Math.abs(step) === 7 ? step / 7 : step * 7;
    const next = cells[cells.indexOf(event.target as HTMLElement) + step];
    event.preventDefault();
    if (!next) return;
    for (const cell of cells) cell.tabIndex = cell === next ? 0 : -1;
    next.focus();
  });
}

/**
 * Responsive inline SVG weight trajectory with dashed goal line, gradient area fade,
 * optional linear-regression trendline, and accessible `<title>` tooltips.
 */
export function createWeightChart(
  parent: HTMLElement,
  days: readonly DayRecord[],
  goal: number | null,
  trend: LinearTrend | null,
): HTMLElement {
  const points = days
    .filter((day): day is DayRecord & { data: { weight: number } } => day.data.weight !== null)
    .map((day) => ({ date: day.date, dayNum: dayNumber(day.date), weight: day.data.weight }))
    .sort((a, b) => a.dayNum - b.dayNum);

  if (points.length < 1) {
    return renderEmptyChart(
      parent,
      'mr-weight-chart',
      'Log weight in a daily note to see your trajectory.',
    );
  }

  const first = points[0]!;
  const last = points[points.length - 1]!;

  const wrap = parent.createDiv({ cls: 'mr-chart mr-weight-chart' });
  const width = chartWidth(wrap);
  const height = 180;
  const padLeft = 48;
  const padRight = 20;
  const padTop = 18;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const domainValues = points.map((p) => p.weight);
  if (goal !== null) domainValues.push(goal);
  let minVal = Math.min(...domainValues);
  let maxVal = Math.max(...domainValues);
  if (minVal === maxVal) {
    minVal -= 1;
    maxVal += 1;
  } else {
    const pad = (maxVal - minVal) * 0.12;
    minVal -= pad;
    maxVal += pad;
  }

  const xSpan = last.dayNum - first.dayNum;
  const toX = (num: number): number =>
    xSpan === 0 ? padLeft + plotW / 2 : padLeft + ((num - first.dayNum) / xSpan) * plotW;
  const toY = (val: number): number => padTop + (1 - (val - minVal) / (maxVal - minVal)) * plotH;

  const doc = parent.doc;
  const svg = svgEl(doc, 'svg', {
    class: 'mr-chart-svg',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
  });
  const chartTitle = svgEl(doc, 'title');
  chartTitle.textContent = 'Weight trajectory chart';
  svg.appendChild(chartTitle);

  const defs = svgEl(doc, 'defs');
  const gradId = nextSvgId('wg');
  const clipId = nextSvgId('wc');

  const grad = svgEl(doc, 'linearGradient', { id: gradId, x1: 0, y1: 0, x2: 0, y2: 1 });
  grad.appendChild(
    svgEl(doc, 'stop', { offset: '0%', 'stop-color': 'var(--mr-accent-ink)', 'stop-opacity': '0.28' }),
  );
  grad.appendChild(
    svgEl(doc, 'stop', { offset: '100%', 'stop-color': 'var(--mr-accent-ink)', 'stop-opacity': '0' }),
  );
  defs.appendChild(grad);

  const clip = svgEl(doc, 'clipPath', { id: clipId });
  clip.appendChild(svgEl(doc, 'rect', { x: padLeft, y: padTop, width: plotW, height: plotH }));
  defs.appendChild(clip);
  svg.appendChild(defs);

  // Subtle horizontal gridlines and Y-axis labels.
  const midVal = (minVal + maxVal) / 2;
  const ticks = [
    { value: maxVal, label: formatNumber(Math.round(maxVal * 10) / 10) },
    { value: midVal, label: formatNumber(Math.round(midVal * 10) / 10) },
    { value: minVal, label: formatNumber(Math.round(minVal * 10) / 10) },
  ];
  for (const tick of ticks) {
    const y = toY(tick.value);
    svg.appendChild(
      svgEl(doc, 'line', {
        class: 'mr-chart-grid',
        x1: padLeft,
        y1: y,
        x2: padLeft + plotW,
        y2: y,
        stroke: 'var(--mr-line)',
        'stroke-width': 1,
      }),
    );
    const label = svgEl(doc, 'text', {
      class: 'mr-chart-axis',
      x: padLeft - 8,
      y: y + 4,
      'text-anchor': 'end',
      fill: 'var(--mr-muted)',
      'font-size': 11,
      'font-family': 'var(--mr-mono)',
    });
    label.textContent = tick.label;
    svg.appendChild(label);
  }

  // Goal line.
  if (goal !== null) {
    const goalY = toY(goal);
    svg.appendChild(
      svgEl(doc, 'line', {
        class: 'mr-chart-goal',
        x1: padLeft,
        y1: goalY,
        x2: padLeft + plotW,
        y2: goalY,
        stroke: 'var(--mr-moss)',
        'stroke-width': 1.25,
        'stroke-dasharray': '5 4',
        opacity: 0.9,
      }),
    );
    // At the end where the weight is further from the goal, so the line doesn't run through it.
    const atStart = Math.abs(first.weight - goal) > Math.abs(last.weight - goal);
    const goalLabel = svgEl(doc, 'text', {
      class: 'mr-chart-goal-label',
      x: atStart ? padLeft + 4 : padLeft + plotW - 4,
      y: goalY - 5 < padTop + 8 ? goalY + 12 : goalY - 5,
      'text-anchor': atStart ? 'start' : 'end',
      fill: 'var(--mr-moss-ink)',
      'font-size': 10,
      'font-family': 'var(--mr-mono)',
    });
    goalLabel.textContent = `Goal ${formatNumber(goal)}`;
    svg.appendChild(goalLabel);
  }

  // Area fade and polyline.
  if (points.length >= 2) {
    const coords = points.map((p) => `${toX(p.dayNum).toFixed(1)},${toY(p.weight).toFixed(1)}`);
    const baseY = (padTop + plotH).toFixed(1);
    const areaD = [
      `M${toX(first.dayNum).toFixed(1)},${baseY}`,
      ...points.map((p) => `L${toX(p.dayNum).toFixed(1)},${toY(p.weight).toFixed(1)}`),
      `L${toX(last.dayNum).toFixed(1)},${baseY}`,
      'Z',
    ].join(' ');
    svg.appendChild(svgEl(doc, 'path', { class: 'mr-chart-area', d: areaD, fill: `url(#${gradId})` }));

    // Anchor the regression line at the centroid so slope origin never drifts.
    if (trend !== null && Number.isFinite(trend.slopePerDay)) {
      const meanDay = points.reduce((sum, p) => sum + p.dayNum, 0) / points.length;
      const meanWeight = points.reduce((sum, p) => sum + p.weight, 0) / points.length;
      const y1 = meanWeight + trend.slopePerDay * (first.dayNum - meanDay);
      const y2 = meanWeight + trend.slopePerDay * (last.dayNum - meanDay);
      const trendLine = svgEl(doc, 'line', {
        class: 'mr-chart-trend',
        x1: toX(first.dayNum),
        y1: toY(y1),
        x2: toX(last.dayNum),
        y2: toY(y2),
        stroke: 'var(--mr-muted)',
        'stroke-width': 1.5,
        'stroke-dasharray': '4 4',
        'clip-path': `url(#${clipId})`,
        opacity: 0.85,
      });
      svg.appendChild(trendLine);
    }

    svg.appendChild(
      svgEl(doc, 'polyline', {
        class: 'mr-chart-line',
        points: coords.join(' '),
        fill: 'none',
        stroke: 'var(--mr-accent-ink)',
        'stroke-width': 2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
    );
  }

  // Interactive points with `<title>` tooltips.
  const dotRadius = points.length > 60 ? 2 : points.length > 25 ? 2.8 : 3.6;
  for (const p of points) {
    const cx = toX(p.dayNum);
    const cy = toY(p.weight);
    const point = svgEl(doc, 'circle', {
      class: 'mr-chart-point',
      cx,
      cy,
      r: dotRadius,
      fill: 'var(--mr-accent-ink)',
      stroke: 'var(--mr-bg)',
      // Packed close together, the outlines would cut the line into speckles.
      'stroke-width': points.length > 60 ? 0 : 1.5,
    });
    const tip = svgEl(doc, 'title');
    tip.textContent = `${formatDate(p.date, 'ddd, MMM D, YYYY')}: ${formatNumber(p.weight)}`;
    point.appendChild(tip);
    svg.appendChild(point);
  }

  // X-axis start and end labels.
  const startLabel = svgEl(doc, 'text', {
    class: 'mr-chart-axis',
    x: padLeft,
    y: height - 8,
    'text-anchor': 'start',
    fill: 'var(--mr-muted)',
    'font-size': 11,
    'font-family': 'var(--mr-mono)',
  });
  startLabel.textContent = formatDate(first.date, 'MMM D');
  svg.appendChild(startLabel);

  if (last.date !== first.date) {
    const endLabel = svgEl(doc, 'text', {
      class: 'mr-chart-axis',
      x: padLeft + plotW,
      y: height - 8,
      'text-anchor': 'end',
      fill: 'var(--mr-muted)',
      'font-size': 11,
      'font-family': 'var(--mr-mono)',
    });
    endLabel.textContent = formatDate(last.date, 'MMM D');
    svg.appendChild(endLabel);
  }

  wrap.appendChild(svg);
  return wrap;
}

/**
 * Responsive SVG bar chart for daily steps. Bars at or above the goal render in moss;
 * bars below render in `--mr-accent`. Clicking any bar opens that day's note.
 */
export function createStepsChart(
  parent: HTMLElement,
  days: readonly DayRecord[],
  goal: number | null,
  dates: readonly IsoDate[],
  onSelectDay: (date: IsoDate) => void,
): HTMLElement {
  if (dates.length === 0) {
    return renderEmptyChart(parent, 'mr-steps-chart', 'No days in this period.');
  }

  const byDate = new Map<IsoDate, DayRecord>();
  for (const day of days) byDate.set(day.date, day);

  let maxSteps = 0;
  let hasData = false;
  for (const date of dates) {
    const steps = byDate.get(date)?.data.steps ?? null;
    if (steps !== null) {
      hasData = true;
      if (steps > maxSteps) maxSteps = steps;
    }
  }

  if (!hasData) {
    return renderEmptyChart(
      parent,
      'mr-steps-chart',
      'Log steps in a daily note to see daily totals.',
    );
  }

  const wrap = parent.createDiv({ cls: 'mr-chart mr-steps-chart' });
  const width = chartWidth(wrap);
  const height = 180;
  const padLeft = 48;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const baseY = padTop + plotH;

  const yMax = Math.max(goal ?? 0, maxSteps, 1000) * 1.1;
  const toY = (val: number): number => padTop + (1 - val / yMax) * plotH;

  const doc = parent.doc;
  const svg = svgEl(doc, 'svg', {
    class: 'mr-chart-svg',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
  });
  const chartTitle = svgEl(doc, 'title');
  chartTitle.textContent = 'Daily steps chart';
  svg.appendChild(chartTitle);

  // Horizontal gridlines.
  for (const value of [yMax, yMax / 2, 0]) {
    const y = toY(value);
    svg.appendChild(
      svgEl(doc, 'line', {
        class: 'mr-chart-grid',
        x1: padLeft,
        y1: y,
        x2: padLeft + plotW,
        y2: y,
        stroke: 'var(--mr-line)',
        'stroke-width': 1,
      }),
    );
    const label = svgEl(doc, 'text', {
      class: 'mr-chart-axis',
      x: padLeft - 8,
      y: y + 4,
      'text-anchor': 'end',
      fill: 'var(--mr-muted)',
      'font-size': 11,
      'font-family': 'var(--mr-mono)',
    });
    label.textContent = value === 0 ? '0' : compactNumber(value);
    svg.appendChild(label);
  }

  // Dashed goal line.
  if (goal !== null && goal > 0) {
    const goalY = toY(goal);
    svg.appendChild(
      svgEl(doc, 'line', {
        class: 'mr-chart-goal',
        x1: padLeft,
        y1: goalY,
        x2: padLeft + plotW,
        y2: goalY,
        stroke: 'var(--mr-moss)',
        'stroke-width': 1.25,
        'stroke-dasharray': '5 4',
        opacity: 0.9,
      }),
    );
    const goalLabel = svgEl(doc, 'text', {
      class: 'mr-chart-goal-label',
      x: padLeft + plotW - 4,
      y: goalY - 5 < padTop + 8 ? goalY + 12 : goalY - 5,
      'text-anchor': 'end',
      fill: 'var(--mr-moss-ink)',
      'font-size': 10,
      'font-family': 'var(--mr-mono)',
    });
    goalLabel.textContent = `Goal ${compactNumber(goal)}`;
    svg.appendChild(goalLabel);
  }

  // Bars.
  const slotW = plotW / dates.length;
  const gap = Math.min(6, Math.max(1.5, slotW * 0.24));
  const barW = Math.max(2, slotW - gap);
  const labelCount = Math.min(7, Math.floor(plotW / 52));
  const labelStride = dates.length <= 7 ? 1 : Math.ceil(dates.length / labelCount);

  for (let i = 0; i < dates.length; i += 1) {
    const date = dates[i]!;
    const steps = byDate.get(date)?.data.steps ?? null;
    const x = padLeft + i * slotW + gap / 2;
    // A shortcut for the pointer only; the heatmap below opens the same days from the keyboard.
    const hit = svgEl(doc, 'g', { class: 'mr-chart-bar-hit' });
    const tip = svgEl(doc, 'title');
    tip.textContent = `${formatDate(date, 'ddd, MMM D, YYYY')}: ${
      steps !== null ? `${formatNumber(steps)} steps` : 'Not logged'
    }`;
    hit.appendChild(tip);

    // Full-column invisible target makes narrow or empty days easy to click.
    hit.appendChild(
      svgEl(doc, 'rect', {
        x: padLeft + i * slotW,
        y: padTop,
        width: slotW,
        height: plotH,
        fill: 'transparent',
      }),
    );

    if (steps !== null && steps > 0) {
      const y = toY(steps);
      const h = Math.max(2, baseY - y);
      const metGoal = goal !== null && goal > 0 && steps >= goal;
      hit.appendChild(
        svgEl(doc, 'path', {
          class: `mr-chart-bar${metGoal ? ' is-goal' : ''}`,
          d: roundedTopBarPath(x, baseY - h, barW, h, 4),
          fill: metGoal ? 'var(--mr-moss)' : 'var(--mr-accent-ink)',
        }),
      );
    } else {
      hit.appendChild(
        svgEl(doc, 'rect', {
          class: 'mr-chart-bar is-blank',
          x,
          y: baseY - 2,
          width: barW,
          height: 2,
          rx: 1,
          fill: 'var(--mr-line-strong)',
        }),
      );
    }

    hit.addEventListener('click', () => onSelectDay(date));
    svg.appendChild(hit);

    const isLast = i === dates.length - 1;
    if (i % labelStride === 0 || (isLast && i % labelStride >= Math.ceil(labelStride / 2))) {
      const label = svgEl(doc, 'text', {
        class: 'mr-chart-axis',
        x: x + barW / 2,
        y: height - 8,
        'text-anchor': 'middle',
        fill: 'var(--mr-muted)',
        'font-size': 11,
        'font-family': 'var(--mr-mono)',
      });
      label.textContent = dates.length <= 7 ? formatDate(date, 'ddd') : formatDate(date, 'MMM D');
      svg.appendChild(label);
    }
  }

  wrap.appendChild(svg);
  return wrap;
}

function clampHeatLevel(level: number): number {
  if (level <= -1) return -1;
  if (level >= 4) return 4;
  return Math.round(level);
}

function formatMetricReadout(
  record: DayRecord | null,
  metric: HeatmapMetric,
  settings: Pick<MeridiemSettings, 'stepGoal'>,
): string {
  if (!record) return 'Not logged';
  const { data } = record;
  switch (metric) {
    case 'rating':
      return data.dayRating === null ? 'Not rated' : `${data.dayRating} / 10`;
    case 'steps': {
      if (data.steps === null) return 'Not logged';
      const goalNote =
        settings.stepGoal !== null && settings.stepGoal > 0
          ? ` (${Math.floor((data.steps / settings.stepGoal) * 100)}%)`
          : '';
      return `${formatNumber(data.steps)} steps${goalNote}`;
    }
    case 'habit':
      return data.habit === null ? 'Not logged' : data.habit ? 'Clean' : 'Reset';
    case 'deepWork':
      return data.deepWorkHours === null ? 'Not logged' : `${formatNumber(data.deepWorkHours)} h`;
    case 'workout':
      return data.workoutDone === null ? 'Not logged' : data.workoutDone ? 'Done' : 'Not done';
    case 'calories':
      if (data.caloriesIn === null) return 'Not logged';
      return data.caloriesTarget === null
        ? `${formatNumber(data.caloriesIn)} kcal`
        : `${formatNumber(data.caloriesIn)} / ${formatNumber(data.caloriesTarget)} kcal`;
    default: {
      const val = habitValue(data, metric.slice('habit:'.length));
      return val === null ? 'Not logged' : val ? 'Clean' : 'Reset';
    }
  }
}

/**
 * Clickable CSS-grid contribution heatmap (`month` 7-column or `year` 53×7 Monday-first).
 * Each cell exposes `data-level="-1|0|1|2|3|4"` and a native tooltip with exact readout.
 */
export function createHeatmapGrid(
  parent: HTMLElement,
  dates: readonly IsoDate[],
  map: ReadonlyMap<IsoDate, DayRecord>,
  metric: HeatmapMetric,
  settings: Pick<MeridiemSettings, 'stepGoal'>,
  mode: 'month' | 'year',
  onSelectDay: (date: IsoDate) => void,
): HTMLElement {
  const wrap = parent.createDiv({ cls: `mr-heatmap-wrap is-${mode}` });
  const firstDate = dates[0];
  if (!firstDate) {
    wrap.createDiv({ cls: 'mr-chart-empty', text: 'No days in this period.' });
    return wrap;
  }

  const today = localDay(new Date());

  const createCell = (grid: HTMLElement, date: IsoDate | null): void => {
    if (!date) {
      grid.createDiv({ cls: 'mr-heat-cell is-spacer', attr: { 'aria-hidden': 'true' } });
      return;
    }
    const record = map.get(date) ?? null;
    const level = clampHeatLevel(heatmapLevel(record, metric, settings));
    const tooltip = `${formatDate(date, 'ddd, MMM D, YYYY')}: ${formatMetricReadout(
      record,
      metric,
      settings,
    )}`;
    const cell = grid.createEl('button', {
      cls: `mr-heat-cell${date === today ? ' is-today' : ''}`,
      text: mode === 'month' ? formatDate(date, 'D') : '',
      attr: {
        type: 'button',
        'data-level': String(level),
        title: tooltip,
      },
    });
    cell.addEventListener('click', () => onSelectDay(date));
  };

  if (mode === 'month') {
    const weekdays = wrap.createDiv({ cls: 'mr-heatmap-weekdays' });
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) {
      weekdays.createSpan({ cls: 'mr-heatmap-weekday', text: day });
    }
    const grid = wrap.createDiv({ cls: 'mr-heatmap mr-heatmap-month' });
    if (dates.length <= 7) {
      const lead = weekdayIndex(firstDate);
      for (let i = 0; i < lead; i += 1) createCell(grid, null);
      for (const date of dates) createCell(grid, date);
      const trail = (7 - ((lead + dates.length) % 7)) % 7;
      for (let i = 0; i < trail; i += 1) createCell(grid, null);
    } else {
      const [year, month] = firstDate.split('-').map(Number) as [number, number];
      for (const week of monthGrid(year, month)) {
        for (const date of week) createCell(grid, date);
      }
    }
    arrowKeys(grid, true);
  } else {
    const lead = weekdayIndex(firstDate);
    const totalCols = Math.ceil((lead + dates.length) / 7);
    const scroller = wrap.createDiv({ cls: 'mr-heatmap-scroll' });
    const monthTrack = scroller.createDiv({ cls: 'mr-heatmap-months' });
    monthTrack.setCssProps({ '--mr-cols': String(totalCols) });

    let lastMonth = '';
    for (let i = 0; i < dates.length; i += 1) {
      const date = dates[i]!;
      const monthKey = date.slice(0, 7);
      if (monthKey !== lastMonth) {
        lastMonth = monthKey;
        const col = Math.floor((lead + i) / 7) + 1;
        const tag = monthTrack.createSpan({
          cls: 'mr-heatmap-month-label',
          text: formatDate(date, 'MMM'),
        });
        tag.setCssProps({ '--mr-col': String(col) });
      }
    }

    const body = scroller.createDiv({ cls: 'mr-heatmap-year-body' });
    const dayLabels = body.createDiv({ cls: 'mr-heatmap-day-labels' });
    for (const initial of WEEKDAY_INITIALS) {
      dayLabels.createSpan({ cls: 'mr-heatmap-day-label', text: initial });
    }
    const grid = body.createDiv({ cls: 'mr-heatmap mr-heatmap-year' });
    grid.setCssProps({ '--mr-cols': String(totalCols) });
    for (let i = 0; i < lead; i += 1) createCell(grid, null);
    for (const date of dates) createCell(grid, date);
    arrowKeys(grid, false);
    // On a phone the year is wider than the screen; start at the part that has been lived.
    const now = grid.find('.is-today');
    if (now) scroller.scrollLeft = now.offsetLeft - scroller.clientWidth * 0.75;
  }

  const legend = wrap.createDiv({ cls: 'mr-heatmap-legend' });
  legend.createSpan({ cls: 'mr-heatmap-legend-text', text: 'Miss / reset' });
  legend.createSpan({ cls: 'mr-heat-swatch', attr: { 'data-level': '-1' } });
  legend.createSpan({ cls: 'mr-heatmap-legend-text mr-heatmap-legend-gap', text: 'Less' });
  for (const level of [0, 1, 2, 3, 4]) {
    legend.createSpan({ cls: 'mr-heat-swatch', attr: { 'data-level': String(level) } });
  }
  legend.createSpan({ cls: 'mr-heatmap-legend-text', text: 'More' });

  return wrap;
}

/** Tiny 96×24 inline SVG sparkline for KPI cards. */
export function createSparkline(
  parent: HTMLElement,
  values: readonly (number | null)[],
  color = 'var(--mr-accent-ink)',
): HTMLElement {
  const wrap = parent.createSpan({ cls: 'mr-sparkline', attr: { 'aria-hidden': 'true' } });
  const width = 96;
  const height = 24;
  const pad = 3;

  const points: { i: number; v: number }[] = [];
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (v !== null && v !== undefined && Number.isFinite(v)) points.push({ i, v });
  }

  const doc = parent.doc;
  const svg = svgEl(doc, 'svg', {
    class: 'mr-sparkline-svg',
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
  });

  if (points.length < 2) {
    svg.appendChild(
      svgEl(doc, 'line', {
        x1: pad,
        y1: height / 2,
        x2: width - pad,
        y2: height / 2,
        stroke: 'var(--mr-line-strong)',
        'stroke-width': 1,
        'stroke-dasharray': '2 3',
      }),
    );
    const only = points[0];
    if (only) {
      svg.appendChild(
        svgEl(doc, 'circle', {
          cx: width / 2,
          cy: height / 2,
          r: 2,
          fill: color,
        }),
      );
    }
    wrap.appendChild(svg);
    return wrap;
  }

  const minVal = Math.min(...points.map((p) => p.v));
  const maxVal = Math.max(...points.map((p) => p.v));
  const xSpan = Math.max(1, values.length - 1);
  const ySpan = maxVal - minVal;
  const toX = (i: number): number => pad + (i / xSpan) * (width - pad * 2);
  const toY = (v: number): number =>
    ySpan === 0 ? height / 2 : pad + (1 - (v - minVal) / ySpan) * (height - pad * 2);

  svg.appendChild(
    svgEl(doc, 'polyline', {
      points: points.map((p) => `${toX(p.i).toFixed(1)},${toY(p.v).toFixed(1)}`).join(' '),
      fill: 'none',
      stroke: color,
      'stroke-width': 1.75,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }),
  );

  const last = points[points.length - 1]!;
  svg.appendChild(
    svgEl(doc, 'circle', {
      cx: toX(last.i),
      cy: toY(last.v),
      r: 2.25,
      fill: color,
    }),
  );

  wrap.appendChild(svg);
  return wrap;
}

/** How much of a budget is gone, with a mark for how much of the month is. */
export function createBudgetBar(
  parent: HTMLElement,
  { percent, pace }: Pick<BudgetBurn, 'percent' | 'pace'>,
): void {
  // The figures around the bar say the same in words.
  const bar = parent.createDiv({ cls: 'mr-budget-bar', attr: { 'aria-hidden': 'true' } });
  bar.toggleClass('is-over', percent > 100);
  bar.setCssProps({ '--mr-width': `${Math.min(100, Math.max(0, percent))}%` });
  if (!pace) return;
  bar.setCssProps({ '--mr-left': `${pace.percent}%` });
  bar.createSpan({ cls: 'mr-budget-pace' });
}

/** One bar per subject, the longest first. */
export function createSubjectChart(parent: HTMLElement, study: readonly SubjectTime[]): void {
  if (study.length === 0) {
    const text = 'No study time yet. Write lines like “1.5h #dsa Graphs” under Study in a daily note.';
    parent.createDiv({ cls: 'mr-chart-empty', text });
    return;
  }
  const subjects = topSubjects(study);
  const most = Math.max(...subjects.map(({ minutes }) => minutes));
  const list = parent.createEl('ul', { cls: 'mr-subjects' });
  for (const { subject, minutes } of subjects) {
    const row = list.createEl('li', { cls: 'mr-subject' });
    row.createSpan({ cls: 'mr-subject-name', text: subject });
    const bar = row.createDiv({ cls: 'mr-subject-track' }).createDiv({ cls: 'mr-subject-bar' });
    bar.setCssProps({ '--mr-width': `${(minutes / most) * 100}%` });
    row.createSpan({ cls: 'mr-mono', text: `${formatNumber(toHours(minutes))} h` });
  }
}
