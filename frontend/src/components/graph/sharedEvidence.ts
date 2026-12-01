import type { Edge, Node } from '@xyflow/react';
import type { BranchDetailResponse } from '../../types';

// The original demo contract supplies labels rather than metric keys.
const demoMetrics: Record<string, string> = {
  'Late caffeine': 'caffeine_pm', 'Late screen time': 'screen_late_min',
  'Low daytime activity': 'steps', 'Short sleep': 'sleep_min',
  'Low water intake': 'water_ml', 'Screen light before bed': 'screen_late_min',
};

export function sharedEvidenceEdges(nodes: Node[], details: Record<string, BranchDetailResponse>): Edge[] {
  const positions = new Map(nodes.map(node => [node.id, node.position.x]));
  const metrics = new Map(Object.values(details).flatMap(branch =>
    branch.evidence.map(row => [row.id, row.metric] as const)));
  const factors = Object.entries(details).flatMap(([branchId, branch]) => {
    if (branch.branch_type === 'habit') return [];
    const demo = branchId === 'br_0' || branchId === 'br_1';
    return branch.hypotheses.flatMap((factor, index) => {
      const id = demo ? (branchId === 'br_0' ? `br0-sub-${index + 1}` : `br1-sub-${factor.rank}`)
        : `cb-sub-${branchId}-${factor.rank}`;
      if (!positions.has(id) || factor.comparison?.source === 'check_ins') return [];
      const label = factor.label ?? factor.text ?? '';
      const metric = factor.metric ?? (demo ? demoMetrics[label] : undefined);
      const citations = new Set(factor.claims.flatMap(claim => claim.record_ids));
      return metric && citations.size ? [{ id, branchId, label, metric, citations }] : [];
    });
  });

  const candidates = factors.flatMap((a, index) => factors.slice(index + 1).flatMap(b => {
    if (a.branchId === b.branchId) return [];
    const shared = [...a.citations].filter(id =>
      b.citations.has(id) && (metrics.get(id) === a.metric || metrics.get(id) === b.metric));
    if (!shared.length) return [];
    const union = new Set([...a.citations, ...b.citations]);
    return [{ a, b, shared, relevance: shared.length / union.size }];
  }));
  candidates.sort((x, y) => y.relevance - x.relevance || y.shared.length - x.shared.length
    || x.a.id.localeCompare(y.a.id) || x.b.id.localeCompare(y.b.id));

  const counts = new Map<string, number>();
  const edges: Edge[] = [];
  for (const { a, b, shared } of candidates) {
    if ((counts.get(a.id) ?? 0) >= 2 || (counts.get(b.id) ?? 0) >= 2) continue;
    const [source, target] = positions.get(a.id)! <= positions.get(b.id)! ? [a.id, b.id] : [b.id, a.id];
    const label = `${a.label} ↔ ${b.label} · ${shared.length} shared ${shared.length === 1 ? 'reading' : 'readings'} · ${shared.slice(0, 3).join(', ')}`;
    counts.set(a.id, (counts.get(a.id) ?? 0) + 1);
    counts.set(b.id, (counts.get(b.id) ?? 0) + 1);
    edges.push({
      id: `shared-${source}-${target}`, source, target, type: 'organicBranch',
      zIndex: -1, selectable: false, ariaLabel: label, data: { kind: 'cross-mycelium', description: label },
    });
  }
  return edges;
}
