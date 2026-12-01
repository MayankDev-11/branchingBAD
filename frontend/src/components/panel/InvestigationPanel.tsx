import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Info,
  Lock,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { api, synthesizeWithElevenLabs, USE_MOCK } from '../../api';
import { readAskAudit } from '../../askAudit';
import { VoiceControl, useVoicePreferences } from '../VoiceControl';
import { HabitPanel } from './HabitPanel';
import { HypothesisExperimentTracker } from './HypothesisExperimentTracker';
import {
  annotateHypothesisClaims,
  DEFAULT_RANGE_START,
  extractScoreBreakdown,
  type AnnotatedClaim,
  type ScoreBreakdown,
} from './evidenceMeta';
import type {
  AskResponse,
  BranchAction,
  BranchDetailResponse,
  BranchDraftContext,
  BranchHypothesis,
  BranchPrefill,
  HabitConfig,
  InsightsDay,
  WorkspaceTest,
  WorkspaceTestProtocol,
} from '../../types';

interface InvestigationPanelProps {
  isDemo: boolean;
  branch: BranchDetailResponse | null;
  askResult: AskResponse | null;
  askQuestion: string | null;
  rangeStart?: string;
  insightDays?: InsightsDay[];
  onClose: () => void;
  onClearAsk: () => void;
  onOpenRecord: (recordId: string, tab?: 'raw' | 'ai') => void;
  onOpenAskAudit?: () => void;
  onLockExperiment: (expId: string) => void;
  onBranchTransition: (id: string, action: BranchAction, resolution?: string) => Promise<void>;
  resolution: string | null;
  onGenerateDrafts: (id: string) => Promise<BranchDraftContext>;
  draftNotice?: string | null;
  focusedHypothesisRank?: number | null;
  onPromoteToHabit?: (prefill: BranchPrefill) => void;
  onHabitChanged?: () => void;
  habitConfigs?: HabitConfig[];
  onSelectBranch?: (branchId: string) => void;
}

const ConfidenceRing: React.FC<{ value: number; rank: number }> = ({ value, rank }) => {
  const r = 18;
  const circ = 2 * Math.PI * r;
  const dash = circ * (Math.min(100, Math.max(0, value)) / 100);
  const color = rank === 1 ? 'var(--ok)' : rank === 2 ? 'var(--amb)' : 'var(--change)';

  return (
    <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
      <svg className="w-12 h-12 -rotate-90" viewBox="0 0 44 44">
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke="var(--border)"
          strokeWidth="3.5"
        />
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="3.5"
          strokeDasharray={`${dash} ${circ}`}
          strokeLinecap="round"
        />
      </svg>
      <span className="absolute font-mono text-[10.5px] font-bold" style={{ color }}>
        {value}%
      </span>
    </div>
  );
};

function EvidenceDialog({ title, children, onClose }: {
  title: string;
  children: (close: () => void) => React.ReactNode;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      className="m-auto w-[min(36rem,calc(100%_-_2rem))] max-h-[85dvh] max-w-none overflow-y-auto rounded-2xl border border-border-strong bg-s1 p-0 text-t1 shadow-2xl backdrop:bg-black/50"
    >
      <div className="space-y-4 p-5">
        <header className="flex items-start justify-between gap-4">
          <h3 id={titleId} className="text-base font-semibold">{title}</h3>
          <button
            type="button"
            onClick={close}
            aria-label="Close evidence"
            className="shrink-0 rounded-full border border-border bg-s2 p-1.5 text-t2 hover:text-t1"
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        {children(close)}
      </div>
    </dialog>
  );
}

const MathExplainerPanel: React.FC<{
  breakdown: ScoreBreakdown;
  pairedDays?: number;
}> = ({ breakdown, pairedDays }) => {
  const headerText =
    breakdown.kind === 'unscored'
      ? 'WHY THERE IS NO SCORE YET'
      : `HOW THIS ${breakdown.score}% PATTERN SCORE IS CALCULATED`;

  return (
    <div
      className="rounded-xl p-3 space-y-2.5"
      style={{
        backgroundColor: 'var(--s1)',
        border: '1px solid var(--border-strong)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[9.5px] font-bold tracking-wider text-trunk">
          {headerText}
        </span>
      </div>

      {breakdown.kind === 'unscored' ? (
        <div className="space-y-2 text-[11.5px] leading-relaxed text-t2">
          {pairedDays !== undefined && (
            <p>When this draft was generated, <strong className="text-t1">{pairedDays}</strong>{' '}
              {pairedDays === 1 ? 'day had' : 'days had'} both the factor and outcome recorded.</p>
          )}
          <p>A score needs enough days with both readings and enough variation to compare the groups.</p>
        </div>
      ) : (
        <>
          {breakdown.kind === 'full' ? (
            <>
              <p className="text-[11.5px] leading-relaxed text-t1">
                {breakdown.clampedToZero ? (
                  <>
                    <strong>{breakdown.factorLabel}</strong> happened at least as often on{' '}
                    {breakdown.controlLabel} ({breakdown.controlPct}%) as on {breakdown.outcomeLabel} (
                    {breakdown.exposedPct}%), so the contrast score clamps to <strong>0%</strong>.
                  </>
                ) : (
                  <>
                    <strong>{breakdown.factorLabel}</strong> was recorded {breakdown.timing ?? 'before'}{' '}
                    <strong>{breakdown.exposedPct}%</strong> of your {breakdown.outcomeLabel}, compared to only{' '}
                    <strong>{breakdown.controlPct}%</strong> of your {breakdown.controlLabel} — a{' '}
                    <strong>+{breakdown.score} point</strong> separation.
                  </>
                )}
              </p>
              {breakdown.factorCondition && (
                <dl className="text-[11px] text-t2 space-y-1">
                  <div><dt className="inline font-semibold text-t1">Factor </dt><dd className="inline">{breakdown.factorCondition}</dd></div>
                  <div><dt className="inline font-semibold text-t1">Outcome </dt><dd className="inline">{breakdown.outcomeCondition}</dd></div>
                </dl>
              )}

              <div className="space-y-1.5 text-[11px]">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-t2 capitalize truncate">{breakdown.outcomeLabel}</span>
                    <span className="font-mono text-[10.5px] font-semibold text-t1 shrink-0">
                      {breakdown.k} of {breakdown.n} ({breakdown.exposedPct}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg)' }}>
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${breakdown.exposedPct}%`, backgroundColor: 'var(--trunk)' }}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-t2 capitalize truncate">{breakdown.controlLabel}</span>
                    <span className="font-mono text-[10.5px] font-semibold text-t1 shrink-0">
                      {breakdown.j} of {breakdown.m} ({breakdown.controlPct}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg)' }}>
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${breakdown.controlPct}%`, backgroundColor: 'var(--amb)' }}
                    />
                  </div>
                </div>

                <div
                  className="pt-1.5 mt-1 border-t flex items-center justify-between font-mono text-[10.5px]"
                  style={{ borderColor: 'var(--border)' }}
                >
                  <span className="text-t3">Contrast gap</span>
                  <span className="font-bold" style={{ color: breakdown.clampedToZero ? 'var(--t2)' : 'var(--ok)' }}>
                    {breakdown.clampedToZero ? '0%' : `+${breakdown.score}%`}
                  </span>
                </div>
              </div>
            </>
          ) : (
            <p className="text-[11.5px] leading-relaxed text-t2">
              This <strong className="text-t1">{breakdown.score}%</strong> score measures how much more often{' '}
              <strong className="text-t1">{breakdown.factorLabel}</strong> appeared on outcome days than on clear
              control days.
            </p>
          )}

          <div
            className="rounded-lg p-2.5 space-y-2 font-mono text-[10px]"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
          >
            <div className="text-[9px] font-bold tracking-wider text-t3">
              FORMULA · DETERMINISTIC PYTHON (NO AI GUESSING)
            </div>
            <div className="text-[11px] text-t1">
              Score = max(0, round(100 × ({' '}
              <span style={{ color: 'var(--trunk)' }}>k/n</span> −{' '}
              <span style={{ color: 'var(--amb)' }}>j/m</span> )))
            </div>

            {breakdown.kind === 'full' ? (
              <>
                <div className="space-y-1 text-[10px] leading-snug text-t2 font-sans">
                  <div>
                    <code className="font-mono font-bold" style={{ color: 'var(--trunk)' }}>
                      k (= {breakdown.k})
                    </code>
                    : {breakdown.outcomeLabel} where <strong>{breakdown.factorLabel}</strong> occurred
                  </div>
                  <div>
                    <code className="font-mono font-bold" style={{ color: 'var(--trunk)' }}>
                      n (= {breakdown.n})
                    </code>
                    : Total {breakdown.outcomeLabel} observed in this window
                  </div>
                  <div>
                    <code className="font-mono font-bold" style={{ color: 'var(--amb)' }}>
                      j (= {breakdown.j})
                    </code>
                    : {breakdown.controlLabel} where <strong>{breakdown.factorLabel}</strong> still occurred
                    (counterexamples)
                  </div>
                  <div>
                    <code className="font-mono font-bold" style={{ color: 'var(--amb)' }}>
                      m (= {breakdown.m})
                    </code>
                    : Total {breakdown.controlLabel} observed in this window
                  </div>
                </div>
                <div
                  className="pt-1.5 border-t text-[10.5px] text-t1"
                  style={{ borderColor: 'var(--border)' }}
                >
                  max(0, round(100 × ({breakdown.k}/{breakdown.n} − {breakdown.j}/{breakdown.m}))) ={' '}
                  <strong>{breakdown.score}%</strong>
                </div>
              </>
            ) : (
              <div className="space-y-1 text-[10px] leading-snug text-t2 font-sans">
                <div>
                  <code className="font-mono font-bold" style={{ color: 'var(--trunk)' }}>
                    k/n
                  </code>
                  : Fraction of outcome days with <strong>{breakdown.factorLabel}</strong>
                </div>
                <div>
                  <code className="font-mono font-bold" style={{ color: 'var(--amb)' }}>
                    j/m
                  </code>
                  : Fraction of clear control days with <strong>{breakdown.factorLabel}</strong>
                </div>
              </div>
            )}
          </div>

          <p className="text-[10.5px] leading-relaxed text-t3">
            Why this beats naive correlation: a habit that happens every day scores low if it also appears on clear
            days. High score = strong clue, not proof — lock a test below to verify.
          </p>
        </>
      )}
    </div>
  );
};

const ClaimCitations: React.FC<{
  annotated: AnnotatedClaim;
  collapseCitations?: boolean;
  showRawIds: boolean;
  onOpenRecord: (id: string) => void;
}> = ({ annotated, collapseCitations, showRawIds, onOpenRecord }) => {
  const [expandedCitations, setExpandedCitations] = useState(false);
  const { claim, isCounterexample, redundantCitations, chips } = annotated;
  const isNightClaim = /\bnights?\b|\bsleep\b/i.test(claim.text);
  const collapsible = redundantCitations || (collapseCitations && chips.length > 7);

  if (chips.length === 0) {
    return <p className="text-[11.5px] text-t1">{claim.text}</p>;
  }

  return (
    <div className="space-y-1.5">
      <p className="text-[11.5px] text-t1">{claim.text}</p>

      {collapsible && !expandedCitations ? (
        <button
          type="button"
          onClick={() => setExpandedCitations(true)}
          aria-expanded={false}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] text-t2 hover:text-t1 transition-colors"
          style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
        >
          <span>
            Based on {chips.length} logged {isNightClaim ? (chips.length === 1 ? 'night' : 'nights') : chips.length === 1 ? 'reading' : 'readings'} ▸
          </span>
        </button>
      ) : (
        <div className="space-y-1.5">
          {collapsible && (
            <button
              type="button"
              onClick={() => setExpandedCitations(false)}
              aria-expanded={true}
              className="inline-flex items-center gap-1 font-mono text-[9.5px] text-t3 hover:text-t1"
            >
              Hide citations ▾
            </button>
          )}
          <div className="flex flex-wrap gap-1.5">
            {chips.map((chip) => {
              const rawSuffix = chip.pairedCount > 0 ? ` +${chip.pairedCount}` : '';
              const label = showRawIds
                ? `${isCounterexample ? '⚠ ' : ''}${chip.dateLabel !== chip.primaryId ? `${chip.dateLabel} · ` : ''}${chip.primaryId}${rawSuffix}`
                : isCounterexample
                ? `⚠ ${chip.dateLabel}${chip.valueLabel ? ` · ${chip.valueLabel}` : ''} · Clear day`
                : `${chip.dateLabel}${chip.valueLabel ? ` · ${chip.valueLabel}` : ''}`;

              return (
                <button
                  key={`${chip.key}-${chip.primaryId}`}
                  type="button"
                  title={chip.tooltip}
                  onClick={() => onOpenRecord(chip.primaryId)}
                  className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium transition-transform hover:scale-105 ${
                    showRawIds ? 'font-mono font-semibold' : ''
                  }`}
                  style={
                    isCounterexample
                      ? {
                          backgroundColor: 'rgba(245, 158, 11, 0.10)',
                          color: 'var(--amb)',
                          border: '1px solid rgba(245, 158, 11, 0.45)',
                        }
                      : {
                          backgroundColor: 'var(--bg)',
                          color: showRawIds ? 'var(--evi)' : 'var(--t1)',
                          border: showRawIds
                            ? '1px solid rgba(56, 189, 248, 0.42)'
                            : '1px solid var(--border-strong)',
                        }
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>
          {chips.some((chip) => chip.pairedCount > 0) && (
            <details className="text-xs text-t2">
              <summary className="cursor-pointer">Show all cited records</summary>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[...new Set(claim.record_ids)].map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="rounded border border-border px-2 py-1 font-mono text-[10px] hover:text-branchOpen"
                    onClick={() => onOpenRecord(id)}
                  >
                    {id}
                  </button>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
};

const HypothesisCard: React.FC<{
  hyp: BranchHypothesis;
  defaultExpanded: boolean;
  testLabel?: string;
  rangeStart?: string;
  insightDays?: InsightsDay[];
  showRawIds: boolean;
  onOpenRecord: (id: string) => void;
  focused?: boolean;
  trackerSlot?: React.ReactNode;
}> = ({
  hyp,
  defaultExpanded,
  testLabel = 'Test',
  rangeStart = DEFAULT_RANGE_START,
  insightDays,
  showRawIds,
  onOpenRecord,
  focused = false,
  trackerSlot,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [evidenceDialog, setEvidenceDialog] = useState<'readings' | 'score' | null>(null);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused) {
      setExpanded(true);
      card.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [focused]);
  const pct = hyp.confidence;
  const breakdown = extractScoreBreakdown(hyp);
  const hasReadings = hyp.claims.some((claim) => claim.record_ids.length > 0);
  const factorLabel = hyp.label ?? hyp.text ?? 'Hypothesis';

  const mathTooltip =
    breakdown.kind === 'full'
      ? `${breakdown.exposedPct}% on ${breakdown.outcomeLabel} vs ${breakdown.controlPct}% on ${breakdown.controlLabel} — Click to see exact formula`
      : breakdown.kind === 'numeric_only'
      ? `Pattern score ${breakdown.score}% — Click to see exact formula`
      : 'Not enough tracked days to score yet — Click to see why';

  const borderColor =
    hyp.rank === 1
      ? 'rgba(16, 185, 129, 0.35)'
      : hyp.rank === 2
      ? 'rgba(245, 158, 11, 0.30)'
      : 'rgba(255, 77, 109, 0.28)';

  const badge =
    pct === undefined
      ? null
      : pct >= 60
      ? { label: 'Top finding', color: 'var(--ok)', bg: 'rgba(16,185,129,0.12)', icon: <Check className="w-3 h-3" /> }
      : pct >= 40
      ? { label: 'Moderate', color: 'var(--amb)', bg: 'rgba(245,158,11,0.12)', icon: <HelpCircle className="w-3 h-3" /> }
      : { label: 'Weak', color: 'var(--change)', bg: 'rgba(255,77,109,0.12)', icon: <X className="w-3 h-3" /> };

  return (
    <div
      ref={card}
      className="rounded-xl p-3.5 transition-colors"
      style={{ backgroundColor: 'var(--s2)', border: `1px solid ${borderColor}` }}
    >
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
          className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
        >
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center font-mono text-[11px] font-bold shrink-0 mt-0.5"
            style={{
              backgroundColor: 'rgba(167, 139, 250, 0.18)',
              color: 'var(--hyp)',
              border: '1px solid rgba(167, 139, 250, 0.45)',
            }}
          >
            {hyp.rank}
          </span>
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-[13.5px] font-semibold text-t1">
                {hyp.label ?? hyp.text}
              </span>
              {badge && <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold"
                style={{ backgroundColor: badge.bg, color: badge.color }}
              >
                {badge.icon}
                {badge.label}
              </span>}
            </span>
            {hyp.metric_label && <span className="mt-1 block text-[11px] text-t2">Metric · {hyp.metric_label}</span>}
          </span>
          {expanded ? (
            <ChevronUp className="mt-0.5 h-4 w-4 shrink-0 text-t3" aria-hidden="true" />
          ) : (
            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-t3" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          title={mathTooltip}
          aria-haspopup="dialog"
          onClick={() => setEvidenceDialog('score')}
          className="group flex shrink-0 flex-col items-center rounded-xl border border-transparent px-1.5 py-1 transition-colors hover:border-trunk hover:bg-s1"
        >
          {pct !== undefined && <ConfidenceRing value={pct} rank={hyp.rank} />}
          <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono text-[9px] text-t3 group-hover:text-t1">
            <span>{pct === undefined ? 'No score yet' : 'Pattern score'}</span>
            <Info className="h-2.5 w-2.5" aria-hidden="true" />
          </span>
        </button>
      </div>

      {expanded && hyp.test && (
        <div className="mt-3 space-y-2 border-t border-border pt-2.5 text-[11.5px] text-t2">
          <p className="font-semibold text-t1">{testLabel}</p>
          <p className="whitespace-pre-line leading-relaxed">{hyp.test}</p>
        </div>
      )}
      {trackerSlot}
      {hasReadings && (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setEvidenceDialog('readings')}
          className="mt-2 rounded-md px-1 py-1 text-xs font-semibold text-branchOpen hover:underline"
          aria-label={`View readings for ${factorLabel}`}
        >
          View readings
        </button>
      )}
      {evidenceDialog && (
        <EvidenceDialog
          title={`${factorLabel} · ${'Linked readings'}`}
          onClose={() => setEvidenceDialog(null)}
        >
          {(close) => evidenceDialog === 'score' ? (
            <MathExplainerPanel breakdown={breakdown} pairedDays={hyp.paired_days} />
          ) : (
            <div className="space-y-4">
              {annotateHypothesisClaims(hyp.claims, rangeStart, insightDays).map((item) => (
                <ClaimCitations
                  key={item.index}
                  annotated={item}
                  collapseCitations={true}
                  showRawIds={showRawIds}
                  onOpenRecord={(id) => {
                    close();
                    onOpenRecord(id);
                  }}
                />
              ))}
            </div>
          )}
        </EvidenceDialog>
      )}
    </div>
  );
};

export const InvestigationPanel: React.FC<InvestigationPanelProps> = ({
  isDemo,
  branch,
  askResult,
  askQuestion,
  rangeStart,
  insightDays,
  onClose,
  onClearAsk,
  onOpenRecord,
  onOpenAskAudit,
  onLockExperiment,
  onBranchTransition,
  resolution,
  onGenerateDrafts,
  draftNotice,
  focusedHypothesisRank,
  onPromoteToHabit,
  onHabitChanged,
  habitConfigs = [],
  onSelectBranch,
}) => {
  const [speakingSummary, setSpeakingSummary] = useState(false);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [audioReady, setAudioReady] = useState(false);
  const [audioMessage, setAudioMessage] = useState('');
  const branchAudio = useRef<HTMLAudioElement | null>(null);
  const playbackRequest = useRef(0);
  const {
    voiceKey,
    languageCode,
    presets,
    languages,
    totalLanguages,
    setVoiceKey,
    setLanguageCode,
  } = useVoicePreferences();
  const [action, setAction] = useState<BranchAction | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [actionError, setActionError] = useState('');
  const [closing, setClosing] = useState(false);

  const [draftContext, setDraftContext] = useState<BranchDraftContext | null>(null);
  const [draftRequestId, setDraftRequestId] = useState<string | null>(null);
  const [draftError, setDraftError] = useState<{ id: string; message: string } | null>(null);
  const [showRawIds, setShowRawIds] = useState(false);
  const [evidenceBranchId, setEvidenceBranchId] = useState<string | null>(null);
  const [localFocusedRank, setLocalFocusedRank] = useState<number | null>(focusedHypothesisRank ?? null);

  // Per-hypothesis workspace test state loaded once per workspace investigation branch
  const [workspaceTests, setWorkspaceTests] = useState<WorkspaceTest[] | null>(null);
  const [testProtocol, setTestProtocol] = useState<WorkspaceTestProtocol | null>(null);
  const [loadingTests, setLoadingTests] = useState(false);
  const [testsError, setTestsError] = useState('');
  const [testsRetryCount, setTestsRetryCount] = useState(0);


  useEffect(() => {
    setLocalFocusedRank(focusedHypothesisRank ?? null);
  }, [focusedHypothesisRank, branch?.id]);

  const workspaceBranchId = branch?.id.startsWith('br_custom_') ? branch.id : null;
  const currentDraftBranch = useRef(workspaceBranchId);
  currentDraftBranch.current = workspaceBranchId;
  useEffect(() => {
    let current = true;
    setDraftContext(null);
    if (workspaceBranchId) {
      void api.getBranchDraftContext(workspaceBranchId).then((context) => {
        if (current) setDraftContext(context);
      }).catch(() => {
        if (current) setDraftError({ id: workspaceBranchId, message: 'Could not load branch drafts.' });
      });
    }
    return () => { current = false; };
  }, [workspaceBranchId, branch?.status]);

  useEffect(() => {
    if (!workspaceBranchId || USE_MOCK || branch?.branch_type === 'habit') {
      setWorkspaceTests(null);
      setTestProtocol(null);
      setTestsError('');
      setLoadingTests(false);
      return;
    }
    let current = true;
    setLoadingTests(true);
    setTestsError('');
    const branchOpen = branch?.status === 'open';
    void Promise.all([
      api.getWorkspaceTests(workspaceBranchId),
      branchOpen ? api.getWorkspaceTestProtocol(workspaceBranchId) : Promise.resolve(null),
    ])
      .then(([tests, protocol]) => {
        if (!current) return;
        setWorkspaceTests(tests);
        setTestProtocol(protocol);
      })
      .catch((err) => {
        if (!current) return;
        setTestsError(err instanceof Error ? err.message : 'Could not load experiments.');
      })
      .finally(() => {
        if (current) setLoadingTests(false);
      });
    return () => {
      current = false;
    };
  }, [workspaceBranchId, branch?.branch_type, branch?.status, branch?.hypotheses, testsRetryCount]);

  useEffect(() => {
    setAction(null);
    setResolutionNote('');
    setActionError('');
    setEvidenceBranchId(null);
  }, [branch?.id, askResult]);


  useEffect(() => {
    const player = branchAudio.current;
    playbackRequest.current += 1;
    setSpeakingSummary(false);
    setLoadingAudio(false);
    setAudioReady(false);
    setAudioMessage('');
    if (player) {
      player.pause();
      player.removeAttribute('src');
      player.load();
    }
    return () => {
      playbackRequest.current += 1;
      if (player) {
        player.pause();
        player.removeAttribute('src');
        player.load();
      }
    };
  }, [branch, askResult, voiceKey, languageCode]);

  // 1. RED FLAG SAFETY SCREEN (blocks AI output completely)
  if (askResult?.red_flag) {
    return (
      <aside
        className="w-[448px] shrink-0 h-full overflow-y-auto p-6 flex flex-col justify-between"
        style={{
          backgroundColor: 'var(--s1)',
          borderLeft: '1px solid rgba(255, 77, 109, 0.45)',
        }}
      >
        <div
          className="rounded-2xl p-6 space-y-4"
          style={{
            backgroundColor: 'rgba(255, 77, 109, 0.09)',
            border: '1px solid rgba(255, 77, 109, 0.45)',
          }}
        >
          <ShieldAlert className="w-10 h-10 text-change" />
          <h2 className="font-serif text-[26px] text-t1 leading-tight">
            See a doctor now
          </h2>
          <p className="text-[13.5px] text-t2 leading-relaxed">
            One or more symptoms you described require in-person medical assessment. RootTrace
            stopped before contacting the AI and cannot evaluate or run experiments on emergency
            symptoms.
          </p>
          <p className="font-mono text-[12px] font-semibold text-change">
            Call 112 in an emergency or visit the nearest urgent clinic immediately.
          </p>
          <div className="pt-2 flex flex-col gap-2.5">
            <a
              href="https://www.google.com/maps/search/hospital+near+me"
              target="_blank"
              rel="noreferrer"
              className="w-full py-2.5 rounded-lg text-center text-[13px] font-semibold text-white"
              style={{ backgroundColor: 'var(--change)' }}
            >
              Find a clinic near you
            </a>
            <button
              type="button"
              onClick={onClearAsk}
              className="w-full py-2 rounded-lg text-[12.5px] font-medium text-t2 hover:text-t1"
              style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
            >
              Back to your data
            </button>
          </div>
        </div>
      </aside>
    );
  }

  // 2. ASK RESPONSE VIEW
  if (askResult && askQuestion) {
    const { provider } = readAskAudit(askResult.sent_to_ai);
    const hasEvidence = askResult.hypotheses.length > 0;
    return (
      <aside
        className="w-[448px] shrink-0 h-full overflow-y-auto flex flex-col"
        style={{
          backgroundColor: 'var(--s1)',
          borderLeft: '1px solid var(--border)',
        }}
      >
        <div
          className="sticky top-0 z-10 px-4 py-3.5 flex items-center justify-between gap-3"
          style={{ backgroundColor: 'var(--s1)', borderBottom: '1px solid var(--border)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClearAsk}
              className="w-8 h-8 rounded-full flex items-center justify-center text-t2 hover:text-t1 shrink-0"
              style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-mono text-[9.5px] text-branchOpen">
                <Sparkles className="w-3 h-3" />
                <span className="uppercase">
                  {provider ? `${provider} · Citation-checked` :
                    askResult.sent_to_ai ? 'Citation-checked' :
                    hasEvidence ? 'Python · Evidence checked' : 'Ask RootTrace'}
                </span>
              </div>
              <h2 className="font-serif italic text-[17px] text-t1 truncate">{askQuestion}</h2>
            </div>
          </div>

          <button
            type="button"
            disabled={!askResult.sent_to_ai}
            onClick={() => {
              const rid = askResult.hypotheses[0]?.claims[0]?.record_ids[0];
              if (rid) onOpenRecord(rid, 'ai');
              else onOpenAskAudit?.();
            }}
            className="px-2.5 py-1.5 rounded-lg font-mono text-[10px] font-semibold text-branchOpen shrink-0 disabled:opacity-40"
            style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border-strong)' }}
          >
            What AI saw
          </button>
        </div>

        <div className="p-4 space-y-3.5">
          {askResult.dropped_claims > 0 && (
            <div
              className="rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-[11.5px]"
              style={{
                backgroundColor: 'rgba(245, 158, 11, 0.10)',
                border: '1px solid rgba(245, 158, 11, 0.35)',
                color: 'var(--amb)',
              }}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {askResult.dropped_claims} AI claim removed — could not be verified against your
                records.
              </span>
            </div>
          )}

          {hasEvidence ? (
            <div className="flex items-center justify-between gap-2">
              <div className="font-mono text-[9.5px] uppercase tracking-wider text-t3">{isDemo ? 'Answer from demo evidence' : 'Answer from your data'}</div>
              <button
                type="button"
                aria-pressed={showRawIds}
                onClick={() => setShowRawIds((v) => !v)}
                className="px-2 py-0.5 rounded-full font-mono text-[9.5px] font-semibold transition-colors"
                style={{
                  backgroundColor: showRawIds ? 'rgba(20, 184, 166, 0.16)' : 'var(--s2)',
                  color: showRawIds ? 'var(--branch-open)' : 'var(--t3)',
                  border: showRawIds ? '1px solid var(--border-strong)' : '1px solid var(--border)',
                }}
              >
                {showRawIds ? 'Raw IDs' : 'Show IDs'}
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-border p-4">
              <h3 className="text-sm font-semibold text-t1">{isDemo ? 'No matching demo evidence' : 'No matching readings yet'}</h3>
              <p className="mt-2 text-[12px] leading-relaxed text-t2">
                Try asking “How much did I sleep last week?”, “What does water intake have to do with headaches?”,
                or “What should I do next?” on a demo investigation.
              </p>
            </div>
          )}

          {askResult.hypotheses.map((h) => (
            <HypothesisCard
              key={`${askQuestion}-${h.rank}`}
              hyp={h}
              defaultExpanded={true}
              testLabel="Next step"
              rangeStart={rangeStart}
              insightDays={insightDays}
              showRawIds={showRawIds}
              onOpenRecord={(rid) => onOpenRecord(rid, 'raw')}
            />
          ))}

          {hasEvidence && (
            <p className="pt-2 font-mono text-[10px] text-t3 leading-relaxed">
              Open a linked reading to inspect its source.
            </p>
          )}
        </div>
      </aside>
    );
  }

  if (!branch) return null;

  const workspace = branch.id.startsWith('br_custom_');
  const guidance = branch.guidance;
  const exp = branch.experiment;
  const adherencePct = Math.min(100, Math.max(0, exp?.adherence_pct ?? 0));
  const firstCitedId = branch.hypotheses[0]?.claims[0]?.record_ids[0] ?? branch.change_event?.record_ids[0];
  const startedOn = new Date(`${branch.start_date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

  const handleSpeakBranch = async () => {
    const player = branchAudio.current;
    if (!player || loadingAudio) return;
    if (!player.paused) {
      player.pause();
      return;
    }

    const request = ++playbackRequest.current;
    setAudioMessage('');
    if (!audioReady) {
      const top = branch.hypotheses[0];
      const spoken = top
        ? `Investigation: ${branch.title}. ${top.label ?? top.text}.${
            top.confidence === undefined ? '' : ` The pattern score is ${top.confidence} percent.`
          } ${top.claims[0]?.text ?? 'Not enough data yet.'}
          ${exp ? `Locked experiment: ${exp.description}. Adherence: ${adherencePct} percent.` : ''}`
        : `Investigation: ${branch.title}. Not enough data yet.`;
      setLoadingAudio(true);
      try {
        const url = await synthesizeWithElevenLabs(spoken, {
          voiceKey,
          languageCode,
          translate: languageCode !== 'en',
        });
        if (playbackRequest.current !== request) return;
        player.src = url;
        setAudioReady(true);
      } catch (error) {
        if (playbackRequest.current === request) {
          setAudioMessage(error instanceof Error ? error.message : 'ElevenLabs narration unavailable.');
        }
        return;
      } finally {
        if (playbackRequest.current === request) setLoadingAudio(false);
      }
    }

    try {
      await player.play();
    } catch (error) {
      if (playbackRequest.current === request) {
        setAudioMessage(error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Audio is ready. Press Play in the player to listen.'
          : 'The browser could not play this audio.');
      }
    }
  };

  const handleStopBranch = () => {
    const player = branchAudio.current;
    playbackRequest.current += 1;
    setLoadingAudio(false);
    setSpeakingSummary(false);
    if (player) {
      player.pause();
      player.currentTime = 0;
    }
  };

  // 3. STANDARD INVESTIGATION DETAIL PANEL (Matches Screenshot 02)
  const generateDrafts = async () => {
    const id = branch.id;
    setDraftError(null);
    setDraftRequestId(id);
    try {
      const context = await onGenerateDrafts(id);
      if (currentDraftBranch.current === id) setDraftContext(context);
    } catch (error) {
      setDraftError({ id, message: error instanceof Error ? error.message : 'Could not generate AI drafts.' });
    } finally {
      setDraftRequestId((current) => current === id ? null : current);
    }
  };

  const confirmTransition = async () => {
    if (!action || closing) return;
    setClosing(true);
    setActionError('');
    try {
      await onBranchTransition(branch.id, action, action === 'resolve' ? resolutionNote.trim() || undefined : undefined);
      setAction(null);
      setResolutionNote('');
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not close this branch.');
    } finally {
      setClosing(false);
    }
  };

  return (
    <aside
      className="w-[448px] shrink-0 h-full overflow-y-auto flex flex-col"
      style={{
        backgroundColor: 'var(--s1)',
        borderLeft: '1px solid var(--border)',
      }}
    >
      {/* Sticky Header */}
      <div
        className="sticky top-0 z-10 px-4 py-3.5 flex items-center justify-between gap-3"
        style={{ backgroundColor: 'var(--s1)', borderBottom: '1px solid var(--border)' }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="w-8 h-8 rounded-full flex items-center justify-center text-t2 hover:text-t1 shrink-0"
            style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="font-mono text-[9.5px] text-t3">
              {branch.branch_type === 'habit' ? 'Habit Branch' : 'Investigation'} ·{' '}
              {branch.status === 'open'
                ? `Open since ${startedOn}`
                : branch.status === 'inconclusive'
                ? 'Dissolved'
                : 'Concluded'}
            </div>
            <h2 className="font-serif italic text-[17.5px] text-t1 leading-snug truncate">
              {branch.title}
            </h2>
          </div>
        </div>

        <span
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0"
          style={{
            backgroundColor: 'rgba(20, 184, 166, 0.16)',
            color: 'var(--branch-open)',
            border: '1px solid var(--border-strong)',
          }}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-current" />
          {branch.status === 'open'
            ? 'Open'
            : branch.status === 'inconclusive'
            ? 'Dissolved'
            : workspace
            ? 'Resolved'
            : 'Concluded'}
        </span>
      </div>

      <div className="p-4 space-y-4">
        {guidance && (
          <section className="flex items-start gap-3 rounded-xl border border-border bg-s2 p-4" aria-labelledby="branch-guidance">
            <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amb" />
            <div className="min-w-0 space-y-2">
              <h3 id="branch-guidance" className="text-sm font-semibold text-t1">{guidance.title}</h3>
              <p className="whitespace-pre-line text-[12.5px] leading-relaxed text-t2">{guidance.message}</p>
            </div>
          </section>
        )}

        {workspace && resolution && (
          <div className="rounded-xl p-3.5" style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}>
            <h3 className="text-[12px] font-semibold text-ok">Resolution on the main timeline</h3>
            <p className="mt-1 break-words text-[12px] text-t1">{resolution}</p>
          </div>
        )}

        {workspace && branch.status === 'open' && (
          <section className="space-y-2 rounded-xl p-3.5" style={{ border: '1px solid var(--border)' }}>
            {action ? (
              <>
                {action === 'resolve' ? (
                  <label className="block space-y-1 text-[12px] font-semibold text-t1">
                    Resolution note (optional)
                    <textarea
                      value={resolutionNote}
                      onChange={(event) => setResolutionNote(event.target.value)}
                      maxLength={450}
                      rows={3}
                      placeholder="What did you learn, or why are you closing this?"
                      className="w-full rounded-lg border border-border bg-bg p-2 text-[12px] text-t1"
                    />
                  </label>
                ) : (
                  <p className="text-[12px] text-t2">Remove this branch from the live graph and keep it in History.</p>
                )}
                {actionError && <p role="alert" className="text-[12px] text-change">{actionError}</p>}
                <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
                  <button type="button" onClick={confirmTransition}
                    disabled={closing}
                    className="rounded-lg bg-s2 px-3 py-1.5 text-branchOpen disabled:opacity-40">
                    {closing ? 'Saving…' : action === 'resolve' ? 'Save to main timeline' : 'Confirm dissolve'}
                  </button>
                  <button type="button" onClick={() => setAction(null)} disabled={closing}
                    className="rounded-lg px-3 py-1.5 text-t2">Cancel</button>
                </div>
              </>
            ) : (
              <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
                <button type="button" onClick={() => setAction('resolve')}
                  className="rounded-lg bg-s2 px-3 py-1.5 text-branchOpen">Resolve branch</button>
                <button type="button" onClick={() => setAction('dissolve')}
                  className="rounded-lg bg-s2 px-3 py-1.5 text-t2">Dissolve branch</button>
              </div>
            )}
          </section>
        )}

        {workspace && !USE_MOCK && !guidance && branch.branch_type === 'habit' && (
          <HabitPanel
            key={branch.id}
            branchId={branch.id}
            branchTitle={branch.title}
            onBranchStatusChange={onHabitChanged}
          />
        )}

        {workspace && draftContext && ((!guidance && draftContext.can_generate) || draftContext.sent_to_ai) && (
          <section className="space-y-2 rounded-xl border border-border p-3.5">
            <h3 className="text-[12px] font-semibold text-t1">{draftContext.provider === 'bedrock' ? 'Claude drafts' : 'Gemini drafts'}</h3>
            <p className="text-[11.5px] leading-relaxed text-t2">
              {draftContext.provider === 'bedrock'
                ? 'Claude ranks suggested factors. RootTrace computes scores from the linked readings.'
                : 'Suggested factors and possible test results use synthetic demo evidence.'}
            </p>
            {!guidance && draftContext.can_generate && branch.status === 'open' && (
              <button type="button" onClick={generateDrafts} disabled={draftRequestId === branch.id}
                className="rounded-lg bg-s2 px-3 py-1.5 text-[11px] font-semibold text-branchOpen disabled:opacity-40">
                {draftRequestId === branch.id ? 'Generating drafts…' :
                  draftContext.sent_to_ai ? 'Regenerate drafts' : 'Generate drafts'}
              </button>
            )}
            {draftContext.sent_to_ai && (
              <details className="rounded-lg border border-border px-3 py-2 text-[11px] text-t2">
                <summary className="cursor-pointer font-semibold">What the AI saw</summary>
                <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {draftContext.sent_to_ai}
                </pre>
              </details>
            )}
          </section>
        )}
        {workspace && draftNotice && (
          <p role="status" className="rounded-lg border border-border bg-s2 p-3 text-xs leading-relaxed text-t2">{draftNotice}</p>
        )}
        {draftError?.id === branch.id && <p role="alert" className="text-[12px] text-change">{draftError.message}</p>}
        {workspace && !!draftContext?.related_resolutions.length && (
          <section className="space-y-2 rounded-xl border border-border p-3.5">
            <h3 className="text-[12px] font-semibold text-t1">Related local resolutions</h3>
            {draftContext.related_resolutions.map(({ id, title, date, note }) => (
              <div key={id} className="text-[11.5px] leading-relaxed text-t2">
                <p className="font-semibold text-t1">{title} · {date}</p>
                <p className="break-words">{note}</p>
              </div>
            ))}
          </section>
        )}
        {workspace && !guidance && branch.branch_type !== 'habit' && !branch.hypotheses.length && !draftContext?.can_generate && (
          <p className="text-[12px] text-t2">There is no supported comparison for this question. Try naming an outcome and a factor, for example, “Does late caffeine affect my sleep?”</p>
        )}

        {/* Triggering Change Event Banner */}
        {branch.change_event && (
          <div
            className="rounded-xl px-3.5 py-2.5 flex items-start gap-2.5"
            style={{
              backgroundColor: 'rgba(255, 77, 109, 0.08)',
              border: '1px solid rgba(255, 77, 109, 0.28)',
            }}
          >
            <AlertTriangle className="w-4 h-4 text-change shrink-0 mt-0.5" />
            <div>
              <div className="text-[11.5px] font-semibold text-change">Triggered by change event</div>
              <div className="text-[10.5px] text-t3 mt-0.5">
                {branch.change_event.label} · detected by PELT
              </div>
            </div>
          </div>
        )}

        {!guidance && (branch.evidence.length > 0 || branch.draft_summary) && (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setEvidenceBranchId(branch.id)}
            className="w-fit rounded-lg border border-border-strong bg-s2 px-3 py-2 text-xs font-semibold text-branchOpen"
          >
            Investigation evidence{branch.evidence.length > 0 ? ` · ${branch.evidence.length} ${branch.evidence.length === 1 ? 'reading' : 'readings'}` : ''}
          </button>
        )}

        {!guidance && branch.hypotheses.length > 0 && <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[9.5px] uppercase tracking-wider text-t3">
              {branch.branch_type === 'habit'
                ? 'Linked Baseline Readings'
                : `${branch.hypotheses.length} Competing Hypotheses`}
            </span>
            <div className="flex items-center gap-2">
              <VoiceControl
                isPlaying={speakingSummary}
                isLoading={loadingAudio}
                onPlayToggle={handleSpeakBranch}
                onStop={handleStopBranch}
                voiceKey={voiceKey}
                languageCode={languageCode}
                presets={presets}
                languages={languages}
                totalLanguages={totalLanguages}
                onChangeVoice={setVoiceKey}
                onChangeLanguage={setLanguageCode}
              />
              <button
                type="button"
                aria-pressed={showRawIds}
                onClick={() => setShowRawIds((v) => !v)}
                className="px-2 py-0.5 rounded-full font-mono text-[9.5px] font-semibold transition-colors whitespace-nowrap"
                style={{
                  backgroundColor: showRawIds ? 'rgba(20, 184, 166, 0.16)' : 'var(--s2)',
                  color: showRawIds ? 'var(--branch-open)' : 'var(--t3)',
                  border: showRawIds ? '1px solid var(--border-strong)' : '1px solid var(--border)',
                }}
              >
                {showRawIds ? 'Raw IDs' : 'Show IDs'}
              </button>
              <button
                type="button"
                disabled={!firstCitedId}
                onClick={() => firstCitedId && onOpenRecord(firstCitedId, 'ai')}
                className="font-mono text-[10px] font-semibold text-branchOpen hover:underline disabled:opacity-40 whitespace-nowrap"
              >
                What AI saw →
              </button>
            </div>
          </div>

          <audio
            ref={branchAudio}
            controls
            aria-label="ElevenLabs narration"
            className={audioReady ? 'w-full' : 'hidden'}
            onPlaying={() => setSpeakingSummary(true)}
            onPause={() => setSpeakingSummary(false)}
            onEnded={() => setSpeakingSummary(false)}
            onError={() => {
              setSpeakingSummary(false);
              setLoadingAudio(false);
              setAudioMessage('The browser could not play this audio.');
            }}
          />
          {audioMessage && (
            <p role="alert" className="text-[12px] font-medium text-change">
              {audioMessage}
            </p>
          )}

          {(() => {
            const seededList = branch.experiments?.length ? branch.experiments : exp ? [exp] : [];
            const activeTestOnBranch =
              workspace && workspaceTests ? workspaceTests.find((t) => t.status === 'active') ?? null : null;
            const hasSupportedHypothesis = workspace
              ? Boolean(
                  workspaceTests?.some((t) => t.status === 'completed' && t.result?.direction === 'supported'),
                )
              : seededList.some((e) => e.status === 'supported');

            const findSproutedForRank = (rank: number): { branchId: string; title: string } | null => {
              if (!habitConfigs.length) return null;
              let key = '';
              if (workspace && workspaceTests) {
                const win = workspaceTests.find(
                  (t) => t.rank === rank && t.status === 'completed' && t.result?.direction === 'supported',
                );
                if (win) key = `test:${win.id}`;
              } else {
                const winExp = seededList.find((e) => e.hypothesis_rank === rank && e.status === 'supported');
                if (winExp) key = `exp:${winExp.id}`;
              }
              if (!key) return null;
              const matched = habitConfigs.find(
                (cfg) => cfg.source_knowledge_id === key && cfg.status !== 'discontinued',
              );
              return matched ? { branchId: matched.branch_id, title: matched.habit_name } : null;
            };

            return (
              <>
                {branch.branch_type !== 'habit' && (
                  <div
                    className="rounded-xl px-3 py-2 flex items-center gap-2 text-[11px]"
                    style={
                      hasSupportedHypothesis
                        ? {
                            backgroundColor: 'rgba(16, 185, 129, 0.10)',
                            border: '1px solid rgba(16, 185, 129, 0.38)',
                            color: 'var(--ok)',
                          }
                        : {
                            backgroundColor: 'var(--s2)',
                            border: '1px solid var(--border)',
                            color: 'var(--t2)',
                          }
                    }
                  >
                    {hasSupportedHypothesis ? (
                      <Sparkles className="w-3.5 h-3.5 shrink-0 text-ok" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 shrink-0 text-t3" />
                    )}
                    <span>
                      {hasSupportedHypothesis
                        ? 'Confirmed finding ready — sprout a Habit Branch from the winning hypothesis below.'
                        : 'Run & confirm a hypothesis experiment below to unlock Habit Branch sprouting.'}
                    </span>
                  </div>
                )}

                {branch.hypotheses.map((hyp) => (
                  <HypothesisCard
                    key={`${branch.id}-${hyp.rank}`}
                    hyp={hyp}
                    defaultExpanded={hyp.rank === 1}
                    testLabel={workspace ? 'Proposed test' : 'Test'}
                    rangeStart={rangeStart}
                    insightDays={insightDays}
                    showRawIds={showRawIds}
                    onOpenRecord={(rid) => onOpenRecord(rid, 'raw')}
                    focused={localFocusedRank === hyp.rank}
                    trackerSlot={
                      branch.branch_type !== 'habit' ? (
                        <HypothesisExperimentTracker
                          branch={branch}
                          hyp={hyp}
                          workspace={workspace}
                          workspaceTests={workspaceTests}
                          protocol={testProtocol}
                          loadingTests={loadingTests}
                          testsError={testsError}
                          activeTestOnBranch={activeTestOnBranch}
                          sproutedHabitBranch={findSproutedForRank(hyp.rank)}
                          onTestsUpdated={(updated) =>
                            setWorkspaceTests((prev) => [
                              updated,
                              ...(prev ?? []).filter((item) => item.id !== updated.id),
                            ])
                          }
                          onRetryLoadTests={() => setTestsRetryCount((c) => c + 1)}
                          onLockExperiment={onLockExperiment}
                          onJumpToRank={(targetRank) => setLocalFocusedRank(targetRank)}
                          onPromoteToHabit={onPromoteToHabit}
                          onSelectBranch={onSelectBranch}
                        />
                      ) : undefined
                    }
                  />
                ))}
              </>
            );
          })()}
          {branch.draft_summary && (
            <section className="rounded-xl border border-border bg-s2 p-3.5">
              <h3 className="text-[12px] font-semibold text-t1">Investigation summary</h3>
              <p className="mt-1 text-[11.5px] leading-relaxed text-t2">{branch.draft_summary}</p>
            </section>
          )}
        </div>}

        {workspace && !USE_MOCK && !guidance && branch.branch_type === 'habit' && (
          <HabitPanel
            key={branch.id}
            branchId={branch.id}
            branchTitle={branch.title}
            onBranchStatusChange={onHabitChanged}
          />
        )}

        {!guidance && <div className="space-y-2 pb-4">
          <div className="font-mono text-[9.5px] uppercase tracking-wider text-t3">
            {branch.evidence.length} Evidence Records
          </div>

          {branch.evidence.map((ev) => {
            const stripeColor = ev.metric === 'water_ml' ? 'var(--sub-emerald)' : 'var(--evi)';
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => onOpenRecord(ev.id, 'raw')}
                className="w-full text-left rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 transition-all hover:translate-x-0.5"
                style={{
                  backgroundColor: 'var(--s2)',
                  border: '1px solid var(--border)',
                  borderLeft: `3.5px solid ${stripeColor}`,
                }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] font-bold" style={{ color: stripeColor }}>
                      {ev.id}
                    </span>
                    <span className="text-[12px] font-medium text-t1 truncate">
                      {ev.label} · {ev.date.slice(5)} · {ev.device}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 font-mono text-[9.5px] text-t3">
                    <ArrowRight className="w-3 h-3" />
                    <span>tap to view full record</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>}
        {evidenceBranchId === branch.id && (
          <EvidenceDialog title="Investigation evidence" onClose={() => setEvidenceBranchId(null)}>
            {(close) => (
              <div className="space-y-3">
                {branch.draft_summary && <p className="text-sm leading-relaxed text-t2">{branch.draft_summary}</p>}
                {branch.evidence.map((reading) => (
                  <button
                    key={reading.id}
                    type="button"
                    onClick={() => {
                      close();
                      onOpenRecord(reading.id, 'raw');
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-lg border border-border bg-s2 p-3 text-left hover:border-trunk"
                  >
                    <span>
                      <span className="block text-sm font-medium">{reading.label}</span>
                      <span className="text-xs text-t3">{reading.date} · {reading.device}{showRawIds ? ` · ${reading.id}` : ''}</span>
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-t3" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
          </EvidenceDialog>
        )}
      </div>
    </aside>
  );
};
