import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Droplets,
  Flame,
  HeartPulse,
  Lock,
  Moon,
  MonitorSmartphone,
  Sparkles,
  TrendingDown,
} from 'lucide-react';
import type { GraphResponse, InsightsHypothesis, InsightsMetricSeries, InsightsResponse } from '../types';

// Every number on this page comes from GET /api/insights or GET /api/graph, computed in
// Python from the records (rule 9). This file only formats and draws them.

interface InsightsViewProps {
  insights: InsightsResponse;
  graph: GraphResponse | null;
  onOpenRecord: (id: string, tab?: 'raw' | 'ai') => void;
  onOpenGraphBranch: (branchId: string) => void;
}

const hm = (min: number) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m`;
const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

const last = <T,>(items: T[]): T | undefined => items[items.length - 1];

const addDays =(iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const findHyp =(hyps: InsightsHypothesis[], metric: string, branchId?: string) =>
  hyps.find((h) => h.metric === metric && (!branchId || h.branch_id === branchId));

const MONO = 'JetBrains Mono, monospace';

const METRIC_ACCENTS = [
  'var(--branch-open)',
  'var(--sub-cyan)',
  'var(--hyp)',
  'var(--sub-emerald)',
  'var(--amb)',
  'var(--change)',
  'var(--evi)',
  'var(--ok)',
];

const clockAfterNoon = (minutesAfterNoon: number) => {
  const total = ((12 * 60 + Math.round(minutesAfterNoon)) % (24 * 60) + 24 * 60) % (24 * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  const suffix = h < 12 ? 'AM' : 'PM';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${suffix}`;
};

const formatMetricValue = (metric: string, value: number, unit: string): string => {
  if (metric === 'sleep_min') return hm(value);
  if (metric === 'lights_out') return clockAfterNoon(value);
  if (metric === 'steps') return `${Math.round(value).toLocaleString()} steps`;
  if (metric === 'active_energy_kcal' || metric === 'basal_energy_kcal') return `${Math.round(value).toLocaleString()} kcal`;
  if (metric === 'water_ml') return `${Math.round(value).toLocaleString()} ml`;
  if (metric === 'exercise_min' || metric === 'stand_min' || metric === 'screen_late_min') return `${Math.round(value)} min`;
  if (metric === 'heart_rate_bpm' || metric === 'resting_hr_bpm') return `${Math.round(value)} bpm`;
  if (metric === 'hrv_ms') return `${value.toFixed(1)} ms`;
  if (metric === 'distance_km') return `${value.toFixed(2)} km`;
  if (metric === 'flights_climbed') return `${Math.round(value)} flights`;
  if (metric === 'audio_db') return `${value.toFixed(1)} dB`;
  if (metric === 'vo2_max') return `${value.toFixed(1)} VO2`;
  if (metric === 'body_mass_kg') return `${value.toFixed(1)} kg`;
  if (metric === 'mood') return `${value.toFixed(1)} / 5`;
  return `${Number.isInteger(value) ? value.toLocaleString() : value.toFixed(1)} ${unit}`;
};

const formatAxisTick = (metric: string, value: number): string => {
  if (metric === 'sleep_min') return `${(value / 60).toFixed(1)}h`;
  if (metric === 'lights_out') return clockAfterNoon(value).replace(':00 ', '');
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
};

const MetricSparkline: React.FC<{ series: InsightsMetricSeries; accent: string }> = ({ series, accent }) => {
  const pts = series.points;
  const w = 180;
  const h = 44;
  const pad = 4;
  const vals = pts.map((p) => p.value);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const span = rawMax - rawMin || Math.max(1, Math.abs(rawMax) * 0.2);
  const yMin = rawMin - span * 0.1;
  const yMax = rawMax + span * 0.1;
  const x = (i: number) => (pts.length <= 1 ? w / 2 : pad + (i / (pts.length - 1)) * (w - pad * 2));
  const y = (v: number) => pad + ((yMax - v) / (yMax - yMin)) * (h - pad * 2);
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ');
  const ceIdx = series.change_event ? pts.findIndex((p) => p.date >= (series.change_event?.date ?? '')) : -1;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[44px]">
      {ceIdx >= 0 && (
        <line x1={x(ceIdx)} y1={pad} x2={x(ceIdx)} y2={h - pad} stroke="var(--change)" strokeWidth="1.2" strokeDasharray="2 2" />
      )}
      {pts.length >= 2 && <path d={line} fill="none" stroke={accent} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
      {pts.length > 0 && (
        <circle cx={x(pts.length - 1)} cy={y(pts[pts.length - 1].value)} r="3" fill={accent} stroke="var(--bg)" strokeWidth="1.2" />
      )}
    </svg>
  );
};

const TrackedMetricsSection: React.FC<{
  seriesList: InsightsMetricSeries[];
  defaultSkipSleep: boolean;
  onOpenRecord: (id: string, tab?: 'raw' | 'ai') => void;
}> = ({ seriesList, defaultSkipSleep, onOpenRecord }) => {
  const defaultMetric = useMemo(() => {
    const withShift = seriesList.find((s) => s.change_event && (!defaultSkipSleep || s.metric !== 'sleep_min'));
    if (withShift) return withShift.metric;
    const firstPreferred = seriesList.find((s) => !defaultSkipSleep || s.metric !== 'sleep_min');
    return firstPreferred?.metric ?? seriesList[0]?.metric ?? '';
  }, [seriesList, defaultSkipSleep]);

  const [selectedKey, setSelectedKey] = useState<string>(defaultMetric);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (seriesList.length === 0) return null;

  const activeSeries = seriesList.find((s) => s.metric === selectedKey) ?? seriesList.find((s) => s.metric === defaultMetric) ?? seriesList[0];
  const activeColor = METRIC_ACCENTS[Math.max(0, seriesList.findIndex((s) => s.metric === activeSeries.metric)) % METRIC_ACCENTS.length];
  const pts = activeSeries.points;
  const ce = activeSeries.change_event;
  const ceInRange = Boolean(ce && pts.length > 0 && pts[0].date <= ce.date && ce.date <= pts[pts.length - 1].date);
  const ceIdx = ceInRange && ce ? pts.findIndex((p) => p.date >= ce.date) : -1;
  const activePoint = hoveredIdx !== null && pts[hoveredIdx] ? pts[hoveredIdx] : pts[pts.length - 1];

  const W = 760;
  const H = 225;
  const padL = 56;
  const padR = 20;
  const padT = 24;
  const padB = 30;
  const rawVals = pts.map((p) => p.value);
  const allBounds = [
    ...rawVals,
    ...(activeSeries.normal_low != null ? [activeSeries.normal_low] : []),
    ...(activeSeries.normal_high != null ? [activeSeries.normal_high] : []),
  ];
  const rawMin = Math.min(...allBounds);
  const rawMax = Math.max(...allBounds);
  const span = rawMax - rawMin || Math.max(1, Math.abs(rawMax) * 0.2);
  const yMin = Math.max(0, rawMin - span * 0.12);
  const yMax = rawMax + span * 0.12;
  const mx = (i: number) => (pts.length <= 1 ? (padL + W - padR) / 2 : padL + (i / (pts.length - 1)) * (W - padL - padR));
  const my = (v: number) => padT + ((yMax - v) / Math.max(1e-6, yMax - yMin)) * (H - padT - padB);
  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${mx(i).toFixed(1)} ${my(p.value).toFixed(1)}`).join(' ');
  const areaPath =
    pts.length >= 2 ? `${linePath} L ${mx(pts.length - 1).toFixed(1)} ${H - padB} L ${mx(0).toFixed(1)} ${H - padB} Z` : '';
  const ticks = [0, 0.33, 0.67, 1].map((frac) => yMin + frac * (yMax - yMin));
  const labelEvery = Math.max(1, Math.ceil(pts.length / 8));
  const shiftBadgeX = ceIdx >= 0 ? Math.min(W - padR - 66, Math.max(padL + 66, mx(ceIdx))) : padL + 66;

  return (
    <div className="space-y-4">
      <div
        className="rounded-2xl p-5 flex flex-col gap-4"
        style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 font-mono text-[10px] text-subCyan">
              <HeartPulse className="w-3.5 h-3.5" />
              <span>ALL TRACKED HEALTH SIGNALS · LAST {pts.length} RECORDED DAYS</span>
            </div>
            <h2 className="mt-1 text-[16px] font-semibold text-t1">
              {activeSeries.title} ({activeSeries.total_days} total days stored)
            </h2>
          </div>

          {activePoint && (
            <div
              className="px-3 py-1.5 rounded-xl font-mono text-[10.5px] flex flex-wrap items-center gap-2.5"
              style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border-strong)' }}
            >
              <span className="text-t1 font-bold">{shortDate(activePoint.date)}</span>
              <span style={{ color: activeColor }} className="font-semibold">
                {formatMetricValue(activeSeries.metric, activePoint.value, activeSeries.unit)}
              </span>
              <button
                type="button"
                onClick={() => onOpenRecord(activePoint.record_id, 'raw')}
                className="text-evi underline"
              >
                {activePoint.record_id}
              </button>
            </div>
          )}
        </div>

        {/* Metric selector pills */}
        <div className="flex flex-wrap gap-1.5">
          {seriesList.map((s, idx) => {
            const selected = s.metric === activeSeries.metric;
            const col = METRIC_ACCENTS[idx % METRIC_ACCENTS.length];
            return (
              <button
                key={s.metric}
                type="button"
                onClick={() => {
                  setSelectedKey(s.metric);
                  setHoveredIdx(null);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-mono text-[10.5px] transition-colors"
                style={{
                  backgroundColor: selected ? 'var(--s2)' : 'var(--bg)',
                  color: selected ? 'var(--t1)' : 'var(--t3)',
                  border: selected ? `1px solid ${col}` : '1px solid var(--border)',
                }}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: col }} />
                <span>{s.title}</span>
                {s.change_event && <span className="w-1.5 h-1.5 rounded-full bg-change" title={s.change_event.label} />}
              </button>
            );
          })}
        </div>

        {/* Interactive featured chart */}
        <div className="w-full overflow-x-auto">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[225px]">
            <defs>
              <linearGradient id={`metricAreaGrad-${activeSeries.metric}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={activeColor} stopOpacity="0.28" />
                <stop offset="100%" stopColor={activeColor} stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {ticks.map((tv, idx) => (
              <g key={idx}>
                <line x1={padL} y1={my(tv)} x2={W - padR} y2={my(tv)} stroke="var(--border)" strokeDasharray="3 4" />
                <text x={padL - 8} y={my(tv) + 3.5} textAnchor="end" fill="var(--t3)" fontSize="9.5" fontFamily={MONO}>
                  {formatAxisTick(activeSeries.metric, tv)}
                </text>
              </g>
            ))}

            {activeSeries.normal_low != null && activeSeries.normal_high != null && activeSeries.normal_median != null && (
              <>
                <rect
                  x={padL}
                  y={my(activeSeries.normal_high)}
                  width={W - padL - padR}
                  height={Math.max(1, my(activeSeries.normal_low) - my(activeSeries.normal_high))}
                  fill="var(--ok)"
                  fillOpacity={0.08}
                />
                <line
                  x1={padL}
                  y1={my(activeSeries.normal_median)}
                  x2={W - padR}
                  y2={my(activeSeries.normal_median)}
                  stroke="var(--ok)"
                  strokeOpacity={0.45}
                  strokeDasharray="5 4"
                />
              </>
            )}

            {ce && ceIdx >= 0 && (
              <>
                <line x1={mx(ceIdx)} y1={padT} x2={mx(ceIdx)} y2={H - padB} stroke="var(--change)" strokeWidth="1.5" strokeDasharray="4 3" />
                <rect
                  x={shiftBadgeX - 64}
                  y={padT - 15}
                  width="128"
                  height="18"
                  rx="9"
                  fill="rgba(255, 77, 109, 0.16)"
                  stroke="var(--change)"
                  strokeWidth="0.8"
                />
                <text x={shiftBadgeX} y={padT - 3} textAnchor="middle" fill="var(--change)" fontSize="8.5" fontWeight="700" fontFamily={MONO}>
                  SHIFT: {shortDate(ce.date).toUpperCase()} ({ce.delta > 0 ? `+${ce.delta}` : ce.delta})
                </text>
              </>
            )}

            {areaPath && <path d={areaPath} fill={`url(#metricAreaGrad-${activeSeries.metric})`} />}
            {pts.length >= 2 && <path d={linePath} fill="none" stroke={activeColor} strokeWidth="2.4" strokeLinejoin="round" />}

            {pts.map((p, i) => {
              const selected = hoveredIdx === i;
              return (
                <g
                  key={p.date}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredIdx(i)}
                  onClick={() => onOpenRecord(p.record_id, 'raw')}
                >
                  <circle cx={mx(i)} cy={my(p.value)} r={10} fill="transparent" />
                  <circle
                    cx={mx(i)}
                    cy={my(p.value)}
                    r={selected ? 5.8 : 3.2}
                    fill={activeColor}
                    stroke="var(--bg)"
                    strokeWidth="1.6"
                  />
                  {(i === pts.length - 1 ||
                    (i % labelEvery === 0 && pts.length - 1 - i >= Math.max(2, Math.ceil(labelEvery / 2)))) && (
                    <text x={mx(i)} y={H - 8} textAnchor="middle" fill="var(--t3)" fontSize="9" fontFamily={MONO}>
                      {shortDate(p.date)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-t3">
          <span>
            Median: <strong className="text-t1">{formatMetricValue(activeSeries.metric, activeSeries.median, activeSeries.unit)}</strong> ·
            Range: {formatMetricValue(activeSeries.metric, activeSeries.min, activeSeries.unit)} –{' '}
            {formatMetricValue(activeSeries.metric, activeSeries.max, activeSeries.unit)}
          </span>
          <div className="flex flex-wrap items-center gap-3">
            {activeSeries.normal_low != null && activeSeries.normal_high != null && (
              <span className="text-ok">
                ▬ Normal range: {formatMetricValue(activeSeries.metric, activeSeries.normal_low, activeSeries.unit)}–
                {formatMetricValue(activeSeries.metric, activeSeries.normal_high, activeSeries.unit)}
              </span>
            )}
            {ce && <span className="text-change">● {ce.label} from {shortDate(ce.date)}</span>}
          </div>
        </div>
      </div>

      {/* Compact metric sparkline cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
        {seriesList.map((s, idx) => {
          const col = METRIC_ACCENTS[idx % METRIC_ACCENTS.length];
          const selected = s.metric === activeSeries.metric;
          return (
            <button
              key={s.metric}
              type="button"
              onClick={() => {
                setSelectedKey(s.metric);
                setHoveredIdx(null);
              }}
              className="rounded-2xl p-4 text-left flex flex-col justify-between gap-2 transition-transform hover:-translate-y-0.5"
              style={{
                backgroundColor: 'var(--s1)',
                border: selected ? `1.5px solid ${col}` : '1px solid var(--border)',
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono text-[9.5px] uppercase tracking-wider text-t3 truncate">{s.title}</div>
                  <div className="mt-1 font-serif text-[22px] leading-tight text-t1">
                    {formatMetricValue(s.metric, s.latest.value, s.unit)}
                  </div>
                </div>
                {s.change_event && (
                  <span
                    className="shrink-0 font-mono text-[9px] font-bold px-1.5 py-0.5 rounded-full"
                    style={{ backgroundColor: 'rgba(255,77,109,0.14)', color: 'var(--change)' }}
                  >
                    SHIFT
                  </span>
                )}
              </div>

              <MetricSparkline series={s} accent={col} />

              <div className="flex items-center justify-between font-mono text-[9.5px] text-t3">
                <span>Med {formatMetricValue(s.metric, s.median, s.unit)}</span>
                <span>{s.total_days}d · {shortDate(s.latest.date)}</span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const InsightsView: React.FC<InsightsViewProps> = ({ insights, graph, onOpenRecord, onOpenGraphBranch }) => {
  const { sleep_shift: shift, experiment, hypotheses, screen } = insights;
  const metricSeries = insights.metric_series ?? [];
  const days = insights.days.filter((d) => d.sleep !== null);
  const hasSleepStory = days.length > 0;
  const [filterType, setFilterType] = useState<'all' | 'change' | 'relationship' | 'experiment'>('all');

  // The branch the running experiment belongs to (the headache question in the demo).
  const focusBranchId = experiment?.branch_id ?? last(hypotheses)?.branch_id ?? graph?.branches[0]?.id ?? null;
  const focusHyps = focusBranchId ? hypotheses.filter((h) => h.branch_id === focusBranchId) : [];
  const topHyp = focusHyps[0];
  const shortSleep = findHyp(hypotheses, 'sleep_min', focusBranchId ?? undefined);
  const lowWater = findHyp(hypotheses, 'water_ml', focusBranchId ?? undefined);
  const latestMetricShift = useMemo(() => {
    const withCe = metricSeries.filter((s) => s.change_event !== null);
    if (!withCe.length) return null;
    return withCe.sort((a, b) => (b.change_event?.date ?? '').localeCompare(a.change_event?.date ?? ''))[0];
  }, [metricSeries]);

  const shiftInRange = Boolean(
    shift && days.length > 0 && days[0].date <= shift.date && shift.date <= days[days.length - 1].date
  );
  const shiftIdx = shiftInRange && shift ? days.findIndex((d) => d.date >= shift.date) : -1;
  const sleepCutoff = shortSleep?.threshold ?? 360;
  const waterCutoff = lowWater?.threshold ?? 1500;
  const isCounterexample = (d: (typeof days)[number]) =>
    Boolean(d.headache && d.sleep !== null && d.sleep >= sleepCutoff);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(shiftIdx >= 0 ? shiftIdx : null);
  const activePoint = hoveredIdx !== null && days[hoveredIdx] ? days[hoveredIdx] : last(days);

  // ---- Chart A geometry: sleep line, normal range, change point ----
  const W = 640;
  const H = 220;
  const padL = 44;
  const padR = 20;
  const padT = 22;
  const padB = 30;
  const sleepVals = days.map((d) => d.sleep as number);
  const rawMinSleep = sleepVals.length
    ? Math.min(...sleepVals, shift?.normal_low_min ?? Infinity)
    : 300;
  const rawMaxSleep = sleepVals.length
    ? Math.max(...sleepVals, shift?.normal_high_min ?? -Infinity)
    : 540;
  const minSleep = Math.floor((rawMinSleep - 20) / 60) * 60;
  const maxSleep = Math.max(minSleep + 60, Math.ceil((rawMaxSleep + 20) / 60) * 60);
  const sx = (i: number) => padL + (i / Math.max(1, days.length - 1)) * (W - padL - padR);
  const sy = (val: number) => padT + ((maxSleep - val) / Math.max(1, maxSleep - minSleep)) * (H - padT - padB);
  const sleepShiftBadgeX = shiftIdx >= 0 ? Math.min(W - padR - 66, Math.max(padL + 66, sx(shiftIdx))) : padL + 66;
  const linePath = days
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${sx(i).toFixed(1)} ${sy(p.sleep as number).toFixed(1)}`)
    .join(' ');
  const areaPath = days.length
    ? `${linePath} L ${sx(days.length - 1).toFixed(1)} ${H - padB} L ${sx(0).toFixed(1)} ${H - padB} Z`
    : '';
  const gridLines: number[] = [];
  for (let m = minSleep; m <= maxSleep; m += 60) gridLines.push(m);
  const labelEvery = Math.max(1, Math.round(days.length / 7));

  // ---- Chart B: sleep vs water scatter ----
  const scatterDays = days.filter((d) => d.water !== null);
  const waterVals = scatterDays.map((d) => d.water as number);
  const rawWMin = waterVals.length ? Math.min(...waterVals, waterCutoff) : 0;
  const rawWMax = waterVals.length ? Math.max(...waterVals, waterCutoff) : 3000;
  const wMin = Math.floor(rawWMin / 250) * 250;
  const wMax = Math.max(wMin + 250, Math.ceil(rawWMax / 250) * 250);
  const scatterMinSleep = scatterDays.length ? Math.min(minSleep, sleepCutoff - 60) : minSleep;
  const scatterMaxSleep = scatterDays.length ? Math.max(maxSleep, sleepCutoff + 60) : maxSleep;
  const SX0 = 44;
  const SX1 = 358;
  const SY0 = 20;
  const SY1 = 192;
  const px = (sleep: number) =>
    SX0 + ((sleep - scatterMinSleep) / Math.max(1, scatterMaxSleep - scatterMinSleep)) * (SX1 - SX0);
  const py = (water: number) => SY1 - ((water - wMin) / Math.max(1, wMax - wMin)) * (SY1 - SY0);
  const scatterSleepCutoffX = Math.min(SX1, Math.max(SX0, px(sleepCutoff)));
  const scatterWaterCutoffY = Math.min(SY1, Math.max(SY0, py(waterCutoff)));

  // ---- Card C: weekly late screen time ----
  const screenWeeks = screen.weeks.slice(-10);
  const screenMax = Math.max(1, ...screenWeeks.map((w) => w.avg_min));

  const hasScreenOrExpRow = screenWeeks.length > 0 || hypotheses.length > 0 || experiment !== null;

  const kpis: Array<{ icon: React.ReactNode; label: string; value: string; sub: string; accent: string; rec?: string | null }> = hasSleepStory
    ? [
        {
          icon: <Moon className="w-4 h-4 text-change" />,
          label: 'SLEEP SHIFT',
          value: shift ? `${shift.delta_min} min` : 'None yet',
          sub: shift
            ? `${hm(shift.before_median_min)} normal → ${hm(shift.after_median_min)} from ${shortDate(shift.date)}`
            : 'No sleep change detected so far',
          accent: 'var(--change)',
          rec: shift?.record_ids[0],
        },
        {
          icon: <Flame className="w-4 h-4 text-ok" />,
          label: 'TOP HEADACHE DRIVER',
          value: topHyp?.k != null && topHyp.n != null ? `${topHyp.k} of ${topHyp.n}` : 'Not enough data',
          sub: topHyp ? `${topHyp.label}: ${topHyp.claim.replace(/^\d+ of \d+ /, '')}` : 'Log a few more days',
          accent: 'var(--ok)',
          rec: topHyp?.record_ids[0],
        },
        {
          icon: <Lock className="w-4 h-4 text-branchOpen" />,
          label: 'LOCKED EXPERIMENT',
          value: experiment ? `${experiment.adherence_pct}%` : 'None',
          sub: experiment
            ? `adherence · night ${experiment.days_elapsed} of ${experiment.duration_days}`
            : 'No locked experiment yet',
          accent: 'var(--branch-open)',
          rec: last(experiment?.nights.filter((n) => n.record_id) ?? [])?.record_id,
        },
        {
          icon: <Sparkles className="w-4 h-4 text-subCyan" />,
          label: 'VERIFIED KNOWLEDGE',
          value: `${insights.knowledge_count} Verified`,
          sub: 'Decided in Python against a locked criterion',
          accent: 'var(--sub-cyan)',
        },
      ]
    : [
        {
          icon: <TrendingDown className="w-4 h-4 text-change" />,
          label: latestMetricShift ? `${latestMetricShift.title.toUpperCase()} SHIFT` : 'DETECTED SHIFTS',
          value: latestMetricShift?.change_event
            ? `${latestMetricShift.change_event.delta > 0 ? '+' : ''}${latestMetricShift.change_event.delta}`
            : 'None yet',
          sub: latestMetricShift?.change_event
            ? `${latestMetricShift.change_event.label} from ${shortDate(latestMetricShift.change_event.date)}`
            : 'Import 14+ days for change-point detection',
          accent: 'var(--change)',
          rec: latestMetricShift?.change_event?.record_ids[0],
        },
        {
          icon: <HeartPulse className="w-4 h-4 text-ok" />,
          label: 'TRACKED SIGNALS',
          value: `${metricSeries.length} Metrics`,
          sub: metricSeries.length
            ? metricSeries.slice(0, 3).map((s) => s.title).join(' · ') + (metricSeries.length > 3 ? ` +${metricSeries.length - 3}` : '')
            : 'Import health data or connect Google Health',
          accent: 'var(--ok)',
          rec: metricSeries[0]?.latest.record_id,
        },
        {
          icon: <BarChart3 className="w-4 h-4 text-branchOpen" />,
          label: 'OBSERVATIONS STORED',
          value: insights.coverage.total_observations.toLocaleString(),
          sub: insights.coverage.days ? `Across ${insights.coverage.days} calendar days` : 'No imported observations yet',
          accent: 'var(--branch-open)',
        },
        {
          icon: <Sparkles className="w-4 h-4 text-subCyan" />,
          label: 'VERIFIED KNOWLEDGE',
          value: `${insights.knowledge_count} Verified`,
          sub: 'Decided in Python against a locked criterion',
          accent: 'var(--sub-cyan)',
        },
      ];

  const insightFeed = useMemo(() => {
    const feed: Array<{
      id: string;
      type: 'change' | 'relationship' | 'experiment';
      badge: string;
      color: string;
      title: string;
      detail: string;
      records: string[];
      branchId?: string;
    }> = [];
    const seenChangeIds = new Set<string>();
    if (shift) {
      seenChangeIds.add(shift.change_event_id);
      feed.push({
        id: shift.change_event_id,
        type: 'change',
        badge: 'CHANGE POINT · PELT + MAD',
        color: 'var(--change)',
        title: `Sleep dropped ${Math.abs(shift.delta_min)} min starting ${shortDate(shift.date)}`,
        detail: `Median ${hm(shift.before_median_min)} over the ${shift.baseline_days ?? 30} days before, ${hm(
          shift.after_median_min
        )} over the next ${shift.post_window_days} days.`,
        records: shift.record_ids.slice(0, 4),
        branchId: focusBranchId ?? undefined,
      });
    }
    for (const s of metricSeries) {
      const ce = s.change_event;
      if (!ce || seenChangeIds.has(ce.id)) continue;
      seenChangeIds.add(ce.id);
      feed.push({
        id: ce.id,
        type: 'change',
        badge: `CHANGE POINT · ${s.title.toUpperCase()}`,
        color: 'var(--change)',
        title: `${ce.label} starting ${shortDate(ce.date)}`,
        detail: `Median shifted from ${formatMetricValue(s.metric, ce.before_median, s.unit)} to ${formatMetricValue(
          s.metric,
          ce.after_median,
          s.unit
        )}.`,
        records: ce.record_ids.slice(0, 4),
      });
    }
    for (const h of focusHyps) {
      if (h.k == null || h.n == null) continue;
      feed.push({
        id: `${h.branch_id}-${h.rank}`,
        type: 'relationship',
        badge: h.rank === 1 ? 'PATTERN · PYTHON VERIFIED' : `HYPOTHESIS #${h.rank}`,
        color: h.rank === 1 ? 'var(--ok)' : 'var(--amb)',
        title: h.claim,
        detail: `${h.label}: ${h.confidence}% confidence. ${h.j} of ${h.m} days without the symptom also had ${h.exposure_text}.`,
        records: h.record_ids.slice(0, 4),
        branchId: h.branch_id,
      });
    }
    for (const k of graph?.knowledge ?? []) {
      const branch = graph?.branches.find((b) => b.status === 'concluded' && b.end_date === k.date);
      feed.push({
        id: k.id,
        type: 'experiment',
        badge: 'VERIFIED KNOWLEDGE · SOLVED',
        color: 'var(--branch-open)',
        title: k.statement,
        detail: `Concluded ${shortDate(k.date)} by a locked experiment · ${k.confidence} confidence.`,
        records: [],
        branchId: branch?.id,
      });
    }
    return feed;
  }, [shift, metricSeries, focusHyps, focusBranchId, graph]);

  const visibleFeed = insightFeed.filter((item) => filterType === 'all' || item.type === filterType);

  return (
    <div className="h-full w-full max-w-[1440px] mx-auto overflow-y-auto px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      {/* Top Header Strip */}
      <div className="flex flex-col items-center gap-4 text-center">
        <div className="w-fit max-w-full px-2">
          <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-branchOpen">
            Python Analytics · PELT + MAD · As of {shortDate(insights.as_of)}
          </div>
          <h1 data-onboarding-target="insights" className="mt-1 font-serif text-[28px] text-t1 leading-tight">
            Personal Health Insights &amp; Evidence Charts
          </h1>
        </div>
        {focusBranchId && (
          <button
            type="button"
            onClick={() => onOpenGraphBranch(focusBranchId)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-[12.5px] font-semibold transition-opacity hover:opacity-90"
            style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
          >
            <span>Inspect on Living Root Graph</span>
            <ArrowUpRight className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* 1. KPI CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpis.map((card) => (
          <div
            key={card.label}
            className="rounded-2xl p-4 flex flex-col justify-between transition-transform hover:-translate-y-0.5"
            style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-[9.5px] tracking-wider text-t3">{card.label}</span>
              <span
                className="w-7 h-7 rounded-lg flex items-center justify-center"
                style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
              >
                {card.icon}
              </span>
            </div>
            <div className="mt-3 font-serif text-[30px] leading-none" style={{ color: card.accent }}>
              {card.value}
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="text-[11.5px] text-t2">{card.sub}</span>
              {card.rec && (
                <button
                  type="button"
                  onClick={() => onOpenRecord(card.rec as string, 'raw')}
                  className="font-mono text-[10px] font-semibold text-evi hover:underline shrink-0"
                >
                  {card.rec}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* 2. ADAPTIVE METRIC CHARTS FIRST FOR WATCH-ONLY / NON-SLEEP ACCOUNTS */}
      {!hasSleepStory && metricSeries.length > 0 && (
        <TrackedMetricsSection seriesList={metricSeries} defaultSkipSleep={false} onOpenRecord={onOpenRecord} />
      )}

      {!hasSleepStory && metricSeries.length === 0 && (
        <div
          className="rounded-2xl p-6 text-center space-y-2"
          style={{ backgroundColor: 'var(--s1)', border: '1px dashed var(--border-strong)' }}
        >
          <div className="font-mono text-[10.5px] uppercase tracking-wider text-branchOpen">No health signals imported yet</div>
          <p className="text-[13px] text-t2 max-w-lg mx-auto">
            Import Apple Health, Health Connect, or CSV — or connect Fitbit / Pixel Watch in <strong>Data &amp; help</strong> to plot
            steps, heart rate, HRV, active energy, sleep, and detected shifts here.
          </p>
        </div>
      )}

      {/* 2B. SLEEP CHART + SLEEP/WATER SCATTER (when sleep data exists) */}
      {hasSleepStory && (
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div
          className="xl:col-span-7 rounded-2xl p-5 flex flex-col justify-between"
          style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 font-mono text-[10px] text-branchOpen">
                <TrendingDown className="w-3.5 h-3.5 text-change" />
                <span>PYTHON ANALYTICS · PELT + MAD</span>
              </div>
              <h2 className="mt-1 text-[16px] font-semibold text-t1">
                Sleep, last {days.length} days, vs your normal range
              </h2>
            </div>

            {activePoint && (
              <div
                className="px-3 py-1.5 rounded-xl font-mono text-[10.5px] flex items-center gap-2.5"
                style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border-strong)' }}
              >
                <span className="text-t1 font-bold">{shortDate(activePoint.date)}</span>
                <span className="text-branchOpen">{hm(activePoint.sleep as number)}</span>
                {activePoint.headache && (
                  <span className="text-change font-bold">
                    {isCounterexample(activePoint) ? 'Headache · counterexample' : 'Headache'}
                  </span>
                )}
                {activePoint.sleep_id && (
                  <button
                    type="button"
                    onClick={() => onOpenRecord(activePoint.sleep_id as string, 'raw')}
                    className="text-evi underline"
                  >
                    {activePoint.sleep_id}
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="mt-4 w-full overflow-x-auto">
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[225px]">
              <defs>
                <linearGradient id="sleepAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--trunk)" stopOpacity="0.32" />
                  <stop offset="100%" stopColor="var(--trunk)" stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {gridLines.map((m) => (
                <g key={m}>
                  <line x1={padL} y1={sy(m)} x2={W - padR} y2={sy(m)} stroke="var(--border)" strokeDasharray="3 4" />
                  <text x={padL - 8} y={sy(m) + 3.5} textAnchor="end" fill="var(--t3)" fontSize="9.5" fontFamily={MONO}>
                    {m / 60}h
                  </text>
                </g>
              ))}

              {/* Normal range: 30-day median ± 2 MAD, exactly what the change detector uses */}
              {shift?.normal_low_min != null && shift.normal_high_min != null && shift.normal_median_min != null && (
                <>
                  <rect
                    x={padL}
                    y={sy(shift.normal_high_min)}
                    width={W - padL - padR}
                    height={sy(shift.normal_low_min) - sy(shift.normal_high_min)}
                    fill="var(--ok)"
                    fillOpacity={0.09}
                  />
                  <line
                    x1={padL}
                    y1={sy(shift.normal_median_min)}
                    x2={W - padR}
                    y2={sy(shift.normal_median_min)}
                    stroke="var(--ok)"
                    strokeOpacity={0.45}
                    strokeDasharray="5 4"
                  />
                </>
              )}

              {shift && shiftInRange && shiftIdx >= 0 && (
                <>
                  <line x1={sx(shiftIdx)} y1={padT} x2={sx(shiftIdx)} y2={H - padB} stroke="var(--change)" strokeWidth="1.5" strokeDasharray="4 3" />
                  <rect
                    x={sleepShiftBadgeX - 64}
                    y={padT - 14}
                    width="128"
                    height="18"
                    rx="9"
                    fill="rgba(255, 77, 109, 0.16)"
                    stroke="var(--change)"
                    strokeWidth="0.8"
                  />
                  <text x={sleepShiftBadgeX} y={padT - 2} textAnchor="middle" fill="var(--change)" fontSize="8.5" fontWeight="700" fontFamily={MONO}>
                    SHIFT: {shortDate(shift.date).toUpperCase()} ({shift.delta_min}m)
                  </text>
                </>
              )}

              <path d={areaPath} fill="url(#sleepAreaGrad)" />
              <path d={linePath} fill="none" stroke="var(--branch-open)" strokeWidth="2.5" strokeLinejoin="round" />

              {days.map((p, i) => {
                const isSelected = hoveredIdx === i;
                const fill = isCounterexample(p) ? 'var(--amb)' : p.headache ? 'var(--change)' : 'var(--branch-open)';
                return (
                  <g
                    key={p.date}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredIdx(i)}
                    onClick={() => p.sleep_id && onOpenRecord(p.sleep_id, 'raw')}
                  >
                    <circle cx={sx(i)} cy={sy(p.sleep as number)} r={10} fill="transparent" />
                    <circle
                      cx={sx(i)}
                      cy={sy(p.sleep as number)}
                      r={isSelected ? 6 : p.headache ? 4.8 : 3.2}
                      fill={fill}
                      stroke="var(--bg)"
                      strokeWidth="1.8"
                    />
                    {i % labelEvery === 0 && (
                      <text x={sx(i)} y={H - 8} textAnchor="middle" fill="var(--t3)" fontSize="9" fontFamily={MONO}>
                        {shortDate(p.date)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-t3">
            <span>Hover a point to inspect · click to open the raw record</span>
            <div className="flex flex-wrap items-center gap-3">
              {shift?.normal_low_min != null && shift.normal_high_min != null && (
                <span className="flex items-center gap-1 text-ok">
                  ▬ Normal before {shortDate(shift.date)}: {hm(shift.normal_low_min)}–{hm(shift.normal_high_min)}
                </span>
              )}
              <span className="flex items-center gap-1 text-change">● Headache day</span>
              <span className="flex items-center gap-1 text-amb">
                ● Headache after {shortSleep ? hm(shortSleep.threshold) : '6h'}+ sleep
              </span>
            </div>
          </div>
        </div>

        <div
          className="xl:col-span-5 rounded-2xl p-5 flex flex-col justify-between"
          style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
        >
          <div>
            <div className="flex items-center gap-2 font-mono text-[10px] text-subCyan">
              <Droplets className="w-3.5 h-3.5" />
              <span>MULTI-SIGNAL TRIGGER SEPARATION</span>
            </div>
            <h2 className="mt-1 text-[16px] font-semibold text-t1">Sleep vs. Water, last {scatterDays.length} days</h2>
            <p className="text-[11.5px] text-t3 mt-0.5">
              Shaded: {shortSleep?.exposure_text ?? 'short sleep'} and {lowWater?.exposure_text ?? 'low water'}. Red
              dots are headache days.
            </p>
          </div>

          <svg viewBox="0 0 380 225" className="w-full h-[220px] mt-3">
            {scatterDays.length > 0 && (
              <rect
                x={SX0}
                y={scatterWaterCutoffY}
                width={Math.max(0, scatterSleepCutoffX - SX0)}
                height={Math.max(0, SY1 - scatterWaterCutoffY)}
                rx="6"
                fill="rgba(255, 77, 109, 0.10)"
                stroke="rgba(255, 77, 109, 0.35)"
                strokeDasharray="4 3"
              />
            )}
            <line x1={SX0} y1={SY1} x2={SX1} y2={SY1} stroke="var(--border-strong)" />
            <line x1={SX0} y1={SY0} x2={SX0} y2={SY1} stroke="var(--border-strong)" />
            {scatterDays.length > 0 && sleepCutoff > scatterMinSleep && sleepCutoff < scatterMaxSleep && (
              <>
                <line x1={scatterSleepCutoffX} y1={SY0} x2={scatterSleepCutoffX} y2={SY1} stroke="var(--border)" strokeDasharray="3 4" />
                {scatterSleepCutoffX - SX0 > 54 && SX1 - scatterSleepCutoffX > 54 && (
                  <text x={scatterSleepCutoffX} y="208" textAnchor="middle" fill="var(--t3)" fontSize="9" fontFamily={MONO}>
                    {hm(sleepCutoff)} sleep
                  </text>
                )}
              </>
            )}
            <text x={SX0} y="208" textAnchor="start" fill="var(--t3)" fontSize="9" fontFamily={MONO}>
              {hm(scatterMinSleep)}
            </text>
            <text x={SX1} y="208" textAnchor="end" fill="var(--t3)" fontSize="9" fontFamily={MONO}>
              {hm(scatterMaxSleep)} →
            </text>
            <text x={SX0 - 6} y={SY0 + 4} textAnchor="end" fill="var(--t3)" fontSize="9" fontFamily={MONO}>
              {(wMax / 1000).toFixed(1)}L
            </text>
            {scatterDays.length > 0 && waterCutoff > wMin && waterCutoff < wMax && (
              <text x={SX0 - 6} y={scatterWaterCutoffY + 3} textAnchor="end" fill="var(--t3)" fontSize="9" fontFamily={MONO}>
                {(waterCutoff / 1000).toFixed(1)}L
              </text>
            )}
            {/* Skip the bottom label when the threshold label would sit on top of it. */}
            {(!(scatterDays.length > 0 && waterCutoff > wMin && waterCutoff < wMax) || SY1 - scatterWaterCutoffY > 14) && (
              <text x={SX0 - 6} y={SY1} textAnchor="end" fill="var(--t3)" fontSize="9" fontFamily={MONO}>
                {(wMin / 1000).toFixed(1)}L
              </text>
            )}

            {scatterDays.map((d) => {
              const col = isCounterexample(d) ? 'var(--amb)' : d.headache ? 'var(--change)' : 'var(--branch-open)';
              return (
                <g
                  key={d.date}
                  className="cursor-pointer"
                  onClick={() => d.sleep_id && onOpenRecord(d.sleep_id, 'raw')}
                >
                  <title>
                    {shortDate(d.date)}: {hm(d.sleep as number)} sleep, {(d.water as number).toLocaleString()} ml water
                    {d.headache ? ', headache' : ''}
                  </title>
                  <circle
                    cx={px(d.sleep as number)}
                    cy={py(d.water as number)}
                    r={d.headache ? 7 : 5}
                    fill={col}
                    fillOpacity={d.headache ? 0.85 : 0.55}
                    stroke="var(--bg)"
                    strokeWidth="1.5"
                  />
                </g>
              );
            })}
          </svg>
        </div>
      </div>
      )}

      {/* 3. SCREEN TIME + EVIDENCE STRENGTH + EXPERIMENT NIGHTS */}
      {hasScreenOrExpRow && (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div
          className="rounded-2xl p-5 flex flex-col justify-between"
          style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
        >
          <div>
            <div className="flex items-center gap-2 font-mono text-[10px] text-amb">
              <MonitorSmartphone className="w-3.5 h-3.5" />
              <span>UPSTREAM DRIVER · LATE SCREEN TIME</span>
            </div>
            <h3 className="mt-1 text-[15px] font-semibold text-t1">Screen minutes after 10 PM, per week</h3>
          </div>
          <svg viewBox="0 0 260 180" className="w-full h-[180px] my-2">
            {screenWeeks.map((w, i) => {
              const slot = 236 / screenWeeks.length;
              const bh = (w.avg_min / screenMax) * 130;
              const x = 14 + i * slot + 3;
              // Red from the week that contains the sleep change onwards.
              const hot = shift ? addDays(w.week_start, 6) >= shift.date : false;
              return (
                <g key={w.week_start}>
                  <title>
                    Week of {shortDate(w.week_start)}: {w.avg_min} min a night ({w.days} nights)
                  </title>
                  <rect
                    x={x}
                    y={150 - bh}
                    width={slot - 6}
                    height={bh}
                    rx="3"
                    fill={hot ? 'var(--change)' : 'var(--branch-open)'}
                    fillOpacity={hot ? 0.8 : 0.5}
                  />
                  <text x={x + (slot - 6) / 2} y={145 - bh} textAnchor="middle" fill="var(--t2)" fontSize="8.5" fontFamily={MONO}>
                    {w.avg_min}
                  </text>
                  {(screenWeeks.length - 1 - i) % 2 === 0 && (
                    <text x={x + (slot - 6) / 2} y="166" textAnchor="middle" fill="var(--t3)" fontSize="8" fontFamily={MONO}>
                      {shortDate(w.week_start)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          <p className="font-mono text-[10px] text-t3">
            {screen.before_avg_min != null && screen.after_avg_min != null && shift
              ? `Average ${screen.before_avg_min} min a night before ${shortDate(shift.date)}, ${screen.after_avg_min} min since.`
              : 'Not enough screen-time data yet.'}
          </p>
        </div>

        <div
          className="rounded-2xl p-5 flex flex-col justify-between"
          style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
        >
          <div>
            <div className="font-mono text-[10px] text-hyp">EVIDENCE STRENGTH</div>
            <h3 className="mt-1 text-[15px] font-semibold text-t1">How well each explanation fits</h3>
            <p className="text-[11px] text-t3 mt-0.5">
              Confidence = share of symptom days with the trigger, minus share of other days with it.
            </p>
          </div>

          <div className="space-y-3 my-3">
            {hypotheses.map((h) => {
              const col = h.confidence >= 50 ? 'var(--ok)' : h.confidence >= 30 ? 'var(--amb)' : 'var(--change)';
              return (
                <div key={`${h.branch_id}-${h.rank}`} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11.5px]">
                    <span className="font-medium text-t1 truncate">{h.label}</span>
                    <button
                      type="button"
                      disabled={!h.record_ids[0]}
                      onClick={() => h.record_ids[0] && onOpenRecord(h.record_ids[0], 'raw')}
                      className="font-mono text-[10px] text-t2 hover:text-evi shrink-0"
                    >
                      {h.k != null ? `${h.k}/${h.n} vs ${h.j}/${h.m} · ` : ''}
                      <strong style={{ color: col }}>{h.confidence}%</strong>
                    </button>
                  </div>
                  <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--s2)' }}>
                    <div className="h-full rounded-full" style={{ width: `${h.confidence}%`, backgroundColor: col }} />
                  </div>
                </div>
              );
            })}
          </div>

          <p className="font-mono text-[9.5px] text-t3">
            {[...new Set(hypotheses.map((h) => h.branch_title))].join(' · ')}
          </p>
        </div>

        <div
          className="rounded-2xl p-5 flex flex-col justify-between"
          style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
        >
          {experiment ? (
            <>
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[10px] text-branchOpen">
                    LOCKED EXPERIMENT · {experiment.id.toUpperCase()}
                  </span>
                  <Lock className="w-3.5 h-3.5 text-branchOpen" />
                </div>
                <h3 className="mt-1 font-serif italic text-[17px] text-t1">
                  {experiment.description} ({experiment.duration_days} nights)
                </h3>
                <p className="mt-0.5 font-mono text-[10px] text-t3">Criterion: {experiment.success_criterion}</p>
              </div>

              <div className="grid grid-cols-5 gap-2 my-4">
                {experiment.nights.map((n, i) => (
                  <button
                    key={n.date}
                    type="button"
                    disabled={!n.record_id}
                    onClick={() => n.record_id && onOpenRecord(n.record_id, 'raw')}
                    title={`${shortDate(n.date)}${n.value != null ? `: ${hm(n.value)}` : ': not yet'}`}
                    className="rounded-lg p-2 text-center"
                    style={{
                      backgroundColor:
                        n.met === true ? 'rgba(16, 185, 129, 0.16)' : n.met === false ? 'rgba(255, 77, 109, 0.14)' : 'var(--s2)',
                      border:
                        n.met === true
                          ? '1px solid rgba(16, 185, 129, 0.45)'
                          : n.met === false
                          ? '1px solid rgba(255, 77, 109, 0.35)'
                          : '1px dashed var(--border)',
                    }}
                  >
                    <div className="font-mono text-[9.5px] text-t3">N{i + 1}</div>
                    <div
                      className="mt-0.5 font-mono text-[11px] font-bold"
                      style={{ color: n.met === true ? 'var(--ok)' : n.met === false ? 'var(--change)' : 'var(--t3)' }}
                    >
                      {n.value == null ? '—' : `${(n.value / 60).toFixed(1)}h`}
                    </div>
                  </button>
                ))}
              </div>

              <div
                className="rounded-xl px-3 py-2 flex items-center justify-between font-mono text-[10.5px]"
                style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
              >
                <span className="text-t2">
                  {experiment.nights_met} of {experiment.nights_logged} nights met target
                </span>
                <span className="text-ok font-bold capitalize">
                  {experiment.status === 'active' ? `Running · ${experiment.adherence_pct}% adherence` : experiment.status.replace('_', ' ')}
                </span>
              </div>
            </>
          ) : (
            <p className="text-[12px] text-t3">No locked experiment yet. Lock one from an investigation.</p>
          )}
        </div>
      </div>
      )}

      {/* 3B. ALL TRACKED HEALTH METRICS (when sleep story is shown above) */}
      {hasSleepStory && metricSeries.length > 0 && (
        <TrackedMetricsSection seriesList={metricSeries} defaultSkipSleep={true} onOpenRecord={onOpenRecord} />
      )}

      {/* 4. FINDINGS FEED */}
      <div className="space-y-3.5 pb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-branchOpen" />
            <h2 className="text-[15px] font-semibold text-t1">Verified Evidence Findings</h2>
          </div>
          <div className="flex items-center gap-1.5">
            {(['all', 'change', 'relationship', 'experiment'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilterType(t)}
                className="px-3 py-1 rounded-full font-mono text-[10.5px] capitalize transition-colors"
                style={{
                  backgroundColor: filterType === t ? 'var(--s2)' : 'var(--s1)',
                  color: filterType === t ? 'var(--branch-open)' : 'var(--t3)',
                  border: filterType === t ? '1px solid var(--border-strong)' : '1px solid var(--border)',
                }}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleFeed.map((item) => (
            <div
              key={item.id}
              className="rounded-2xl p-4 flex flex-col justify-between gap-3"
              style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 font-mono text-[9.5px] font-bold" style={{ color: item.color }}>
                    {item.type === 'change' ? <AlertTriangle className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
                    {item.badge}
                  </span>
                  {item.branchId && (
                    <button
                      type="button"
                      onClick={() => onOpenGraphBranch(item.branchId as string)}
                      className="font-mono text-[10px] text-branchOpen hover:underline"
                    >
                      View on Graph →
                    </button>
                  )}
                </div>
                <h3 className="mt-2 text-[14.5px] font-semibold text-t1">{item.title}</h3>
                <p className="mt-1 text-[12px] text-t2 leading-relaxed">{item.detail}</p>
              </div>

              {item.records.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
                  <span className="font-mono text-[9.5px] text-t3 mr-1">Provenance:</span>
                  {item.records.map((rid) => (
                    <button
                      key={rid}
                      type="button"
                      onClick={() => onOpenRecord(rid, 'raw')}
                      className="px-2 py-0.5 rounded font-mono text-[10px] font-semibold transition-transform hover:scale-105"
                      style={{
                        backgroundColor: 'var(--bg)',
                        color: 'var(--evi)',
                        border: '1px solid rgba(56, 189, 248, 0.4)',
                      }}
                    >
                      {rid}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
          {visibleFeed.length === 0 && (
            <p className="text-[12px] text-t3">Nothing in this category yet.</p>
          )}
        </div>
      </div>
    </div>
  );
};
