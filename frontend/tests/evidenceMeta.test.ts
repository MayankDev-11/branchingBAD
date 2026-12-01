import assert from 'node:assert/strict';
import test from 'node:test';
import type { BranchHypothesis, InsightsDay } from '../src/types.ts';
import {
  annotateHypothesisClaims,
  extractScoreBreakdown,
  groupClaimRecords,
} from '../src/components/panel/evidenceMeta.ts';

test('sl_0071 + hd_0071 with rangeStart 2026-08-25 pairs into one Nov 3 chip with primaryId sl_0071', () => {
  const insightDays: InsightsDay[] = [
    {
      date: '2026-11-03',
      sleep: 342,
      sleep_id: 'sl_0071',
      water: 1950,
      water_id: 'wt_0071',
      screen: 82,
      screen_id: 'sc_0071',
      headache: true,
      headache_id: 'hd_0071',
    },
  ];
  const chips = groupClaimRecords(['sl_0071', 'hd_0071'], '2026-08-25', insightDays);
  assert.equal(chips.length, 1);
  assert.equal(chips[0].isoDate, '2026-11-03');
  assert.equal(chips[0].dateLabel, 'Nov 3');
  assert.equal(chips[0].valueLabel, '5h 42m');
  assert.equal(chips[0].primaryId, 'sl_0071');
  assert.equal(chips[0].pairedCount, 1);
  assert.equal(chips[0].tooltip, 'Records: sl_0071, hd_0071 — click to verify raw sensor log');
});

test('non-matching custom record IDs fall back gracefully without crashing', () => {
  const chips = groupClaimRecords(['fitbit_sleep_abc'], '2026-08-25');
  assert.equal(chips.length, 1);
  assert.equal(chips[0].primaryId, 'fitbit_sleep_abc');
  assert.equal(chips[0].dateLabel, 'fitbit_sleep_abc');
  assert.equal(chips[0].isoDate, null);
});

test('br_1 Hyp #1 (4 of 5, 1 of 5) extracts { k: 4, n: 5, j: 1, m: 5, score: 60 }', () => {
  const hyp: BranchHypothesis = {
    rank: 1,
    label: 'Short sleep',
    confidence: 60,
    claims: [
      {
        text: '4 of 5 headache days followed nights under 6 hours',
        record_ids: ['sl_0071', 'hd_0071', 'sl_0072', 'hd_0072', 'sl_0075', 'hd_0075', 'sl_0079', 'hd_0079'],
      },
      {
        text: '1 of 5 headache-free days also followed nights under 6 hours',
        record_ids: ['sl_0076'],
      },
      {
        text: 'Sleep averaged 6h 9m on headache days vs 6h 33m on headache-free days',
        record_ids: ['sl_0071', 'sl_0072', 'sl_0075', 'sl_0077', 'sl_0079'],
      },
    ],
    test: 'Lights out by 11:30 PM for 10 days',
  };

  const breakdown = extractScoreBreakdown(hyp);
  assert.equal(breakdown.kind, 'full');
  if (breakdown.kind === 'full') {
    assert.equal(breakdown.k, 4);
    assert.equal(breakdown.n, 5);
    assert.equal(breakdown.j, 1);
    assert.equal(breakdown.m, 5);
    assert.equal(breakdown.exposedPct, 80);
    assert.equal(breakdown.controlPct, 20);
    assert.equal(breakdown.score, 60);
    assert.equal(breakdown.clampedToZero, false);
  }

  const annotated = annotateHypothesisClaims(hyp.claims, '2026-08-25');
  assert.equal(annotated[0].isCounterexample, false);
  assert.equal(annotated[0].chips.length, 4);
  assert.equal(annotated[1].isCounterexample, true);
  assert.equal(annotated[1].chips[0].dateLabel, 'Nov 8');
  assert.equal(annotated[2].redundantCitations, true);
});

test('br_1 Hyp #3 (5 of 5, 4 of 5) extracts { k: 5, n: 5, j: 4, m: 5, score: 20 }', () => {
  const hyp: BranchHypothesis = {
    rank: 3,
    label: 'Screen light before bed',
    confidence: 20,
    claims: [
      { text: '5 of 5 headache days followed over 1 hour of screen after 10 PM', record_ids: ['sc_0070'] },
      { text: '4 of 5 headache-free days also followed over 1 hour of screen after 10 PM', record_ids: ['sc_0072'] },
    ],
    test: 'No screens after 10 PM for 7 days',
  };
  const breakdown = extractScoreBreakdown(hyp);
  assert.equal(breakdown.kind, 'full');
  if (breakdown.kind === 'full') {
    assert.deepEqual(
      { k: breakdown.k, n: breakdown.n, j: breakdown.j, m: breakdown.m, score: breakdown.score },
      { k: 5, n: 5, j: 4, m: 5, score: 20 }
    );
  }
});

test('br_0 0% hypotheses clamp cleanly without NaN', () => {
  const hypZero: BranchHypothesis = {
    rank: 2,
    label: 'Late screen time',
    confidence: 0,
    claims: [
      { text: '0 of 13 short nights came after over 45 min of screen after 10 PM', record_ids: ['sc_0013'] },
      { text: '0 of 24 other nights also came after over 45 min of screen after 10 PM', record_ids: ['sc_0007'] },
    ],
    test: 'No screens after 10 PM for 10 days',
  };
  const b1 = extractScoreBreakdown(hypZero);
  assert.equal(b1.kind, 'full');
  if (b1.kind === 'full') {
    assert.equal(b1.score, 0);
    assert.equal(b1.clampedToZero, true);
    assert.ok(!Number.isNaN(b1.exposedPct));
    assert.ok(!Number.isNaN(b1.controlPct));
  }

  const hypNegative: BranchHypothesis = {
    rank: 3,
    label: 'Low daytime activity',
    confidence: 0,
    claims: [
      { text: '1 of 13 short nights came after a day under 6,000 steps', record_ids: ['st_0030'] },
      { text: '3 of 24 other nights also came after a day under 6,000 steps', record_ids: ['st_0008'] },
    ],
    test: 'Walk 8,000 steps a day for 10 days',
  };
  const b2 = extractScoreBreakdown(hypNegative);
  assert.equal(b2.kind, 'full');
  if (b2.kind === 'full') {
    assert.equal(b2.score, 0);
    assert.equal(b2.clampedToZero, true);
    assert.ok(b2.rawDiff <= 0);
  }
});

test('confidence undefined/null returns kind unscored', () => {
  const hyp = {
    rank: 1,
    label: 'Track sleep',
    confidence: null,
    claims: [],
    test: 'Keep a daily log',
  } as unknown as BranchHypothesis;
  const breakdown = extractScoreBreakdown(hyp);
  assert.equal(breakdown.kind, 'unscored');
  assert.equal(breakdown.factorLabel, 'Track sleep');
});

test('workspace score reads the structured comparison even without legacy claim wording', () => {
  const breakdown = extractScoreBreakdown({
    rank: 1,
    label: 'Short sleep',
    confidence: 74,
    claims: [],
    test: 'Track sleep and headaches.',
    comparison: {
      k: 4, n: 5, j: 1, m: 16,
      outcome_label: 'headache days', control_label: 'headache-free days',
      factor_condition: 'sleep below 380 minutes', outcome_condition: 'headache reported', lag_days: 0,
    },
  });
  assert.equal(breakdown.kind, 'full');
  if (breakdown.kind === 'full') {
    assert.equal(breakdown.exposedPct, 80);
    assert.equal(breakdown.controlPct, 6);
    assert.equal(breakdown.score, 74);
    assert.equal(breakdown.factorCondition, 'sleep below 380 minutes');
    assert.equal(breakdown.timing, 'on the same day as');
  }
});

test('personal citations use exact stored dates instead of a record ID offset', () => {
  const [known, unknown] = groupClaimRecords(['sl_0071', 'hd_0071'], '2026-08-25', [], [{
    id: 'sl_0071', metric: 'sleep_min', date: '2026-10-08', label: '6h 04m',
    value: 364, device: 'Watch', source_id: 'local',
  }]);
  assert.equal(known.dateLabel, 'Oct 8');
  assert.equal(known.valueLabel, '6h 04m');
  assert.equal(unknown.dateLabel, 'hd_0071');
  assert.equal(unknown.isoDate, null);
});
