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

export function daysSince(startDate: string, targetDate: string): number {
  const s = new Date(`${startDate}T00:00:00Z`).getTime();
  const t = new Date(`${targetDate}T00:00:00Z`).getTime();
  return Math.round((t - s) / 86_400_000);
}

export function dateToX(rangeStart: string, date: string): number {
  return LEFT_MARGIN + daysSince(rangeStart, date) * PX_PER_DAY;
}

/**
 * Alternates branches cleanly above (side = -1) or below (side = 1) the main root trunk.
 */
export function alternatingY(side: -1 | 1, depth = 1): number {
  return TRUNK_Y + side * (225 + (depth - 1) * 90);
}

export function viewportForBranch(bounds: LocalRect, width: number, height: number) {
  const horizontalPadding = Math.min(48, width * 0.1);
  const topPadding = Math.min(96, height * 0.22);
  const bottomPadding = Math.min(72, height * 0.16);
  const zoom = Math.max(MIN_GRAPH_ZOOM, Math.min(
    1,
    (width - 2 * horizontalPadding) / (bounds.maxX - bounds.minX),
    (height - topPadding - bottomPadding) / (bounds.maxY - bounds.minY),
  ));
  return {
    x: width / 2 - ((bounds.minX + bounds.maxX) / 2) * zoom,
    y: (height + topPadding - bottomPadding) / 2 - ((bounds.minY + bounds.maxY) / 2) * zoom,
    zoom,
  };
}
