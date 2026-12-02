import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { animate, AnimatePresence, motion } from 'framer-motion';
import { api, USE_MOCK } from './api';
import { useAuth } from './auth/AuthContext';
import { Sidebar } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { GraphCanvas, type BranchClosure } from './components/graph/GraphCanvas';
import { InvestigationPanel } from './components/panel/InvestigationPanel';
import { RecordModal } from './components/modal/RecordModal';
import { NewBranchModal, type NewBranchPrefill } from './components/modal/NewBranchModal';
import { InsightsView } from './components/InsightsView';
import { HistoryReplayView } from './components/HistoryReplayView';
import { ObservabilityView } from './observability/ObservabilityView';
import { initialOnboardingStep, ONBOARDING_VIEWS, OnboardingTour, type OnboardingStep } from './components/OnboardingTour';
import {
  ConnectDataView,
  PrivacyView,
  ProfileView,
} from './components/SecondaryViews';
import type {
  AskResponse,
  BranchAction,
  BranchDetailResponse,
  ChangeEvent,
  CreateBranchInput,
  GraphBranch,
  GraphResponse,
  HabitConfig,
  HabitConfigInput,
  InsightsResponse,
  NavView,
  RecordDetailResponse,
  ThemeMode,
  WorkspaceHistoryEntry,
} from './types';

const VALID_THEMES: ThemeMode[] = ['slate-pro', 'teal', 'warm-neuro', 'lab-ivory', 'ppt-light'];

const PAGE_TRANSITION = {
  initial: { opacity: 0, y: 7 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -5 },
  transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] as const },
};

export const App: React.FC = () => {
  const { user } = useAuth();
  const isDemo = Boolean(user?.is_demo);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('roottrace_theme') as ThemeMode | null;
    return saved && VALID_THEMES.includes(saved) ? saved : 'ppt-light';
  });

  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 768
  );
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 768) {
        setSidebarCollapsed(true);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  const [tourStep, setTourStep] = useState(() => initialOnboardingStep(user?.id, isDemo));
  const [tourQuestionOpen, setTourQuestionOpen] = useState(false);
  // After Google's sign-in the backend redirects to /dashboard?connect=google&result=<code>:
  // open Data & help, show the result once, and clean the address bar.
  const [googleResult] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('connect') === 'google' ? params.get('result') ?? 'google_error' : null;
  });
  const [accountGoogleResult] = useState(() => new URLSearchParams(window.location.search).get('account_google'));
  const [activeView, setActiveView] = useState<NavView>(
    accountGoogleResult ? 'profile' : tourStep ? ONBOARDING_VIEWS[tourStep] : googleResult ? 'connect' : 'dashboard',
  );
  useEffect(() => {
    if (googleResult) window.history.replaceState(window.history.state, '', window.location.pathname);
  }, [googleResult]);
  useEffect(() => {
    if (!accountGoogleResult) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('account_google');
    window.history.replaceState(window.history.state, '', url);
  }, [accountGoogleResult]);
  useEffect(() => {
    if (user && tourStep) sessionStorage.setItem(`roottrace-onboarding:${user.id}`, tourStep);
  }, [user, tourStep]);
  const [searchQuery, setSearchQuery] = useState('');

  const [graph, setGraph] = useState<GraphResponse | null>(null);
  const [workspaceHistory, setWorkspaceHistory] = useState<WorkspaceHistoryEntry[]>([]);
  const [branchDetailsMap, setBranchDetailsMap] = useState<Record<string, BranchDetailResponse>>({});
  const [habitConfigsMap, setHabitConfigsMap] = useState<Record<string, HabitConfig>>({});
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const [selectedBranch, setSelectedBranch] = useState<BranchDetailResponse | null>(null);
  const [hypothesisFocus, setHypothesisFocus] = useState<{ rank: number; revision: number } | null>(null);
  const branchSelectionRequest = useRef(0);

  // Record counts come from GET /api/insights (computed in Python), never a hand-typed number.
  const [insights, setInsights] = useState<InsightsResponse | null>(null);
  const [isDataConnected, setIsDataConnected] = useState(true);
  const hasActiveData = isDemo ? isDataConnected : (insights?.coverage.total_observations ?? 0) > 0;
  const totalRecords = hasActiveData ? insights?.coverage.total_observations ?? 0 : 0;

  const [askResult, setAskResult] = useState<AskResponse | null>(null);
  const [askQuestion, setAskQuestion] = useState<string | null>(null);
  const [askMeta, setAskMeta] = useState<{
    mode?: 'direct_answer' | 'missing_data';
    reason?: string;
    suggestedQuestions?: string[];
    pendingBranchInput?: CreateBranchInput | null;
  } | null>(null);
  const [isAsking, setIsAsking] = useState(false);

  const [modalRecord, setModalRecord] = useState<RecordDetailResponse | null>(null);
  const [modalTab, setModalTab] = useState<'raw' | 'ai'>('raw');
  const [askAuditModalOpen, setAskAuditModalOpen] = useState(false);

  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [growingBranchId, setGrowingBranchId] = useState<string | null>(null);
  const [newBranchMode, setNewBranchMode] = useState<'manual' | 'voice'>('manual');
  const [newBranchPrefill, setNewBranchPrefill] = useState<NewBranchPrefill | null>(null);

  const [replaying, setReplaying] = useState(false);
  const [branchClosure, setBranchClosure] = useState<BranchClosure | null>(null);
  const closingBranch = useRef(false);
  const closureAnimation = useRef<ReturnType<typeof animate> | null>(null);
  const graphVisible = useRef(true);
  const dissolvedBranches = useRef(new Set<string>());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // An Ask failure keeps its question, so the banner's Retry re-asks it (not a page reload).
  const [askError, setAskError] = useState<{ message: string; question: string; retryable: boolean } | null>(null);
  const [savedDraftNotice, setSavedDraftNotice] = useState<{ branchId: string; message: string } | null>(null);
  const isGraphView = activeView === 'dashboard' || activeView === 'investigations';

  const endBranchAnimation = useCallback(() => {
    closureAnimation.current?.stop();
    closureAnimation.current = null;
    setBranchClosure(null);
  }, []);

  useEffect(() => {
    graphVisible.current = isGraphView;
    if (!isGraphView) endBranchAnimation();
    const onVisibilityChange = () => {
      if (document.hidden) endBranchAnimation();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      closureAnimation.current?.stop();
      closureAnimation.current = null;
    };
  }, [endBranchAnimation, isGraphView]);

  const applyGraph = useCallback((nextGraph: GraphResponse) => {
    setGraph({
      ...nextGraph,
      branches: nextGraph.branches.filter(({ id }) => !dissolvedBranches.current.has(id)),
    });
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('roottrace_theme', theme);
  }, [theme]);

  const syncHabitConfigs = useCallback(async (branches: GraphBranch[]) => {
    if (USE_MOCK) return;
    const habitIds = branches
      .filter((b) => b.branch_type === 'habit' && b.id.startsWith('br_custom_'))
      .map((b) => b.id);
    if (habitIds.length === 0) {
      setHabitConfigsMap({});
      return;
    }
    const results = await Promise.allSettled(habitIds.map((id) => api.getHabit(id)));
    const next: Record<string, HabitConfig> = {};
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value.configured) {
        next[r.value.branch_id] = r.value.config;
      }
    }
    setHabitConfigsMap(next);
  }, []);

  // Only the newest load may write state. Without this, a slow load that started before an upload or a
  // Google sync can finish after it and put the old "0 records" insights back, so the Connect data "!"
  // never clears even though the data is connected.
  const loadSeq = useRef(0);
  const loadInitialData = useCallback(async () => {
    const seq = ++loadSeq.current;
    const isLatest = () => seq === loadSeq.current;
    try {
      setErrorMsg(null);
      // Insights and workspace history load on their own so the graph always renders.
      const insightsRequest = api.getInsights().then((ins) => {
        if (isLatest()) setInsights(ins);
      });
      const historyRequest = api.getBranchHistory().then(async (history) => {
        setWorkspaceHistory(history);
        const workspaceDetails = await Promise.allSettled(history.map(({ id }) => api.getBranch(id)));
        setBranchDetailsMap((prev) => ({
          ...prev,
          ...Object.fromEntries(workspaceDetails.flatMap((result) =>
            result.status === 'fulfilled' ? [[result.value.id, result.value]] : []
          )),
        }));
      });
      const g = await api.getGraph();
      if (!isLatest()) {
        await insightsRequest; // a newer load owns the screen; just let this one's insights settle
        return;
      }
      applyGraph(g);
      const branchIds = g.branches.map((b) => b.id);
      if (branchIds.length > 0) {
        const details = await Promise.allSettled(branchIds.map((id) => api.getBranch(id)));
        setBranchDetailsMap((prev) => ({
          ...prev,
          ...Object.fromEntries(details.flatMap((result) =>
            result.status === 'fulfilled' ? [[result.value.id, result.value]] : []
          )),
        }));
      }
      setIsDataConnected(true);
      await Promise.all([insightsRequest, historyRequest, syncHabitConfigs(g.branches)]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load RootTrace data');
    }
  }, [applyGraph, syncHabitConfigs]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  const handleSelectBranch = useCallback(async (id: string, targetView?: NavView, rank: number | null = null) => {
    setAskResult(null);
    setAskQuestion(null);
    const request = ++branchSelectionRequest.current;
    setSelectedBranchId(id);
    setSelectedBranch((previous) => previous?.id === id ? previous : null);
    setHypothesisFocus((previous) => rank === null ? null : { rank, revision: (previous?.revision ?? 0) + 1 });
    if (targetView) {
      setActiveView(targetView);
    } else {
      setActiveView((prev) =>
        prev === 'dashboard' || prev === 'investigations' ? prev : 'investigations'
      );
    }
    try {
      const detail = await api.getBranch(id);
      if (request !== branchSelectionRequest.current) return;
      setSelectedBranch(detail);
      setBranchDetailsMap((prev) => ({ ...prev, [id]: detail }));
    } catch (err) {
      if (request === branchSelectionRequest.current) {
        setErrorMsg(err instanceof Error ? err.message : 'Investigation not found');
      }
    }
  }, []);

  const handleNavigate = (view: NavView) => {
    setActiveView(view);
    if (view === 'investigations') {
      const targetId =
        selectedBranchId ??
        graph?.branches.find((b) => b.status === 'open')?.id ??
        graph?.branches[0]?.id ??
        null;
      if (targetId) {
        handleSelectBranch(targetId, 'investigations');
      }
    } else if (view === 'dashboard') {
      ++branchSelectionRequest.current;
      setSelectedBranchId(null);
      setSelectedBranch(null);
      setAskResult(null);
    }
  };

  const handleTourStep = (step: OnboardingStep) => {
    setTourStep(step);
    setTourQuestionOpen(false);
    setActiveView(ONBOARDING_VIEWS[step]);
  };

  const finishTour = useCallback(() => {
    if (user) sessionStorage.removeItem(`roottrace-onboarding:${user.id}`);
    const url = new URL(window.location.href);
    url.searchParams.delete('onboarding');
    window.history.replaceState(window.history.state, '', url);
    setTourStep(null);
    setTourQuestionOpen(false);
    setActiveView('dashboard');
    setSelectedBranch(null);
    setSelectedBranchId(null);
  }, [user]);

  const handleOpenRecord = useCallback(async (recordId: string, tab: 'raw' | 'ai' = 'raw') => {
    try {
      const rec = await api.getRecord(recordId);
      setAskAuditModalOpen(false);
      setModalTab(tab);
      setModalRecord(rec);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load record');
    }
  }, []);

  const handleOpenAskAudit = useCallback(() => {
    setModalRecord(null);
    setModalTab('ai');
    setAskAuditModalOpen(true);
  }, []);

  const handleAskSubmit = async (question: string) => {
    setActiveView((prev) =>
      prev === 'dashboard' || prev === 'investigations' ? prev : 'dashboard'
    );
    setIsAsking(true);
    setAskResult(null);
    setAskMeta(null);
    setErrorMsg(null);
    setAskError(null);
    setAskQuestion(question);
    try {
      const res = await api.ask(selectedBranchId, question);
      setAskResult(res);
    } catch (err) {
      // The backend already retried Gemini 3 times; this banner's Retry asks the same question again.
      const status = err instanceof Error && 'status' in err ? Number(err.status) : 0;
      setAskError({
        message: err instanceof Error ? err.message : 'Ask request failed',
        question,
        retryable: !status || status >= 500 || status === 429,
      });
    } finally {
      setIsAsking(false);
    }
  };

  useEffect(() => {
    if (!growingBranchId) return;
    const endGrowth = window.setTimeout(() => setGrowingBranchId(null), 700);
    return () => window.clearTimeout(endGrowth);
  }, [growingBranchId]);

  const handleCreateBranch = async (
    input: CreateBranchInput,
    onSaved: () => void,
    habitConfig?: HabitConfigInput,
    skipPreflight = false,
  ) => {
    if (input.branch_type === 'investigation' && !skipPreflight && !USE_MOCK) {
      const preflight = await api.preflightBranch(input.title, input.branch_type);
      if ((preflight.mode === 'direct_answer' || preflight.mode === 'missing_data') && preflight.answer) {
        onSaved();
        setErrorMsg(null);
        setAskError(null);
        setAskQuestion(input.title);
        setAskResult(preflight.answer);
        setAskMeta({
          mode: preflight.mode,
          reason: preflight.reason,
          suggestedQuestions: preflight.suggested_questions,
          pendingBranchInput: input,
        });
        setActiveView((prev) =>
          prev === 'dashboard' || prev === 'investigations' ? prev : 'dashboard'
        );
        return;
      }
    }
    const { branch, detail, draft_error } = await api.createBranch(input);
    let notice: string | null = null;
    if (habitConfig) {
      try {
        const savedHabit = await api.saveHabit(branch.id, habitConfig);
        if (savedHabit.configured) {
          setHabitConfigsMap((prev) => ({ ...prev, [branch.id]: savedHabit.config }));
        }
      } catch {
        notice = "Branch saved. Habit settings could not be saved.";
      }
    }
    onSaved();
    try {
      const updatedGraph = await api.getGraph();
      applyGraph(updatedGraph);
      void syncHabitConfigs(updatedGraph.branches);
    } catch {
      setGraph((previous) => previous && ({
        ...previous,
        branches: [...previous.branches.filter(({ id }) => id !== branch.id), branch],
      }));
      notice ??= 'Branch saved. The full timeline refresh failed.';
    }
    setErrorMsg(notice);
    setSavedDraftNotice(draft_error ? { branchId: branch.id, message: draft_error } : null);
    const ensuredDetail: BranchDetailResponse = {
      ...detail,
      branch_type: detail.branch_type ?? branch.branch_type ?? input.branch_type,
    };
    setBranchDetailsMap((prev) => ({ ...prev, [branch.id]: ensuredDetail }));
    setGrowingBranchId(branch.id);
    setSelectedBranchId(branch.id);
    setSelectedBranch(ensuredDetail);
    ++branchSelectionRequest.current;
    setHypothesisFocus(null);
    setAskResult(null);
    setAskQuestion(null);
    setAskMeta(null);
    setActiveView('investigations');
    void api.getBranchHistory().then(setWorkspaceHistory).catch(() => {
      setErrorMsg((previous) => previous ?? 'Branch saved. Refresh if it does not appear in History.');
    });
  };

  const refreshBranchScore = useCallback((id: string) => {
    void api.getBranch(id).then((detail) => {
      setBranchDetailsMap((previous) => ({ ...previous, [id]: detail }));
      setSelectedBranch((previous) => previous?.id === id ? detail : previous);
    }).catch(() => {
      setErrorMsg('Test saved. Reopen the investigation to refresh its score.');
    });
  }, []);

  const handleBranchTransition = async (id: string, action: BranchAction, resolution?: string) => {
    if (closingBranch.current || replaying) throw new Error('The timeline is updating. Try again in a moment.');
    closingBranch.current = true;
    try {
      const { graph: updatedGraph, detail, history } = await api.transitionBranch(id, action, resolution);
      endBranchAnimation();
      if (action === 'dissolve') dissolvedBranches.current.add(id);
      applyGraph(updatedGraph);
      setWorkspaceHistory(history);
      setBranchDetailsMap((prev) => ({ ...prev, [id]: detail }));
      setSelectedBranchId((prev) => prev === id && action === 'dissolve' ? null : prev);
      setSelectedBranch((prev) => prev?.id === id ? action === 'resolve' ? detail : null : prev);
      if (graph && graphVisible.current && !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const closure = { id, action, previousGraph: graph, nextGraph: updatedGraph };
        setBranchClosure({ ...closure, progress: 0 });
        closureAnimation.current = animate(0, 1, {
          duration: action === 'dissolve' ? 0.56 : 0.78,
          ease: action === 'dissolve' ? 'easeOut' : 'easeInOut',
          onUpdate: (progress) => setBranchClosure({ ...closure, progress }),
          onComplete: endBranchAnimation,
        });
      }
    } finally {
      closingBranch.current = false;
    }
  };

  const handleLockExperiment = async (expId: string) => {
    try {
      const updated = await api.lockExperiment(expId);
      if (selectedBranch) {
        const nextBranch = { ...selectedBranch, experiment: updated };
        setSelectedBranch(nextBranch);
        setBranchDetailsMap((prev) => ({ ...prev, [nextBranch.id]: nextBranch }));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not lock experiment');
    }
  };

  const handleAdvanceDemo = async (days: number) => {
    if (!isDemo || replaying || closingBranch.current) return;
    setReplaying(true);
    try {
      setErrorMsg(null);
      const updatedGraph = await api.advanceClock(days);
      applyGraph(updatedGraph);
      const branchIds = updatedGraph.branches.map((b) => b.id);
      const [ins, branchResults] = await Promise.all([
        api.getInsights(),
        Promise.allSettled(branchIds.map((id) => api.getBranch(id))),
      ]);
      const refreshed = Object.fromEntries(
        branchResults.flatMap((result) =>
          result.status === 'fulfilled' ? [[result.value.id, result.value]] : []
        )
      );
      setBranchDetailsMap((prev) => ({ ...prev, ...refreshed }));
      setInsights(ins);
      if (selectedBranchId && refreshed[selectedBranchId]) {
        setSelectedBranch(refreshed[selectedBranchId]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to replay the experiment');
    } finally {
      setReplaying(false);
    }
  };

  const handleDeleteAllData = async () => {
    if (isDemo) {
      setIsDataConnected(false);
      return;
    }
    setSelectedBranchId(null);
    setSelectedBranch(null);
    setBranchDetailsMap({});
    setWorkspaceHistory([]);
    setAskResult(null);
    setAskQuestion(null);
    await loadInitialData();
  };

  const openNewBranch = useCallback((mode: 'manual' | 'voice', prefill: NewBranchPrefill | null = null) => {
    setNewBranchPrefill(prefill);
    setNewBranchMode(mode);
    setNewBranchOpen(true);
  }, []);

  const handleInvestigateChangeEvent = useCallback((ce: ChangeEvent) => {
    const formattedDate = new Date(`${ce.date}T00:00:00Z`).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
    const metricWord =
      ce.metric === 'sleep_min'
        ? 'sleep'
        : ce.metric === 'headache'
        ? 'headaches'
        : ce.metric.replace(/_(min|ml|bpm|ms|kcal|km|kg|db)$/i, '').replace(/_/g, ' ');
    const outcome: CreateBranchInput['outcome'] =
      ce.metric === 'sleep_min'
        ? 'sleep_min'
        : ce.metric === 'headache'
        ? 'headache'
        : 'auto';
    openNewBranch('manual', {
      branchType: 'investigation',
      title: `Why did my ${metricWord} change around ${formattedDate}?`,
      anchorDate: ce.date,
      outcome,
    });
  }, [openNewBranch]);

  const refreshGraphState = async () => {
    try {
      const updatedGraph = await api.getGraph();
      applyGraph(updatedGraph);
      void syncHabitConfigs(updatedGraph.branches);
      if (selectedBranchId) {
        const refreshedBranch = await api.getBranch(selectedBranchId);
        setSelectedBranch(refreshedBranch);
        setBranchDetailsMap((prev) => ({ ...prev, [selectedBranchId]: refreshedBranch }));
      }
    } catch {
      // Non-fatal background refresh after inline habit lifecycle change
    }
  };

  const isRightPanelOpen = Boolean(selectedBranch || askResult);
  const openCount = graph?.branches.filter((b) => b.status === 'open').length ?? 0;
  const changeCount = graph?.change_events.length ?? 0;

  // Keep Dashboard & Investigations under one shared key so React Flow never remounts when sliding the panel!
  const transitionKey =
    activeView === 'dashboard' || activeView === 'investigations'
      ? 'graph-workspace'
      : activeView;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-bg text-t1">
      <Sidebar
        collapsed={sidebarCollapsed}
        activeView={activeView}
        openCount={openCount}
        hasActiveData={hasActiveData}
        totalRecords={totalRecords}
        searchQuery={searchQuery}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onNavigate={handleNavigate}
        onSearchChange={setSearchQuery}
      />

      <div className="flex-1 min-w-0 flex flex-col h-screen">
        <Topbar
          activeView={activeView}
          changeCount={changeCount}
          openCount={openCount}
          totalRecords={totalRecords}
          dayCount={insights?.coverage.days ?? 0}
          isDataConnected={hasActiveData}
          isAsking={isAsking}
          onAskSubmit={handleAskSubmit}
          onOpenConnect={() => setActiveView('connect')}
        />

        {askError && !isAsking && (
          <div
            role="alert"
            className="px-5 py-2 flex items-center justify-between gap-4 text-[12px] font-mono"
            style={{
              backgroundColor: 'rgba(255, 77, 109, 0.14)',
              borderBottom: '1px solid rgba(255, 77, 109, 0.35)',
              color: 'var(--change)',
            }}
          >
            <span>{askError.message}</span>
            <span className="flex items-center gap-3 shrink-0">
              {askError.retryable && <button
                type="button"
                onClick={() => handleAskSubmit(askError.question)}
                className="underline font-semibold"
              >
                Retry question
              </button>}
              <button type="button" onClick={() => setAskError(null)} className="opacity-70 hover:opacity-100">
                Dismiss
              </button>
            </span>
          </div>
        )}

        {errorMsg && (
          <div
            className="px-5 py-2 flex items-center justify-between text-[12px] font-mono"
            style={{
              backgroundColor: 'rgba(255, 77, 109, 0.14)',
              borderBottom: '1px solid rgba(255, 77, 109, 0.35)',
              color: 'var(--change)',
            }}
          >
            <span>{errorMsg}</span>
            <button type="button" onClick={loadInitialData} className="underline font-semibold">
              Retry
            </button>
          </div>
        )}

        <main className="flex-1 min-h-0 flex overflow-hidden relative">
          <AnimatePresence mode="wait">
            <motion.div
              key={transitionKey}
              initial={PAGE_TRANSITION.initial}
              animate={PAGE_TRANSITION.animate}
              exit={PAGE_TRANSITION.exit}
              transition={PAGE_TRANSITION.transition}
              className="flex-1 min-w-0 h-full flex overflow-hidden"
            >
              {transitionKey === 'graph-workspace' ? (
                <>
                  <div className="flex-1 min-w-0 h-full">
                    {graph ? (
                      <GraphCanvas
                        graph={branchClosure?.previousGraph ?? graph}
                        insights={insights}
                        branchDetailsMap={branchDetailsMap}
                        selectedBranchId={selectedBranchId}
                        growingBranchId={growingBranchId}
                        isDemo={isDemo}
                        replaying={replaying}
                        branchClosure={branchClosure}
                        onSelectBranch={(id) => handleSelectBranch(id)}
                        onSelectFactor={(id, rank) => { void handleSelectBranch(id, 'investigations', rank); }}
                        onOpenRecord={handleOpenRecord}
                        onAdvanceDemo={handleAdvanceDemo}
                        onOpenNewBranch={(mode) => tourStep === 'investigate' ? setTourQuestionOpen(true) : openNewBranch(mode)}
                        onInvestigateChangeEvent={handleInvestigateChangeEvent}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center font-mono text-[12px] text-t3">
                        Growing RootTrace graph...
                      </div>
                    )}
                  </div>

                  {/* Smooth spring-free calibrated slide-in panel */}
                  <AnimatePresence>
                    {isRightPanelOpen && (
                      <motion.div
                        key="investigation-drawer"
                        initial={{ width: 0, opacity: 0.4 }}
                        animate={{ width: 448, opacity: 1 }}
                        exit={{ width: 0, opacity: 0 }}
                        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                        className="h-full overflow-hidden shrink-0"
                      >
                        <InvestigationPanel
                          isDemo={isDemo}
                          branch={selectedBranch}
                          askResult={askResult}
                          askQuestion={askQuestion}
                          askMeta={askMeta}
                          rangeStart={graph?.range.start}
                          insightDays={insights?.days}
                          onClose={() => {
                            ++branchSelectionRequest.current;
                            setSelectedBranchId(null);
                            setSelectedBranch(null);
                            if (activeView === 'investigations') setActiveView('dashboard');
                          }}
                          onClearAsk={() => {
                            setAskResult(null);
                            setAskQuestion(null);
                            setAskMeta(null);
                          }}
                          onAskSuggestion={(q) => { void handleAskSubmit(q); }}
                          onCreateBranchAnyway={
                            askMeta?.pendingBranchInput
                              ? () => {
                                  const pending = askMeta.pendingBranchInput;
                                  if (pending) {
                                    void handleCreateBranch(pending, () => {}, undefined, true);
                                  }
                                }
                              : undefined
                          }
                          onOpenRecord={handleOpenRecord}
                          onOpenAskAudit={handleOpenAskAudit}
                          onLockExperiment={handleLockExperiment}
                          onBranchTransition={handleBranchTransition}
                          onPromoteToHabit={(prefill) => openNewBranch('manual', prefill)}
                          onHabitChanged={() => { void refreshGraphState(); }}
                          habitConfigs={Object.values(habitConfigsMap)}
                          onSelectBranch={(id) => { void handleSelectBranch(id); }}
                          onTestChanged={refreshBranchScore}
                          hypothesisFocus={hypothesisFocus}
                          draftNotice={savedDraftNotice?.branchId === selectedBranch?.id ? savedDraftNotice?.message : undefined}
                          resolution={workspaceHistory.find(({ id }) => id === selectedBranch?.id)?.resolution ?? null}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              ) : activeView === 'insights' && insights ? (
                <div className="flex-1 min-w-0 h-full">
                  <InsightsView
                    insights={insights}
                    graph={graph}
                    onOpenRecord={handleOpenRecord}
                    onOpenGraphBranch={(id) => handleSelectBranch(id, 'investigations')}
                  />
                </div>
              ) : activeView === 'history' && graph ? (
                <div className="flex-1 min-w-0 h-full">
                  <HistoryReplayView
                    graph={graph}
                    workspaceHistory={workspaceHistory}
                    branchDetailsMap={branchDetailsMap}
                    insights={insights}
                    onOpenRecord={handleOpenRecord}
                    onJumpToBranch={(id) => handleSelectBranch(id, 'investigations')}
                  />
                </div>
              ) : activeView === 'profile' ? (
                <div className="flex-1 min-w-0 h-full">
                  <ProfileView
                    accountGoogleResult={accountGoogleResult}
                    theme={theme}
                    totalRecords={totalRecords}
                    insights={insights}
                    isDataConnected={hasActiveData}
                    onThemeChange={setTheme}
                    onGoConnect={() => setActiveView('connect')}
                  />
                </div>
              ) : activeView === 'observability' ? (
                <div className="flex-1 min-w-0 h-full">
                  <ObservabilityView />
                </div>
              ) : activeView === 'connect' ? (
                <div className="flex-1 min-w-0 h-full">
                  <ConnectDataView
                    googleResult={googleResult}
                    totalRecords={totalRecords}
                    insights={insights}
                    isDataConnected={hasActiveData}
                    isDemo={isDemo}
                    onReloadDemo={loadInitialData}
                    onDataChanged={loadInitialData}
                  />
                </div>
              ) : (
                <div className="flex-1 min-w-0 h-full">
                  <PrivacyView
                    theme={theme}
                    isDataConnected={hasActiveData}
                    isDemo={isDemo}
                    onThemeChange={setTheme}
                    onInspectPayload={handleOpenAskAudit}
                    onDeleteAllData={handleDeleteAllData}
                    onReloadDemo={loadInitialData}
                  />
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <RecordModal
        record={modalRecord}
        auditOnlyOpen={askAuditModalOpen}
        askContext={USE_MOCK ? askResult ?? api.getDefaultAskSample() : askResult}
        initialTab={modalTab}
        onClose={() => {
          setModalRecord(null);
          setAskAuditModalOpen(false);
        }}
      />

      <NewBranchModal
        open={newBranchOpen}
        initialMode={newBranchMode}
        timelineDate={graph?.range.end ?? new Date().toISOString().slice(0, 10)}
        prefill={newBranchPrefill}
        onClose={() => {
          setNewBranchOpen(false);
          setNewBranchPrefill(null);
        }}
        onCreate={handleCreateBranch}
      />
      {tourStep && (
        <OnboardingTour
          step={tourStep}
          onStep={handleTourStep}
          onFinish={finishTour}
          hasData={hasActiveData}
          questionOpen={tourQuestionOpen}
          onPreviewQuestion={() => setTourQuestionOpen(true)}
          onDataChanged={loadInitialData}
          googleResult={googleResult}
        />
      )}
    </div>
  );
};

export default App;
