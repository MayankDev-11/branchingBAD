import type {
  BranchDetailResponse,
  GraphBranch,
  GraphResponse,
  KnowledgeItem,
} from '../../types.ts';
import {
  alternatingY,
  buildTimelineScale,
  LEFT_MARGIN,
  TRUNK_Y,
  type CompressedSpan,
  type LocalRect,
} from './graphMath.ts';

export const GAP_X = 64;
export const BRANCH_GAP_X = 96;
export const STEM_DX = 160;
export const COLLAR_STAGGER_X = 56;

export interface Point {
  x: number;
  y: number;
}

export interface LayoutBox extends LocalRect {
  id: string;
  kind: string;
}

interface LocalNodeEnvelope {
  id: string;
  kind: string;
  x: number;
  y: number;
  rect: LocalRect;
}

export interface Br0Layout {
  start: Point;
  hub: Point;
  subs: Array<{ rank: number; x: number; y: number }>;
  melt: Point;
  knowledge: Point;
}

export interface Br1Layout {
  start: Point;
  hub: Point;
  subs: Array<{ rank: number; x: number; y: number }>;
  melt?: Point;
  knowledge?: Point;
  exp1?: Point;
  exp2?: Point;
  exp3?: Point;
  dewdrops: Array<{ id: string; hyp: number; rec: string; x: number; y: number }>;
}

export interface CustomBranchLayout {
  start: Point;
  hub: Point;
  side: -1 | 1;
  labelSide: 'above' | 'below';
  subs: Array<{ rank: number; spread: number; x: number; y: number }>;
}

export interface ResolutionLayout extends KnowledgeItem {
  x: number;
  y: number;
}

export interface BranchLayoutResult {
  changeEvents: Record<string, Point>;
  br0?: Br0Layout;
  br1?: Br1Layout;
  resolutions: ResolutionLayout[];
  customBranches: Record<string, CustomBranchLayout>;
  compressedSpans: CompressedSpan[];
  trunkEndX: number;
  boxes: LayoutBox[];
}

export function clamp(min: number, val: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function estimateBranchHubTitleWidth(title: string): number {
  return clamp(180, title.length * 8.2 + 48, 320);
}

/**
 * Exact bounding envelopes for `nodeOrigin={[0.5, 0.5]}` matching `CustomNodes.tsx`.
 */
export function branchHubEnvelope(title: string, labelSide: 'above' | 'below'): LocalRect {
  const halfW = estimateBranchHubTitleWidth(title) / 2;
  return labelSide === 'above'
    ? { minX: -halfW, maxX: halfW, minY: -96, maxY: 14 }
    : { minX: -halfW, maxX: halfW, minY: -14, maxY: 96 };
}

export function subHypothesisEnvelope(compact: boolean): LocalRect {
  const halfW = compact ? 91 : 107; // 182 / 2 : 214 / 2
  const halfH = compact ? 23 : 26; // 46 / 2 : 52 / 2
  return { minX: -halfW, maxX: halfW, minY: -halfH, maxY: halfH };
}

export function customBranchBounds(layout: BranchLayoutResult, id: string): LocalRect | undefined {
  const branch = layout.customBranches[id];
  if (!branch) return undefined;

  const cards = layout.boxes.filter(({ id: boxId }) =>
    boxId === `cb-hub-${id}` || boxId.startsWith(`cb-sub-${id}-`)
  );
  return {
    minX: Math.min(branch.start.x, ...cards.map((card) => card.minX)),
    maxX: Math.max(branch.start.x, ...cards.map((card) => card.maxX)),
    minY: Math.min(branch.start.y, ...cards.map((card) => card.minY)),
    maxY: Math.max(branch.start.y, ...cards.map((card) => card.maxY)),
  };
}

export const KNOWLEDGE_NODE_ENVELOPE: LocalRect = {
  minX: -160,
  maxX: 160,
  minY: -78,
  maxY: 78,
};

export const EXPERIMENT_LEAF_ENVELOPE: LocalRect = {
  minX: -109,
  maxX: 109,
  minY: -38,
  maxY: 38,
};

export const EVIDENCE_DEWDROP_ENVELOPE: LocalRect = {
  minX: -88,
  maxX: 88,
  minY: -14,
  maxY: 14,
};

export const MELT_CONFLUENCE_ENVELOPE: LocalRect = {
  minX: -62,
  maxX: 62,
  minY: -16,
  maxY: 42,
};

export const CHANGE_EVENT_ENVELOPE: LocalRect = {
  minX: -80,
  maxX: 80,
  minY: -46,
  maxY: 16,
};

export const TIMELINE_RESOLUTION_ENVELOPE: LocalRect = {
  minX: -86,
  maxX: 86,
  minY: -76,
  maxY: 14,
};

function offsetRect(x: number, y: number, rect: LocalRect): LocalRect {
  return {
    minX: x + rect.minX,
    maxX: x + rect.maxX,
    minY: y + rect.minY,
    maxY: y + rect.maxY,
  };
}

function unionRects(nodes: LocalNodeEnvelope[]): LocalRect {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const r = offsetRect(node.x, node.y, node.rect);
    if (r.minX < minX) minX = r.minX;
    if (r.maxX > maxX) maxX = r.maxX;
    if (r.minY < minY) minY = r.minY;
    if (r.maxY > maxY) maxY = r.maxY;
  }
  return { minX, maxX, minY, maxY };
}

function intervalsOverlap(aMin: number, aMax: number, bMin: number, bMax: number, gap = 0): boolean {
  return aMin < bMax + gap && aMax + gap > bMin;
}

function findClearedX(
  preferredX: number,
  localMinX: number,
  localMaxX: number,
  occupied: Array<{ minX: number; maxX: number }>,
  gap = GAP_X
): number {
  const sorted = [...occupied].sort((a, b) => a.minX - b.minX);
  let candidateX = preferredX;
  for (const interval of sorted) {
    if (intervalsOverlap(candidateX + localMinX, candidateX + localMaxX, interval.minX, interval.maxX, gap)) {
      candidateX = interval.maxX + gap - localMinX;
    }
  }
  return candidateX;
}

function staggerTrunkX(candidateX: number, usedTrunkXs: number[], minClearance = COLLAR_STAGGER_X): number {
  const sorted = [...usedTrunkXs].sort((a, b) => a - b);
  let x = candidateX;
  for (const existingX of sorted) {
    if (Math.abs(x - existingX) < minClearance) {
      x = existingX + minClearance;
    }
  }
  return x;
}

/**
 * Resolves `kn_br_custom_*` timeline notes along `TRUNK_Y` without overlapping `ce_*`
 * change events or adjacent resolution notes.
 */
export function computeResolutionPositions(graph: GraphResponse, compactWorkspace = false): ResolutionLayout[] {
  const scale = buildTimelineScale(graph);
  const occupied: Array<{ minX: number; maxX: number }> = (compactWorkspace ? [] : graph.change_events).map((ce) => {
    const cx = scale.toX(ce.date);
    return { minX: cx + CHANGE_EVENT_ENVELOPE.minX, maxX: cx + CHANGE_EVENT_ENVELOPE.maxX };
  });

  return graph.knowledge
    .filter(({ id }) => id.startsWith('kn_br_custom_'))
    .map((item) => {
      const preferredX = compactWorkspace ? LEFT_MARGIN - TIMELINE_RESOLUTION_ENVELOPE.minX : scale.toX(item.date);
      const x = findClearedX(
        preferredX,
        TIMELINE_RESOLUTION_ENVELOPE.minX,
        TIMELINE_RESOLUTION_ENVELOPE.maxX,
        occupied
      );
      occupied.push({
        minX: x + TIMELINE_RESOLUTION_ENVELOPE.minX,
        maxX: x + TIMELINE_RESOLUTION_ENVELOPE.maxX,
      });
      return { ...item, x, y: TRUNK_Y };
    });
}

function toWorldBoxes(hubX: number, hubY: number, localNodes: LocalNodeEnvelope[]): LayoutBox[] {
  return localNodes.map((node) => ({
    id: node.id,
    kind: node.kind,
    ...offsetRect(hubX + node.x, hubY + node.y, node.rect),
  }));
}

export interface BranchLayoutInput {
  graph: GraphResponse;
  branchDetailsMap: Record<string, BranchDetailResponse>;
  extraBranches: GraphBranch[];
  showEvidenceNodes: boolean;
  compactWorkspace?: boolean;
}

/**
 * Single-tier uniform horizontal layout engine for RootTrace's Living Root Graph.
 * Places every branch on Tier 0 (`alternatingY(side, 1)`) with uniform `STEM_DX = 160`
 * on custom branches, spacing branches horizontally along the main root trunk.
 */
export function computeBranchLayout({
  graph,
  branchDetailsMap,
  extraBranches,
  showEvidenceNodes,
  compactWorkspace = false,
}: BranchLayoutInput): BranchLayoutResult {
  const scale = buildTimelineScale(graph);
  const boxes: LayoutBox[] = [];
  const changeEvents: Record<string, Point> = {};
  const usedTrunkXs: number[] = [];

  for (const ce of compactWorkspace ? [] : graph.change_events) {
    const cx = scale.toX(ce.date);
    changeEvents[ce.id] = { x: cx, y: TRUNK_Y };
    usedTrunkXs.push(cx);
    boxes.push({
      id: `ce-${ce.id}`,
      kind: 'changeEvent',
      ...offsetRect(cx, TRUNK_Y, CHANGE_EVENT_ENVELOPE),
    });
  }

  const resolutions = computeResolutionPositions(graph, compactWorkspace);
  for (const res of resolutions) {
    boxes.push({
      id: res.id,
      kind: 'timelineResolution',
      ...offsetRect(res.x, res.y, TIMELINE_RESOLUTION_ENVELOPE),
    });
  }

  const rightmost: Record<-1 | 1, number> = {
    [-1]: -Infinity,
    [1]: -Infinity,
  };

  // 1. Place br_0 on side = -1 (Tier 0)
  let br0Layout: Br0Layout | undefined;
  const br0 = graph.branches.find((b) => b.id === 'br_0');
  const br0Detail = branchDetailsMap['br_0'];
  const kn1 = graph.knowledge.find((k) => k.id === 'kn_1');
  if (br0 && kn1 && br0Detail) {
    const br0Hyps = br0Detail.hypotheses.slice(0, 3);
    const br0Offsets = [-105, 0, 100];
    const localNodes: LocalNodeEnvelope[] = [
      { id: 'br0-hub', kind: 'branchHub', x: 0, y: 0, rect: branchHubEnvelope(br0.title, 'below') },
      ...br0Hyps.map((hyp, idx) => ({
        id: `br0-sub-${idx + 1}`,
        kind: 'subHypothesis',
        x: 275,
        y: br0Offsets[idx],
        rect: subHypothesisEnvelope(true),
      })),
      { id: 'br0-melt', kind: 'meltConfluence', x: 490, y: 0, rect: MELT_CONFLUENCE_ENVELOPE },
      { id: 'br0-knowledge', kind: 'knowledgeNode', x: 735, y: 0, rect: KNOWLEDGE_NODE_ENVELOPE },
    ];
    const localAabb = unionRects(localNodes);
    const b0StartX = 240;
    const b0HubX = 415;
    const b0HubY = alternatingY(-1, 1);

    rightmost[-1] = Math.max(rightmost[-1], b0HubX + localAabb.maxX);
    usedTrunkXs.push(b0StartX);
    boxes.push(...toWorldBoxes(b0HubX, b0HubY, localNodes));

    br0Layout = {
      start: { x: b0StartX, y: TRUNK_Y },
      hub: { x: b0HubX, y: b0HubY },
      subs: br0Hyps.map((hyp, idx) => ({
        rank: hyp.rank,
        x: b0HubX + 275,
        y: b0HubY + br0Offsets[idx],
      })),
      melt: { x: b0HubX + 490, y: b0HubY },
      knowledge: { x: b0HubX + 735, y: b0HubY },
    };
  }

  // 2. Place br_1 on side = +1 (Tier 0)
  let br1Layout: Br1Layout | undefined;
  const br1 = graph.branches.find((b) => b.id === 'br_1');
  const br1Detail = branchDetailsMap['br_1'];
  if (br1 && br1Detail) {
    const b1Solved = br1.status === 'concluded';
    const subOffsets = [-120, 0, 120];
    const hyps = br1Detail.hypotheses.slice(0, 3);
    const localNodes: LocalNodeEnvelope[] = [
      { id: 'br1-hub', kind: 'branchHub', x: 0, y: 0, rect: branchHubEnvelope(br1.title, 'below') },
      ...hyps.map((hyp, idx) => ({
        id: `br1-sub-${hyp.rank}`,
        kind: 'subHypothesis',
        x: 290,
        y: subOffsets[idx],
        rect: subHypothesisEnvelope(false),
      })),
    ];

    const twigLocalX = 290 + 280; // 570
    const dewdropsLocal: Array<{ id: string; hyp: number; rec: string; x: number; y: number }> = [];
    let exp1Local: Point | undefined;
    let exp2Local: Point | undefined;
    let exp3Local: Point | undefined;

    if (b1Solved) {
      localNodes.push(
        { id: 'br1-melt', kind: 'meltConfluence', x: 520, y: 0, rect: MELT_CONFLUENCE_ENVELOPE },
        { id: 'br1-knowledge', kind: 'knowledgeNode', x: 765, y: 0, rect: KNOWLEDGE_NODE_ENVELOPE }
      );
    } else {
      if (br1Detail.experiment) {
        exp1Local = { x: twigLocalX + 20, y: -155 };
        localNodes.push({
          id: 'br1-exp-1',
          kind: 'experimentLeaf',
          x: exp1Local.x,
          y: exp1Local.y,
          rect: EXPERIMENT_LEAF_ENVELOPE,
        });
      }
      if (hyps[1]?.test) {
        exp2Local = { x: twigLocalX + 20, y: 6 };
        localNodes.push({
          id: 'br1-exp-2',
          kind: 'experimentLeaf',
          x: exp2Local.x,
          y: exp2Local.y,
          rect: EXPERIMENT_LEAF_ENVELOPE,
        });
      }
      if (hyps[2]?.test) {
        exp3Local = { x: twigLocalX + 20, y: 132 };
        localNodes.push({
          id: 'br1-exp-3',
          kind: 'experimentLeaf',
          x: exp3Local.x,
          y: exp3Local.y,
          rect: EXPERIMENT_LEAF_ENVELOPE,
        });
      }
      if (showEvidenceNodes) {
        const cited = (hypIdx: number, prefix: string) =>
          (hyps[hypIdx]?.claims[0]?.record_ids ?? []).find((id) => id.startsWith(prefix));
        const dots = [
          { id: 'ev-dew-sl1', hyp: 0, rec: cited(0, 'sl_'), y: -94 },
          { id: 'ev-dew-sl2', hyp: 0, rec: cited(0, 'hd_'), y: -52 },
          { id: 'ev-dew-wt', hyp: 1, rec: cited(1, 'wt_'), y: 64 },
        ];
        for (const dot of dots) {
          if (!dot.rec) continue;
          dewdropsLocal.push({ id: dot.id, hyp: dot.hyp, rec: dot.rec, x: twigLocalX, y: dot.y });
          localNodes.push({
            id: dot.id,
            kind: 'evidenceDewdrop',
            x: twigLocalX,
            y: dot.y,
            rect: EVIDENCE_DEWDROP_ENVELOPE,
          });
        }
      }
    }

    const localAabb = unionRects(localNodes);
    const b1StartX = scale.toX(br1.start_date);
    const b1HubX = b1StartX + 185;
    const b1HubY = alternatingY(1, 1);

    rightmost[1] = Math.max(rightmost[1], b1HubX + localAabb.maxX);
    usedTrunkXs.push(b1StartX);
    boxes.push(...toWorldBoxes(b1HubX, b1HubY, localNodes));

    br1Layout = {
      start: { x: b1StartX, y: TRUNK_Y },
      hub: { x: b1HubX, y: b1HubY },
      subs: hyps.map((hyp, idx) => ({
        rank: hyp.rank,
        x: b1HubX + 290,
        y: b1HubY + subOffsets[idx],
      })),
      ...(b1Solved
        ? {
            melt: { x: b1HubX + 520, y: b1HubY },
            knowledge: { x: b1HubX + 765, y: b1HubY },
          }
        : {}),
      ...(exp1Local ? { exp1: { x: b1HubX + exp1Local.x, y: b1HubY + exp1Local.y } } : {}),
      ...(exp2Local ? { exp2: { x: b1HubX + exp2Local.x, y: b1HubY + exp2Local.y } } : {}),
      ...(exp3Local ? { exp3: { x: b1HubX + exp3Local.x, y: b1HubY + exp3Local.y } } : {}),
      dewdrops: dewdropsLocal.map((dot) => ({
        ...dot,
        x: b1HubX + dot.x,
        y: b1HubY + dot.y,
      })),
    };
  }

  // 3. Space open custom branches horizontally along the main root trunk (single tier, uniform STEM_DX)
  const customBranches: Record<string, CustomBranchLayout> = {};
  for (const cb of extraBranches) {
    const detail = branchDetailsMap[cb.id];
    const subList = (detail?.hypotheses ?? []).slice(0, 3);

    const side: -1 | 1 = rightmost[-1] <= rightmost[1] ? -1 : 1;
    const labelSide: 'above' | 'below' = side === -1 ? 'above' : 'below';

    const localSubs = subList.map((hyp, sIdx) => {
      const spread = (sIdx - (subList.length - 1) / 2) * 86;
      return { rank: hyp.rank, spread, x: 260, y: spread };
    });

    const localNodes: LocalNodeEnvelope[] = [
      { id: `cb-hub-${cb.id}`, kind: 'branchHub', x: 0, y: 0, rect: branchHubEnvelope(cb.title, labelSide) },
      ...localSubs.map((s) => ({
        id: `cb-sub-${cb.id}-${s.rank}`,
        kind: 'subHypothesis',
        x: s.x,
        y: s.y,
        rect: subHypothesisEnvelope(true),
      })),
    ];
    const localAabb = unionRects(localNodes);
    const anchorX = compactWorkspace ? LEFT_MARGIN : scale.toX(cb.start_date);
    const sideRightmost = rightmost[side];
    const minStartForStem = sideRightmost + BRANCH_GAP_X;
    const minStartForCard = sideRightmost + BRANCH_GAP_X - (STEM_DX + localAabb.minX);
    const rawStartX = Math.max(anchorX, minStartForStem, minStartForCard);
    const startX = staggerTrunkX(rawStartX, usedTrunkXs, COLLAR_STAGGER_X);
    const hubX = startX + STEM_DX;
    const hubY = alternatingY(side, 1);

    rightmost[side] = hubX + localAabb.maxX;
    usedTrunkXs.push(startX);
    boxes.push(...toWorldBoxes(hubX, hubY, localNodes));

    customBranches[cb.id] = {
      start: { x: startX, y: TRUNK_Y },
      hub: { x: hubX, y: hubY },
      side,
      labelSide,
      subs: localSubs.map((s) => ({
        rank: s.rank,
        spread: s.spread,
        x: hubX + s.x,
        y: hubY + s.y,
      })),
    };
  }

  const maxPlacedRightX = boxes.reduce((max, b) => Math.max(max, b.maxX), 0);
  const minTrunkWidth = compactWorkspace ? 480 : br0Layout || br1Layout ? 1960 : 1200;
  const trunkEndX = Math.max(minTrunkWidth, maxPlacedRightX + 220);

  return {
    changeEvents,
    br0: br0Layout,
    br1: br1Layout,
    resolutions,
    customBranches,
    compressedSpans: compactWorkspace ? [] : scale.compressedSpans,
    trunkEndX,
    boxes,
  };
}
