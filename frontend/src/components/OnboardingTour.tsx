import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Check, FileUp, GitBranch, Watch } from 'lucide-react';
import { api } from '../api';
import type { NavView } from '../types';
import { RootTraceMark, RootTraceWordmark } from './public/RootTraceMark';
import '../styles/onboarding.css';

export const ONBOARDING_STEPS = [
  'welcome', 'import', 'branching', 'insights', 'investigate', 'themes', 'ready',
] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export const ONBOARDING_VIEWS: Record<OnboardingStep, NavView> = {
  welcome: 'dashboard', import: 'connect', branching: 'dashboard', insights: 'insights',
  investigate: 'dashboard', themes: 'profile', ready: 'dashboard',
};

export function initialOnboardingStep(userId: string | undefined, isDemo: boolean): OnboardingStep | null {
  if (!userId || isDemo) return null;
  const saved = sessionStorage.getItem(`roottrace-onboarding:${userId}`);
  if (ONBOARDING_STEPS.includes(saved as OnboardingStep)) return saved as OnboardingStep;
  return new URLSearchParams(window.location.search).get('onboarding') === '1' ? 'welcome' : null;
}

const GUIDE = {
  import: {
    label: 'Import your data',
    title: 'Import your health data first.',
    description: 'Upload an Apple Health, Health Connect, or CSV export — or connect Fitbit / Pixel Watch in Data & help whenever you’re ready.',
  },
  branching: {
    label: 'Understand branching',
    title: 'Your health data connects the dots.',
    description: 'A branch groups a question or habit with related factors and evidence. Evidence Links shows where matching comparisons use the same readings.',
  },
  insights: {
    label: 'Explore trends',
    title: 'Explore your trends.',
    description: 'Insights shows how readings change over time. In the example, the shaded band marks the usual range and the line tracks individual nights.',
  },
  investigate: {
    label: 'Set up an investigation',
    title: 'Ask a question you can investigate.',
    description: 'Start a New Branch to compare tracked factors. Open a factor to review the readings and how its pattern score was calculated.',
  },
  themes: {
    label: 'Profile & themes',
    title: 'Your sources and workspace themes.',
    description: 'Profile shows your connected sources. Try a theme card to change the appearance of the graph, charts, and modals.',
  },
} as const;

function BranchDiagram({ links }: { links: boolean }) {
  return (
    <svg viewBox="0 0 420 142" className="rt-tour-diagram" role="img" aria-label="Example timeline with two health branches">
      <path d="M8 77H412" fill="none" stroke="var(--trunk)" strokeWidth="3" opacity=".7" />
      <path d="M74 77C116 77 107 35 157 35H291C310 35 304 17 337 17M291 35C310 35 304 56 337 56"
        fill="none" stroke="var(--branch-open)" strokeWidth="2" />
      <path d="M179 77C222 77 214 116 258 116H367" fill="none" stroke="var(--sub-cyan)" strokeWidth="2" />
      {links && <path d="M337 56C380 86 317 93 367 116" fill="none" stroke="var(--hyp)" strokeDasharray="5 4" strokeWidth="2" />}
      <g fill="var(--trunk)"><circle cx="74" cy="77" r="4" /><circle cx="157" cy="35" r="5" /><circle cx="337" cy="17" r="4" /><circle cx="337" cy="56" r="4" /></g>
      <g fill="var(--sub-cyan)"><circle cx="258" cy="116" r="5" /><circle cx="367" cy="116" r="4" /></g>
      <g fill="var(--t1)" fontSize="12" fontFamily="inherit">
        <text x="162" y="24">Afternoon headaches</text>
        <text x="343" y="22">Sleep</text>
        <text x="343" y="60">Water</text>
        <text x="265" y="105">Morning energy</text>
      </g>
    </svg>
  );
}

const EXAMPLE_TRENDS = {
  '7D': '16,85 61,69 104,76 146,41 189,56 233,36 280,48',
  '28D': '16,71 43,66 69,81 95,63 121,48 148,50 175,63 202,45 229,51 255,42 280,48',
  '90D': '16,101 40,93 65,98 88,81 112,83 136,66 160,73 184,58 208,63 232,47 256,52 280,48',
} as const;
type TrendRange = keyof typeof EXAMPLE_TRENDS;

export function OnboardingTour({
  step, onStep, onFinish, questionOpen, onPreviewQuestion, hasData, onDataChanged, googleResult,
}: {
  step: OnboardingStep;
  onStep: (step: OnboardingStep) => void;
  onFinish: () => void;
  questionOpen: boolean;
  onPreviewQuestion: () => void;
  hasData: boolean;
  onDataChanged: () => Promise<void>;
  googleResult: string | null;
}) {
  const panel = useRef<HTMLElement>(null);
  const appleFile = useRef<HTMLInputElement>(null);
  const [bounds, setBounds] = useState<DOMRect | null>(null);
  const [links, setLinks] = useState(false);
  const [range, setRange] = useState<TrendRange>('28D');
  const [connecting, setConnecting] = useState<'apple' | 'google' | null>(null);
  const [dataFeedback, setDataFeedback] = useState<{ error: boolean; message: string } | null>(() => googleResult
    ? { error: googleResult !== 'connected', message: googleResult === 'connected'
      ? 'Google Health connected.' : 'Google Health connection was incomplete. You can try again here.' }
    : null);
  const index = ONBOARDING_STEPS.indexOf(step);
  const guided = step !== 'welcome' && step !== 'ready';
  const guide = guided ? GUIDE[step] : null;

  const importAppleExport = async (file: File) => {
    setConnecting('apple');
    setDataFeedback(null);
    try {
      const result = await api.uploadHealthData(file, 'auto');
      await onDataChanged();
      const message = result.records_used > 0 ? (result.import_reason || 'Health data imported.')
        : result.already_present > 0 ? 'These health readings are already in your account.'
        : 'This file had no supported health readings.';
      setDataFeedback({ error: false, message });
    } catch (err) {
      setDataFeedback({ error: true, message: err instanceof Error ? err.message : 'Could not import this export.' });
    } finally {
      setConnecting(null);
    }
  };

  const connectGoogleHealth = async () => {
    setConnecting('google');
    setDataFeedback(null);
    try {
      window.location.assign(await api.googleHealthStart());
    } catch (err) {
      setDataFeedback({ error: true, message: err instanceof Error ? err.message : 'Could not open Google Health sign-in.' });
      setConnecting(null);
    }
  };

  useLayoutEffect(() => {
    let target: Element | null = null;
    let frame = 0;
    let settleFrame = 0;
    let cancelled = false;
    let resizeObs: ResizeObserver | null = null;
    const clearActive = () => {
      target?.removeAttribute('data-onboarding-active');
    };
    const readBox = (el: Element | null): DOMRect | null => {
      if (!el) return null;
      if (step === 'insights') {
        const range = document.createRange();
        range.selectNodeContents(el);
        const textBox = range.getBoundingClientRect();
        if (textBox.width > 0 && textBox.height > 0) return textBox;
      }
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.height > 0 ? box : null;
    };
    const measure = (): DOMRect | null => {
      const next = guided ? document.querySelector(`[data-onboarding-target="${step}"]`) : null;
      if (next !== target) {
        clearActive();
        resizeObs?.disconnect();
        resizeObs = null;
        target = next;
        if (target) {
          target.setAttribute('data-onboarding-active', step);
          target.scrollIntoView({ block: 'center', inline: 'nearest' });
          if (typeof ResizeObserver !== 'undefined') {
            resizeObs = new ResizeObserver(schedule);
            resizeObs.observe(target);
            if (target.parentElement) resizeObs.observe(target.parentElement);
          }
        }
      }
      const box = readBox(target);
      setBounds(box);
      return box;
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { measure(); });
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.querySelector('main') ?? document.body, { childList: true, subtree: true });
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    document.fonts?.ready.then(() => { if (!cancelled) schedule(); });

    // Track Framer Motion's 200ms PAGE_TRANSITION (y: 7 -> 0) until target stops moving.
    const startedAt = performance.now();
    let prevKey = '';
    let stableFrames = 0;
    const settle = () => {
      if (cancelled) return;
      const box = measure();
      const key = box
        ? `${Math.round(box.left * 2)},${Math.round(box.top * 2)},${Math.round(box.width * 2)},${Math.round(box.height * 2)}`
        : '';
      if (key && key === prevKey) {
        stableFrames += 1;
      } else {
        prevKey = key;
        stableFrames = 0;
      }
      if (performance.now() - startedAt < 500 && (stableFrames < 4 || performance.now() - startedAt < 260)) {
        settleFrame = requestAnimationFrame(settle);
      }
    };
    settle();

    return () => {
      cancelled = true;
      clearActive();
      resizeObs?.disconnect();
      observer.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(settleFrame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, [guided, step]);

  useEffect(() => { panel.current?.focus({ preventScroll: true }); }, [step]);

  // Keep keyboard focus within the guide and the one area being demonstrated.
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!connecting) onFinish();
      }
      if (event.key !== 'Tab') return;
      const target = guided ? document.querySelector(`[data-onboarding-target="${step}"]`) : null;
      const selector = 'button:not([disabled]), a[href], input:not([type="hidden"]):not([disabled])';
      const focusable = [
        ...Array.from(panel.current?.querySelectorAll<HTMLElement>(selector) ?? []),
        ...(target?.matches(selector) ? [target as HTMLElement] : []),
        ...Array.from(target?.querySelectorAll<HTMLElement>(selector) ?? []),
      ].filter((element) => element.getClientRects().length > 0);
      if (!focusable.length) return;
      const current = focusable.indexOf(document.activeElement as HTMLElement);
      const next = current < 0 ? (event.shiftKey ? focusable.length - 1 : 0)
        : (current + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
      event.preventDefault();
      focusable[next]?.focus();
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [connecting, guided, onFinish, step]);

  const spot = guided && bounds ? (() => {
    const cx = bounds.left + bounds.width / 2;
    const cy = bounds.top + bounds.height / 2;
    if (step === 'branching' || step === 'investigate') {
      // Transparent cutout padded softly around the button so the button's own outline & glow shine cleanly.
      const pad = 10;
      const width = bounds.width + pad * 2;
      const height = bounds.height + pad * 2;
      return {
        cx,
        cy,
        left: Math.max(0, cx - width / 2),
        top: Math.max(0, cy - height / 2),
        right: Math.min(window.innerWidth, cx + width / 2),
        bottom: Math.min(window.innerHeight, cy + height / 2),
        width,
        height,
        radius: 999,
        centered: true,
      };
    }
    if (step === 'insights') {
      const width = bounds.width + 32;
      const height = bounds.height + 16;
      return {
        cx,
        cy,
        left: Math.max(0, cx - width / 2),
        top: Math.max(0, cy - height / 2),
        right: Math.min(window.innerWidth, cx + width / 2),
        bottom: Math.min(window.innerHeight, cy + height / 2),
        width,
        height,
        radius: 16,
        centered: true,
      };
    }
    const padding = bounds.height > 80 ? 14 : 10;
    const left = Math.max(0, bounds.left - padding);
    const top = Math.max(0, bounds.top - padding);
    const right = Math.min(window.innerWidth, bounds.right + padding);
    const bottom = Math.min(window.innerHeight, bounds.bottom + padding);
    return {
      cx: (left + right) / 2,
      cy: (top + bottom) / 2,
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top,
      radius: bounds.height <= 48 ? 999 : 24,
      centered: false,
    };
  })() : null;
  const nextLabel = step === 'import' && !hasData ? 'Do this later'
    : step === 'themes' ? 'Finish guided steps' : 'Next';

  return createPortal(
    <div className={`rt-tour ${guided ? 'rt-tour--guided' : ''} ${step === 'themes' ? 'rt-tour--top' : ''}`}>
      {spot ? <>
        <div className="rt-tour-blocker" style={{ inset: '0 0 auto 0', height: spot.top }} />
        <div className="rt-tour-blocker" style={{ top: spot.top, left: 0, width: spot.left, height: spot.bottom - spot.top }} />
        <div className="rt-tour-blocker" style={{ top: spot.top, left: spot.right, right: 0, height: spot.bottom - spot.top }} />
        <div className="rt-tour-blocker" style={{ top: spot.bottom, right: 0, bottom: 0, left: 0 }} />
        <div
          className="rt-tour-spotlight"
          data-step={step}
          key={step}
          style={spot.centered ? {
            left: spot.cx,
            top: spot.cy,
            width: spot.width,
            height: spot.height,
            transform: 'translate(-50%, -50%)',
            borderRadius: spot.radius,
          } : {
            left: spot.left,
            top: spot.top,
            width: spot.width,
            height: spot.height,
            borderRadius: spot.radius,
          }}
        />
      </> : <div className="rt-tour-shade" style={{ inset: 0 }} />}
      <section
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal={!guided || undefined}
        aria-labelledby="rt-tour-title"
        className="rt-tour-panel"
        key={step}
      >
        <header className="rt-tour-header">
          <span className="rt-tour-brand"><RootTraceMark themed /><RootTraceWordmark /></span>
          {step !== 'ready' && <button className="rt-tour-quiet" type="button" onClick={onFinish}>Skip tutorial</button>}
        </header>
        <div className="rt-tour-kicker">
          {guide ? `${String(index).padStart(2, '0')} / 05 · ${guide.label}` : `${String(index + 1).padStart(2, '0')} / 07 · ${step === 'welcome' ? 'Your health, in context' : 'Your next chapter'}`}
        </div>
        <h1 id="rt-tour-title">{guide?.title ?? (step === 'welcome' ? 'Welcome to RootTrace.' : 'You’re ready to follow the evidence.')}</h1>
        <p>{guide?.description ?? (step === 'welcome'
          ? 'Bring your health records together, see patterns on a timeline, and follow the evidence behind each investigation.'
          : 'Import your records when you’re ready, or start with a question on your dashboard.')}</p>
        {(step === 'welcome' || step === 'branching' || step === 'ready') && (
          <div className="rt-tour-preview">
            <span className="rt-tour-kicker">Example timeline</span>
            <BranchDiagram links={step === 'ready' || links} />
            {step === 'branching' && (
              <button className="rt-tour-quiet" type="button" aria-pressed={links} onClick={() => setLinks((value) => !value)}>
                <GitBranch size={14} /> {links ? 'Hide sample evidence links' : 'Show sample evidence links'}
              </button>
            )}
          </div>
        )}
        {step === 'import' && <button className="rt-tour-quiet" type="button" disabled={!spot}
          onClick={() => document.querySelector<HTMLInputElement>('[data-onboarding-target="import"] input')?.click()}>
          <FileUp size={16} /> Choose a health data export
        </button>}
        {step === 'insights' && (
          <div className="rt-tour-preview">
            <div className="rt-tour-header">
              <span className="rt-tour-kicker">Sample sleep trend</span>
              <div className="rt-tour-ranges">
                {(Object.keys(EXAMPLE_TRENDS) as TrendRange[]).map((value) => <button key={value} type="button"
                  aria-pressed={range === value} onClick={() => setRange(value)}>{value}</button>)}
              </div>
            </div>
            <svg viewBox="0 0 300 108" role="img" aria-label={`Illustrative sleep chart over ${range}`}>
              <rect x="16" y="34" width="264" height="32" rx="6" fill="var(--trunk)" opacity=".15" />
              <polyline points={EXAMPLE_TRENDS[range]} stroke="var(--trunk)" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        )}
        {step === 'investigate' && (
          <div className="rt-tour-preview">
            <span className="rt-tour-kicker">Example question</span>
            {questionOpen ? <p>“How have my sleep patterns changed over the last three months?”</p>
              : <button type="button" className="rt-tour-quiet" onClick={onPreviewQuestion}>Preview a question</button>}
          </div>
        )}
        {step === 'ready' && (
          <div className="rt-tour-data">
            <div className="rt-tour-data-actions">
              <button type="button" className="rt-tour-data-action" disabled={connecting !== null}
                onClick={() => appleFile.current?.click()}>
                <FileUp size={18} />
                <span><strong>Upload health export</strong><small>Apple Health, Health Connect, or CSV</small></span>
              </button>
              <button type="button" className="rt-tour-data-action" disabled={connecting !== null} onClick={connectGoogleHealth}>
                <Watch size={18} />
                <span><strong>Connect Google Health</strong><small>Sync Fitbit or Pixel Watch</small></span>
              </button>
            </div>
            <input type="file" ref={appleFile} hidden accept=".zip,.xml,.csv" onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void importAppleExport(file);
            }} />
            {connecting && <p role="status">{connecting === 'apple' ? 'Importing your export…' : 'Opening Google sign-in…'}</p>}
            {dataFeedback && <p role={dataFeedback.error ? 'alert' : 'status'} data-error={dataFeedback.error}>
              {dataFeedback.message}
            </p>}
          </div>
        )}
        {guided && <div className="rt-tour-progress" aria-hidden="true">
          {ONBOARDING_STEPS.slice(1, -1).map((item, i) => <i key={item} data-active={i < index} />)}
        </div>}
        <footer className="rt-tour-footer">
          {step === 'ready' ? <>
            <button className="rt-tour-quiet" type="button" disabled={connecting !== null} onClick={() => onStep('welcome')}>Replay tour</button>
            <button className="rt-tour-primary" type="button" disabled={connecting !== null} onClick={onFinish}>Open dashboard <Check size={16} /></button>
          </> : <>
            {guided && <button className="rt-tour-quiet" type="button" onClick={() => onStep(ONBOARDING_STEPS[index - 1])}>
              <ArrowLeft size={16} /> Back
            </button>}
            <button className="rt-tour-primary" type="button" onClick={() => onStep(ONBOARDING_STEPS[index + 1])}>
              {guided ? nextLabel : 'Let’s explore'} <ArrowRight size={16} />
            </button>
          </>}
        </footer>
      </section>
    </div>, document.body
  );
}
