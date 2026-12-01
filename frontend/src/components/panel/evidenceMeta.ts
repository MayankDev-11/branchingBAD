import type { BranchHypothesis, ClaimItem, EvidenceRow, InsightsDay } from '../../types';

export interface MetricPrefixInfo {
  label: string;
  key: 'sleep_min' | 'headache' | 'water_ml' | 'screen_late_min' | 'caffeine_pm' | 'steps' | 'lights_out';
}

export const METRIC_PREFIX_MAP: Record<string, MetricPrefixInfo> = {
  sl: { label: 'Sleep', key: 'sleep_min' },
  hd: { label: 'Headache', key: 'headache' },
  wt: { label: 'Water', key: 'water_ml' },
  sc: { label: 'Late screen', key: 'screen_late_min' },
  cf: { label: 'Caffeine', key: 'caffeine_pm' },
  st: { label: 'Steps', key: 'steps' },
  lo: { label: 'Lights out', key: 'lights_out' },
};

export const DEFAULT_RANGE_START = '2026-08-25';
const RECORD_ID_RE = /^([a-z]+)_(\d{4})$/i;
const COUNTEREXAMPLE_RE = /headache-free|without|clear|also followed|also came|also had|even on/i;
const SUMMARY_AVG_RE = /\baveraged\b.*\bvs\b/i;
const CLAIM_COUNT_RE =
  /^(\d+)\s+of\s+(\d+)\s+(.+?)\s+(?:came after|followed|had|also came after|also followed|also had|were)\b/i;
const CLAIM_COUNT_FALLBACK_RE = /^(\d+)\s+of\s+(\d+)\s+([a-z-]+(?:\s+[a-z-]+){0,2})/i;

export interface ParsedRecordId {
  id: string;
  prefix: string;
  metricInfo: MetricPrefixInfo | null;
  dayNum: number | null;
  isoDate: string | null;
  dateLabel: string | null;
}

export interface DayChipGroup {
  key: string;
  isoDate: string | null;
  dateLabel: string;
  valueLabel: string | null;
  primaryId: string;
  recordIds: string[];
  pairedCount: number;
  tooltip: string;
}

export interface AnnotatedClaim {
  claim: ClaimItem;
  index: number;
  isCounterexample: boolean;
  redundantCitations: boolean;
  chips: DayChipGroup[];
}

export type ScoreBreakdown =
  | {
      kind: 'full';
      k: number;
      n: number;
      j: number;
      m: number;
      exposedPct: number;
      controlPct: number;
      rawDiff: number;
      score: number;
      clampedToZero: boolean;
      outcomeLabel: string;
      controlLabel: string;
      factorLabel: string;
      factorCondition?: string;
      outcomeCondition?: string;
      timing?: string;
      source?: 'check_ins';
    }
  | {
      kind: 'numeric_only';
      score: number;
      factorLabel: string;
    }
  | {
      kind: 'unscored';
      factorLabel: string;
    };

function addDaysUtc(startIso: string, offsetDays: number): string | null {
  const ms = Date.parse(`${startIso}T00:00:00Z`);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function formatShortUtcDate(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function resolveRecordMeta(recordId: string, rangeStart = DEFAULT_RANGE_START): ParsedRecordId {
  const match = RECORD_ID_RE.exec(recordId.trim());
  if (!match) {
    return {
      id: recordId,
      prefix: '',
      metricInfo: null,
      dayNum: null,
      isoDate: null,
      dateLabel: null,
    };
  }
  const prefix = match[1].toLowerCase();
  const dayNum = Number.parseInt(match[2], 10);
  const isoDate = dayNum >= 1 ? addDaysUtc(rangeStart, dayNum - 1) : null;
  return {
    id: recordId,
    prefix,
    metricInfo: METRIC_PREFIX_MAP[prefix] ?? null,
    dayNum,
    isoDate,
    dateLabel: isoDate ? formatShortUtcDate(isoDate) : null,
  };
}

function formatInsightMetricValue(metricKey: MetricPrefixInfo['key'], day: InsightsDay): string | null {
  if (metricKey === 'sleep_min' && day.sleep !== null) {
    const h = Math.floor(day.sleep / 60);
    const m = Math.round(day.sleep % 60);
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }
  if (metricKey === 'water_ml' && day.water !== null) {
    return `${(day.water / 1000).toFixed(1)} L`;
  }
  if (metricKey === 'screen_late_min' && day.screen !== null) {
    return `${Math.round(day.screen)}m screen`;
  }
  if (metricKey === 'headache' && day.headache !== null) {
    return day.headache ? 'Headache' : 'Clear day';
  }
  return null;
}

/**
 * Formats a value directly for a given metric key (exported for tests and future extensions).
 */
export function formatMetricSummaryValue(metricKey: MetricPrefixInfo['key'], value: number): string {
  if (metricKey === 'sleep_min') {
    const h = Math.floor(value / 60);
    const m = Math.round(value % 60);
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }
  if (metricKey === 'water_ml') return `${(value / 1000).toFixed(1)} L`;
  if (metricKey === 'screen_late_min') return `${Math.round(value)}m screen`;
  if (metricKey === 'steps') return `${Math.round(value).toLocaleString('en-US')} steps`;
  if (metricKey === 'headache') return value >= 1 ? 'Headache' : 'Clear day';
  return String(value);
}

/**
 * Groups record IDs within a single claim by resolved UTC date so same-day pairs
 * (e.g. `sl_0071` + `hd_0071`) collapse into one human-readable day chip.
 */
export function groupClaimRecords(
  recordIds: string[],
  rangeStart = DEFAULT_RANGE_START,
  insightDays?: InsightsDay[],
  personalReadings?: EvidenceRow[],
): DayChipGroup[] {
  const byDate = new Map<string, InsightsDay>();
  if (insightDays) {
    for (const d of insightDays) byDate.set(d.date, d);
  }

  const readingsById = new Map(personalReadings?.map((reading) => [reading.id, reading]));
  const groups = new Map<string, ParsedRecordId[]>();
  for (const rid of recordIds) {
    const parsed = resolveRecordMeta(rid, rangeStart);
    if (personalReadings) {
      // The numeric suffix is a record identifier, not a date offset for an imported account.
      parsed.isoDate = readingsById.get(rid)?.date ?? null;
      parsed.dateLabel = parsed.isoDate ? formatShortUtcDate(parsed.isoDate) : null;
    }
    const key = parsed.isoDate ?? `raw:${rid}`;
    const bucket = groups.get(key);
    if (bucket) bucket.push(parsed);
    else groups.set(key, [parsed]);
  }

  const chips: DayChipGroup[] = [];
  for (const [key, entries] of groups.entries()) {
    const primary = entries.find((e) => e.prefix !== 'hd') ?? entries[0];
    const allIds = entries.map((e) => e.id);
    const isoDate = primary.isoDate;
    const dateLabel = primary.dateLabel ?? primary.id;

    let valueLabel: string | null = null;
    if (personalReadings) {
      valueLabel = readingsById.get(primary.id)?.label ?? primary.metricInfo?.label ?? null;
    } else if (isoDate && primary.metricInfo) {
      const dayRow = byDate.get(isoDate);
      const enriched = dayRow ? formatInsightMetricValue(primary.metricInfo.key, dayRow) : null;
      valueLabel = enriched ?? primary.metricInfo.label;
    } else if (primary.metricInfo) {
      valueLabel = primary.metricInfo.label;
    }

    chips.push({
      key,
      isoDate,
      dateLabel,
      valueLabel,
      primaryId: primary.id,
      recordIds: allIds,
      pairedCount: Math.max(0, allIds.length - 1),
      tooltip: `Records: ${allIds.join(', ')} — click to verify raw sensor log`,
    });
  }

  return chips;
}

export function isCounterexampleClaim(claimText: string, index: number): boolean {
  return index > 0 && !SUMMARY_AVG_RE.test(claimText) && COUNTEREXAMPLE_RE.test(claimText);
}

/**
 * Annotates all claims of a hypothesis with counterexample flags, grouped day chips,
 * and `redundantCitations` when a summary claim duplicates citations already shown earlier.
 */
export function annotateHypothesisClaims(
  claims: ClaimItem[],
  rangeStart = DEFAULT_RANGE_START,
  insightDays?: InsightsDay[],
  personalReadings?: EvidenceRow[],
): AnnotatedClaim[] {
  const seenIds = new Set<string>();
  return claims.map((claim, index) => {
    const counterexample = isCounterexampleClaim(claim.text, index);
    const ids = claim.record_ids;
    const overlapCount = ids.filter((id) => seenIds.has(id)).length;
    const allSeen = ids.length > 0 && overlapCount === ids.length;
    const summaryOverlap = index > 0 && !counterexample && SUMMARY_AVG_RE.test(claim.text) && overlapCount > 0;
    const redundantCitations = index > 0 && (allSeen || summaryOverlap);

    if (!redundantCitations) {
      for (const id of ids) seenIds.add(id);
    }

    return {
      claim,
      index,
      isCounterexample: counterexample,
      redundantCitations,
      chips: groupClaimRecords(ids, rangeStart, insightDays, personalReadings),
    };
  });
}

function parseClaimCount(text: string): { count: number; total: number; label: string } | null {
  const match = CLAIM_COUNT_RE.exec(text.trim()) ?? CLAIM_COUNT_FALLBACK_RE.exec(text.trim());
  if (!match) return null;
  const count = Number.parseInt(match[1], 10);
  const total = Number.parseInt(match[2], 10);
  if (!Number.isFinite(count) || !Number.isFinite(total) || total <= 0) return null;
  return { count, total, label: match[3].trim() };
}

/**
 * Extracts the deterministic pattern score breakdown (`Score = max(0, round(100 * (k/n - j/m)))`)
 * from a hypothesis's outcome and control claims without inventing missing numbers.
 */
export function extractScoreBreakdown(hyp: BranchHypothesis): ScoreBreakdown {
  const factorLabel = (hyp.label ?? hyp.text ?? 'This factor').trim();
  if (hyp.confidence === null || hyp.confidence === undefined) {
    return { kind: 'unscored', factorLabel };
  }

  if (hyp.comparison) {
    const { k, n, j, m, outcome_label, control_label, factor_condition, outcome_condition, lag_days, source } = hyp.comparison;
    const rawDiff = 100 * (k / n - j / m);
    return {
      kind: 'full', k, n, j, m, factorLabel, rawDiff, score: hyp.confidence,
      exposedPct: Math.round(100 * k / n), controlPct: Math.round(100 * j / m),
      clampedToZero: rawDiff < 0, outcomeLabel: outcome_label, controlLabel: control_label,
      factorCondition: factor_condition, outcomeCondition: outcome_condition,
      timing: source === 'check_ins' ? undefined : lag_days ? 'the day before' : 'on the same day as',
      source,
    };
  }

  const outcomeClaim = hyp.claims[0];
  const controlClaim = hyp.claims.find((c, idx) => idx > 0 && isCounterexampleClaim(c.text, idx));
  const parsedOutcome = outcomeClaim ? parseClaimCount(outcomeClaim.text) : null;
  const parsedControl = controlClaim ? parseClaimCount(controlClaim.text) : null;

  if (parsedOutcome && parsedControl) {
    const k = parsedOutcome.count;
    const n = parsedOutcome.total;
    const j = parsedControl.count;
    const m = parsedControl.total;
    const exposedPct = Math.round((k / n) * 100);
    const controlPct = Math.round((j / m) * 100);
    const rawDiff = Math.round(100 * (k / n - j / m));
    const clampedToZero = rawDiff <= 0;
    const score = hyp.confidence;

    return {
      kind: 'full',
      k,
      n,
      j,
      m,
      exposedPct,
      controlPct,
      rawDiff,
      score,
      clampedToZero,
      outcomeLabel: parsedOutcome.label,
      controlLabel: parsedControl.label,
      factorLabel,
    };
  }

  return {
    kind: 'numeric_only',
    score: hyp.confidence,
    factorLabel,
  };
}
