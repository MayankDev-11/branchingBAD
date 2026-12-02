import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownUp,
  CheckCircle2,
  Clock,
  Database,
  ExternalLink,
  Gauge,
  MonitorSmartphone,
  Pause,
  Play,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  Terminal,
  Users,
} from 'lucide-react';
import {
  LatencyPercentileChart,
  MiniSparkline,
  TrafficErrorBarChart,
} from './ObservabilityCharts';
import { useObservabilityStream } from './useObservabilityStream';
import type {
  ActiveSession,
  EndpointBreakdown,
  RequestEvent,
  StreamStatus,
} from './types';

type EndpointSortKey = 'count' | 'p95_ms' | 'errors';
type TailFilter = 'all' | 'errors' | 'slow';

function formatUptime(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 ms';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  if (ms < 10) return `${ms.toFixed(1)} ms`;
  return `${Math.round(ms)} ms`;
}

function formatAgo(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return rem > 0 ? `${m}m ${rem}s ago` : `${m}m ago`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m ago`;
}

function formatLocalTime(iso: string): string {
  if (!iso) return '--:--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 19) || '--:--:--';
  return d.toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function methodColor(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
      return 'var(--sub-cyan)';
    case 'POST':
      return 'var(--ok)';
    case 'PUT':
    case 'PATCH':
      return 'var(--amb)';
    case 'DELETE':
      return 'var(--change)';
    default:
      return 'var(--hyp)';
  }
}

function statusColor(code: number): string {
  if (code >= 500) return 'var(--change)';
  if (code >= 400) return 'var(--amb)';
  if (code >= 300) return 'var(--sub-cyan)';
  return 'var(--ok)';
}

function latencyColor(ms: number): string {
  if (ms >= 500) return 'var(--change)';
  if (ms >= 200) return 'var(--amb)';
  return 'var(--ok)';
}

function clientTypeBadge(clientType: ActiveSession['client_type']): { label: string; color: string } {
  switch (clientType) {
    case 'authenticated':
      return { label: 'AUTH', color: 'var(--ok)' };
    case 'automation':
      return { label: 'BOT / CLI', color: 'var(--hyp)' };
    default:
      return { label: 'ANON', color: 'var(--t3)' };
  }
}

const STREAM_BADGE_MAP: Record<StreamStatus, { label: string; color: string; pulse: boolean }> = {
  live: { label: 'LIVE (SSE)', color: 'var(--ok)', pulse: true },
  connecting: { label: 'CONNECTING', color: 'var(--amb)', pulse: true },
  polling: { label: 'POLLING FALLBACK', color: 'var(--amb)', pulse: false },
  paused: { label: 'PAUSED', color: 'var(--t3)', pulse: false },
  denied: { label: 'NO ACCESS', color: 'var(--change)', pulse: false },
};

export interface ObservabilityViewProps {
  standalone?: boolean;
}

export const ObservabilityView: React.FC<ObservabilityViewProps> = ({ standalone = false }) => {
  const { data, status, paused, setPaused, resetWindow, flashIds, lastUpdatedAt } =
    useObservabilityStream();

  const [endpointSort, setEndpointSort] = useState<EndpointSortKey>('count');
  const [tailFilter, setTailFilter] = useState<TailFilter>('all');
  const [tailSearch, setTailSearch] = useState('');
  const [resetting, setResetting] = useState(false);

  const handleReset = async () => {
    if (resetting) return;
    setResetting(true);
    try {
      await resetWindow();
    } finally {
      setResetting(false);
    }
  };

  // Safe real-data defaults (all zeroes when waiting for first backend response)
  const windowMinutes = data?.window_minutes ?? 15;
  const uptimeSeconds = data?.uptime_seconds ?? 0;
  const dbHealth = data?.db_health ?? null;
  const rpmCurrent = data?.rpm_current ?? 0;
  const requestsWindow = data?.requests_window ?? 0;
  const requestsTotal = data?.requests_total ?? 0;
  const timeline = data?.timeline ?? [];

  const errorsWindow = data?.errors_window ?? 0;
  const errors4xx = data?.errors_4xx ?? 0;
  const errors5xx = data?.errors_5xx ?? 0;
  const errorsLastMin = data?.errors_last_min ?? 0;
  const errorRatePct = data?.error_rate_pct ?? 0;
  const recentErrors = data?.recent_errors ?? [];

  const avgLatencyMs = data?.avg_latency_ms ?? 0;
  const p50LatencyMs = data?.p50_latency_ms ?? 0;
  const p95LatencyMs = data?.p95_latency_ms ?? 0;
  const p99LatencyMs = data?.p99_latency_ms ?? 0;
  const maxLatencyMs = data?.max_latency_ms ?? 0;

  const activeWindowMin = Math.max(1, Math.round((data?.active_window_sec ?? 300) / 60));
  const activeUsers = data?.active_users ?? 0;
  const activeDevices = data?.active_devices ?? 0;
  const activeSessions = data?.active_sessions ?? [];

  const sortedEndpoints = useMemo<EndpointBreakdown[]>(() => {
    const list = [...(data?.endpoints ?? [])];
    list.sort((a, b) => {
      if (endpointSort === 'p95_ms') return b.p95_ms - a.p95_ms || b.count - a.count;
      if (endpointSort === 'errors') return b.errors - a.errors || b.error_rate_pct - a.error_rate_pct;
      return b.count - a.count || b.p95_ms - a.p95_ms;
    });
    return list;
  }, [data?.endpoints, endpointSort]);

  const recentEvents = data?.recent_events ?? [];

  const tailCounts = useMemo(() => {
    let errors = 0;
    let slow = 0;
    for (const ev of recentEvents) {
      if (ev.is_error || ev.status_code >= 400) errors += 1;
      if (ev.duration_ms > 200) slow += 1;
    }
    return { all: recentEvents.length, errors, slow };
  }, [recentEvents]);

  const filteredEvents = useMemo<RequestEvent[]>(() => {
    const q = tailSearch.trim().toLowerCase();
    return recentEvents.filter((ev) => {
      if (tailFilter === 'errors' && !(ev.is_error || ev.status_code >= 400)) return false;
      if (tailFilter === 'slow' && ev.duration_ms <= 200) return false;
      if (!q) return true;
      return (
        ev.path.toLowerCase().includes(q) ||
        ev.route.toLowerCase().includes(q) ||
        ev.method.toLowerCase().includes(q) ||
        ev.device_label.toLowerCase().includes(q) ||
        String(ev.status_code).includes(q)
      );
    });
  }, [recentEvents, tailFilter, tailSearch]);

  const tailMaxLatency = useMemo(() => {
    let m = 250;
    for (const ev of filteredEvents) {
      if (ev.duration_ms > m) m = ev.duration_ms;
    }
    return m;
  }, [filteredEvents]);

  const streamMeta = STREAM_BADGE_MAP[status];

  if (status === 'denied') {
    return (
      <div className="flex-1 flex items-center justify-center p-8 text-center" style={{ color: 'var(--t2)' }}>
        <div className="max-w-md">
          <h2 className="text-[17px] text-t1 mb-2">Observability is restricted</h2>
          <p className="text-[13px]">
            Only team admins can see live telemetry. Sign in with an admin account, or ask the
            team to add your email to the admin list.
          </p>
        </div>
      </div>
    );
  }
  const errorAccent =
    errors5xx > 0 || errorRatePct >= 5
      ? 'var(--change)'
      : errorsWindow > 0
      ? 'var(--amb)'
      : 'var(--ok)';

  return (
    <div
      className="h-full w-full overflow-y-auto"
      style={{ backgroundColor: 'var(--bg)', color: 'var(--t1)' }}
    >
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-4 sm:py-5 space-y-5">
        {/* 1. Live Telemetry Header Bar */}
        <section
          className="rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          style={{
            backgroundColor: 'var(--s1)',
            border: '1px solid var(--border)',
          }}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Live SSE / Status Pill */}
            <span
              className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full font-mono text-[11px] font-semibold tracking-wide"
              style={{
                backgroundColor: `color-mix(in srgb, ${streamMeta.color} 14%, transparent)`,
                border: `1px solid color-mix(in srgb, ${streamMeta.color} 42%, transparent)`,
                color: streamMeta.color,
              }}
            >
              <span className="relative flex h-2 w-2">
                {streamMeta.pulse && (
                  <span
                    className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-70"
                    style={{ backgroundColor: streamMeta.color }}
                  />
                )}
                <span
                  className="relative inline-flex rounded-full h-2 w-2"
                  style={{ backgroundColor: streamMeta.color }}
                />
              </span>
              {streamMeta.label}
            </span>

            {/* Uptime Badge */}
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-mono text-[11px] text-t2"
              style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
              title="Backend process uptime"
            >
              <Clock className="w-3.5 h-3.5 text-t3" />
              <span>Uptime {formatUptime(uptimeSeconds)}</span>
            </span>

            {/* PostgreSQL Health Pill */}
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-mono text-[11px] font-medium"
              style={
                dbHealth === null
                  ? {
                      backgroundColor: 'var(--s2)',
                      border: '1px solid var(--border)',
                      color: 'var(--t3)',
                    }
                  : dbHealth.status === 'ok'
                  ? {
                      backgroundColor: 'color-mix(in srgb, var(--ok) 12%, transparent)',
                      border: '1px solid color-mix(in srgb, var(--ok) 36%, transparent)',
                      color: 'var(--ok)',
                    }
                  : {
                      backgroundColor: 'color-mix(in srgb, var(--change) 14%, transparent)',
                      border: '1px solid color-mix(in srgb, var(--change) 42%, transparent)',
                      color: 'var(--change)',
                    }
              }
            >
              <Database className="w-3.5 h-3.5" />
              {dbHealth === null
                ? 'PostgreSQL Checking...'
                : dbHealth.status === 'ok'
                ? `PostgreSQL OK · ${dbHealth.latency_ms.toFixed(1)} ms`
                : 'PostgreSQL Error'}
            </span>

            {lastUpdatedAt && (
              <span className="hidden xl:inline font-mono text-[10.5px] text-t3">
                Sync {formatLocalTime(lastUpdatedAt)}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Prometheus /metrics link */}
            <a
              href="/metrics"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-mono text-[11px] font-medium text-t2 hover:text-t1 transition-colors"
              style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
              title="Open raw Prometheus metrics exposition endpoint"
            >
              <Server className="w-3.5 h-3.5 text-subCyan" />
              <span>Prometheus /metrics</span>
              <ExternalLink className="w-3 h-3 opacity-70" />
            </a>

            {/* Pop Out standalone route link (hidden when already standalone) */}
            {!standalone && (
              <a
                href="/observability"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-mono text-[11px] font-medium text-t2 hover:text-t1 transition-colors"
                style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
                title="Open observability dashboard in a dedicated side-by-side window"
              >
                <span>Pop Out</span>
                <ExternalLink className="w-3 h-3 opacity-80" />
              </a>
            )}

            {/* Pause / Resume */}
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-mono text-[11px] font-medium transition-colors"
              style={
                paused
                  ? {
                      backgroundColor: 'color-mix(in srgb, var(--ok) 14%, transparent)',
                      border: '1px solid color-mix(in srgb, var(--ok) 40%, transparent)',
                      color: 'var(--ok)',
                    }
                  : {
                      backgroundColor: 'var(--s2)',
                      border: '1px solid var(--border)',
                      color: 'var(--t2)',
                    }
              }
            >
              {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{paused ? 'Resume' : 'Pause'}</span>
            </button>

            {/* Reset Window */}
            <button
              type="button"
              onClick={() => {
                void handleReset();
              }}
              disabled={resetting}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-mono text-[11px] font-medium text-t2 hover:text-t1 transition-colors disabled:opacity-50"
              style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
              title="Clear rolling window metrics for a clean live demo run"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${resetting ? 'animate-spin' : ''}`} />
              <span>Reset Window</span>
            </button>
          </div>
        </section>

        {/* 2. Row 1 — 4 Glanceable Hero KPI Cards (RED Method + Active Users/Devices) */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* KPI 1: Request Traffic */}
          <div
            className="rounded-xl p-4 flex flex-col justify-between gap-3"
            style={{
              backgroundColor: 'var(--s1)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-t3 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-ok" />
                Request Traffic
              </span>
              <span
                className="px-2 py-0.5 rounded-full font-mono text-[10px] text-t3"
                style={{ backgroundColor: 'var(--s2)' }}
              >
                RATE
              </span>
            </div>

            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="font-mono text-[26px] font-bold leading-none tracking-tight text-t1">
                  {rpmCurrent.toLocaleString()}{' '}
                  <span className="text-[13px] font-medium text-t3">req/min</span>
                </div>
                <div className="mt-2 font-mono text-[11px] text-t2">
                  {requestsWindow.toLocaleString()} in {windowMinutes}m window
                </div>
              </div>
              <MiniSparkline timeline={timeline} />
            </div>

            <div
              className="pt-2.5 border-t flex items-center justify-between font-mono text-[10.5px] text-t3"
              style={{ borderColor: 'var(--border)' }}
            >
              <span>Total since boot</span>
              <span className="text-t2 font-semibold">{requestsTotal.toLocaleString()}</span>
            </div>
          </div>

          {/* KPI 2: Error Monitoring */}
          <div
            className="rounded-xl p-4 flex flex-col justify-between gap-3 transition-colors"
            style={{
              backgroundColor: 'var(--s1)',
              border:
                errorsWindow > 0
                  ? `1px solid color-mix(in srgb, ${errorAccent} 50%, var(--border))`
                  : '1px solid var(--border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-t3 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5" style={{ color: errorAccent }} />
                Error Monitoring
              </span>
              <span
                className="px-2 py-0.5 rounded-full font-mono text-[10px] font-semibold"
                style={{
                  backgroundColor: `color-mix(in srgb, ${errorAccent} 14%, transparent)`,
                  color: errorAccent,
                }}
              >
                ERRORS
              </span>
            </div>

            <div>
              <div
                className="font-mono text-[26px] font-bold leading-none tracking-tight"
                style={{ color: errorsWindow > 0 ? errorAccent : 'var(--t1)' }}
              >
                {errorRatePct.toFixed(1)}%
              </div>
              <div className="mt-2 font-mono text-[11px] text-t2">
                {errorsWindow.toLocaleString()} failed in window · {errorsLastMin} in last 1m
              </div>
            </div>

            <div
              className="pt-2.5 border-t flex items-center gap-2 font-mono text-[10.5px]"
              style={{ borderColor: 'var(--border)' }}
            >
              <span
                className="px-2 py-0.5 rounded-md font-semibold"
                style={{
                  backgroundColor:
                    errors4xx > 0
                      ? 'color-mix(in srgb, var(--amb) 16%, transparent)'
                      : 'var(--s2)',
                  color: errors4xx > 0 ? 'var(--amb)' : 'var(--t3)',
                }}
              >
                4xx: {errors4xx}
              </span>
              <span
                className="px-2 py-0.5 rounded-md font-semibold"
                style={{
                  backgroundColor:
                    errors5xx > 0
                      ? 'color-mix(in srgb, var(--change) 16%, transparent)'
                      : 'var(--s2)',
                  color: errors5xx > 0 ? 'var(--change)' : 'var(--t3)',
                }}
              >
                5xx: {errors5xx}
              </span>
            </div>
          </div>

          {/* KPI 3: Response Latency */}
          <div
            className="rounded-xl p-4 flex flex-col justify-between gap-3"
            style={{
              backgroundColor: 'var(--s1)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-t3 flex items-center gap-1.5">
                <Gauge className="w-3.5 h-3.5 text-subCyan" />
                Response Latency
              </span>
              <span
                className="px-2 py-0.5 rounded-full font-mono text-[10px] font-semibold"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--amb) 15%, transparent)',
                  color: 'var(--amb)',
                }}
              >
                P95: {formatMs(p95LatencyMs)}
              </span>
            </div>

            <div>
              <div className="font-mono text-[26px] font-bold leading-none tracking-tight text-t1">
                {formatMs(avgLatencyMs)}
              </div>
              <div className="mt-2 font-mono text-[11px] text-t2">
                Average response time ({windowMinutes}m)
              </div>
            </div>

            <div
              className="pt-2.5 border-t grid grid-cols-3 gap-2 font-mono text-[10.5px]"
              style={{ borderColor: 'var(--border)' }}
            >
              <div>
                <span className="text-t3 block text-[9.5px]">P50</span>
                <span className="text-t1 font-semibold">{formatMs(p50LatencyMs)}</span>
              </div>
              <div>
                <span className="text-t3 block text-[9.5px]">P99</span>
                <span className="text-t1 font-semibold">{formatMs(p99LatencyMs)}</span>
              </div>
              <div>
                <span className="text-t3 block text-[9.5px]">MAX</span>
                <span className="text-t1 font-semibold">{formatMs(maxLatencyMs)}</span>
              </div>
            </div>
          </div>

          {/* KPI 4: Active Users & Devices */}
          <div
            className="rounded-xl p-4 flex flex-col justify-between gap-3"
            style={{
              backgroundColor: 'var(--s1)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-t3 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-branchOpen" />
                Active Users &amp; Devices
              </span>
              <span
                className="px-2 py-0.5 rounded-full font-mono text-[10px] text-t3"
                style={{ backgroundColor: 'var(--s2)' }}
              >
                {activeWindowMin}M WINDOW
              </span>
            </div>

            <div className="flex items-baseline gap-4">
              <div>
                <span className="font-mono text-[26px] font-bold leading-none text-t1">
                  {activeUsers}
                </span>
                <span className="ml-1.5 font-mono text-[11px] text-t3">
                  {activeUsers === 1 ? 'user' : 'users'}
                </span>
              </div>
              <span className="text-t3 font-mono text-[14px]">/</span>
              <div>
                <span className="font-mono text-[26px] font-bold leading-none text-t1">
                  {activeDevices}
                </span>
                <span className="ml-1.5 font-mono text-[11px] text-t3">
                  {activeDevices === 1 ? 'device' : 'devices'}
                </span>
              </div>
            </div>

            <div
              className="pt-2.5 border-t flex flex-wrap items-center gap-1.5"
              style={{ borderColor: 'var(--border)' }}
            >
              {activeSessions.length === 0 ? (
                <span className="font-mono text-[10.5px] text-t3">No active devices</span>
              ) : (
                <>
                  {activeSessions.slice(0, 2).map((session) => (
                    <span
                      key={session.device_id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] text-t2 truncate max-w-full"
                      style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
                      title={`${session.device_label} · ${session.user_hash} · ${formatAgo(session.last_seen_ago_sec)}`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-ok shrink-0" />
                      <span className="truncate">{session.device_label}</span>
                      <span className="text-t3 shrink-0">· {formatAgo(session.last_seen_ago_sec)}</span>
                    </span>
                  ))}
                  {activeSessions.length > 2 && (
                    <span className="font-mono text-[10px] text-t3">
                      +{activeSessions.length - 2} more
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
        </section>

        {/* 3. Row 2 — Real-Time Charts Grid */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div
            className="rounded-xl p-4"
            style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-[13px] font-semibold text-t1">
                  Request Traffic &amp; Errors · 5m Live
                </h2>
                <p className="font-mono text-[10.5px] text-t3">
                  30 × 10s rolling buckets · hover any bar for breakdown
                </p>
              </div>
              <div className="flex items-center gap-3 font-mono text-[10.5px] text-t2">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: 'var(--ok)' }} />
                  2xx/3xx
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-sm"
                    style={{ backgroundColor: 'var(--change)' }}
                  />
                  4xx/5xx
                </span>
              </div>
            </div>
            <TrafficErrorBarChart timeline={timeline} />
          </div>

          <div
            className="rounded-xl p-4"
            style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-[13px] font-semibold text-t1">
                  Response Latency · Avg vs P95
                </h2>
                <p className="font-mono text-[10.5px] text-t3">
                  Milliseconds per 10s bucket · hover for crosshair
                </p>
              </div>
              <div className="flex items-center gap-3 font-mono text-[10.5px] text-t2">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-3 h-0.5 rounded-full"
                    style={{ backgroundColor: 'var(--sub-cyan)' }}
                  />
                  Avg ms
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="w-3 h-0 border-t-2 border-dashed"
                    style={{ borderColor: 'var(--amb)' }}
                  />
                  P95 ms
                </span>
              </div>
            </div>
            <LatencyPercentileChart timeline={timeline} />
          </div>
        </section>

        {/* 4. Row 3 — Endpoint Breakdown & Error/Session Triage */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left (7 cols): Endpoint Performance Table */}
          <div
            className="lg:col-span-7 rounded-xl flex flex-col overflow-hidden"
            style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
          >
            <div
              className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b"
              style={{ borderColor: 'var(--border)' }}
            >
              <div>
                <h2 className="text-[13px] font-semibold text-t1">Endpoint Performance</h2>
                <p className="font-mono text-[10.5px] text-t3">
                  Normalized route latency &amp; error rates ({sortedEndpoints.length} routes)
                </p>
              </div>
              <div className="flex items-center gap-1 font-mono text-[10.5px]">
                <ArrowDownUp className="w-3 h-3 text-t3 mr-1" />
                {(
                  [
                    { key: 'count', label: 'Calls' },
                    { key: 'p95_ms', label: 'P95' },
                    { key: 'errors', label: 'Errors' },
                  ] as Array<{ key: EndpointSortKey; label: string }>
                ).map((opt) => {
                  const active = endpointSort === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setEndpointSort(opt.key)}
                      className="px-2 py-1 rounded-md transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--s2)' : 'transparent',
                        color: active ? 'var(--branch-open)' : 'var(--t3)',
                        border: active
                          ? '1px solid var(--border-strong)'
                          : '1px solid transparent',
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
              {sortedEndpoints.length === 0 ? (
                <div className="px-4 py-12 text-center font-mono text-[11.5px] text-t3">
                  Waiting for live application activity...
                </div>
              ) : (
                <table className="w-full text-left border-collapse font-mono text-[11.5px]">
                  <thead
                    className="sticky top-0 z-10 text-[10px] uppercase tracking-wider text-t3"
                    style={{
                      backgroundColor: 'var(--s2)',
                      borderBottom: '1px solid var(--border)',
                    }}
                  >
                    <tr>
                      <th className="py-2 px-3 font-medium">Method</th>
                      <th className="py-2 px-2 font-medium">Route</th>
                      <th className="py-2 px-2 font-medium text-right">Calls</th>
                      <th className="py-2 px-2 font-medium text-right">Error %</th>
                      <th className="py-2 px-2 font-medium text-right">Avg</th>
                      <th className="py-2 px-2 font-medium text-right">P95</th>
                      <th className="py-2 px-3 font-medium text-right">Last</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedEndpoints.map((ep) => {
                      const mColor = methodColor(ep.method);
                      const sColor = statusColor(ep.last_status);
                      return (
                        <tr
                          key={`${ep.method}:${ep.route}`}
                          className="border-b last:border-b-0 hover:bg-s2/60 transition-colors"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px] font-bold"
                              style={{
                                backgroundColor: `color-mix(in srgb, ${mColor} 15%, transparent)`,
                                color: mColor,
                              }}
                            >
                              {ep.method}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-t1 max-w-[260px] truncate" title={ep.route}>
                            {ep.route}
                          </td>
                          <td className="py-2 px-2 text-right font-semibold text-t1">
                            {ep.count.toLocaleString()}
                          </td>
                          <td
                            className="py-2 px-2 text-right font-semibold"
                            style={{
                              color:
                                ep.errors > 0
                                  ? ep.error_rate_pct >= 10
                                    ? 'var(--change)'
                                    : 'var(--amb)'
                                  : 'var(--t3)',
                            }}
                          >
                            {ep.error_rate_pct.toFixed(1)}%
                          </td>
                          <td className="py-2 px-2 text-right text-t2">{formatMs(ep.avg_ms)}</td>
                          <td
                            className="py-2 px-2 text-right font-semibold"
                            style={{ color: latencyColor(ep.p95_ms) }}
                          >
                            {formatMs(ep.p95_ms)}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                              style={{
                                backgroundColor: `color-mix(in srgb, ${sColor} 14%, transparent)`,
                                color: sColor,
                              }}
                            >
                              {ep.last_status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Right (5 cols): Active Sessions & Recent Errors stacked */}
          <div className="lg:col-span-5 flex flex-col gap-4">
            {/* Active Sessions & Devices */}
            <div
              className="rounded-xl flex flex-col overflow-hidden"
              style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
            >
              <div
                className="px-4 py-3 flex items-center justify-between border-b"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="flex items-center gap-2">
                  <MonitorSmartphone className="w-4 h-4 text-branchOpen" />
                  <h2 className="text-[13px] font-semibold text-t1">
                    Active Sessions &amp; Devices
                  </h2>
                </div>
                <span className="font-mono text-[10.5px] text-t3">
                  {activeSessions.length} active
                </span>
              </div>

              <div className="divide-y max-h-[168px] overflow-y-auto" style={{ borderColor: 'var(--border)' }}>
                {activeSessions.length === 0 ? (
                  <div className="px-4 py-6 text-center font-mono text-[11px] text-t3">
                    No active devices in last {activeWindowMin} min
                  </div>
                ) : (
                  activeSessions.map((s) => {
                    const badge = clientTypeBadge(s.client_type);
                    return (
                      <div
                        key={s.device_id}
                        className="px-4 py-2.5 flex items-center justify-between gap-2"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="w-1.5 h-1.5 rounded-full bg-ok shrink-0" />
                            <span className="text-[12px] font-medium text-t1 truncate">
                              {s.device_label}
                            </span>
                            <span
                              className="px-1.5 py-0.5 rounded font-mono text-[9.5px] font-semibold shrink-0"
                              style={{
                                backgroundColor: `color-mix(in srgb, ${badge.color} 15%, transparent)`,
                                color: badge.color,
                              }}
                            >
                              {badge.label}
                            </span>
                          </div>
                          <div className="mt-0.5 pl-3.5 font-mono text-[10.5px] text-t3 flex items-center gap-2 truncate">
                            <span title="Hashed anonymized user identifier">{s.user_hash}</span>
                            <span>·</span>
                            <span>{s.request_count} reqs</span>
                          </div>
                        </div>
                        <span className="font-mono text-[10.5px] text-t2 whitespace-nowrap shrink-0">
                          {formatAgo(s.last_seen_ago_sec)}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Recent Errors Monitor */}
            <div
              className="rounded-xl flex flex-col overflow-hidden flex-1"
              style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
            >
              <div
                className="px-4 py-3 flex items-center justify-between border-b"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="flex items-center gap-2">
                  <AlertTriangle
                    className="w-4 h-4"
                    style={{ color: recentErrors.length > 0 ? 'var(--change)' : 'var(--ok)' }}
                  />
                  <h2 className="text-[13px] font-semibold text-t1">Recent Errors Monitor</h2>
                </div>
                <span className="font-mono text-[10.5px] text-t3">
                  {recentErrors.length} recent
                </span>
              </div>

              <div className="max-h-[168px] overflow-y-auto">
                {recentErrors.length === 0 ? (
                  <div className="px-4 py-6 flex items-center justify-center gap-2 font-mono text-[11.5px] text-ok">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>No failed requests in current window</span>
                  </div>
                ) : (
                  <div className="divide-y" style={{ borderColor: 'var(--border)' }}>
                    {recentErrors.map((err) => {
                      const sColor = statusColor(err.status_code);
                      return (
                        <div
                          key={err.id}
                          className="px-4 py-2 flex items-center justify-between gap-2 font-mono text-[11px]"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span
                              className="px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0"
                              style={{
                                backgroundColor: `color-mix(in srgb, ${sColor} 16%, transparent)`,
                                color: sColor,
                              }}
                            >
                              {err.status_code}
                            </span>
                            <span className="text-t3 font-semibold shrink-0">{err.method}</span>
                            <span className="text-t1 truncate" title={err.path}>
                              {err.path}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-[10px] text-t3 shrink-0">
                            <span>{formatMs(err.duration_ms)}</span>
                            <span className="hidden sm:inline">{formatLocalTime(err.iso_ts)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* 5. Row 4 — Live Request Tail (Real-Time Activity Log) */}
        <section
          className="rounded-xl overflow-hidden"
          style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
        >
          <div
            className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b"
            style={{ borderColor: 'var(--border)' }}
          >
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-subCyan" />
              <div>
                <h2 className="text-[13px] font-semibold text-t1">
                  Live Request Tail · Real-Time Activity Log
                </h2>
                <p className="font-mono text-[10.5px] text-t3">
                  Streaming newest requests first · PII-free anonymized hashes only
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Filter pills */}
              <div className="flex items-center gap-1 font-mono text-[10.5px]">
                {(
                  [
                    { key: 'all', label: `All (${tailCounts.all})` },
                    { key: 'errors', label: `Errors (${tailCounts.errors})` },
                    { key: 'slow', label: `Slow >200ms (${tailCounts.slow})` },
                  ] as Array<{ key: TailFilter; label: string }>
                ).map((pill) => {
                  const active = tailFilter === pill.key;
                  const activeColor =
                    pill.key === 'errors'
                      ? 'var(--change)'
                      : pill.key === 'slow'
                      ? 'var(--amb)'
                      : 'var(--branch-open)';
                  return (
                    <button
                      key={pill.key}
                      type="button"
                      onClick={() => setTailFilter(pill.key)}
                      className="px-2.5 py-1 rounded-md transition-colors"
                      style={{
                        backgroundColor: active
                          ? `color-mix(in srgb, ${activeColor} 14%, transparent)`
                          : 'var(--s2)',
                        color: active ? activeColor : 'var(--t2)',
                        border: active
                          ? `1px solid color-mix(in srgb, ${activeColor} 42%, transparent)`
                          : '1px solid var(--border)',
                      }}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>

              {/* Search box */}
              <div
                className="flex items-center gap-2 px-2.5 h-7 rounded-lg w-48 sm:w-56"
                style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
              >
                <Search className="w-3.5 h-3.5 text-t3 shrink-0" />
                <input
                  type="text"
                  value={tailSearch}
                  onChange={(e) => setTailSearch(e.target.value)}
                  placeholder="Filter route, path, status..."
                  className="w-full bg-transparent font-mono text-[11px] text-t1 placeholder:text-t3 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
            {filteredEvents.length === 0 ? (
              <div className="px-4 py-12 text-center font-mono text-[12px] text-t3">
                {recentEvents.length === 0
                  ? 'Waiting for live application activity...'
                  : 'No requests match the active filter.'}
              </div>
            ) : (
              <table className="w-full text-left border-collapse font-mono text-[11.5px]">
                <thead
                  className="sticky top-0 z-10 text-[10px] uppercase tracking-wider text-t3"
                  style={{
                    backgroundColor: 'var(--s2)',
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  <tr>
                    <th className="py-2 px-3 font-medium">Time</th>
                    <th className="py-2 px-2 font-medium">Method</th>
                    <th className="py-2 px-2 font-medium">Path</th>
                    <th className="py-2 px-2 font-medium">Status</th>
                    <th className="py-2 px-2 font-medium">Latency (ms)</th>
                    <th className="py-2 px-2 font-medium">Device</th>
                    <th className="py-2 px-3 font-medium text-right">User Hash</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEvents.map((ev) => {
                    const isFlashing = flashIds.has(ev.id);
                    const mColor = methodColor(ev.method);
                    const sColor = statusColor(ev.status_code);
                    const lColor = latencyColor(ev.duration_ms);
                    const barPct = Math.max(
                      4,
                      Math.min(100, (ev.duration_ms / tailMaxLatency) * 100)
                    );
                    const flashTint = ev.is_error ? 'var(--change)' : 'var(--ok)';

                    return (
                      <tr
                        key={ev.id}
                        className="border-b last:border-b-0 transition-colors duration-700"
                        style={{
                          borderColor: 'var(--border)',
                          backgroundColor: isFlashing
                            ? `color-mix(in srgb, ${flashTint} 16%, transparent)`
                            : 'transparent',
                        }}
                      >
                        <td className="py-2 px-3 text-t3 whitespace-nowrap">
                          {formatLocalTime(ev.iso_ts)}
                        </td>
                        <td className="py-2 px-2 whitespace-nowrap">
                          <span
                            className="px-1.5 py-0.5 rounded text-[10px] font-bold"
                            style={{
                              backgroundColor: `color-mix(in srgb, ${mColor} 15%, transparent)`,
                              color: mColor,
                            }}
                          >
                            {ev.method}
                          </span>
                        </td>
                        <td
                          className="py-2 px-2 text-t1 max-w-[320px] truncate"
                          title={ev.path}
                        >
                          {ev.path}
                        </td>
                        <td className="py-2 px-2 whitespace-nowrap">
                          <span
                            className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                            style={{
                              backgroundColor: `color-mix(in srgb, ${sColor} 15%, transparent)`,
                              color: sColor,
                            }}
                          >
                            {ev.status_code}
                          </span>
                        </td>
                        <td className="py-2 px-2 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-16 text-right font-semibold"
                              style={{ color: lColor }}
                            >
                              {formatMs(ev.duration_ms)}
                            </span>
                            <div
                              className="w-20 h-1.5 rounded-full overflow-hidden hidden sm:block"
                              style={{ backgroundColor: 'var(--s2)' }}
                            >
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${barPct}%`,
                                  backgroundColor: lColor,
                                }}
                              />
                            </div>
                          </div>
                        </td>
                        <td
                          className="py-2 px-2 text-t2 max-w-[200px] truncate"
                          title={`${ev.device_label} (${ev.device_id})`}
                        >
                          {ev.device_label}
                        </td>
                        <td className="py-2 px-3 text-right text-t3 whitespace-nowrap">
                          <span
                            className="px-1.5 py-0.5 rounded text-[10px]"
                            style={{ backgroundColor: 'var(--s2)' }}
                          >
                            {ev.user_hash}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
