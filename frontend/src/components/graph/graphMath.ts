export interface LocalRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export const PX_PER_DAY = 11;
export const LEFT_MARGIN = 90;
export const TRUNK_Y = 470;
export const MIN_GRAPH_ZOOM = 0.16;
export const LONG_TIMELINE_THRESHOLD_DAYS = 120;
export const QUIET_GAP_DAYS = 21;

export interface CompressedSpan {
  startX: number;
  endX: number;
  startDate: string;
  endDate: string;
  days: number;
}

export interface TimelineScale {
  toX: (date: string) => number;
  compressedSpans: CompressedSpan[];
  isCompressed: boolean;
}

export interface TimelineScaleInput {
  range: { start: string; end: string };
  branches: Array<{ start_date: string }>;
  change_events: Array<{ date: string }>;
  knowledge: Array<{ date: string }>;
}

export function daysSince(startDate: string, targetDate: string): number {
  const s = new Date(`${startDate}T00:00:00Z`).getTime();
  const t = new Date(`${targetDate}T00:00:00Z`).getTime();
  return Math.round((t - s) / 86_400_000);
}

export function dateToX(rangeStart: string, date: string): number {
  return LEFT_MARGIN + daysSince(rangeStart, date) * PX_PER_DAY;
}

/**
 * Piecewise monotonic timeline scale:
 * - On timelines <= 120 days (e.g. 90-day Judge Demo), stays 100% linear (`dateToX`).
 * - On long multi-month imports (> 120 days), compresses quiet stretches (> 21 days)
 *   between milestones into compact 220–320px segments so change events and branches
 *   stay visually balanced instead of pushed miles off to the right edge.
 */
export function buildTimelineScale(graph: TimelineScaleInput): TimelineScale {
  const rangeStart = graph.range.start;
  const totalDays = daysSince(rangeStart, graph.range.end);

  if (totalDays <= LONG_TIMELINE_THRESHOLD_DAYS) {
    return {
      toX: (date: string) => dateToX(rangeStart, date),
      compressedSpans: [],
      isCompressed: false,
    };
  }

  const milestones = Array.from(
    new Set(
      [
        graph.range.start,
        ...graph.branches.map((b) => b.start_date),
        ...graph.change_events.map((ce) => ce.date),
        ...graph.knowledge.map((k) => k.date),
        graph.range.end,
      ].filter(Boolean)
    )
  ).sort();

  const anchors: Array<{ day: number; x: number; date: string }> = [];
  const compressedSpans: CompressedSpan[] = [];

  let cursorX = LEFT_MARGIN;
  let prevDay = daysSince(rangeStart, milestones[0]);
  anchors.push({ day: prevDay, x: cursorX, date: milestones[0] });

  for (let i = 1; i < milestones.length; i++) {
    const date = milestones[i];
    const day = daysSince(rangeStart, date);
    const gapDays = Math.max(0, day - prevDay);

    if (gapDays > QUIET_GAP_DAYS) {
      const compressedPx = Math.min(320, 220 + Math.round(Math.sqrt(gapDays - QUIET_GAP_DAYS) * 5.5));
      compressedSpans.push({
        startX: cursorX,
        endX: cursorX + compressedPx,
        startDate: milestones[i - 1],
        endDate: date,
        days: gapDays,
      });
      cursorX += compressedPx;
    } else {
      cursorX += gapDays * PX_PER_DAY;
    }

    anchors.push({ day, x: cursorX, date });
    prevDay = day;
  }

  const toX = (date: string): number => {
    const targetDay = daysSince(rangeStart, date);
    if (targetDay <= anchors[0].day) {
      return anchors[0].x + (targetDay - anchors[0].day) * PX_PER_DAY;
    }
    const last = anchors[anchors.length - 1];
    if (targetDay >= last.day) {
      return last.x + (targetDay - last.day) * PX_PER_DAY;
    }
    for (let i = 0; i < anchors.length - 1; i++) {
      const a = anchors[i];
      const b = anchors[i + 1];
      if (targetDay >= a.day && targetDay <= b.day) {
        if (b.day === a.day) return a.x;
        const t = (targetDay - a.day) / (b.day - a.day);
        return Math.round(a.x + t * (b.x - a.x));
      }
    }
    return dateToX(rangeStart, date);
  };

  return { toX, compressedSpans, isCompressed: compressedSpans.length > 0 };
}

/**
 * Alternates branches cleanly above (side = -1) or below (side = 1) the main root trunk.
 */
export function alternatingY(side: -1 | 1, depth = 1): number {
  return TRUNK_Y + side * (225 + (depth - 1) * 90);
}

export function viewportForBranch(bounds: LocalRect, width: number, height: number, alignLeft = false) {
  const horizontalPadding = Math.min(48, width * 0.1);
  const topPadding = Math.min(alignLeft ? 128 : 96, height * 0.22);
  const bottomPadding = Math.min(72, height * 0.16);
  const zoom = Math.max(MIN_GRAPH_ZOOM, Math.min(
    1,
    (width - 2 * horizontalPadding) / (bounds.maxX - bounds.minX),
    (height - topPadding - bottomPadding) / (bounds.maxY - bounds.minY),
  ));
  return {
    x: alignLeft ? horizontalPadding - bounds.minX * zoom
      : width / 2 - ((bounds.minX + bounds.maxX) / 2) * zoom,
    y: (height + topPadding - bottomPadding) / 2 - ((bounds.minY + bounds.maxY) / 2) * zoom,
    zoom,
  };
}
