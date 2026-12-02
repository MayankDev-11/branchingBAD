import React, { useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  FileUp,
  HelpCircle,
  Lock,
  Palette,
  RotateCcw,
  Shield,
  ShieldCheck,
  Smartphone,
  Trash2,
  Watch,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { GoogleHealthCard, useGoogleHealthStatus } from './GoogleHealthCard';
import { AccountSignInCard } from './AccountSignInCard';
import type { ImportSummary, InsightsResponse, ThemeMode } from '../types';

export const THEME_OPTIONS: Array<{
  id: ThemeMode;
  name: string;
  tag: string;
  desc: string;
  swatches: string[];
}> = [
  {
    id: 'slate-pro',
    name: 'Obsidian Slate',
    tag: 'DARK WORKSPACE',
    desc: 'Refined clinical dark slate with crisp teal signals and high contrast for demos & projectors.',
    swatches: ['#090e14', '#0f1620', '#14b8a6', '#38bdf8'],
  },
  {
    id: 'teal',
    name: 'Abyssal Teal',
    tag: 'BIOLUMINESCENT',
    desc: 'Deep bluish-green organic dark mode with glowing emerald & cyan root aesthetics.',
    swatches: ['#030c0e', '#07161a', '#14b8a6', '#2dd4bf'],
  },
  {
    id: 'warm-neuro',
    name: 'Warm Neurological',
    tag: 'WARM DARK',
    desc: 'Mahogany dark canvas with warm synaptic amber trunk and cream typography.',
    swatches: ['#100802', '#1a0e05', '#e8821e', '#ffe8c8'],
  },
  {
    id: 'lab-ivory',
    name: 'Precision Ivory',
    tag: 'DAYLIGHT LAB',
    desc: 'Swiss scientific notebook light theme with ivory paper, graphite ink, and cobalt accents.',
    swatches: ['#f6f5f0', '#ffffff', '#0f766e', '#1d4ed8'],
  },
  {
    id: 'ppt-light',
    name: 'Editorial Cream',
    tag: 'DEFAULT WORKSPACE',
    desc: 'High-contrast warm cream, deep navy, and orange matching the pitch deck palette.',
    swatches: ['#f8f2e4', '#fffdf8', '#1b1f6b', '#fd9b36'],
  },
];

// =========================================================
// 1. PROFILE VIEW (CONNECTED ACCOUNTS + 5-THEME GALLERY)
// =========================================================
// Records per source file, from GET /api/insights (Python), for the account cards.
const sourceCount = (insights: InsightsResponse | null, ...files: string[]) =>
  (insights?.coverage.sources ?? [])
    .filter((s) => files.includes(s.source_file))
    .reduce((sum, s) => sum + s.count, 0);

const DownloadAccountData = () => (
  <a
    href={api.accountExportUrl}
    className="inline-flex w-fit items-center gap-2 rounded-xl border border-border-strong bg-s2 px-4 py-2.5 text-[12px] font-semibold text-t1 hover:border-branchOpen"
  >
    <Download className="w-4 h-4 text-branchOpen" aria-hidden="true" />
    Download my data
  </a>
);

export const ProfileView: React.FC<{
  accountGoogleResult: string | null;
  theme: ThemeMode;
  totalRecords: number;
  insights: InsightsResponse | null;
  isDataConnected: boolean;
  onThemeChange: (t: ThemeMode) => void;
  onGoConnect: () => void;
}> = ({ accountGoogleResult, theme, totalRecords, insights, isDataConnected, onThemeChange, onGoConnect }) => {
  const { user } = useAuth();
  const name = user?.full_name || 'RootTrace User';
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  const appleCount = sourceCount(insights, 'export.xml', 'apple_health_export.xml', 'screen_time_export.csv');
  const { status: google } = useGoogleHealthStatus();
  const manualCount = sourceCount(insights, 'manual_checkins.sqlite');
  const isDemo = Boolean(user?.is_demo);
  const appleConnected = isDemo ? isDataConnected : appleCount > 0;
  const manualConnected = isDemo ? isDataConnected : manualCount > 0;

  return (
  <div className="h-full overflow-y-auto p-7 max-w-5xl mx-auto space-y-6">
    <div
      className="rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4"
      style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
    >
      <div className="flex items-center gap-4">
        <div
          className="w-14 h-14 rounded-full flex items-center justify-center font-mono text-[18px] font-bold"
          style={{
            backgroundColor: 'rgba(20, 184, 166, 0.18)',
            color: 'var(--branch-open)',
            border: '1.5px solid var(--branch-open)',
          }}
        >
          {initials}
        </div>
        <div>
          <h1 className="font-serif text-[25px] text-t1">
            {/workspace$/i.test(name) ? name : `${name} · Personal Workspace`}
          </h1>
          <p className="font-mono text-[11px] text-t3">
            {totalRecords.toLocaleString()} observations indexed
          </p>
        </div>
      </div>
      <span
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-mono text-[11px] font-semibold"
        style={{
          backgroundColor: 'rgba(16, 185, 129, 0.12)',
          color: 'var(--ok)',
          border: '1px solid rgba(16, 185, 129, 0.35)',
        }}
      >
        <ShieldCheck className="w-3.5 h-3.5" /> Raw Data Never Sent to AI
      </span>
    </div>

    {user && !user.is_demo && <AccountSignInCard email={user.email} googleResult={accountGoogleResult} />}

    {/* Connected Account Details */}
    <div
      className="rounded-2xl p-6 space-y-4"
      style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-t1">Connected Health Accounts &amp; Sources</h2>
          <p className="text-[12px] text-t3">
            Device owner names, birth date, and GPS tracks are stripped automatically during import.
          </p>
        </div>
        <button
          type="button"
          onClick={onGoConnect}
          className="px-3.5 py-1.5 rounded-lg text-[12px] font-semibold text-t1"
          style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--trunk)' }}
        >
          Manage uploads &amp; coverage
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        {[
          {
            icon: <Smartphone className="w-5 h-5 text-branchOpen" />,
            name: 'Apple Health Export',
            status: appleConnected ? `Connected · ${appleCount.toLocaleString()} records` : 'Not imported · upload in Data & help',
            detail: isDemo
              ? 'apple_health_export.xml + Screen Time · iPhone 15 Pro (owner name scrubbed)'
              : 'export.zip or export.xml · owner name, birth date & GPS stripped on import',
            connected: appleConnected,
          },
          {
            icon: <Watch className="w-5 h-5 text-subCyan" />,
            name: 'Google Health / Fitbit',
            status: google?.connected
              ? `Connected · ${google.last_sync?.nights ?? 0} nights, ${google.last_sync?.step_days ?? 0} days of steps`
              : google?.needs_reconnect
              ? 'Sign-in expired · reconnect in Data & help'
              : 'Not linked · connect in Data & help',
            detail: google?.simulated
              ? 'Demo account: simulated Google sign-in with made-up Fitbit sleep, activity, heart rate and HRV'
              : 'Read-only Google sign-in for Fitbit & Pixel Watch sleep, activity, heart rate and HRV',
            connected: Boolean(google?.connected),
          },
          {
            icon: <CheckCircle2 className="w-5 h-5 text-ok" />,
            name: 'Manual & ElevenLabs Voice',
            status: manualConnected ? `Active · ${manualCount.toLocaleString()} logs` : 'No manual logs yet',
            detail: 'Headache, hydration, mood & voice branch check-ins',
            connected: manualConnected,
          },
        ].map((acc) => (
          <div
            key={acc.name}
            className="rounded-xl p-4 space-y-2"
            style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
          >
            <div className="flex items-center justify-between">
              {acc.icon}
              <span
                className="font-mono text-[10px] font-semibold"
                style={{ color: acc.connected ? 'var(--ok)' : 'var(--amb)' }}
              >
                {acc.connected ? 'CONNECTED' : 'NOT LINKED'}
              </span>
            </div>
            <div className="text-[13.5px] font-semibold text-t1">{acc.name}</div>
            <div className="font-mono text-[10.5px] text-t2">{acc.status}</div>
            <p className="text-[11px] text-t3 leading-relaxed">{acc.detail}</p>
          </div>
        ))}
      </div>
    </div>

    {/* 5-Theme Workspace Gallery */}
    <div
      data-onboarding-target="themes"
      className="rounded-2xl p-6 space-y-4"
      style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Palette className="w-4 h-4 text-branchOpen" />
          <h2 className="text-[15px] font-semibold text-t1">Workspace Appearance (5 Themes)</h2>
        </div>
        <span className="font-mono text-[10px] text-t3">Switches live across graph, charts &amp; modals</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {THEME_OPTIONS.map((opt) => {
          const active = theme === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onThemeChange(opt.id)}
              className="rounded-xl p-4 text-left flex flex-col justify-between transition-all hover:-translate-y-0.5"
              style={{
                backgroundColor: 'var(--s2)',
                border: active ? '2px solid var(--branch-open)' : '1px solid var(--border)',
              }}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-semibold text-t1">{opt.name}</span>
                  {active ? (
                    <span className="font-mono text-[9.5px] font-bold text-branchOpen">ACTIVE</span>
                  ) : (
                    <span className="font-mono text-[8.5px] text-t3">{opt.tag}</span>
                  )}
                </div>
                <p className="mt-1.5 text-[11.5px] text-t3 leading-relaxed">{opt.desc}</p>
              </div>
              <div className="mt-3.5 flex items-center gap-2">
                {opt.swatches.map((hex) => (
                  <span
                    key={hex}
                    className="w-6 h-6 rounded-full border border-white/20 shadow-sm"
                    style={{ backgroundColor: hex }}
                    title={hex}
                  />
                ))}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  </div>
  );
};

// =========================================================
// 2. DATA & HELP VIEW (UPLOAD COVERAGE GRAPHS + IMPORTERS + GUIDES)
// =========================================================
const METRIC_COLORS = [
  'var(--branch-open)',
  'var(--sub-cyan)',
  'var(--hyp)',
  'var(--sub-emerald)',
  'var(--amb)',
  'var(--change)',
  'var(--evi)',
  'var(--ok)',
];

export const ConnectDataView: React.FC<{
  totalRecords: number;
  insights: InsightsResponse | null;
  isDataConnected: boolean;
  isDemo?: boolean;
  onReloadDemo: () => void;
  onDataChanged?: () => Promise<void> | void;
  // Result code from Google's sign-in redirect (?connect=google&result=...), shown once.
  googleResult?: string | null;
}> = ({ totalRecords, insights, isDataConnected, isDemo = false, onReloadDemo, onDataChanged, googleResult }) => {
  const [uploadState, setUploadState] = useState<'idle' | 'processing' | 'done' | 'error'>('idle');
  const [importMode, setImportMode] = useState<'auto' | 'merge' | 'replace'>('auto');
  const [lastFile, setLastFile] = useState('');
  const [importResult, setImportResult] = useState<ImportSummary | null>(null);
  const [uploadError, setUploadError] = useState('');

  // Runs the universal importer (Apple Health .xml/.zip, Android Health Connect .zip, or Generic .csv).
  const handleFile = async (file?: File) => {
    if (!file) return;
    setLastFile(file.name);
    setUploadState('processing');
    setImportResult(null);
    setUploadError('');
    try {
      setImportResult(await api.uploadHealthData(file, importMode));
      await onDataChanged?.();
      setUploadState('done');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed');
      setUploadState('error');
    }
  };

  const coverage = insights?.coverage;
  const importedAppleCount = isDemo ? 0 : sourceCount(insights, 'export.xml', 'apple_health_export.xml');
  const weeklyBars = (coverage?.weekly ?? []).map((w, idx) => ({
    week: `W${idx + 1}`,
    apple: isDataConnected ? w.apple_health : 0,
    manual: isDataConnected ? w.other : 0,
  }));
  const maxWeekTotal = Math.max(1, ...weeklyBars.map((w) => w.apple + w.manual));

  const metricBreakdown = (coverage?.metrics ?? []).map((m, idx) => ({
    name: `${m.title} (${m.metric})`,
    count: isDataConnected ? m.count : 0,
    coverage: isDataConnected ? m.coverage_pct : 0,
    color: METRIC_COLORS[idx % METRIC_COLORS.length],
  }));

  return (
    <div className="h-full overflow-y-auto p-7 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-branchOpen">
            Ingestion Telemetry &amp; Export Guides
          </div>
          <h1 className="mt-1 font-serif text-[28px] text-t1 leading-tight">
            Uploaded Data Coverage &amp; Help Center
          </h1>
        </div>
        <DownloadAccountData />
        {isDemo && !isDataConnected && (
          <button
            type="button"
            onClick={onReloadDemo}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[12px] font-semibold"
            style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reload 90-Day Demo Dataset
          </button>
        )}
      </div>

      {/* 1. UPLOADED DATA VOLUME GRAPH + METRIC COMPLETENESS */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Stacked Weekly Upload Volume Chart */}
        <div
          className="xl:col-span-7 rounded-2xl p-5 flex flex-col justify-between"
          style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 font-mono text-[10px] text-branchOpen">
                <BarChart3 className="w-3.5 h-3.5" />
                <span>RECORDS BY WEEK ({coverage?.days ?? 0} DAYS)</span>
              </div>
              <h2 className="mt-1 text-[16px] font-semibold text-t1">
                {totalRecords.toLocaleString()} Normalized Observations Stored
              </h2>
            </div>
            <div className="flex items-center gap-3 font-mono text-[10px] text-t3">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: 'var(--trunk)' }} />
                Apple Health XML
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: 'var(--sub-cyan)' }} />
                {isDemo ? 'Manual check-ins + Screen Time' : 'Fitbit, Health Connect, CSV & Manual'}
              </span>
            </div>
          </div>

          <svg viewBox="0 0 560 205" className="w-full h-[200px] mt-4">
            {[0, 0.5, 1].map((frac) => {
              const y = 172 - frac * 144;
              const val = Math.round(maxWeekTotal * frac);
              return (
                <g key={frac}>
                  <line x1="36" y1={y} x2="548" y2={y} stroke="var(--border)" strokeDasharray="3 4" />
                  <text
                    x="30"
                    y={y + 3}
                    textAnchor="end"
                    fill="var(--t3)"
                    fontSize="9"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {val}
                  </text>
                </g>
              );
            })}

            {weeklyBars.map((w, i) => {
              const slotW = (548 - 44) / weeklyBars.length;
              const gap = Math.min(14, Math.max(1.5, slotW * 0.25));
              const bw = Math.max(2, slotW - gap);
              const bx = 44 + i * slotW + (slotW - bw) / 2;
              const labelStep = Math.max(1, Math.ceil(weeklyBars.length / 13));
              const showLabel = i % labelStep === 0 || i === weeklyBars.length - 1;
              const hApple = (w.apple / maxWeekTotal) * 144;
              const hManual = (w.manual / maxWeekTotal) * 144;
              const yApple = 172 - hApple;
              const yManual = yApple - hManual;
              return (
                <g key={w.week}>
                  <rect
                    x={bx}
                    y={yApple}
                    width={bw}
                    height={Math.max(0, hApple)}
                    rx={bw > 6 ? '3' : '1'}
                    fill="var(--trunk)"
                    fillOpacity="0.88"
                  />
                  <rect
                    x={bx}
                    y={yManual}
                    width={bw}
                    height={Math.max(0, hManual)}
                    rx={bw > 6 ? '3' : '1'}
                    fill="var(--sub-cyan)"
                    fillOpacity="0.9"
                  />
                  {showLabel && (
                    <text
                      x={bx + bw / 2}
                      y="190"
                      textAnchor="middle"
                      fill="var(--t3)"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {w.week}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>

          <div
            className="mt-2 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]"
            style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
          >
            <span className="text-ok font-semibold">
              ✓ SHA-256 Deduplicated · 0 duplicate rows on re-import
            </span>
            <span className="text-t3">Stripped at import: DOB · Owner Name · GPS Routes</span>
          </div>
        </div>

        {/* Metric Breakdown & Coverage Bars */}
        <div
          className="xl:col-span-5 rounded-2xl p-5 flex flex-col justify-between"
          style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
        >
          <div>
            <div className="flex items-center gap-1.5 font-mono text-[10px] text-subCyan">
              <Database className="w-3.5 h-3.5" />
              <span>RECORDS PER SIGNAL &amp; DAYS COVERED ({coverage?.days ?? 0} DAYS)</span>
            </div>
            <h2 className="mt-1 text-[16px] font-semibold text-t1">Records by Health Signal</h2>
          </div>

          <div className="space-y-3.5 my-4">
            {metricBreakdown.map((m) => (
              <div key={m.name} className="space-y-1">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="font-medium text-t1">{m.name}</span>
                  <span className="font-mono text-[10.5px] text-t2">
                    {m.count} rows · <strong style={{ color: m.color }}>{m.coverage}%</strong>
                  </span>
                </div>
                <div className="w-full h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--s2)' }}>
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{ width: `${m.coverage}%`, backgroundColor: m.color }}
                  />
                </div>
              </div>
            ))}
          </div>

          <p className="font-mono text-[10px] text-t3">
            Minimum rules enforced: ≥ 7 observations for baseline, ≥ 10 for patterns, ≥ 70% adherence for experiments.
          </p>
        </div>
      </div>

      {/* 2. FILE UPLOAD + GOOGLE HEALTH OAUTH */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div
          className="rounded-2xl p-5 space-y-4"
          style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[14.5px] font-semibold text-t1">Import health data (Apple Health, Health Connect, CSV)</h2>
            {importedAppleCount > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-ok">
                <CheckCircle2 className="w-4 h-4" />
                {importedAppleCount.toLocaleString()} readings stored
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="font-mono text-[10px] uppercase tracking-wider text-t3 mr-1">Upload mode:</span>
            {([
              { id: 'auto', label: 'Auto (smart merge / replace)' },
              { id: 'merge', label: 'Always merge' },
              { id: 'replace', label: 'Replace existing' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setImportMode(opt.id)}
                className="px-2.5 py-1 rounded-full font-mono text-[10px] transition-colors"
                style={{
                  backgroundColor: importMode === opt.id ? 'var(--s2)' : 'transparent',
                  color: importMode === opt.id ? 'var(--branch-open)' : 'var(--t3)',
                  border: importMode === opt.id ? '1px solid var(--trunk)' : '1px solid var(--border)',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <label
            data-onboarding-target="import"
            className="flex flex-col items-center justify-center p-8 rounded-xl border-2 border-dashed cursor-pointer transition-colors"
            style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg)' }}
          >
            <FileUp className="w-7 h-7 text-branchOpen mb-2.5" />
            <span className="text-[13px] font-medium text-t1 text-center">
              Choose Apple Health (.xml/.zip), Health Connect (.zip), or CSV (.csv)
            </span>
            <span className="mt-1 font-mono text-[10.5px] text-t3 text-center">
              {isDemo
                ? 'Stream-parsed · saved to its own private schema, separate from the demo'
                : 'Auto-detects continuations vs fresh datasets · strips profile/PII columns'}
            </span>
            <input
              type="file"
              className="hidden"
              accept=".xml,.zip,.csv"
              disabled={uploadState === 'processing'}
              onChange={(e) => {
                handleFile(e.target.files?.[0]);
                e.target.value = ''; // lets the same file be chosen again
              }}
            />
          </label>

          {uploadState === 'processing' && (
            <div className="font-mono text-[11.5px] text-branchOpen">
              Importing {lastFile} · leaving out your name, birth date and other profile details...
            </div>
          )}
          {uploadState === 'error' && (
            <div
              role="alert"
              className="rounded-xl px-3.5 py-2.5 flex items-center gap-2 text-[12px] font-medium"
              style={{
                backgroundColor: 'rgba(255, 77, 109, 0.12)',
                border: '1px solid rgba(255, 77, 109, 0.35)',
                color: 'var(--change)',
              }}
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}
          {uploadState === 'done' && importResult && (
            <div
              className="rounded-xl px-3.5 py-2.5 space-y-1.5 text-[12px]"
              style={{
                backgroundColor: 'rgba(16, 185, 129, 0.12)',
                border: '1px solid rgba(16, 185, 129, 0.35)',
                color: 'var(--ok)',
              }}
            >
              <div className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {importResult.source_file}: read {importResult.records_read.toLocaleString()} records, used{' '}
                  {importResult.records_used.toLocaleString()}
                  {importResult.profile_skipped ? ' · profile/PII details left out' : ''}
                </span>
              </div>
              {importResult.import_reason && (
                <div className="text-[11.5px] text-t1">
                  {importResult.import_reason}
                </div>
              )}
              <div className="font-mono text-[10.5px] text-t2">
                {Object.keys(importResult.observations).length === 0
                  ? importResult.already_present > 0
                    ? `Nothing new: all ${importResult.already_present} observations were already imported.`
                    : 'No supported health metrics found in this file.'
                  : Object.entries(importResult.observations)
                      .map(([metric, n]) => `${metric}: ${n} days`)
                      .join(' · ')}
                {importResult.first_date && ` · ${importResult.first_date} to ${importResult.last_date}`}
                {importResult.excluded > 0 && ` · ${importResult.excluded} implausible readings excluded`}
              </div>
            </div>
          )}
        </div>

        <GoogleHealthCard result={googleResult} onDataChanged={onDataChanged} />
      </div>

      {/* 3. HELP CENTER: STEP-BY-STEP EXPORT GUIDES */}
      <div className="space-y-3 pb-6">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-branchOpen" />
          <h2 className="text-[15px] font-semibold text-t1">Help Guide: How to Export Your Data</h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            {
              title: 'iPhone / Apple Watch',
              steps: 'Open Apple Health → tap Profile photo (top right) → scroll down → "Export All Health Data" → upload export.zip or export.xml above.',
            },
            {
              title: 'Android / Samsung / Health Connect',
              steps: 'Open Android Settings → Health Connect → Manage data → Export data → upload the exported .zip above, or connect Fitbit / Pixel Watch directly via Google Health.',
            },
            {
              title: 'Generic CSV & Manual Logs',
              steps: 'Upload any .csv with a date column plus metrics like sleep_hours, steps, water_ml, hrv_ms, resting_hr, or headache — or use "+ New Branch" and "Speak (ElevenLabs)" on the Dashboard.',
            },
          ].map((g) => (
            <div
              key={g.title}
              className="rounded-xl p-4 space-y-1.5"
              style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
            >
              <div className="text-[13px] font-semibold text-t1">{g.title}</div>
              <p className="text-[11.5px] text-t3 leading-relaxed">{g.steps}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

// =========================================================
// 3. PRIVACY & DATA OWNERSHIP VIEW (5-LAYER PIPELINE + POLICY TABLE + FAQS)
// =========================================================
const PRIVACY_FAQS = [
  {
    q: 'What does Claude receive when I create an investigation?',
    a: 'If Bedrock is enabled, Claude receives your redacted question, available metrics and, when relevant, summary counts and redacted notes from previous resolutions. RootTrace keeps your raw health export files out of the request and calculates pattern scores and evidence links in Python.',
  },
  {
    q: 'How are personal identifiers protected?',
    a: 'Before sending text to Bedrock, RootTrace uses local rules and Microsoft Presidio to replace detected identifiers with [REDACTED]. You can inspect the request recorded for supported AI features under “What the AI saw.”',
  },
  {
    q: 'Where are Bedrock requests processed?',
    a: 'RootTrace calls the model and AWS region configured for this installation. Ask and investigation drafts use the configured Bedrock guardrail.',
  },
  {
    q: 'What does ElevenLabs receive when I use voice?',
    a: 'When you use Speak, the audio clip is sent to ElevenLabs for transcription. For text-to-speech, RootTrace redacts detected identifiers before sending the text. Voice translation sends redacted text to the configured AI provider.',
  },
  {
    q: 'What happens if my question mentions a serious symptom?',
    a: 'RootTrace helps you explore tracked patterns. When its safety rules detect an urgent symptom, it returns guidance to seek care and skips the model call.',
  },
  {
    q: 'What is included in my download?',
    a: 'The ZIP includes an offline HTML overview with linked readings, metrics, branch history, resolutions and check-ins. It also includes CSVs of the stored observations and source records. Extract the ZIP and open index.html to browse it.',
  },
];

export const PrivacyView: React.FC<{
  theme: ThemeMode;
  isDataConnected: boolean;
  isDemo?: boolean;
  onThemeChange: (t: ThemeMode) => void;
  onInspectPayload: () => void;
  onDeleteAllData: () => Promise<void> | void;
  onReloadDemo: () => void;
}> = ({ theme, isDataConnected, isDemo = false, onThemeChange, onInspectPayload, onDeleteAllData, onReloadDemo }) => {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingData, setDeletingData] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteDone, setDeleteDone] = useState(false);

  const handleConfirmAccountWipe = async () => {
    if (deletingData) return;
    setDeletingData(true);
    setDeleteError('');
    setDeleteDone(false);
    try {
      await api.deleteAccountData();
      await onDeleteAllData();
      setConfirmDelete(false);
      setDeleteDone(true);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete health data.');
    } finally {
      setDeletingData(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-7 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-branchOpen">
            Data handling and controls
          </div>
          <h1 className="mt-1 font-serif text-[28px] text-t1 leading-tight">
            Privacy, Data Policy &amp; Ownership
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onInspectPayload}
            className="px-4 py-2 rounded-xl text-[12px] font-semibold"
            style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
          >
            Inspect "What the AI saw"
          </button>
          <DownloadAccountData />
        </div>
      </div>

      {/* 1. FIVE-LAYER PRIVACY ARCHITECTURE */}
      <div
        className="rounded-2xl p-5 space-y-4"
        style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
      >
        <div className="flex items-center gap-2 font-mono text-[10.5px] font-bold text-branchOpen">
          <Shield className="w-4 h-4" />
          <span>How RootTrace handles your data</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            { step: '01', title: 'Health imports', desc: 'Keeps supported readings and source details. Strips profile/PII fields and GPS routes on import.' },
            { step: '02', title: 'Evidence summaries', desc: 'Sends selected metrics and summary statistics for Claude drafts. Original readings stay in RootTrace.' },
            { step: '03', title: 'Local redaction', desc: 'Local rules and Presidio replace detected identifiers in text sent to Bedrock.' },
            { step: '04', title: 'Bedrock Guardrails', desc: 'Bedrock Ask and investigation drafts use the configured guardrail.' },
            { step: '05', title: 'Evidence checks', desc: 'Python checks Ask citations against approved evidence and calculates investigation scores from readings.' },
          ].map((l) => (
            <div
              key={l.step}
              className="rounded-xl p-3.5 space-y-1.5"
              style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
            >
              <div className="font-mono text-[10px] font-bold text-branchOpen">LAYER {l.step}</div>
              <div className="text-[13px] font-semibold text-t1">{l.title}</div>
              <p className="text-[11px] text-t3 leading-relaxed">{l.desc}</p>
            </div>
          ))}
        </div>
      </div>

      {/* 2. TRANSPARENT DATA POLICY TABLE */}
      <div
        className="rounded-2xl overflow-hidden"
        style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
      >
        <div className="px-5 py-3.5 border-b flex items-center justify-between" style={{ borderColor: 'var(--border)' }}>
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-branchOpen" />
            <h2 className="text-[14.5px] font-semibold text-t1">What each service receives</h2>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr style={{ backgroundColor: 'var(--s2)', borderBottom: '1px solid var(--border)' }}>
                <th className="py-2.5 px-5 font-mono text-[10px] uppercase text-t3">Service</th>
                <th className="py-2.5 px-5 font-mono text-[10px] uppercase text-t3">What It Receives</th>
                <th className="py-2.5 px-5 font-mono text-[10px] uppercase text-t3">Privacy Protection</th>
              </tr>
            </thead>
            <tbody className="divide-y text-[12px]" style={{ borderColor: 'var(--border)' }}>
              {[
                {
                  svc: 'RootTrace backend',
                  recv: 'Account details, health uploads, synced readings and investigation history.',
                  prot: 'PostgreSQL stores supported records and workspace history. Access to personal data requires your signed-in session.',
                },
                {
                  svc: 'Amazon Bedrock',
                  recv: 'Redacted questions and selected evidence. Drafts may include redacted context from earlier resolutions. Voice translation can send redacted text.',
                  prot: 'Redaction happens on the RootTrace backend before Bedrock receives the request.',
                },
                {
                  svc: 'Google Gemini',
                  recv: 'Prepared demo evidence for supported AI features, or redacted text for voice translation when Gemini is configured.',
                  prot: 'RootTrace prepares the request from the context needed by that feature.',
                },
                {
                  svc: 'Google Health',
                  recv: 'Requests for the health data you authorize when you connect Google Health.',
                  prot: 'You grant access through Google. RootTrace stores encrypted connection tokens.',
                },
                {
                  svc: 'ElevenLabs',
                  recv: 'Audio clips for transcription and redacted text for voice playback.',
                  prot: 'Transcription redacts detected identifiers from text before sending it to a translation provider.',
                },
                {
                  svc: 'Habit reminder automation',
                  recv: 'Your linked chat destination, habit target and message details when a reminder is sent.',
                  prot: 'RootTrace stores linked chat destinations encrypted and masks them in its reminder audit.',
                },
              ].map((row) => (
                <tr key={row.svc} style={{ borderColor: 'var(--border)' }}>
                  <td className="py-3 px-5 font-semibold text-t1 whitespace-nowrap">{row.svc}</td>
                  <td className="py-3 px-5 text-t2">{row.recv}</td>
                  <td className="py-3 px-5 text-t3">{row.prot}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. INTERACTIVE PRIVACY & SAFETY FAQS */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-branchOpen" />
          <h2 className="text-[15px] font-semibold text-t1">Privacy &amp; Safety FAQs</h2>
        </div>
        <div className="space-y-2.5">
          {PRIVACY_FAQS.map((faq, idx) => {
            const open = openFaq === idx;
            return (
              <div
                key={faq.q}
                className="rounded-xl overflow-hidden"
                style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
              >
                <button
                  type="button"
                  onClick={() => setOpenFaq(open ? null : idx)}
                  className="w-full px-5 py-3.5 flex items-center justify-between gap-4 text-left"
                >
                  <span className="text-[13px] font-semibold text-t1">{faq.q}</span>
                  {open ? (
                    <ChevronUp className="w-4 h-4 text-branchOpen shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-t3 shrink-0" />
                  )}
                </button>
                {open && (
                  <div
                    className="px-5 pb-4 pt-1 text-[12.5px] text-t2 leading-relaxed border-t"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    {faq.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. QUICK THEME PICKER + DANGER ZONE (1-CLICK DELETE) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pb-6">
        <div
          className="rounded-2xl p-5 space-y-3"
          style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
        >
          <div className="flex items-center gap-2 text-[14px] font-semibold text-t1">
            <Palette className="w-4 h-4 text-branchOpen" />
            <span>Quick Theme Switch</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {THEME_OPTIONS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onThemeChange(t.id)}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[11.5px] font-medium transition-all"
                style={{
                  backgroundColor: theme === t.id ? 'var(--s2)' : 'var(--bg)',
                  color: theme === t.id ? 'var(--branch-open)' : 'var(--t2)',
                  border: theme === t.id ? '1.2px solid var(--branch-open)' : '1px solid var(--border)',
                }}
              >
                <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: t.swatches[2] }} />
                <span>{t.name}</span>
              </button>
            ))}
          </div>
        </div>

        {isDemo ? (
          <div
            className="rounded-2xl p-5 flex flex-col justify-between gap-3"
            style={{
              backgroundColor: 'rgba(255, 77, 109, 0.06)',
              border: '1px solid rgba(255, 77, 109, 0.28)',
            }}
          >
            <div>
              <div className="flex items-center gap-2 font-mono text-[10.5px] font-bold text-change">
                <AlertTriangle className="w-4 h-4" />
                <span>LOCAL VIEW · RESET DEMO STATE</span>
              </div>
              <p className="mt-1 text-[12px] text-t2">
                Disconnects the active demo dataset in this browser view without altering server databases.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {!isDataConnected ? (
                <button
                  type="button"
                  onClick={onReloadDemo}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-[12px] font-semibold"
                  style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Restore 90-Day Demo Data
                </button>
              ) : !confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-[12px] font-semibold text-change"
                  style={{
                    backgroundColor: 'rgba(255, 77, 109, 0.12)',
                    border: '1px solid rgba(255, 77, 109, 0.42)',
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" /> Disconnect local view
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      void onDeleteAllData();
                      setConfirmDelete(false);
                    }}
                    className="px-4 py-2 rounded-xl text-[12px] font-semibold text-white"
                    style={{ backgroundColor: 'var(--change)' }}
                  >
                    Confirm Disconnect View
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-3 py-2 rounded-xl text-[12px] text-t2"
                    style={{ backgroundColor: 'var(--s2)' }}
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div
            className="rounded-2xl p-5 flex flex-col justify-between gap-3"
            style={{
              backgroundColor: 'rgba(255, 77, 109, 0.06)',
              border: '1px solid rgba(255, 77, 109, 0.28)',
            }}
          >
            <div>
              <div className="flex items-center gap-2 font-mono text-[10.5px] font-bold text-change">
                <AlertTriangle className="w-4 h-4" />
                <span>DANGER ZONE · PERMANENT DATA WIPE</span>
              </div>
              <p className="mt-1 text-[12px] text-t2">
                Permanently deletes all imported observations, change events, investigations, habits, and check-ins stored in your account. Your login stays active.
              </p>
              {deleteError && (
                <p role="alert" className="mt-2 font-mono text-[11px] text-change">
                  {deleteError}
                </p>
              )}
              {deleteDone && (
                <p role="status" className="mt-2 font-mono text-[11px] text-ok">
                  All health data in your account has been permanently deleted.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => {
                    setDeleteError('');
                    setDeleteDone(false);
                    setConfirmDelete(true);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-[12px] font-semibold text-change"
                  style={{
                    backgroundColor: 'rgba(255, 77, 109, 0.12)',
                    border: '1px solid rgba(255, 77, 109, 0.42)',
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete all my health data
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={deletingData}
                    onClick={() => {
                      void handleConfirmAccountWipe();
                    }}
                    className="px-4 py-2 rounded-xl text-[12px] font-semibold text-white disabled:opacity-50"
                    style={{ backgroundColor: 'var(--change)' }}
                  >
                    {deletingData ? 'Deleting health data…' : 'Yes, permanently delete all data'}
                  </button>
                  <button
                    type="button"
                    disabled={deletingData}
                    onClick={() => {
                      setConfirmDelete(false);
                      setDeleteError('');
                    }}
                    className="px-3 py-2 rounded-xl text-[12px] text-t2 disabled:opacity-50"
                    style={{ backgroundColor: 'var(--s2)' }}
                  >
                    Cancel
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
