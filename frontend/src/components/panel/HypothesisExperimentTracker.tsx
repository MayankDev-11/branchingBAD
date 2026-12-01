import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Lock,
  Play,
  RotateCcw,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { api } from '../../api';
import type {
  BranchDetailResponse,
  BranchHypothesis,
  BranchPrefill,
  ExperimentInfo,
  WorkspaceTest,
  WorkspaceTestProtocol,
} from '../../types';

export interface HypothesisExperimentTrackerProps {
  branch: BranchDetailResponse;
  hyp: BranchHypothesis;
  workspace: boolean;
  workspaceTests: WorkspaceTest[] | null;
  protocol: WorkspaceTestProtocol | null;
  loadingTests: boolean;
  testsError: string;
  activeTestOnBranch: WorkspaceTest | null;
  sproutedHabitBranch?: { branchId: string; title: string } | null;
  onTestsUpdated: (updated: WorkspaceTest) => void;
  onRetryLoadTests: () => void;
  onLockExperiment: (expId: string) => void;
  onJumpToRank: (rank: number) => void;
  onPromoteToHabit?: (prefill: BranchPrefill) => void;
  onSelectBranch?: (branchId: string) => void;
}

function buildSproutPrefill(
  branch: BranchDetailResponse,
  hyp: BranchHypothesis,
  sourceKnowledgeId: string,
  provenanceSummary: string,
): BranchPrefill {
  const label = hyp.label ?? hyp.text ?? '';
  const combined = `${branch.title} ${label} ${hyp.test}`.toLowerCase();

  if (combined.includes('caffeine') || combined.includes('4 pm')) {
    return {
      branchType: 'habit',
      title: 'Avoid caffeine after 4 PM every day',
      sourceBranchId: branch.id,
      sourceKnowledgeId,
      targetValue: 1,
      targetUnit: 'cutoff',
      targetMetric: 'caffeine_pm',
      targetOp: '<=',
      monitoredMetrics: ['caffeine_pm', 'sleep_min', 'hrv_ms'],
      provenanceSummary,
    };
  }
  if (combined.includes('lights out') || combined.includes('bedtime') || combined.includes('short sleep')) {
    return {
      branchType: 'habit',
      title: 'Lights out by 11:30 PM daily (target 7.5 hours sleep)',
      sourceBranchId: branch.id,
      sourceKnowledgeId,
      targetValue: 450,
      targetUnit: 'minutes',
      targetMetric: 'sleep_min',
      targetOp: '>=',
      monitoredMetrics: ['sleep_min', 'lights_out', 'hrv_ms', 'resting_hr_bpm'],
      provenanceSummary,
    };
  }
  if (combined.includes('water') || combined.includes('hydrat')) {
    return {
      branchType: 'habit',
      title: 'Drink 2.5L water daily at 10 AM',
      sourceBranchId: branch.id,
      sourceKnowledgeId,
      targetValue: 2500,
      targetUnit: 'ml',
      targetMetric: 'water_ml',
      targetOp: '>=',
      monitoredMetrics: ['water_ml', 'sleep_min', 'resting_hr_bpm'],
      provenanceSummary,
    };
  }
  if (combined.includes('screen') || combined.includes('phone')) {
    return {
      branchType: 'habit',
      title: 'Stop checking phone after 10 PM daily',
      sourceBranchId: branch.id,
      sourceKnowledgeId,
      targetValue: 1,
      targetUnit: 'cutoff',
      targetMetric: 'screen_late_min',
      targetOp: '<=',
      monitoredMetrics: ['screen_late_min', 'sleep_min', 'lights_out'],
      provenanceSummary,
    };
  }
  if (combined.includes('walk') || combined.includes('step') || combined.includes('exercise')) {
    return {
      branchType: 'habit',
      title: 'Walk 30 mins every morning',
      sourceBranchId: branch.id,
      sourceKnowledgeId,
      targetValue: 30,
      targetUnit: 'minutes',
      targetMetric: 'exercise_min',
      targetOp: '>=',
      monitoredMetrics: ['steps', 'exercise_min', 'resting_hr_bpm', 'sleep_min'],
      provenanceSummary,
    };
  }

  const cleanLabel = label.trim() || branch.title.trim();
  return {
    branchType: 'habit',
    title: `${cleanLabel} daily`,
    sourceBranchId: branch.id,
    sourceKnowledgeId,
    monitoredMetrics: ['sleep_min', 'resting_hr_bpm', 'hrv_ms'],
    provenanceSummary,
  };
}

function shortDate(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export const HypothesisExperimentTracker: React.FC<HypothesisExperimentTrackerProps> = ({
  branch,
  hyp,
  workspace,
  workspaceTests,
  protocol,
  loadingTests,
  testsError,
  activeTestOnBranch,
  sproutedHabitBranch = null,
  onTestsUpdated,
  onRetryLoadTests,
  onLockExperiment,
  onJumpToRank,
  onPromoteToHabit,
  onSelectBranch,
}) => {
  const [showLockCard, setShowLockCard] = useState(false);
  const [runFresh, setRunFresh] = useState(false);
  const [factorQuestionDraft, setFactorQuestionDraft] = useState('');
  const [outcomeQuestionDraft, setOutcomeQuestionDraft] = useState('');
  const [protocolOpen, setProtocolOpen] = useState(false);

  // Check-in studio state
  const [checkInDate, setCheckInDate] = useState('');
  const [exposedAnswer, setExposedAnswer] = useState<boolean | null>(null);
  const [outcomeAnswer, setOutcomeAnswer] = useState<boolean | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState('');

  const proposal = protocol?.proposals.find((p) => p.rank === hyp.rank) ?? null;

  const rankTests = workspace && workspaceTests
    ? workspaceTests.filter((t) => t.rank === hyp.rank)
    : [];
  const activeTest = rankTests.find((t) => t.status === 'active') ?? null;
  const latestClosedTest = rankTests.find((t) => t.status !== 'active') ?? null;

  useEffect(() => {
    setShowLockCard(false);
    setRunFresh(false);
    setConfirmCancel(false);
    setActionError('');
  }, [branch.id, hyp.rank]);

  useEffect(() => {
    if (proposal) {
      setFactorQuestionDraft(proposal.factor_question);
      setOutcomeQuestionDraft(proposal.outcome_question);
    } else {
      const label = hyp.label ?? hyp.text ?? 'this factor';
      setFactorQuestionDraft(`Did you follow or encounter "${label}" today?`);
      setOutcomeQuestionDraft(`Did the target outcome occur today?`);
    }
  }, [proposal, hyp.label, hyp.text]);

  useEffect(() => {
    if (activeTest) {
      setCheckInDate((prev) =>
        prev && prev >= activeTest.start_date && prev <= activeTest.latest_date
          ? prev
          : activeTest.latest_date,
      );
    }
  }, [activeTest]);

  // ── SEEDED / DEMO BRANCH PATH ─────────────────────────────────────────────
  if (!workspace) {
    const seededList: ExperimentInfo[] = branch.experiments?.length
      ? branch.experiments
      : branch.experiment
      ? [branch.experiment]
      : [];
    const exp = seededList.find((e) => e.hypothesis_rank === hyp.rank) ?? null;

    if (!exp) {
      return (
        <div
          className="mt-2 rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 text-[10.5px]"
          style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
        >
          <span className="font-mono text-t3">Untested hypothesis</span>
          <span className="text-t3 text-[10px]">Custom branches unlock N=1 check-in tests here</span>
        </div>
      );
    }

    const adherencePct = Math.min(100, Math.max(0, exp.adherence_pct ?? 0));
    const daysShown = Math.min(exp.days_elapsed, exp.duration_days);

    // State 4: Seeded Experiment Succeeded -> SPROUT UNLOCK
    if (exp.status === 'supported') {
      const sourceKnowledgeId = `exp:${exp.id}`;
      const provenance = `${exp.description} (${adherencePct}% adherence · ${daysShown}/${exp.duration_days} nights)`;
      return (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-2.5 rounded-xl p-3 space-y-2.5"
          style={{
            backgroundColor: 'rgba(16, 185, 129, 0.08)',
            border: '1px solid rgba(16, 185, 129, 0.45)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full font-mono text-[10px] font-semibold"
              style={{ backgroundColor: 'rgba(16, 185, 129, 0.18)', color: 'var(--ok)' }}
            >
              <CheckCircle2 className="w-3 h-3" />
              Experiment Succeeded
            </span>
            <span className="font-mono text-[10px] text-t2">
              {daysShown}/{exp.duration_days} nights · {adherencePct}% adherence
            </span>
          </div>

          <div
            className="rounded-lg p-2.5 space-y-1 text-[11px]"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
          >
            <div className="font-semibold text-t1">{exp.description}</div>
            <div className="font-mono text-[10px] text-t3">
              Locked rule: {exp.success_criterion}
            </div>
          </div>

          {sproutedHabitBranch ? (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-mono text-[10.5px] font-semibold"
                style={{
                  backgroundColor: 'rgba(16, 185, 129, 0.16)',
                  color: 'var(--ok)',
                  border: '1px solid rgba(16, 185, 129, 0.45)',
                }}
              >
                <Check className="w-3 h-3" />
                Habit Branch Active
              </span>
              {onSelectBranch && (
                <button
                  type="button"
                  onClick={() => onSelectBranch(sproutedHabitBranch.branchId)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-semibold"
                  style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
                >
                  <span>Open Habit Branch</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            onPromoteToHabit && (
              <button
                type="button"
                onClick={() =>
                  onPromoteToHabit(buildSproutPrefill(branch, hyp, sourceKnowledgeId, provenance))
                }
                className="w-full py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 text-[11.5px] font-semibold transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--ok)', color: '#04120c' }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Sprout Habit Branch →</span>
              </button>
            )
          )}
        </div>
      );
    }

    // State 3: Seeded Experiment Not Supported / Insufficient Data
    if (exp.status === 'not_supported' || exp.status === 'insufficient_data') {
      const isInsufficient = exp.status === 'insufficient_data';
      return (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-2.5 rounded-xl p-3 space-y-2"
          style={{
            backgroundColor: 'var(--bg)',
            border: isInsufficient
              ? '1px solid rgba(245, 158, 11, 0.4)'
              : '1px solid rgba(255, 77, 109, 0.35)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10px] font-semibold"
              style={{
                backgroundColor: isInsufficient
                  ? 'rgba(245, 158, 11, 0.14)'
                  : 'rgba(255, 77, 109, 0.14)',
                color: isInsufficient ? 'var(--amb)' : 'var(--change)',
              }}
            >
              {isInsufficient ? <AlertTriangle className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
              {isInsufficient ? 'Insufficient Data' : 'Not Supported'}
            </span>
            <span className="font-mono text-[10px] text-t3">
              {daysShown}/{exp.duration_days} nights · {adherencePct}% adherence
            </span>
          </div>
          <div className="text-[11px] text-t2">{exp.success_criterion}</div>
          <div className="flex items-center gap-1.5 font-mono text-[10px] text-t3 pt-1 border-t border-border">
            <Lock className="w-3 h-3 shrink-0" />
            <span>Habit sprouting locked — experiment did not confirm this hypothesis.</span>
          </div>
        </div>
      );
    }

    // State 2: Seeded Active Experiment
    if (exp.locked && exp.status === 'active') {
      return (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-2.5 rounded-xl p-3 space-y-2.5"
          style={{
            backgroundColor: 'rgba(20, 184, 166, 0.08)',
            border: '1px solid rgba(103, 232, 249, 0.40)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-subCyan">
              <span className="w-2 h-2 rounded-full bg-subCyan animate-pulse" />
              Active Experiment · Started {shortDate(exp.start_date)}
            </span>
            <button
              type="button"
              onClick={() => setProtocolOpen((v) => !v)}
              className="inline-flex items-center gap-0.5 font-mono text-[10px] text-t2 hover:text-t1"
            >
              <span>Protocol</span>
              {protocolOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>

          {protocolOpen && (
            <div
              className="rounded-lg p-2.5 text-[11px] text-t2 space-y-1"
              style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
            >
              <div className="font-semibold text-t1">{exp.description}</div>
              <div className="font-mono text-[10px]">Criterion: {exp.success_criterion}</div>
            </div>
          )}

          <div>
            <div
              className="w-full h-2 rounded-full overflow-hidden"
              style={{ backgroundColor: 'rgba(103, 232, 249, 0.16)' }}
            >
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.min(100, Math.round((daysShown / Math.max(1, exp.duration_days)) * 100))}%`,
                  backgroundColor: 'var(--sub-cyan)',
                }}
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between font-mono text-[10.5px] text-t2">
              <span>
                {daysShown} of {exp.duration_days} nights · {adherencePct}% adherence
              </span>
              <span className="text-subCyan uppercase">Locked</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 font-mono text-[10px] text-t3">
            <Lock className="w-3 h-3 shrink-0" />
            <span>Final verdict stays locked until completion. Advance the demo replay bar to evaluate.</span>
          </div>
        </div>
      );
    }

    // State 1: Seeded Draft Experiment (not yet locked)
    return (
      <div onClick={(e) => e.stopPropagation()} className="mt-2.5 space-y-2">
        <div
          className="rounded-lg px-2.5 py-2 flex items-center justify-between gap-2"
          style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
        >
          <span className="font-mono text-[10.5px] text-t3">Untested hypothesis</span>
          <button
            type="button"
            onClick={() => setShowLockCard((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-mono text-[10.5px] font-semibold"
            style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
          >
            <FlaskConical className="w-3 h-3" />
            <span>{showLockCard ? 'Hide Protocol' : 'Test This Hypothesis →'}</span>
          </button>
        </div>

        {showLockCard && (
          <div
            className="rounded-xl p-3 space-y-2.5"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
          >
            <div className="font-mono text-[10px] uppercase text-branchOpen font-semibold">
              N=1 Protocol Lock · {exp.duration_days}-Night Trial
            </div>
            <div className="text-[11.5px] font-medium text-t1">{exp.description}</div>
            <div className="text-[11px] text-t2">Success rule: {exp.success_criterion}</div>
            <div className="flex items-center gap-1.5 font-mono text-[10px] text-ok">
              <Lock className="w-3 h-3 shrink-0" />
              <span>Locked via PostgreSQL trigger — criteria cannot be changed mid-test</span>
            </div>
            <button
              type="button"
              onClick={() => onLockExperiment(exp.id)}
              className="w-full py-2 px-3 rounded-lg text-[11.5px] font-semibold flex items-center justify-center gap-1.5"
              style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Lock Protocol &amp; Start Tracker</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  // ── CUSTOM WORKSPACE BRANCH PATH ──────────────────────────────────────────
  if (loadingTests && workspaceTests === null) {
    return (
      <div
        className="mt-2.5 rounded-lg px-2.5 py-2 font-mono text-[10.5px] text-t3"
        style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
      >
        Loading experiment tracker…
      </div>
    );
  }

  if (testsError && workspaceTests === null) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="mt-2.5 rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]"
        style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
      >
        <span className="text-change truncate">{testsError}</span>
        <button
          type="button"
          onClick={onRetryLoadTests}
          className="font-mono text-[10px] text-branchOpen underline shrink-0"
        >
          Retry
        </button>
      </div>
    );
  }

  const runMutation = async (fn: () => Promise<WorkspaceTest>) => {
    setPending(true);
    setActionError('');
    try {
      const updated = await fn();
      onTestsUpdated(updated);
      setShowLockCard(false);
      setRunFresh(false);
      setConfirmCancel(false);
      setExposedAnswer(null);
      setOutcomeAnswer(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Experiment update failed.');
    } finally {
      setPending(false);
    }
  };

  // STATE 2 — Active Workspace Tracker
  if (activeTest) {
    const totalDays = activeTest.check_ins.length;
    const minTotal = activeTest.minimum_days;
    const minPerArm = activeTest.minimum_days_per_group;
    const exposedDays = activeTest.counts.exposed_days;
    const unexposedDays = activeTest.counts.unexposed_days;
    const needExposed = Math.max(0, minPerArm - exposedDays);
    const needControl = Math.max(0, minPerArm - unexposedDays);
    const needTotal = Math.max(0, minTotal - totalDays);
    const dateAlreadyLogged = activeTest.check_ins.some((c) => c.date === checkInDate);

    let armHint = '';
    if (needControl > 0) {
      armHint = `Log ${needControl} more Control (No) day${needControl === 1 ? '' : 's'} for a valid comparison`;
    } else if (needExposed > 0) {
      armHint = `Log ${needExposed} more Exposed (Yes) day${needExposed === 1 ? '' : 's'} for a valid comparison`;
    } else if (needTotal > 0) {
      armHint = `Log ${needTotal} more total day${needTotal === 1 ? '' : 's'} to unlock evaluation`;
    } else {
      armHint = 'Minimum N=1 protocol thresholds met — ready to evaluate.';
    }

    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="mt-2.5 rounded-xl p-3 space-y-3"
        style={{
          backgroundColor: 'rgba(20, 184, 166, 0.07)',
          border: '1px solid rgba(103, 232, 249, 0.42)',
        }}
      >
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-subCyan">
            <span className="w-2 h-2 rounded-full bg-subCyan animate-pulse" />
            Active Experiment · {shortDate(activeTest.start_date)}
          </span>
          <button
            type="button"
            onClick={() => setProtocolOpen((v) => !v)}
            className="inline-flex items-center gap-0.5 font-mono text-[10px] text-t2 hover:text-t1"
          >
            <span>Protocol</span>
            {protocolOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>

        {protocolOpen && (
          <div
            className="rounded-lg p-2.5 text-[11px] text-t2 space-y-1"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
          >
            <div className="font-semibold text-t1">{activeTest.factor}</div>
            <div className="leading-relaxed">{activeTest.plan}</div>
            <div className="font-mono text-[10px] text-t3">
              Threshold: ±{activeTest.threshold_points} pts between Exposed and Control rates
            </div>
          </div>
        )}

        {/* Three-Part Progress Telemetry */}
        <div className="space-y-2">
          <div>
            <div className="flex items-center justify-between font-mono text-[10px] text-t2 mb-1">
              <span>Total Progress</span>
              <span className="font-semibold text-t1">
                {totalDays} / {minTotal} days logged
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg)' }}>
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${Math.min(100, Math.round((totalDays / Math.max(1, minTotal)) * 100))}%`,
                  backgroundColor: totalDays >= minTotal ? 'var(--ok)' : 'var(--sub-cyan)',
                }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {/* Exposed Arm */}
            <div
              className="rounded-lg p-2 space-y-1.5"
              style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
            >
              <div className="flex items-center justify-between font-mono text-[9.5px]">
                <span className="text-t3 uppercase">Exposed (Yes)</span>
                <span className="font-semibold text-subCyan">
                  {exposedDays}/{minPerArm}d
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {Array.from({ length: minPerArm }).map((_, idx) => (
                  <span
                    key={idx}
                    className="h-1.5 rounded-full"
                    style={{
                      backgroundColor: idx < exposedDays ? 'var(--sub-cyan)' : 'var(--s2)',
                    }}
                  />
                ))}
              </div>
            </div>

            {/* Control Arm */}
            <div
              className="rounded-lg p-2 space-y-1.5"
              style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
            >
              <div className="flex items-center justify-between font-mono text-[9.5px]">
                <span className="text-t3 uppercase">Control (No)</span>
                <span className="font-semibold text-hyp">
                  {unexposedDays}/{minPerArm}d
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {Array.from({ length: minPerArm }).map((_, idx) => (
                  <span
                    key={idx}
                    className="h-1.5 rounded-full"
                    style={{
                      backgroundColor: idx < unexposedDays ? 'var(--hyp)' : 'var(--s2)',
                    }}
                  />
                ))}
              </div>
            </div>
          </div>

          <p className="text-[10.5px] font-mono text-t2">{armHint}</p>
        </div>

        {/* Dual-Row Daily Evidence Matrix */}
        {activeTest.check_ins.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center justify-between font-mono text-[9.5px] uppercase text-t3">
              <span>Daily Evidence Matrix (F / O)</span>
              <span>Immutable logs</span>
            </div>
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {activeTest.check_ins.map((entry) => (
                <div
                  key={entry.date}
                  title={`${entry.date}: Factor ${entry.exposed ? 'Yes' : 'No'} · Outcome ${entry.outcome ? 'Yes' : 'No'} (Locked in PostgreSQL)`}
                  className="shrink-0 rounded-lg px-2 py-1.5 flex flex-col items-center gap-1"
                  style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
                >
                  <span className="font-mono text-[8.5px] text-t3">{shortDate(entry.date)}</span>
                  <div className="flex flex-col gap-1 items-center">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{
                        backgroundColor: entry.exposed ? 'var(--sub-cyan)' : 'var(--border-strong)',
                      }}
                    />
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{
                        backgroundColor: entry.outcome ? 'var(--amb)' : 'var(--ok)',
                      }}
                    />
                  </div>
                  <Lock className="w-2.5 h-2.5 text-t3" />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* One-Tap Daily Check-In Studio */}
        {branch.status === 'open' && (
          <div
            className="rounded-lg p-2.5 space-y-2.5"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[9.5px] uppercase text-t3 font-semibold">
                One-Tap Daily Check-In
              </span>
              <input
                type="date"
                value={checkInDate}
                min={activeTest.start_date}
                max={activeTest.latest_date}
                disabled={pending}
                onChange={(e) => {
                  setCheckInDate(e.target.value);
                  setExposedAnswer(null);
                  setOutcomeAnswer(null);
                  setActionError('');
                }}
                className="rounded px-2 py-0.5 font-mono text-[10.5px] text-t1"
                style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border-strong)' }}
              />
            </div>

            {dateAlreadyLogged ? (
              <div className="flex items-center gap-1.5 text-[11px] text-ok font-mono py-1">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>✓ Logged for {shortDate(checkInDate)} (locked)</span>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2">
                  <div className="space-y-1">
                    <div className="text-[11px] text-t1 font-medium">{activeTest.factor_question}</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {[true, false].map((val) => {
                        const selected = exposedAnswer === val;
                        return (
                          <button
                            key={String(val)}
                            type="button"
                            disabled={pending}
                            onClick={() => setExposedAnswer(val)}
                            className="py-1 px-2 rounded-md font-mono text-[11px] font-semibold transition-all"
                            style={{
                              backgroundColor: selected ? 'rgba(103, 232, 249, 0.18)' : 'var(--s1)',
                              border: selected ? '1px solid var(--sub-cyan)' : '1px solid var(--border)',
                              color: selected ? 'var(--sub-cyan)' : 'var(--t2)',
                            }}
                          >
                            {val ? 'Yes' : 'No'}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[11px] text-t1 font-medium">{activeTest.outcome_question}</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {[true, false].map((val) => {
                        const selected = outcomeAnswer === val;
                        return (
                          <button
                            key={String(val)}
                            type="button"
                            disabled={pending}
                            onClick={() => setOutcomeAnswer(val)}
                            className="py-1 px-2 rounded-md font-mono text-[11px] font-semibold transition-all"
                            style={{
                              backgroundColor: selected ? 'rgba(245, 196, 81, 0.18)' : 'var(--s1)',
                              border: selected ? '1px solid var(--amb)' : '1px solid var(--border)',
                              color: selected ? 'var(--amb)' : 'var(--t2)',
                            }}
                          >
                            {val ? 'Yes' : 'No'}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={pending || !checkInDate || exposedAnswer === null || outcomeAnswer === null}
                  onClick={() => {
                    if (exposedAnswer === null || outcomeAnswer === null) return;
                    void runMutation(() =>
                      api.saveWorkspaceTestCheckIn(branch.id, activeTest.id, {
                        date: checkInDate,
                        exposed: exposedAnswer,
                        outcome: outcomeAnswer,
                      }),
                    );
                  }}
                  className="w-full py-1.5 px-3 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
                  style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
                >
                  <Lock className="w-3 h-3" />
                  <span>Log Immutable Check-In</span>
                </button>
              </>
            )}
          </div>
        )}

        {actionError && (
          <p role="alert" className="text-[11px] text-change font-medium">
            {actionError}
          </p>
        )}

        {/* Anti-Peeking Footer & Conclusion Controls */}
        <div className="space-y-2 pt-1 border-t border-border">
          <p className="font-mono text-[9.5px] text-t3">
            Final verdict stays locked until evaluation to prevent peeking bias.
          </p>
          {branch.status === 'open' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={pending || !activeTest.can_finish}
                title={
                  activeTest.can_finish
                    ? 'Compare Exposed vs Control groups'
                    : `Requires >= ${minTotal} days and >= ${minPerArm} days per group`
                }
                onClick={() => void runMutation(() => api.finishWorkspaceTest(branch.id, activeTest.id))}
                className="flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-semibold disabled:opacity-40"
                style={{
                  backgroundColor: activeTest.can_finish ? 'var(--ok)' : 'var(--s1)',
                  color: activeTest.can_finish ? '#04120c' : 'var(--t2)',
                  border: activeTest.can_finish ? 'none' : '1px solid var(--border)',
                }}
              >
                {activeTest.can_finish ? 'Evaluate & Conclude Test' : 'Evaluate (needs ≥7d & ≥3/arm)'}
              </button>
              {!confirmCancel && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => setConfirmCancel(true)}
                  className="py-1.5 px-2.5 rounded-lg text-[11px] font-medium text-t3 hover:text-t1"
                  style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
                >
                  Cancel Test
                </button>
              )}
            </div>
          )}

          {confirmCancel && (
            <div
              className="rounded-lg p-2.5 space-y-2 text-[11px] text-t2"
              style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
            >
              <p>Saved check-ins remain in history, and you can start a fresh test later.</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => void runMutation(() => api.cancelWorkspaceTest(branch.id, activeTest.id))}
                  className="px-2.5 py-1 rounded-md font-semibold text-change"
                  style={{ backgroundColor: 'rgba(255, 77, 109, 0.14)', border: '1px solid rgba(255, 77, 109, 0.35)' }}
                >
                  Confirm Cancel
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => setConfirmCancel(false)}
                  className="px-2.5 py-1 rounded-md text-t2"
                  style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
                >
                  Keep Testing
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // STATE 4 & STATE 3 — Latest Concluded Workspace Test (unless user opened Run Fresh Test)
  if (latestClosedTest && !runFresh) {
    const res = latestClosedTest.result;

    // STATE 4: Concluded Succeeded (direction === 'supported') -> SPROUT UNLOCK
    if (res && res.direction === 'supported') {
      const sourceKnowledgeId = `test:${latestClosedTest.id}`;
      const diffSign = res.difference_points >= 0 ? '+' : '';
      const provenance = `Confirmed by N=1 experiment (${diffSign}${res.difference_points} pts across ${latestClosedTest.check_ins.length} days)`;
      return (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-2.5 rounded-xl p-3 space-y-2.5"
          style={{
            backgroundColor: 'rgba(16, 185, 129, 0.08)',
            border: '1px solid rgba(16, 185, 129, 0.5)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full font-mono text-[10px] font-semibold"
              style={{ backgroundColor: 'rgba(16, 185, 129, 0.18)', color: 'var(--ok)' }}
            >
              <CheckCircle2 className="w-3 h-3" />
              Experiment Succeeded
            </span>
            <span className="font-mono text-[10px] font-bold text-ok">
              Δ = {diffSign}
              {res.difference_points} pts (≥{latestClosedTest.threshold_points} pt threshold)
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div
              className="rounded-lg p-2"
              style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
            >
              <div className="font-mono text-[9.5px] uppercase text-t3">Exposed</div>
              <div className="font-mono font-semibold text-t1 mt-0.5">
                {latestClosedTest.counts.exposed_outcomes}/{latestClosedTest.counts.exposed_days} ({res.exposed_rate}%)
              </div>
            </div>
            <div
              className="rounded-lg p-2"
              style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
            >
              <div className="font-mono text-[9.5px] uppercase text-t3">Control</div>
              <div className="font-mono font-semibold text-t1 mt-0.5">
                {latestClosedTest.counts.unexposed_outcomes}/{latestClosedTest.counts.unexposed_days} ({res.unexposed_rate}%)
              </div>
            </div>
          </div>

          <p className="text-[11px] text-t2 leading-relaxed">{res.summary}</p>

          {sproutedHabitBranch ? (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-mono text-[10.5px] font-semibold"
                style={{
                  backgroundColor: 'rgba(16, 185, 129, 0.16)',
                  color: 'var(--ok)',
                  border: '1px solid rgba(16, 185, 129, 0.45)',
                }}
              >
                <Check className="w-3 h-3" />
                Habit Branch Active
              </span>
              {onSelectBranch && (
                <button
                  type="button"
                  onClick={() => onSelectBranch(sproutedHabitBranch.branchId)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-semibold"
                  style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
                >
                  <span>Open Habit Branch</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            onPromoteToHabit && (
              <button
                type="button"
                onClick={() =>
                  onPromoteToHabit(buildSproutPrefill(branch, hyp, sourceKnowledgeId, provenance))
                }
                className="w-full py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 text-[11.5px] font-semibold transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--ok)', color: '#04120c' }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Sprout Habit Branch →</span>
              </button>
            )
          )}
        </div>
      );
    }

    // STATE 3: Concluded Not Supported / Insufficient Data / Cancelled
    const isWeakened = res?.direction === 'weakened';
    const isCancelled = latestClosedTest.status === 'cancelled';
    const diffSign = res && res.difference_points > 0 ? '+' : '';
    const canRetest =
      branch.status === 'open' && !activeTestOnBranch && Boolean(proposal) && (isCancelled || !isWeakened);

    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="mt-2.5 rounded-xl p-3 space-y-2.5"
        style={{
          backgroundColor: 'var(--bg)',
          border: isWeakened
            ? '1px solid rgba(255, 77, 109, 0.38)'
            : '1px solid rgba(245, 158, 11, 0.38)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10px] font-semibold"
            style={{
              backgroundColor: isWeakened ? 'rgba(255, 77, 109, 0.14)' : 'rgba(245, 158, 11, 0.14)',
              color: isWeakened ? 'var(--change)' : 'var(--amb)',
            }}
          >
            {isWeakened ? <XCircle className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
            {isCancelled ? 'Test Cancelled' : isWeakened ? 'Not Supported' : 'Insufficient Data'}
          </span>
          {res && (
            <span className="font-mono text-[10px] text-t3">
              Δ = {diffSign}
              {res.difference_points} pts (threshold ±{latestClosedTest.threshold_points})
            </span>
          )}
        </div>

        {res ? (
          <>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div
                className="rounded-lg p-2"
                style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
              >
                <div className="font-mono text-[9.5px] uppercase text-t3">Exposed</div>
                <div className="font-mono font-semibold text-t1 mt-0.5">
                  {latestClosedTest.counts.exposed_outcomes}/{latestClosedTest.counts.exposed_days} ({res.exposed_rate}%)
                </div>
              </div>
              <div
                className="rounded-lg p-2"
                style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
              >
                <div className="font-mono text-[9.5px] uppercase text-t3">Control</div>
                <div className="font-mono font-semibold text-t1 mt-0.5">
                  {latestClosedTest.counts.unexposed_outcomes}/{latestClosedTest.counts.unexposed_days} ({res.unexposed_rate}%)
                </div>
              </div>
            </div>
            <p className="text-[11px] text-t2">{res.summary}</p>
          </>
        ) : (
          <p className="text-[11px] text-t2">
            Ended early after {latestClosedTest.check_ins.length} logged day
            {latestClosedTest.check_ins.length === 1 ? '' : 's'}.
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-border">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-t3">
            <Lock className="w-3 h-3 shrink-0" />
            <span>Habit sprouting locked — experiment did not confirm this hypothesis.</span>
          </span>
          {canRetest && (
            <button
              type="button"
              onClick={() => {
                setRunFresh(true);
                setShowLockCard(true);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-mono text-[10.5px] font-semibold text-branchOpen"
              style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border-strong)' }}
            >
              <RotateCcw className="w-3 h-3" />
              <span>Run Fresh Test</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  // STATE 1 — Untested Workspace Hypothesis (or Run Fresh Test reopened)
  if (activeTestOnBranch && activeTestOnBranch.rank !== hyp.rank) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="mt-2.5 rounded-lg px-2.5 py-2 flex flex-wrap items-center justify-between gap-2"
        style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
      >
        <span className="font-mono text-[10px] text-t3">
          Finish active test on H{activeTestOnBranch.rank} first
        </span>
        <button
          type="button"
          onClick={() => onJumpToRank(activeTestOnBranch.rank)}
          className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-branchOpen hover:underline"
        >
          <span>Jump to active test</span>
          <ArrowRight className="w-3 h-3" />
        </button>
      </div>
    );
  }

  if (branch.status !== 'open') {
    return (
      <div
        className="mt-2.5 rounded-lg px-2.5 py-2 font-mono text-[10px] text-t3"
        style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
      >
        Branch closed — untested
      </div>
    );
  }

  if (!proposal) {
    return (
      <div
        className="mt-2.5 rounded-lg px-2.5 py-2 font-mono text-[10px] text-t3"
        style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
      >
        Needs a measurable factor and outcome to start a test
      </div>
    );
  }

  return (
    <div onClick={(e) => e.stopPropagation()} className="mt-2.5 space-y-2">
      <div
        className="rounded-lg px-2.5 py-2 flex items-center justify-between gap-2"
        style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
      >
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10.5px] text-t3">Untested hypothesis</span>
          {runFresh && (
            <button
              type="button"
              onClick={() => {
                setRunFresh(false);
                setShowLockCard(false);
              }}
              className="font-mono text-[10px] text-t3 underline"
            >
              View prior result
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowLockCard((v) => !v)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-mono text-[10.5px] font-semibold"
          style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
        >
          <Play className="w-3 h-3" />
          <span>{showLockCard ? 'Hide Protocol' : 'Test This Hypothesis →'}</span>
        </button>
      </div>

      {showLockCard && (
        <div
          className="rounded-xl p-3 space-y-2.5"
          style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] uppercase font-semibold text-branchOpen">
              N=1 Protocol Lock · H{hyp.rank}
            </span>
            <span className="font-mono text-[9.5px] text-t3">
              ≥{protocol?.minimum_days ?? 7}d · ≥{protocol?.minimum_days_per_group ?? 3}/arm · ±{protocol?.threshold_points ?? 10}pts
            </span>
          </div>

          <div className="space-y-2">
            <label className="block space-y-1">
              <span className="block font-mono text-[9.5px] uppercase text-t3">
                Factor Question (Yes / No)
              </span>
              <input
                type="text"
                value={factorQuestionDraft}
                onChange={(e) => setFactorQuestionDraft(e.target.value)}
                disabled={pending}
                className="w-full rounded-lg px-2.5 py-1.5 text-[11.5px] text-t1 focus:outline-none"
                style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border-strong)' }}
              />
            </label>
            <label className="block space-y-1">
              <span className="block font-mono text-[9.5px] uppercase text-t3">
                Outcome Question (Yes / No)
              </span>
              <input
                type="text"
                value={outcomeQuestionDraft}
                onChange={(e) => setOutcomeQuestionDraft(e.target.value)}
                disabled={pending}
                className="w-full rounded-lg px-2.5 py-1.5 text-[11.5px] text-t1 focus:outline-none"
                style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border-strong)' }}
              />
            </label>
          </div>

          <div className="flex items-center gap-1.5 font-mono text-[10px] text-ok">
            <Lock className="w-3 h-3 shrink-0" />
            <span>Locked via PostgreSQL trigger — criteria cannot be changed mid-test</span>
          </div>

          {actionError && (
            <p role="alert" className="text-[11px] text-change font-medium">
              {actionError}
            </p>
          )}

          <button
            type="button"
            disabled={pending}
            onClick={() =>
              void runMutation(() => api.startWorkspaceTest(branch.id, hyp.rank, proposal.factor))
            }
            className="w-full py-2 px-3 rounded-lg text-[11.5px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-45"
            style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>{pending ? 'Locking Protocol…' : 'Lock Protocol & Start Tracker'}</span>
          </button>
        </div>
      )}
    </div>
  );
};
