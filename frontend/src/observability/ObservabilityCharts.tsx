import React, { useId, useMemo, useState } from 'react';
import type { TimelineBucket } from './types';

function niceMax(rawMax: number, minFloor: number): number {
  if (rawMax <= minFloor) return minFloor;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const normalized = rawMax / magnitude;
  let step = 1;
  if (normalized <= 1.2) step = 1.2;
  else if (normalized <= 1.5) step = 1.5;
  else if (normalized <= 2) step = 2;
  else if (normalized <= 2.5) step = 2.5;
  else if (normalized <= 3) step = 3;
  else if (normalized <= 4) step = 4;
  else if (normalized <= 5) step = 5;
  else if (normalized <= 6) step = 6;
  else if (normalized <= 8) step = 8;
  else step = 10;
  return Math.ceil(step * magnitude);
}

function formatMsShort(ms: number): string {
  if (ms === 0) return '0 ms';
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 10) return `${ms.toFixed(1)} ms`;
  return `${Math.round(ms)} ms`;
}

/**
 * Compact sparkline for the Request Traffic KPI hero card.
 */
export const MiniSparkline: React.FC<{ timeline: TimelineBucket[] }> = ({ timeline }) => {
  const gradId = useId();
  const points = useMemo(() => {
    const series = timeline.length > 0 ? timeline : Array.from({ length: 12 }, () => ({ total: 0 }));
    const maxVal = Math.max(1, ...series.map((b) => b.total));
    const width = 120;
    const height = 28;
    const padY = 3;
    const usableH = height - padY * 2;
    const step = series.length > 1 ? width / (series.length - 1) : width;

    const coords = series.map((b, i) => ({
      x: Number((i * step).toFixed(2)),
      y: Number((height - padY - (b.total / maxVal) * usableH).toFixed(2)),
    }));
    const linePath = coords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
    const areaPath = `${linePath} L${width},${height} L0,${height} Z`;
    const hasTraffic = series.some((b) => b.total > 0);
    return { linePath, areaPath, hasTraffic, last: coords[coords.length - 1] };
  }, [timeline]);

  return (
    <svg
      viewBox="0 0 120 28"
      className="w-24 h-7 shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--ok)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--ok)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={points.areaPath} fill={`url(#${gradId})`} />
      <path
        d={points.linePath}
        fill="none"
        stroke={points.hasTraffic ? 'var(--ok)' : 'var(--t3)'}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={points.hasTraffic ? 1 : 0.45}
      />
      {points.hasTraffic && points.last && (
        <circle cx={points.last.x} cy={points.last.y} r="2.2" fill="var(--ok)" />
      )}
    </svg>
  );
};

/**
 * Row 2 Left: 30 stacked bars (last 5m in 10s buckets) showing OK (2xx/3xx) vs Errors (4xx/5xx).
 */
export const TrafficErrorBarChart: React.FC<{ timeline: TimelineBucket[] }> = ({ timeline }) => {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const buckets = useMemo<TimelineBucket[]>(() => {
    if (timeline.length > 0) return timeline;
    return Array.from({ length: 30 }, (_, idx) => ({
      ts: idx,
      label: idx === 0 ? '-5m' : idx === 15 ? '-2.5m' : idx === 29 ? 'now' : '',
      total: 0,
      ok: 0,
      errors: 0,
      avg_ms: 0,
      p95_ms: 0,
    }));
  }, [timeline]);

  const hasData = useMemo(() => buckets.some((b) => b.total > 0), [buckets]);

  const W = 560;
  const H = 204;
  const padL = 36;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const rawMax = useMemo(() => Math.max(0, ...buckets.map((b) => b.total)), [buckets]);
  const yMax = niceMax(rawMax, 4);
  const yTicks = [0, Math.round(yMax / 2), yMax];

  const colW = plotW / Math.max(1, buckets.length);
  const barW = Math.max(4, Math.min(13, colW * 0.68));

  const startLabel = buckets[0]?.label || '-5m';
  const midLabel = buckets[Math.floor(buckets.length / 2)]?.label || '-2.5m';
  const endLabel = buckets[buckets.length - 1]?.label || 'now';

  const hovered = hoverIndex !== null ? buckets[hoverIndex] ?? null : null;
  const hoverPct = hoverIndex !== null ? ((hoverIndex + 0.5) / buckets.length) * 100 : 0;

  return (
    <div className="relative w-full select-none">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-[204px] block overflow-visible"
        role="img"
        aria-label="Request traffic and errors over the last 5 minutes"
        onMouseLeave={() => setHoverIndex(null)}
      >
        {/* Horizontal subtle gridlines & Y-axis labels */}
        {yTicks.map((tick) => {
          const y = padT + plotH - (tick / yMax) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padL}
                x2={W - padR}
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeDasharray={tick === 0 ? undefined : '3 3'}
                strokeWidth={1}
              />
              <text
                x={padL - 7}
                y={y + 3.5}
                textAnchor="end"
                fill="var(--t3)"
                fontSize="10"
                fontFamily="JetBrains Mono, ui-monospace, monospace"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Stacked bars */}
        {buckets.map((b, idx) => {
          const cx = padL + idx * colW + colW / 2;
          const x = cx - barW / 2;
          const okH = b.ok > 0 ? Math.max(2, (b.ok / yMax) * plotH) : 0;
          const errH = b.errors > 0 ? Math.max(2, (b.errors / yMax) * plotH) : 0;
          const okY = padT + plotH - okH;
          const errY = okY - errH;
          const isHovered = hoverIndex === idx;

          return (
            <g
              key={`${b.ts}-${idx}`}
              onMouseEnter={() => setHoverIndex(idx)}
              style={{ cursor: 'crosshair' }}
            >
              {/* Hover highlight band */}
              <rect
                x={padL + idx * colW}
                y={padT}
                width={colW}
                height={plotH}
                fill={isHovered ? 'var(--s2)' : 'transparent'}
                opacity={isHovered ? 0.7 : 0}
                rx={2}
              />

              {/* Subtle zero baseline stub */}
              {b.total === 0 && (
                <rect
                  x={x}
                  y={padT + plotH - 1.5}
                  width={barW}
                  height={1.5}
                  rx={0.75}
                  fill="var(--border)"
                  opacity={0.75}
                />
              )}

              {/* OK requests (2xx/3xx) */}
              {okH > 0 && (
                <rect
                  x={x}
                  y={okY}
                  width={barW}
                  height={okH}
                  rx={errH > 0 ? 1 : 2}
                  fill="var(--ok)"
                  opacity={hoverIndex === null || isHovered ? 0.88 : 0.45}
                />
              )}

              {/* Error requests (4xx/5xx) stacked above OK */}
              {errH > 0 && (
                <rect
                  x={x}
                  y={errY}
                  width={barW}
                  height={errH}
                  rx={2}
                  fill="var(--change)"
                  opacity={hoverIndex === null || isHovered ? 0.96 : 0.55}
                />
              )}
            </g>
          );
        })}

        {/* X-axis timestamps: start / mid / now */}
        <text
          x={padL}
          y={H - 6}
          textAnchor="start"
          fill="var(--t3)"
          fontSize="10"
          fontFamily="JetBrains Mono, ui-monospace, monospace"
        >
          {startLabel}
        </text>
        <text
          x={padL + plotW / 2}
          y={H - 6}
          textAnchor="middle"
          fill="var(--t3)"
          fontSize="10"
          fontFamily="JetBrains Mono, ui-monospace, monospace"
        >
          {midLabel}
        </text>
        <text
          x={W - padR}
          y={H - 6}
          textAnchor="end"
          fill="var(--t3)"
          fontSize="10"
          fontFamily="JetBrains Mono, ui-monospace, monospace"
        >
          {endLabel}
        </text>
      </svg>

      {/* Clean zero-state overlay */}
      {!hasData && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-4">
          <span
            className="px-3 py-1 rounded-full font-mono text-[11px] text-t3"
            style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
          >
            Waiting for live application activity...
          </span>
        </div>
      )}

      {/* Interactive hover tooltip */}
      {hovered && (
        <div
          className="pointer-events-none absolute top-2 z-20 rounded-lg px-2.5 py-2 text-[11px] font-mono shadow-lg"
          style={{
            left: hoverPct > 65 ? undefined : `calc(${Math.max(10, hoverPct)}% + 8px)`,
            right: hoverPct > 65 ? `calc(${Math.max(8, 100 - hoverPct)}% + 8px)` : undefined,
            backgroundColor: 'var(--s1)',
            border: '1px solid var(--border-strong)',
            color: 'var(--t1)',
            minWidth: 144,
          }}
        >
          <div className="text-[10px] text-t3 mb-1">{hovered.label || '10s bucket'}</div>
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-t2">
              <span className="w-2 h-2 rounded-sm inline-block" style={{ backgroundColor: 'var(--ok)' }} />
              OK
            </span>
            <span className="font-semibold text-t1">{hovered.ok}</span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-t2">
              <span className="w-2 h-2 rounded-sm inline-block" style={{ backgroundColor: 'var(--change)' }} />
              Errors
            </span>
            <span className="font-semibold" style={{ color: hovered.errors > 0 ? 'var(--change)' : 'var(--t1)' }}>
              {hovered.errors}
            </span>
          </div>
          <div
            className="mt-1 pt-1 flex items-center justify-between gap-3 border-t"
            style={{ borderColor: 'var(--border)' }}
          >
            <span className="text-t3">Avg ms</span>
            <span className="text-t1">{formatMsShort(hovered.avg_ms)}</span>
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * Row 2 Right: Dual-series SVG line + gradient area chart showing Avg (ms) vs P95 (ms).
 */
export const LatencyPercentileChart: React.FC<{ timeline: TimelineBucket[] }> = ({ timeline }) => {
  const areaGradId = useId();
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const buckets = useMemo<TimelineBucket[]>(() => {
    if (timeline.length > 0) return timeline;
    return Array.from({ length: 30 }, (_, idx) => ({
      ts: idx,
      label: idx === 0 ? '-5m' : idx === 15 ? '-2.5m' : idx === 29 ? 'now' : '',
      total: 0,
      ok: 0,
      errors: 0,
      avg_ms: 0,
      p95_ms: 0,
    }));
  }, [timeline]);

  const hasData = useMemo(
    () => buckets.some((b) => b.total > 0 || b.avg_ms > 0 || b.p95_ms > 0),
    [buckets]
  );

  const W = 560;
  const H = 204;
  const padL = 46;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const rawMax = useMemo(
    () => Math.max(0, ...buckets.map((b) => Math.max(b.avg_ms, b.p95_ms))),
    [buckets]
  );
  const yMax = niceMax(rawMax, 50);
  const yTicks = [0, Math.round(yMax / 2), yMax];

  const stepX = buckets.length > 1 ? plotW / (buckets.length - 1) : plotW;

  const { avgCoords, p95Coords, avgPath, avgAreaPath, p95Path } = useMemo(() => {
    const aCoords = buckets.map((b, i) => ({
      x: padL + i * stepX,
      y: padT + plotH - (b.avg_ms / yMax) * plotH,
    }));
    const pCoords = buckets.map((b, i) => ({
      x: padL + i * stepX,
      y: padT + plotH - (b.p95_ms / yMax) * plotH,
    }));
    const toPath = (pts: Array<{ x: number; y: number }>) =>
      pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
    const aPath = toPath(aCoords);
    const pPath = toPath(pCoords);
    const baseY = (padT + plotH).toFixed(2);
    const area =
      aCoords.length > 0
        ? `${aPath} L${aCoords[aCoords.length - 1].x.toFixed(2)},${baseY} L${aCoords[0].x.toFixed(2)},${baseY} Z`
        : '';
    return {
      avgCoords: aCoords,
      p95Coords: pCoords,
      avgPath: aPath,
      avgAreaPath: area,
      p95Path: pPath,
    };
  }, [buckets, plotH, stepX, yMax]);

  const startLabel = buckets[0]?.label || '-5m';
  const midLabel = buckets[Math.floor(buckets.length / 2)]?.label || '-2.5m';
  const endLabel = buckets[buckets.length - 1]?.label || 'now';

  const hovered = hoverIndex !== null ? buckets[hoverIndex] ?? null : null;
  const hoverX = hoverIndex !== null ? avgCoords[hoverIndex]?.x ?? null : null;
  const hoverPct = hoverIndex !== null ? (hoverIndex / Math.max(1, buckets.length - 1)) * 100 : 0;

  return (
    <div className="relative w-full select-none">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-[204px] block overflow-visible"
        role="img"
        aria-label="Average and P95 response latency over the last 5 minutes"
        onMouseLeave={() => setHoverIndex(null)}
      >
        <defs>
          <linearGradient id={areaGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--sub-cyan)" stopOpacity="0.26" />
            <stop offset="100%" stopColor="var(--sub-cyan)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines & Y-axis labels */}
        {yTicks.map((tick) => {
          const y = padT + plotH - (tick / yMax) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padL}
                x2={W - padR}
                y1={y}
                y2={y}
                stroke="var(--border)"
                strokeDasharray={tick === 0 ? undefined : '3 3'}
                strokeWidth={1}
              />
              <text
                x={padL - 7}
                y={y + 3.5}
                textAnchor="end"
                fill="var(--t3)"
                fontSize="10"
                fontFamily="JetBrains Mono, ui-monospace, monospace"
              >
                {tick}ms
              </text>
            </g>
          );
        })}

        {/* Area fill under Avg Latency */}
        {hasData && <path d={avgAreaPath} fill={`url(#${areaGradId})`} />}

        {/* P95 Latency dashed series */}
        {hasData && (
          <path
            d={p95Path}
            fill="none"
            stroke="var(--amb)"
            strokeWidth={1.8}
            strokeDasharray="5 3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Avg Latency solid series */}
        {hasData && (
          <path
            d={avgPath}
            fill="none"
            stroke="var(--sub-cyan)"
            strokeWidth={2.1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Vertical crosshair + active dots on hover */}
        {hoverIndex !== null && hoverX !== null && (
          <g className="pointer-events-none">
            <line
              x1={hoverX}
              x2={hoverX}
              y1={padT}
              y2={padT + plotH}
              stroke="var(--border-strong)"
              strokeDasharray="3 2"
              strokeWidth={1}
            />
            {hasData && p95Coords[hoverIndex] && (
              <circle
                cx={p95Coords[hoverIndex].x}
                cy={p95Coords[hoverIndex].y}
                r={3.5}
                fill="var(--amb)"
                stroke="var(--s1)"
                strokeWidth={1.5}
              />
            )}
            {hasData && avgCoords[hoverIndex] && (
              <circle
                cx={avgCoords[hoverIndex].x}
                cy={avgCoords[hoverIndex].y}
                r={3.8}
                fill="var(--sub-cyan)"
                stroke="var(--s1)"
                strokeWidth={1.5}
              />
            )}
          </g>
        )}

        {/* Invisible hover columns for crisp pointer tracking */}
        {buckets.map((b, idx) => {
          const hitW = plotW / Math.max(1, buckets.length);
          const x = padL + idx * stepX - hitW / 2;
          return (
            <rect
              key={`${b.ts}-${idx}`}
              x={Math.max(padL, x)}
              y={padT}
              width={hitW}
              height={plotH}
              fill="transparent"
              style={{ cursor: 'crosshair' }}
              onMouseEnter={() => setHoverIndex(idx)}
            />
          );
        })}

        {/* X-axis timestamps */}
        <text
          x={padL}
          y={H - 6}
          textAnchor="start"
          fill="var(--t3)"
          fontSize="10"
          fontFamily="JetBrains Mono, ui-monospace, monospace"
        >
          {startLabel}
        </text>
        <text
          x={padL + plotW / 2}
          y={H - 6}
          textAnchor="middle"
          fill="var(--t3)"
          fontSize="10"
          fontFamily="JetBrains Mono, ui-monospace, monospace"
        >
          {midLabel}
        </text>
        <text
          x={W - padR}
          y={H - 6}
          textAnchor="end"
          fill="var(--t3)"
          fontSize="10"
          fontFamily="JetBrains Mono, ui-monospace, monospace"
        >
          {endLabel}
        </text>
      </svg>

      {/* Clean zero-state overlay */}
      {!hasData && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-4">
          <span
            className="px-3 py-1 rounded-full font-mono text-[11px] text-t3"
            style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
          >
            Waiting for live application activity...
          </span>
        </div>
      )}

      {/* Interactive hover tooltip */}
      {hovered && (
        <div
          className="pointer-events-none absolute top-2 z-20 rounded-lg px-2.5 py-2 text-[11px] font-mono shadow-lg"
          style={{
            left: hoverPct > 65 ? undefined : `calc(${Math.max(12, hoverPct)}% + 8px)`,
            right: hoverPct > 65 ? `calc(${Math.max(8, 100 - hoverPct)}% + 8px)` : undefined,
            backgroundColor: 'var(--s1)',
            border: '1px solid var(--border-strong)',
            color: 'var(--t1)',
            minWidth: 152,
          }}
        >
          <div className="text-[10px] text-t3 mb-1">{hovered.label || '10s bucket'}</div>
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-t2">
              <span className="w-2.5 h-0.5 inline-block rounded-full" style={{ backgroundColor: 'var(--sub-cyan)' }} />
              Avg
            </span>
            <span className="font-semibold text-t1">{formatMsShort(hovered.avg_ms)}</span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-t2">
              <span
                className="w-2.5 h-0 inline-block border-t-2 border-dashed"
                style={{ borderColor: 'var(--amb)' }}
              />
              P95
            </span>
            <span className="font-semibold text-t1">{formatMsShort(hovered.p95_ms)}</span>
          </div>
          <div
            className="mt-1 pt-1 flex items-center justify-between gap-3 border-t"
            style={{ borderColor: 'var(--border)' }}
          >
            <span className="text-t3">Requests</span>
            <span className="text-t1">{hovered.total}</span>
          </div>
        </div>
      )}
    </div>
  );
};
