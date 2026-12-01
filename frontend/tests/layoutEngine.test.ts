import assert from 'node:assert/strict';
import test from 'node:test';
import type { BranchDetailResponse, GraphBranch, GraphResponse } from '../src/types.ts';
import { buildTimelineScale, viewportForBranch } from '../src/components/graph/graphMath.ts';
import { computeBranchLayout, customBranchBounds, type BranchLayoutResult, type LayoutBox } from '../src/components/graph/layoutEngine.ts';

function makeBaseGraph(extraBranches: GraphBranch[], extraKnowledge: GraphResponse['knowledge'] = []): GraphResponse {
  return {
    range: { start: '2026-08-25', end: '2026-11-20' },
    trunk: [],
    change_events: [
      {
        id: 'ce_1',
        metric: 'sleep_min',
        date: '2026-11-03',
        delta: -47,
        label: 'Sleep down 47 min',
        record_ids: ['sl_0071', 'sl_0072'],
      },
    ],
    branches: [
      {
        id: 'br_0',
        title: 'Does caffeine after 4 PM cut my sleep?',
        status: 'concluded',
        start_date: '2026-10-01',
        end_date: '2026-10-22',
        lane: 2,
      },
      {
        id: 'br_1',
        title: 'Why do I keep getting headaches?',
        status: 'open',
        start_date: '2026-11-07',
        end_date: null,
        lane: 1,
      },
      ...extraBranches,
    ],
    knowledge: [
      {
        id: 'kn_1',
        date: '2026-10-22',
        statement: 'Caffeine after 4 PM cuts my sleep by about 30 min',
        confidence: 'high',
      },
      ...extraKnowledge,
    ],
  };
}

function makeBaseDetails(customIds: string[]): Record<string, BranchDetailResponse> {
  const details: Record<string, BranchDetailResponse> = {
    br_0: {
      id: 'br_0',
      title: 'Does caffeine after 4 PM cut my sleep?',
      status: 'concluded',
      start_date: '2026-10-01',
      hypotheses: [
        { rank: 1, label: 'Late caffeine', confidence: 72, claims: [{ text: '6 of 8 short nights', record_ids: ['cf_0013', 'sl_0014'] }], test: 'No caffeine after 4 PM', test_days: 14 },
        { rank: 2, label: 'Late screen time', confidence: 0, claims: [{ text: '2 of 8 short nights', record_ids: ['sc_0013'] }], test: 'No screens after 10 PM', test_days: 10 },
        { rank: 3, label: 'Low daytime activity', confidence: 0, claims: [{ text: '1 of 8 short nights', record_ids: ['st_0030'] }], test: 'Walk 8,000 steps', test_days: 10 },
      ],
      experiment: {
        id: 'exp_0',
        hypothesis_rank: 1,
        description: 'No caffeine after 4 PM every day',
        start_date: '2026-10-08',
        duration_days: 14,
        days_elapsed: 14,
        adherence_pct: 93,
        success_criterion: 'Average sleep must exceed 7 hours',
        locked: true,
        locked_at: '2026-10-07T15:30:00Z',
        status: 'supported',
      },
      evidence: [],
    },
    br_1: {
      id: 'br_1',
      title: 'Why do I keep getting headaches?',
      status: 'open',
      start_date: '2026-11-07',
      hypotheses: [
        { rank: 1, label: 'Short sleep', confidence: 60, claims: [{ text: '4 of 5 headache days', record_ids: ['sl_0071', 'hd_0071'] }], test: 'Lights out by 11:30 PM for 10 days', test_days: 10 },
        { rank: 2, label: 'Low water intake', confidence: 40, claims: [{ text: '3 of 5 headache days', record_ids: ['wt_0072', 'hd_0072'] }], test: 'Drink 2 litres every day for 10 days', test_days: 10 },
        { rank: 3, label: 'Screen light before bed', confidence: 20, claims: [], test: 'No screens after 10 PM for 7 days', test_days: 7 },
      ],
      experiment: {
        id: 'exp_1',
        hypothesis_rank: 1,
        description: 'Lights out by 11:30 PM every night',
        start_date: '2026-11-13',
        duration_days: 10,
        days_elapsed: 8,
        adherence_pct: 88,
        success_criterion: 'Sleep must exceed 7 hours on at least 7 of 10 nights',
        locked: true,
        locked_at: '2026-11-12T15:30:00Z',
        status: 'active',
      },
      evidence: [
        { id: 'sl_0071', date: '2026-11-03', metric: 'sleep_min', value: 352, label: '5h 52m sleep', device: 'iPhone', source_id: 'src_a1' },
        { id: 'hd_0071', date: '2026-11-03', metric: 'headache', value: 1, label: 'Headache reported', device: 'Manual entry', source_id: 'src_b2' },
        { id: 'wt_0072', date: '2026-11-04', metric: 'water_ml', value: 850, label: '850 ml water', device: 'Manual entry', source_id: 'src_c3' },
      ],
    },
  };

  for (const id of customIds) {
    details[id] = {
      id,
      title: `Custom investigation ${id} with a realistic title`,
      status: 'open',
      branch_type: 'investigation',
      start_date: '2026-11-20',
      hypotheses: [
        { rank: 1, label: 'Short sleep', confidence: 74, claims: [{ text: 'When same day had sleep below median', record_ids: ['sl_0071'] }], test: 'Track sleep' },
        { rank: 2, label: 'Late screen time', confidence: 69, claims: [{ text: 'When prior day had late screen', record_ids: ['sc_0070'] }], test: 'Track screens' },
        { rank: 3, label: 'Low water intake', confidence: 54, claims: [{ text: 'When same day had low water', record_ids: ['wt_0072'] }], test: 'Track water' },
      ],
      evidence: [],
    };
  }
  return details;
}

function findOverlaps(boxes: LayoutBox[]): Array<[LayoutBox, LayoutBox]> {
  const overlaps: Array<[LayoutBox, LayoutBox]> = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const xOverlap = a.minX < b.maxX && a.maxX > b.minX;
      const yOverlap = a.minY < b.maxY && a.maxY > b.minY;
      if (xOverlap && yOverlap) overlaps.push([a, b]);
    }
  }
  return overlaps;
}

test('a 416-day quiet lead-in shrinks compactly and keeps the newest branch in view as the drawer opens', () => {
  const branch: GraphBranch = {
    id: 'br_custom_new',
    title: 'I have headaches at 4',
    status: 'open',
    branch_type: 'investigation',
    start_date: '2026-12-01',
    end_date: null,
    lane: 2,
  };
  const graph: GraphResponse = {
    range: { start: '2025-10-12', end: branch.start_date },
    trunk: [], change_events: [], branches: [branch], knowledge: [],
  };
  const branchDetailsMap = makeBaseDetails([branch.id]);
  const scale = buildTimelineScale(graph);
  const layout = computeBranchLayout({ graph, branchDetailsMap, extraBranches: [branch], showEvidenceNodes: true });
  const bounds = customBranchBounds(layout, branch.id);
  assert.ok(bounds);
  assert.equal(layout.customBranches[branch.id].start.x, scale.toX(branch.start_date));
  assert.equal(layout.compressedSpans.length, 1);
  assert.equal(layout.compressedSpans[0].days, 415);
  assert.ok(bounds.maxX < 1_500, `expected compressed timeline bounds < 1500, got ${bounds.maxX}`);
  assert.equal(customBranchBounds(layout, 'br_custom_unknown'), undefined);

  for (const width of [1_640, 1_192, 345]) {
    const height = 880;
    const viewport = viewportForBranch(bounds, width, height);
    const left = bounds.minX * viewport.zoom + viewport.x;
    const right = bounds.maxX * viewport.zoom + viewport.x;
    assert.ok(left > 0 && right < width);
    assert.ok(bounds.minY * viewport.zoom + viewport.y >= 96);
    assert.ok(bounds.maxY * viewport.zoom + viewport.y <= height - 72);
    assert.ok(Math.abs((left + right) / 2 - width / 2) < 1);
  }
  assert.equal(viewportForBranch(bounds, 1_192, 880).zoom, 1);
});

test('sparse change events across a 416-day import compress cleanly with zero overlaps', () => {
  const branches: GraphBranch[] = [
    { id: 'br_custom_1', title: 'Why are my headaches back?', status: 'open', branch_type: 'investigation', start_date: '2026-11-30', end_date: null, lane: 2 },
    { id: 'br_custom_2', title: 'Walk 8k steps after lunch', status: 'open', branch_type: 'habit', start_date: '2026-12-01', end_date: null, lane: 3 },
  ];
  const graph: GraphResponse = {
    range: { start: '2025-10-12', end: '2026-12-01' },
    trunk: [],
    change_events: [
      { id: 'ce_a', metric: 'steps', date: '2025-11-22', delta: -1200, label: 'Steps down', record_ids: ['st_1'] },
      { id: 'ce_b', metric: 'active_energy_kcal', date: '2026-03-17', delta: -110, label: 'Active energy down', record_ids: ['ae_1'] },
      { id: 'ce_c', metric: 'sleep_min', date: '2026-07-09', delta: -42, label: 'Sleep down 42 min', record_ids: ['sl_1'] },
      { id: 'ce_d', metric: 'resting_hr_bpm', date: '2026-11-12', delta: 4, label: 'Resting HR up', record_ids: ['rh_1'] },
    ],
    branches,
    knowledge: [],
  };
  const layout = computeBranchLayout({
    graph,
    branchDetailsMap: makeBaseDetails(branches.map((b) => b.id)),
    extraBranches: branches,
    showEvidenceNodes: true,
  });
  assert.equal(findOverlaps(layout.boxes).length, 0);
  assert.ok(layout.compressedSpans.length >= 3);
  assert.ok(layout.trunkEndX < 2_500, `expected compact trunk < 2500px, got ${layout.trunkEndX}`);
});

test('workspace branches start at the left and use the same layout regardless of imported date range or events', () => {
  const branches: GraphBranch[] = [
    { id: 'br_custom_first', title: 'What goes with poor sleep?', status: 'open', branch_type: 'investigation', start_date: '2026-12-01', end_date: null, lane: 2 },
    { id: 'br_custom_second', title: 'How often do I hit my target?', status: 'open', branch_type: 'habit', start_date: '2026-12-02', end_date: null, lane: 3 },
    { id: 'br_custom_third', title: 'What comes before my headaches?', status: 'open', branch_type: 'investigation', start_date: '2026-12-02', end_date: null, lane: 4 },
  ];
  const graph: GraphResponse = {
    range: { start: '2026-12-01', end: '2026-12-02' },
    trunk: [], change_events: [], branches, knowledge: [],
  };
  const imported: GraphResponse = {
    ...graph,
    range: { ...graph.range, start: '2022-01-01' },
    change_events: [
      { id: 'ce_old', metric: 'steps', date: '2022-01-02', delta: -1200, label: 'Steps down', record_ids: ['st_1'] },
      { id: 'ce_recent', metric: 'sleep_min', date: '2026-12-01', delta: -42, label: 'Sleep down 42 min', record_ids: ['sl_1'] },
    ],
  };
  const options = {
    branchDetailsMap: makeBaseDetails(branches.map(({ id }) => id)),
    extraBranches: branches,
    showEvidenceNodes: true,
    compactWorkspace: true,
  };
  const layout = computeBranchLayout({ ...options, graph: imported });
  assert.deepEqual(layout, computeBranchLayout({ ...options, graph }));
  assert.deepEqual(findOverlaps(layout.boxes), []);
  assert.ok(layout.customBranches.br_custom_first.start.x < 120);
  assert.ok(layout.customBranches.br_custom_third.start.x > layout.customBranches.br_custom_first.start.x);

  const bounds = customBranchBounds(layout, branches[0].id);
  assert.ok(bounds);
  const viewport = viewportForBranch(bounds, 1192, 880, true);
  assert.equal(bounds.minX * viewport.zoom + viewport.x, 48);
  assert.ok(bounds.maxX * viewport.zoom + viewport.x < 1192);

  const empty = computeBranchLayout({ ...options, extraBranches: [], graph: { ...imported, branches: [] } });
  assert.ok(empty.trunkEndX < layout.trunkEndX);
});

function assertSingleTierAndStems(layout: BranchLayoutResult) {
  assert.ok(layout.br0);
  assert.ok(layout.br1);
  assert.ok(layout.br0.hub.y === 245 || layout.br0.hub.y === 695);
  assert.ok(layout.br1.hub.y === 245 || layout.br1.hub.y === 695);

  const baseTrunkXs = [
    ...Object.values(layout.changeEvents).map((p) => p.x),
    layout.br0.start.x,
    layout.br1.start.x,
  ];
  const customEntries = Object.values(layout.customBranches);

  for (const cb of customEntries) {
    assert.ok(cb.hub.y === 245 || cb.hub.y === 695, `Expected single-tier hubY, got ${cb.hub.y}`);
    assert.equal(cb.hub.x - cb.start.x, 160, `Expected uniform STEM_DX=160, got ${cb.hub.x - cb.start.x}`);
    for (const bx of baseTrunkXs) {
      assert.ok(Math.abs(cb.start.x - bx) >= 56, `Custom collar too close to base trunk point: ${cb.start.x} vs ${bx}`);
    }
  }

  for (let i = 0; i < customEntries.length; i++) {
    for (let j = i + 1; j < customEntries.length; j++) {
      const a = customEntries[i].start.x;
      const b = customEntries[j].start.x;
      assert.ok(Math.abs(a - b) >= 56, `Custom collar stagger violated: ${a} vs ${b}`);
    }
  }
}

test('5-active-branch layout (br_0, br_1 + Twigs ON, + 3 custom branches on 2026-11-20) has 0 AABB overlaps across all 36 nodes', () => {
  const extraBranches: GraphBranch[] = [1, 2, 3].map((i) => ({
    id: `br_custom_${i}`,
    title: `Why do I crash after lunch #${i}?`,
    status: 'open',
    branch_type: 'investigation',
    start_date: '2026-11-20',
    end_date: null,
    lane: i + 1,
  }));
  const graph = makeBaseGraph(extraBranches);
  const branchDetailsMap = makeBaseDetails(extraBranches.map((b) => b.id));

  const layout = computeBranchLayout({
    graph,
    branchDetailsMap,
    extraBranches,
    showEvidenceNodes: true,
  });

  // 29 card/pill nodes + 7 anchor nodes = 36 total nodes in GraphCanvas
  const anchorCount = 2 + 1 + 1 + extraBranches.length;
  assert.equal(layout.boxes.length, 29);
  assert.equal(layout.boxes.length + anchorCount, 36);

  assert.deepEqual(findOverlaps(layout.boxes), []);
  assertSingleTierAndStems(layout);

  const maxNodeRightX = Math.max(...layout.boxes.map((b) => b.maxX));
  assert.ok(layout.trunkEndX > maxNodeRightX);
});

test('8-custom-branch stress test on 2026-11-20 stays single-tier with uniform 160px stems, 0 overlaps, and trunkEndX > maxNodeRightX', () => {
  const extraBranches: GraphBranch[] = Array.from({ length: 8 }, (_, idx) => ({
    id: `br_custom_${idx + 1}`,
    title: `Long voice transcript investigation branch number ${idx + 1} about afternoon fatigue`,
    status: 'open',
    branch_type: idx % 2 === 0 ? 'investigation' : 'habit',
    start_date: '2026-11-20',
    end_date: null,
    lane: idx + 2,
  }));
  const graph = makeBaseGraph(extraBranches, [
    { id: 'kn_br_custom_old', date: '2026-11-03', statement: 'Resolved note on change event date', confidence: 'user note' },
  ]);
  const branchDetailsMap = makeBaseDetails(extraBranches.map((b) => b.id));

  const layout = computeBranchLayout({
    graph,
    branchDetailsMap,
    extraBranches,
    showEvidenceNodes: true,
  });

  assert.deepEqual(findOverlaps(layout.boxes), []);
  assertSingleTierAndStems(layout);

  const maxNodeRightX = Math.max(...layout.boxes.map((b) => b.maxX));
  assert.ok(layout.trunkEndX > maxNodeRightX);
});
