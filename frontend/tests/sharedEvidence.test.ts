import assert from 'node:assert/strict';
import test from 'node:test';
import type { BranchDetailResponse, BranchHypothesis } from '../src/types.ts';
import { sharedEvidenceEdges } from '../src/components/graph/sharedEvidence.ts';

const factor: BranchHypothesis = {
  rank: 1, label: 'Lower HRV', metric: 'hrv_ms', confidence: 45,
  claims: [{ text: 'Comparison readings', record_ids: ['rh_0035', 'rh_0040'] }], test: '',
};

function branch(id: string, outcome: string, hypothesis: BranchHypothesis = factor): BranchDetailResponse {
  return {
    id, title: id, status: 'open', branch_type: 'investigation', start_date: '2026-11-30',
    outcome_metric: outcome, hypotheses: [hypothesis], evidence: ['rh_0035', 'rh_0040'].map(id => ({
      id, metric: 'hrv_ms', date: '2026-11-30', value: 55, label: 'HRV', device: 'watch', source_id: 'watch',
    })),
  };
}

function links(...branches: BranchDetailResponse[]) {
  const nodes = branches.map((item, index) => ({
    id: `cb-sub-${item.id}-1`, position: { x: 200 * index, y: 0 }, data: {},
  }));
  return sharedEvidenceEdges(nodes, Object.fromEntries(branches.map((item) => [item.id, item])));
}

test('links identical factor records across outcomes, labels and score states', () => {
  const headache = branch('headache', 'headache');
  const [edge] = links(headache, branch('mood', 'mood', { ...factor, label: 'Heart rate variability', confidence: undefined }));
  assert.match(edge.ariaLabel ?? '', /2 shared readings/);
  assert.equal(links(headache, branch('other-days', 'headache', {
    ...factor, claims: [{ text: 'Other days', record_ids: ['rh_0100'] }],
  })).length, 0);
  assert.equal(links(branch('a', 'hrv_ms', { ...factor, metric: 'steps' }),
    branch('b', 'hrv_ms', { ...factor, metric: 'sleep_min' })).length, 0);
});

test('resolves legacy demo nodes and links an outcome reading reused as a factor', () => {
  const demo = branch('br_0', 'hrv_ms', { ...factor, label: 'Late caffeine', metric: undefined });
  delete demo.branch_type;
  delete demo.outcome_metric;
  const custom = branch('custom', 'mood');
  const nodes = ['br0-sub-1', 'cb-sub-custom-1'].map((id, x) => ({ id, position: { x, y: 0 }, data: {} }));
  const [edge] = sharedEvidenceEdges(nodes, { br_0: demo, custom });
  assert.equal(edge.source, 'br0-sub-1');
  assert.equal(edge.target, 'cb-sub-custom-1');
});
