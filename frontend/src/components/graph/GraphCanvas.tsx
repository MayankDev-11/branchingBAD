import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  useReactFlow,
  useUpdateNodeInternals,
  type ReactFlowInstance,
  type Node,
  type Edge,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { AlertTriangle, ChevronRight, Clock, FileSearch, GitBranch, Mic, Plus, RotateCcw, Sparkles, X } from 'lucide-react';
import type { BranchAction, BranchDetailResponse, BranchHypothesis, ChangeEvent, GraphResponse, InsightsResponse } from '../../types';
import { buildTimelineScale, MIN_GRAPH_ZOOM, TRUNK_Y, viewportForBranch, type LocalRect } from './graphMath';
import { computeBranchLayout, computeResolutionPositions, customBranchBounds } from './layoutEngine';
import {
  AnchorNode,
  BranchHubNode,
  ChangeEventNode,
  EvidenceDewdropNode,
  ExperimentLeafNode,
  KnowledgeNode,
  MeltConfluenceNode,
  SubHypothesisNode,
  TimelineResolutionNode,
} from './CustomNodes';
import { OrganicBranchEdge, TrunkEdge } from './CustomEdges';
import { ElevenLabsBriefingDock, type BriefingBeat } from '../ElevenLabsBriefingDock';
import { SmoothZoomControls } from './SmoothZoomControls';
import { sharedEvidenceEdges } from './sharedEvidence';

const nodeTypes = {
  anchor: AnchorNode,
  changeEvent: ChangeEventNode,
  branchHub: BranchHubNode,
  subHypothesis: SubHypothesisNode,
  experimentLeaf: ExperimentLeafNode,
  meltConfluence: MeltConfluenceNode,
  knowledgeNode: KnowledgeNode,
  timelineResolution: TimelineResolutionNode,
  evidenceDewdrop: EvidenceDewdropNode,
};

const edgeTypes = {
  trunk: TrunkEdge,
  organicBranch: OrganicBranchEdge,
};

// Labels on the graph are built from the API data; these only format it.
const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const daysBetween = (fromIso: string, toIso: string) =>
  Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
// "11 of 13 short nights came after ..." -> "11 of 13 short nights"
const claimCount = (hyp?: BranchHypothesis) => {
  const text = hyp?.claims[0]?.text;
  if (!text) return 'Not enough data yet';
  const m = text.match(/^(\d+ of \d+ \S+ \S+)/);
  return m ? m[1] : text;
};
const firstClaimIds = (hyp: BranchHypothesis | undefined, count: number) =>
  (hyp?.claims[0]?.record_ids ?? []).slice(0, count);
const METRIC_WORD: Record<string, string> = { sl: 'Sleep', hd: 'Headache', wt: 'Water', sc: 'Screen', cf: 'Caffeine' };

const MIN_OVERVIEW_ZOOM = 0.52;
const MAX_OVERVIEW_ZOOM = 0.74;

// The guided audio brief: four short lines built only from API numbers (rule 9).
const buildBriefing = (
  graph: GraphResponse,
  details: Record<string, BranchDetailResponse>,
  insights: InsightsResponse | null
): BriefingBeat[] => {
  const beats: Omit<BriefingBeat, 'label'>[] = [];
  const shift = insights?.sleep_shift;
  if (shift) {
    beats.push({
      id: 'beat-change',
      text: `Your sleep normal was ${spokenMinutes(shift.before_median_min)} until ${longDate(shift.date)}, when Python detected a ${Math.abs(
        shift.delta_min
      )} minute drop.`,
      recordIds: shift.record_ids.slice(0, 2),
      highlightNodes: [`ce-${shift.change_event_id}`],
    });
  }
  const openBranch = graph.branches.find((b) => b.status === 'open');
  const top = openBranch ? details[openBranch.id]?.hypotheses[0] : undefined;
  if (openBranch && top?.claims[0]) {
    beats.push({
      id: 'beat-cause',
      text: top.confidence === undefined
        ? `For "${openBranch.title}", here's what was recorded. ${top.claims[0].text}`
        : `For "${openBranch.title}", the strongest pattern is ${(top.label ?? '').toLowerCase()}: ${top.claims[0].text}.`,
      recordIds: top.claims[0].record_ids.slice(0, 2),
      highlightNodes: [`br1-hub`, 'br1-sub-1', 'ev-dew-sl1'],
    });
  }
  const exp = insights?.experiment;
  if (exp) {
    const lastNight = [...exp.nights].reverse().find((night) => night.record_id);
    beats.push({
      id: 'beat-experiment',
      text: `Your locked experiment, ${exp.description.toLowerCase()}, is at ${exp.adherence_pct} percent adherence after ${
        exp.days_elapsed
      } of ${exp.duration_days} nights. ${exp.nights_met} of ${exp.nights_logged} nights met the target so far.`,
      recordIds: lastNight?.record_id ? [lastNight.record_id] : [],
      highlightNodes: ['br1-exp-1'],
    });
  }
  const verifiedKnowledge = graph.knowledge.filter(({ id }) => !id.startsWith('kn_br_custom_'));
  const latest = verifiedKnowledge.slice(-1)[0];
  if (latest) {
    const solved = graph.branches.find((b) =>
      !b.id.startsWith('br_custom_') && b.status === 'concluded' && b.end_date === latest.date);
    beats.push({
      id: 'beat-knowledge',
      text: `${verifiedKnowledge.length === 1 ? 'One investigation has' : `${verifiedKnowledge.length} investigations have`} become verified knowledge. Latest: ${latest.statement}.`,
      recordIds: solved ? firstClaimIds(details[solved.id]?.hypotheses[0], 2) : [],
      highlightNodes: [solved?.id === 'br_1' ? 'br1-knowledge' : 'br0-knowledge'],
    });
  }
  return beats.map((b, i) => ({ ...b, label: `${i + 1} / ${beats.length} · ${BEAT_TITLES[b.id]}` }));
};

const BEAT_TITLES: Record<string, string> = {
  'beat-change': 'Change Detected',
  'beat-cause': 'Top Verified Pattern',
  'beat-experiment': 'Locked Experiment',
  'beat-knowledge': 'Verified Knowledge',
};
const spokenMinutes = (min: number) => `${Math.floor(min / 60)} hours ${Math.round(min % 60)} minutes`;
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

export interface BranchClosure {
  id: string;
  action: BranchAction;
  previousGraph: GraphResponse;
  nextGraph: GraphResponse;
  progress: number;
}

interface GraphCanvasProps {
  graph: GraphResponse;
  insights: InsightsResponse | null;
  branchDetailsMap: Record<string, BranchDetailResponse>;
  selectedBranchId: string | null;
  growingBranchId: string | null;
  isDemo?: boolean;
  replaying: boolean;
  branchClosure: BranchClosure | null;
  onSelectBranch: (id: string) => void;
  onSelectFactor: (id: string, rank: number) => void;
  onOpenRecord: (id: string, tab?: 'raw' | 'ai') => void;
  onAdvanceDemo: (days: number) => void;
  onOpenNewBranch: (mode: 'manual' | 'voice') => void;
  onInvestigateChangeEvent?: (ce: ChangeEvent) => void;
}

const BranchViewport: React.FC<{
  bounds: LocalRect | undefined;
  containerRef: React.RefObject<HTMLDivElement>;
  alignLeft: boolean;
}> = ({ bounds, containerRef, alignLeft }) => {
  const { getNodes, getInternalNode, setViewport, viewportInitialized } = useReactFlow();
  const updateNodeInternals = useUpdateNodeInternals();

  useEffect(() => {
    const container = containerRef.current;
    if (!bounds || !container || !viewportInitialized) return;

    const frame = () => {
      const { clientWidth, clientHeight } = container;
      if (!clientWidth || !clientHeight) return;
      void setViewport(viewportForBranch(bounds, clientWidth, clientHeight, alignLeft));
    };

    // Frame again as the investigation drawer takes up space beside the canvas.
    const observer = new ResizeObserver(frame);
    observer.observe(container);
    frame();

    // Imported graphs can receive their factors after the viewport has initialized.
    const measurement = requestAnimationFrame(() => {
      const unmeasured = getNodes().filter(({ id }) => !getInternalNode(id)?.measured.width);
      if (unmeasured.length) updateNodeInternals(unmeasured.map(({ id }) => id));
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(measurement);
    };
  }, [alignLeft, bounds, containerRef, getNodes, getInternalNode, setViewport, updateNodeInternals, viewportInitialized]);

  return null;
};

export const GraphCanvas: React.FC<GraphCanvasProps> = ({
  graph,
  insights,
  branchDetailsMap,
  selectedBranchId,
  growingBranchId,
  isDemo = false,
  replaying,
  branchClosure,
  onSelectBranch,
  onSelectFactor,
  onOpenRecord,
  onAdvanceDemo,
  onOpenNewBranch,
  onInvestigateChangeEvent,
}) => {
  const [showEvidenceNodes, setShowEvidenceNodes] = useState(true);
  const [showSharedMycelium, setShowSharedMycelium] = useState(false);
  const [showHealthChanges, setShowHealthChanges] = useState(false);
  const flowContainerRef = useRef<HTMLDivElement | null>(null);
  const [spotlightIds, setSpotlightIds] = useState<string[]>([]);
  const [activeChangeEvent, setActiveChangeEvent] = useState<ChangeEvent | null>(null);

  useEffect(() => {
    setActiveChangeEvent(null);
  }, [graph]);

  useEffect(() => {
    if (!activeChangeEvent) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveChangeEvent(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeChangeEvent]);

  const extraBranches = useMemo(() => graph.branches
    .filter(({ id, status }) => id.startsWith('br_custom_') && status === 'open')
    .sort((a, b) => a.lane - b.lane), [graph.branches]);
  const layout = useMemo(() => computeBranchLayout({
    graph,
    branchDetailsMap,
    extraBranches,
    showEvidenceNodes,
    compactWorkspace: !isDemo,
  }), [graph, branchDetailsMap, extraBranches, isDemo, showEvidenceNodes]);
  const branchToFrame = branchClosure ? undefined
    : selectedBranchId ?? (!isDemo ? extraBranches[extraBranches.length - 1]?.id : undefined);
  const branchBounds = useMemo(
    () => branchToFrame ? customBranchBounds(layout, branchToFrame) : undefined,
    [layout, branchToFrame]
  );

  const { nodes, edges } = useMemo(() => {
    const n: Node[] = [];
    const e: Edge[] = [];
    const scale = buildTimelineScale(graph);
    const isLit = (id: string) => spotlightIds.includes(id);

    // 1. Living Organic Main Root Trunk & Dynamic Branch Layout
    const trunkStartX = 40;
    const endTickX = scale.toX(graph.range.end);
    const noteTarget = branchClosure?.action === 'resolve'
      ? computeResolutionPositions(branchClosure.nextGraph, !isDemo).find(({ id }) => id === `kn_${branchClosure.id}`)?.x
      : undefined;
    const trunkEndX = Math.max(layout.trunkEndX, (noteTarget ?? 0) + 180, endTickX + 155);
    n.push(
      { id: 'trunk-start', type: 'anchor', position: { x: trunkStartX, y: TRUNK_Y }, data: {} },
      { id: 'trunk-end', type: 'anchor', position: { x: trunkEndX, y: TRUNK_Y }, data: {} }
    );

    // Ticks at the dates that matter (first day, branch starts, change events, conclusions,
    // today), skipping any closer than 7 days or 68px to the previous one so labels never overlap.
    const tickDates = isDemo ? [
      graph.range.start,
      ...graph.branches.map((b) => b.start_date),
      ...graph.change_events.map((ce) => ce.date),
      ...graph.knowledge.map((k) => k.date),
      graph.range.end,
    ]
      .filter((d, i, all) => all.indexOf(d) === i)
      .sort() : [];
    const dateTicks: { x: number; label: string }[] = [];
    let lastTick = '';
    for (const d of tickDates) {
      const tx = scale.toX(d);
      const prev = dateTicks[dateTicks.length - 1];
      const tooClose = Boolean(lastTick && (daysBetween(lastTick, d) < 7 || (prev && tx - prev.x < 68)));
      if (tooClose && d !== graph.range.end) continue;
      if (tooClose) dateTicks.pop(); // keep "today" over a close neighbour
      dateTicks.push({ x: tx, label: shortDate(d) });
      lastTick = d;
    }
    dateTicks.push({ x: Math.max(endTickX + 95, trunkEndX - 60), label: 'Future Growth' });

    e.push({
      id: 'edge-trunk',
      source: 'trunk-start',
      target: 'trunk-end',
      type: 'trunk',
      data: { kind: 'trunk', dateTicks },
    });

    // 2. Change Event Nodes on Trunk
    if (isDemo) graph.change_events.forEach((ce) => {
      const cePos = layout.changeEvents[ce.id] ?? { x: scale.toX(ce.date), y: TRUNK_Y };
      const shortDate = new Date(`${ce.date}T00:00:00Z`).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
      const hasDemoBr1 = graph.branches.some((b) => b.id === 'br_1');
      n.push({
        id: `ce-${ce.id}`,
        type: 'changeEvent',
        position: cePos,
        zIndex: 2,
        data: {
          label: ce.metric === 'sleep_min' ? `sleep ${ce.delta} min` : ce.label,
          dateLabel: shortDate,
          spotlight: isLit(`ce-${ce.id}`),
          onClick: () => {
            if (hasDemoBr1) {
              onSelectBranch('br_1');
            } else {
              setActiveChangeEvent(ce);
            }
          },
        },
      });
    });

    // 3. BRANCH 0 (SOLVED — UPPER SIDE OF TRUNK)
    // 3 sub-branches melt into 1 stem -> ends in sleek Verified Knowledge node (never mixes back to trunk)
    const br0 = graph.branches.find((b) => b.id === 'br_0');
    const br0Detail = branchDetailsMap['br_0'];
    const kn1 = graph.knowledge.find((k) => k.id === 'kn_1');
    const br0Layout = layout.br0;
    if (br0 && kn1 && br0Detail && br0Layout) {
      const br0Hyps = br0Detail.hypotheses.slice(0, 3);
      const br0Exp = br0Detail.experiment;

      n.push(
        { id: 'br0-start', type: 'anchor', position: br0Layout.start, data: {} },
        {
          id: 'br0-hub',
          type: 'branchHub',
          position: br0Layout.hub,
          zIndex: 2,
          data: {
            id: 'br_0',
            title: br0.title,
            status: br0.status,
            labelSide: 'below',
            subtitle: `Solved ${shortDate(br0.end_date ?? kn1.date)} · ${br0Hyps.length} sub-branches melted`,
            isSelected: selectedBranchId === 'br_0',
            spotlight: isLit('br0-hub'),
            onSelect: onSelectBranch,
          },
        }
      );

      e.push({
        id: 'edge-br0-root',
        source: 'br0-start',
        target: 'br0-hub',
        type: 'organicBranch',
        data: { kind: 'branch-concluded' },
      });

      // Sub-branches, confidences and claim counts all come from GET /api/branches/br_0.
      br0Hyps.forEach((hyp, idx) => {
        const subPos = br0Layout.subs[idx];
        n.push({
          id: `br0-sub-${idx + 1}`,
          type: 'subHypothesis',
          position: { x: subPos.x, y: subPos.y },
          zIndex: 2,
          data: {
            rank: hyp.rank,
            label: hyp.label ?? hyp.text ?? 'Hypothesis',
            confidence: hyp.confidence ?? 0,
            detail:
              idx === 0 && br0Exp
                ? `${capitalize(br0Exp.status.replace('_', ' '))} · ${claimCount(hyp)}`
                : claimCount(hyp),
            tone: idx === 0 ? 'solved' : 'muted',
            compact: true,
            spotlight: idx === 0 ? isLit('br0-sub-1') : false,
            onClick: () => onSelectFactor('br_0', hyp.rank),
          },
        });
      });

      n.push(
        {
          id: 'br0-melt',
          type: 'meltConfluence',
          position: br0Layout.melt,
          zIndex: 2,
          data: {
            label: `${br0Hyps.length} melted → 1 truth`,
            onClick: () => onSelectBranch('br_0'),
          },
        },
        {
          id: 'br0-knowledge',
          type: 'knowledgeNode',
          position: br0Layout.knowledge,
          zIndex: 2,
          data: {
            branchId: 'br_0',
            statement: kn1.statement,
            dateLabel: shortDate(kn1.date),
            confidence: `${capitalize(kn1.confidence)}${br0Exp ? ` · ${br0Exp.duration_days}d Exp` : ''}`,
            recordIds: firstClaimIds(br0Hyps[0], 2),
            spotlight: isLit('br0-knowledge'),
            onSelectBranch,
            onOpenRecord: (rid: string) => onOpenRecord(rid, 'raw'),
          },
        }
      );

      e.push(
        { id: 'e-br0-s1', source: 'br0-hub', target: 'br0-sub-1', type: 'organicBranch', data: { kind: 'sub-emerald' } },
        { id: 'e-br0-s2', source: 'br0-hub', target: 'br0-sub-2', type: 'organicBranch', data: { kind: 'sub-muted', animateFlow: false } },
        { id: 'e-br0-s3', source: 'br0-hub', target: 'br0-sub-3', type: 'organicBranch', data: { kind: 'sub-muted', animateFlow: false } },
        { id: 'e-br0-m1', source: 'br0-sub-1', target: 'br0-melt', type: 'organicBranch', data: { kind: 'melt-converge' } },
        { id: 'e-br0-m2', source: 'br0-sub-2', target: 'br0-melt', type: 'organicBranch', data: { kind: 'melt-converge', animateFlow: false } },
        { id: 'e-br0-m3', source: 'br0-sub-3', target: 'br0-melt', type: 'organicBranch', data: { kind: 'melt-converge', animateFlow: false } },
        { id: 'e-br0-kn', source: 'br0-melt', target: 'br0-knowledge', type: 'organicBranch', data: { kind: 'knowledge-stem' } }
      );
    }

    // 4. BRANCH 1 (OPEN — ALTERNATED TO LOWER SIDE OF TRUNK)
    const br1 = graph.branches.find((b) => b.id === 'br_1');
    const br1Detail = branchDetailsMap['br_1'];
    const br1Layout = layout.br1;
    if (br1 && br1Detail && br1Layout) {
      const b1Solved = br1.status === 'concluded';

      n.push(
        { id: 'br1-start', type: 'anchor', position: br1Layout.start, data: {} },
        {
          id: 'br1-hub',
          type: 'branchHub',
          position: br1Layout.hub,
          zIndex: 2,
          data: {
            id: 'br_1',
            title: br1.title,
            status: br1.status,
            labelSide: 'below',
            subtitle: b1Solved
              ? `Solved · ${br1Detail.hypotheses.length} sub-branches melted into Knowledge`
              : `Open · ${daysBetween(br1.start_date, graph.range.end) + 1} days · ${br1Detail.hypotheses.length} sub-branches`,
            isSelected: selectedBranchId === 'br_1',
            spotlight: isLit('br1-hub'),
            onSelect: onSelectBranch,
          },
        }
      );

      e.push({
        id: 'edge-br1-root',
        source: 'br1-start',
        target: 'br1-hub',
        type: 'organicBranch',
        data: { kind: b1Solved ? 'branch-concluded' : 'branch-open' },
      });

      const tones: Array<'emerald' | 'cyan' | 'muted'> = ['emerald', 'cyan', 'muted'];
      const edgeKinds: Array<'sub-emerald' | 'sub-cyan' | 'sub-muted'> = [
        'sub-emerald',
        'sub-cyan',
        'sub-muted',
      ];

      br1Detail.hypotheses.slice(0, 3).forEach((hyp, idx) => {
        const hid = `br1-sub-${hyp.rank}`;
        const subPos = br1Layout.subs[idx];
        const firstRec = hyp.claims[0]?.record_ids[0];
        const detailText = firstRec ? `${claimCount(hyp)} · ${firstRec}` : claimCount(hyp);

        n.push({
          id: hid,
          type: 'subHypothesis',
          position: { x: subPos.x, y: subPos.y },
          zIndex: 2,
          data: {
            rank: hyp.rank,
            label: hyp.label ?? hyp.text ?? 'Hypothesis',
            confidence: hyp.confidence ?? 50,
            detail: detailText,
            tone: b1Solved && idx === 0 ? 'solved' : tones[idx],
            spotlight: isLit(hid),
            onClick: () => onSelectFactor('br_1', hyp.rank),
          },
        });

        e.push({
          id: `e-br1-s-${hyp.rank}`,
          source: 'br1-hub',
          target: hid,
          type: 'organicBranch',
          data: { kind: edgeKinds[idx] },
        });
      });

      if (b1Solved && br1Layout.melt && br1Layout.knowledge) {
        const kn2 = graph.knowledge.find((k) => k.id === 'kn_2');

        n.push(
          {
            id: 'br1-melt',
            type: 'meltConfluence',
            position: br1Layout.melt,
            zIndex: 2,
            data: {
              label: `${br1Detail.hypotheses.length} melted → 1 truth`,
              onClick: () => onSelectBranch('br_1'),
            },
          },
          {
            id: 'br1-knowledge',
            type: 'knowledgeNode',
            position: br1Layout.knowledge,
            zIndex: 2,
            data: {
              branchId: 'br_1',
              statement: kn2?.statement ?? `${br1.title} Concluded by a locked experiment.`,
              dateLabel: shortDate(kn2?.date ?? br1.end_date ?? graph.range.end),
              confidence: `${capitalize(kn2?.confidence ?? 'pending')}${
                br1Detail.experiment ? ` · ${br1Detail.experiment.duration_days}d Exp` : ''
              }`,
              recordIds: firstClaimIds(br1Detail.hypotheses[0], 2),
              isNew: true,
              spotlight: isLit('br1-knowledge'),
              onSelectBranch,
              onOpenRecord: (rid: string) => onOpenRecord(rid, 'raw'),
            },
          }
        );

        e.push(
          { id: 'e-br1-m1', source: 'br1-sub-1', target: 'br1-melt', type: 'organicBranch', data: { kind: 'melt-converge' } },
          { id: 'e-br1-m2', source: 'br1-sub-2', target: 'br1-melt', type: 'organicBranch', data: { kind: 'melt-converge', animateFlow: false } },
          { id: 'e-br1-m3', source: 'br1-sub-3', target: 'br1-melt', type: 'organicBranch', data: { kind: 'melt-converge', animateFlow: false } },
          { id: 'e-br1-kn', source: 'br1-melt', target: 'br1-knowledge', type: 'organicBranch', data: { kind: 'knowledge-stem' } }
        );
      } else {
        if (br1Detail.experiment && br1Layout.exp1) {
          n.push({
            id: 'br1-exp-1',
            type: 'experimentLeaf',
            position: br1Layout.exp1,
            zIndex: 2,
            data: {
              description: `${br1Detail.experiment.description} (${br1Detail.experiment.duration_days}d)`,
              adherence: br1Detail.experiment.adherence_pct,
              locked: br1Detail.experiment.locked,
              spotlight: isLit('br1-exp-1'),
              onClick: () => onSelectBranch('br_1'),
            },
          });
          e.push({
            id: 'e-br1-exp-1',
            source: 'br1-sub-1',
            target: 'br1-exp-1',
            type: 'organicBranch',
            data: { kind: 'sub-exp' },
          });
        }

        // Proposed (not yet locked) tests for hypotheses 2 and 3, as stored in the database.
        const proposals = [
          { idx: 1, pos: br1Layout.exp2, kind: 'sub-cyan' as const },
          { idx: 2, pos: br1Layout.exp3, kind: 'sub-muted' as const },
        ];
        proposals.forEach(({ idx, pos, kind }) => {
          const hyp = br1Detail.hypotheses[idx];
          if (!hyp?.test || !pos) return;
          n.push({
            id: `br1-exp-${idx + 1}`,
            type: 'experimentLeaf',
            position: pos,
            zIndex: 2,
            data: {
              // The stored text usually says "for 10 days" already; only add the length if not.
              description: hyp.test_days && !/\bdays?\b/.test(hyp.test) ? `${hyp.test} (${hyp.test_days}d)` : hyp.test,
              adherence: 0,
              locked: false,
              isDraft: true,
              onClick: () => onSelectBranch('br_1'),
            },
          });
          e.push({
            id: `e-br1-exp-${idx + 1}`,
            source: `br1-sub-${hyp.rank}`,
            target: `br1-exp-${idx + 1}`,
            type: 'organicBranch',
            data: { kind, animateFlow: false },
          });
        });

        // Evidence dots: real records cited by hypotheses 1 and 2, with their stored labels.
        if (showEvidenceNodes) {
          const evidenceById = new Map(br1Detail.evidence.map((row) => [row.id, row]));
          br1Layout.dewdrops.forEach((dot) => {
            const row = evidenceById.get(dot.rec);
            n.push({
              id: dot.id,
              type: 'evidenceDewdrop',
              position: { x: dot.x, y: dot.y },
              zIndex: 2,
              data: {
                recordId: dot.rec,
                summary: row ? row.label.replace(/ (sleep|water)$/, '') : METRIC_WORD[dot.rec.slice(0, 2)] ?? 'Record',
                spotlight: isLit(dot.id),
                onOpenRecord: (id: string) => onOpenRecord(id, 'raw'),
              },
            });
            e.push({
              id: `e-dew-${dot.id}`,
              source: `br1-sub-${br1Detail.hypotheses[dot.hyp].rank}`,
              target: dot.id,
              type: 'organicBranch',
              data: { kind: 'evidence-tendril' },
            });
          });
        }
      }


    }

    // 5. USER-CREATED BRANCHES — DYNAMICALLY PACKED ACROSS SIDES & VERTICAL TIERS
    for (const item of layout.resolutions) {
      const branchId = item.id.slice(3);
      const branch = graph.branches.find(({ id }) => id === branchId);
      n.push({
        id: item.id,
        type: 'timelineResolution',
        position: { x: item.x, y: item.y },
        zIndex: 2,
        data: {
          title: branch?.title ?? item.statement,
          dateLabel: shortDate(item.date),
          onClick: () => onSelectBranch(branchId),
        },
      });
    }
    extraBranches.forEach((cb) => {
      const detail = branchDetailsMap[cb.id];
      const placed = layout.customBranches[cb.id];
      if (!placed) return;
      const factorCount = detail?.hypotheses.length;
      const branchKind = cb.branch_type === 'habit' ? 'Habit' : 'Investigation';
      const branchSummary = detail?.guidance ? 'Guidance' : factorCount === undefined
        ? 'Workspace'
        : `${factorCount} ${factorCount === 1 ? 'factor' : 'factors'}`;
      const closing = branchClosure?.id === cb.id ? branchClosure.progress : 0;
      const dissolving = branchClosure?.id === cb.id && branchClosure.action === 'dissolve';
      const leafFade = dissolving ? Math.min(1, closing / 0.68) : closing;
      const hubFade = dissolving ? Math.max(0, (closing - 0.22) / 0.78) : closing;
      const retract = dissolving ? closing * 0.65 : closing;
      const growing = growingBranchId === cb.id && !closing;
      const targetX = noteTarget ?? placed.start.x;
      const hubX = placed.hub.x + (targetX - placed.hub.x) * retract;
      const hubY = placed.hub.y + (TRUNK_Y - placed.hub.y) * retract;

      const startId = `cb-start-${cb.id}`;
      const hubId = `cb-hub-${cb.id}`;

      n.push(
        { id: startId, type: 'anchor', position: placed.start, data: {} },
        {
          id: hubId,
          type: 'branchHub',
          position: { x: hubX, y: hubY },
          zIndex: 2,
          style: closing ? { opacity: 1 - hubFade, pointerEvents: 'none' } : undefined,
          data: {
            id: cb.id,
            title: cb.title,
            status: cb.status,
            branchType: cb.branch_type,
            labelSide: placed.labelSide,
            subtitle: `${branchKind} · ${shortDate(cb.start_date)} · ${branchSummary}`,
            isSelected: selectedBranchId === cb.id,
            animateIn: growing,
            onSelect: onSelectBranch,
          },
        }
      );

      e.push({
        id: `e-cb-root-${cb.id}`,
        source: startId,
        target: hubId,
        type: 'organicBranch',
        style: closing ? { opacity: 1 - hubFade } : undefined,
        data: { kind: cb.branch_type === 'habit' ? 'branch-habit' : 'branch-open', animateFlow: !closing, isNewStep: growing },
      });

      const subList = (detail?.hypotheses ?? []).slice(0, 3);
      subList.forEach((hyp, sIdx) => {
        const subId = `cb-sub-${cb.id}-${hyp.rank}`;
        const spread = placed.subs[sIdx]?.spread ?? 0;
        n.push({
          id: subId,
          type: 'subHypothesis',
          position: { x: hubX + 260 * (1 - retract), y: hubY + spread * (1 - retract) },
          zIndex: 2,
          style: closing ? { opacity: 1 - leafFade, pointerEvents: 'none' } : undefined,
          data: {
            rank: hyp.rank,
            label: hyp.label ?? hyp.text ?? 'Sub-branch',
            confidence: hyp.confidence,
            factorPercentage: hyp.factor_frequency?.percentage,
            detail: hyp.comparison?.source === 'check_ins'
              ? 'From test check-ins'
              : hyp.confidence !== undefined
              ? 'Compared readings'
              : hyp.factor_frequency
              ? `${hyp.factor_frequency.days} of ${hyp.factor_frequency.total} logged days`
              : hyp.claims.some((claim) => claim.record_ids.length > 0) ? 'Readings available' : 'No readings logged',
            tone: sIdx === 0 ? 'emerald' : 'cyan',
            compact: true,
            animateIn: growing,
            onClick: () => onSelectFactor(cb.id, hyp.rank),
          },
        });
        e.push({
          id: `e-cb-sub-${cb.id}-${hyp.rank}`,
          source: hubId,
          target: subId,
          type: 'organicBranch',
          style: closing ? { opacity: 1 - leafFade } : undefined,
          data: { kind: sIdx === 0 ? 'sub-emerald' : 'sub-cyan', animateFlow: !closing, isNewStep: growing },
        });
      });
    });

    if (showSharedMycelium) e.push(...sharedEvidenceEdges(n, branchDetailsMap));
    return { nodes: n, edges: e };
  }, [
    graph,
    isDemo,
    layout,
    extraBranches,
    branchClosure,
    branchDetailsMap,
    selectedBranchId,
    growingBranchId,
    showEvidenceNodes,
    showSharedMycelium,
    spotlightIds,
    onSelectBranch,
    onSelectFactor,
    onOpenRecord,
  ]);

  const frameActiveGraph = (flow: ReactFlowInstance) => {
    if (branchBounds) return;
    const canvas = flowContainerRef.current;
    if (!canvas) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;

    const left = 50;
    const right = nodes.find(({ id }) => id === 'trunk-end')?.position.x ?? 1960;
    const zoom = Math.max(MIN_OVERVIEW_ZOOM, Math.min(MAX_OVERVIEW_ZOOM, (width - 56) / (right - left)));
    const visibleHalf = width / (2 * zoom);
    const selected = nodes.find(({ id }) => id === `cb-hub-${selectedBranchId}` || id === `kn_${selectedBranchId}`);
    const centerX = right - left <= visibleHalf * 2
      ? (left + right) / 2
      : Math.min(right - visibleHalf, Math.max(left + visibleHalf, selected?.position.x ?? left));
    void flow.setViewport({ x: width / 2 - centerX * zoom, y: height / 2 - TRUNK_Y * zoom, zoom });
  };

  const experiment = branchDetailsMap.br_1?.experiment;
  const remainingDays = experiment?.locked ? Math.max(0, experiment.duration_days - experiment.days_elapsed) : 0;

  const briefing = useMemo(
    () => buildBriefing(graph, branchDetailsMap, insights),
    [graph, branchDetailsMap, insights]
  );
  const chronologicalEvents = useMemo(
    () => [...graph.change_events].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    [graph.change_events],
  );

  return (
    <div ref={flowContainerRef} className="relative w-full h-full overflow-hidden">
      <div
        className="pointer-events-none absolute inset-x-0 top-[44%] h-72 rounded-full blur-3xl"
        style={{ background: 'radial-gradient(ellipse at center, var(--ambient-glow), transparent 72%)' }}
      />

      {/* Single Clean Canvas Action Row: Left = Evidence toggles, Right = New Branch + Speak, with Health Changes tucked right below */}
      <div className="absolute top-3.5 left-5 right-5 z-10 flex items-start justify-between gap-2 pointer-events-none">
        <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
          {[
            {
              active: showEvidenceNodes,
              onClick: () => setShowEvidenceNodes((v) => !v),
              icon: <FileSearch className="w-3.5 h-3.5" />,
              label: 'Evidence Twigs',
            },
            {
              active: showSharedMycelium,
              onClick: () => setShowSharedMycelium((v) => !v),
              icon: <GitBranch className="w-3.5 h-3.5" />,
              label: 'Evidence Links',
            },
          ].map((pill) => (
            <button
              key={pill.label}
              type="button"
              onClick={pill.onClick}
              aria-pressed={pill.active}
              data-onboarding-target={pill.label === 'Evidence Links' ? 'branching' : undefined}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-mono text-[10.5px] font-medium transition-all"
              style={{
                backgroundColor: pill.active ? 'var(--s2)' : 'var(--s1)',
                color: pill.active ? 'var(--branch-open)' : 'var(--t3)',
                border: pill.active ? '1px solid var(--border-strong)' : '1px solid var(--border)',
              }}
            >
              {pill.icon}
              <span>{pill.label}</span>
            </button>
          ))}
          {showSharedMycelium && !edges.some((edge) => edge.data?.kind === 'cross-mycelium') && (
            <span role="status" className="text-[10.5px] text-t3">No shared factor readings</span>
          )}
        </div>

        <div className="flex flex-col items-end gap-2 max-w-[65%] pointer-events-none">
          <div className="flex items-center gap-2 pointer-events-auto">
            <button
              type="button"
              onClick={() => onOpenNewBranch('manual')}
              data-onboarding-target="investigate"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11.5px] font-semibold transition-all hover:opacity-90"
              style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Branch</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenNewBranch('voice')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11.5px] font-semibold text-t1 transition-all hover:opacity-90"
              style={{
                backgroundColor: 'var(--s2)',
                border: '1px solid var(--branch-open)',
              }}
            >
              <Mic className="w-3.5 h-3.5 text-branchOpen" />
              <span>Speak (ElevenLabs)</span>
            </button>
          </div>
          {!isDemo && chronologicalEvents.length > 0 && (
            <section
              aria-label="Health change timeline"
              className="pointer-events-auto flex w-fit max-w-full items-center gap-2 rounded-xl border border-border bg-s1 px-2.5 py-1.5"
            >
              <button
                type="button"
                aria-expanded={showHealthChanges}
                aria-controls="health-change-dates-list"
                onClick={() => setShowHealthChanges((prev) => !prev)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-[11px] font-semibold text-t1 transition-colors hover:bg-s2"
              >
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-change" />
                <span>Health Changes</span>
                <span className="rounded-full bg-s2 px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-t3">
                  {chronologicalEvents.length}
                </span>
                <ChevronRight
                  className={`h-3 w-3 text-t3 transition-transform duration-150 ${showHealthChanges ? 'rotate-180' : ''}`}
                />
              </button>
              {showHealthChanges && (
                <ol
                  id="health-change-dates-list"
                  className="flex min-w-0 items-center gap-1 overflow-x-auto border-l border-border pl-2"
                >
                  {chronologicalEvents.map((event) => {
                    const label = `${event.date} · ${event.label}`;
                    return (
                      <li key={event.id} className="shrink-0">
                        <button
                          type="button"
                          title={label}
                          aria-label={label}
                          aria-haspopup="dialog"
                          onClick={() => setActiveChangeEvent(event)}
                          className="flex min-h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[10.5px] text-t2 hover:bg-s2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-change"
                        >
                          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-change" />
                          <time dateTime={event.date}>{shortDate(event.date)}</time>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          )}
        </div>
      </div>

      <ReactFlowProvider>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          nodeOrigin={[0.5, 0.5]}
          onInit={frameActiveGraph}
          onPaneClick={() => setActiveChangeEvent(null)}
          defaultViewport={{ x: 12, y: 56, zoom: MIN_OVERVIEW_ZOOM }}
          minZoom={MIN_GRAPH_ZOOM}
          maxZoom={1.85}
          zoomOnScroll={false}
          zoomOnPinch={true}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={true}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={26}
            size={1.35}
            color="var(--grid-dot)"
          />
        </ReactFlow>
        <BranchViewport bounds={branchBounds} containerRef={flowContainerRef} alignLeft={!isDemo} />
        <SmoothZoomControls containerRef={flowContainerRef} />
      </ReactFlowProvider>

      {activeChangeEvent && (
        <div
          role="dialog"
          aria-label="Change event actions"
          className="absolute top-16 left-1/2 -translate-x-1/2 z-20 w-[340px] max-w-[calc(100%_-_2rem)] rounded-2xl p-4 shadow-2xl space-y-3"
          style={{
            backgroundColor: 'var(--s1)',
            border: '1px solid rgba(255, 77, 109, 0.45)',
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-mono text-[9.5px] font-bold uppercase tracking-wider text-change">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Change Event · {shortDate(activeChangeEvent.date)}</span>
              </div>
              <h3 className="mt-1 text-[14px] font-semibold text-t1 leading-snug">
                {activeChangeEvent.metric === 'sleep_min'
                  ? `Sleep shifted ${activeChangeEvent.delta} min`
                  : activeChangeEvent.label}
              </h3>
              <p className="mt-0.5 text-[11.5px] text-t3">
                Detected by Python analytics (PELT + MAD) on {shortDate(activeChangeEvent.date)}. Start an investigation or inspect the source reading.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveChangeEvent(null)}
              aria-label="Close change event menu"
              className="w-7 h-7 rounded-full flex items-center justify-center text-t3 hover:text-t1 shrink-0"
              style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onInvestigateChangeEvent && (
              <button
                type="button"
                onClick={() => {
                  const ce = activeChangeEvent;
                  setActiveChangeEvent(null);
                  onInvestigateChangeEvent(ce);
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-[12px] font-semibold transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Investigate this shift</span>
              </button>
            )}
            {activeChangeEvent.record_ids[0] && (
              <button
                type="button"
                onClick={() => {
                  const rid = activeChangeEvent.record_ids[0];
                  setActiveChangeEvent(null);
                  onOpenRecord(rid, 'raw');
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-[12px] font-semibold text-t1 transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border-strong)' }}
              >
                <FileSearch className="w-3.5 h-3.5 text-evi" />
                <span>Inspect raw record</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Bottom Interactive Dock */}
      <div className="pointer-events-none absolute bottom-4 left-5 right-44 flex flex-wrap items-end justify-between gap-3">
        <div
          className="pointer-events-auto hidden xl:flex items-center gap-3.5 px-3.5 py-2 rounded-xl text-[11px] text-t3"
          style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
        >
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--branch-open)' }} />
            Open branch
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--change)' }} />
            Change event
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: 'var(--hyp)' }} />
            Shared evidence
          </span>
        </div>

        <ElevenLabsBriefingDock
          beats={briefing}
          onHighlightNodes={setSpotlightIds}
          onOpenRecord={onOpenRecord}
        />

        {isDemo && (
          <div
            className="pointer-events-auto flex items-center gap-2 px-3 py-1.5 rounded-xl text-[11px]"
            style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border-strong)' }}
          >
            <Clock className="w-3.5 h-3.5 text-branchOpen" />
            <span className="font-mono text-t2">
              Experiment replay · {shortDate(graph.range.end)}
            </span>
            {remainingDays > 0 ? (
              <button
                type="button"
                onClick={() => onAdvanceDemo(remainingDays)}
                disabled={replaying || !!branchClosure}
                title="Fast-forward the synthetic timeline to evaluate the locked experiment"
                className="px-2.5 py-1 rounded-lg font-semibold text-[11px] transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
              >
                {replaying ? 'Replaying…' : 'Run to experiment result'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onAdvanceDemo(0)}
                disabled={replaying || !!branchClosure}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium text-[11px] text-t2 hover:text-t1"
                style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
              >
                <RotateCcw className="w-3 h-3" /> {replaying ? 'Resetting…' : 'Reset replay'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
