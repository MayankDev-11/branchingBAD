import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { RootTraceMark, RootTraceWordmark } from '../components/public/RootTraceMark';
import { EvidenceGraphPreview } from '../components/public/EvidenceGraphPreview';
import '../styles/roottrace-public.css';

// The demo's real lineage (seed 42): the same IDs and numbers the dashboard shows.
const LINEAGE_CHAIN = [
  {
    step: '01',
    chip: 'sl_0071 · apple_health_export.xml',
    meta: '5h 52m sleep on 3 Nov · raw record kept unchanged, SHA-256 source id',
    accent: 'var(--rl-accent-primary)',
  },
  {
    step: '02',
    chip: 'ce_1 · PELT change point',
    meta: 'Nights more than 2 MAD below the 30-day normal · sleep down 47 min',
    accent: 'var(--rl-accent-signal)',
  },
  {
    step: '03',
    chip: 'Hypothesis #1 · Short sleep',
    meta: '4 of 5 headache days followed nights under 6 h · 1 counterexample kept',
    accent: 'var(--rl-accent-primary)',
  },
  {
    step: '04',
    chip: 'exp_1 · Lights out 11:30 PM',
    meta: '10 nights · success rule locked by a database trigger before night 1',
    accent: 'var(--rl-accent-primary)',
  },
  {
    step: '05',
    chip: 'Read-only AI summary',
    meta: 'Explains verified counts only · uncited claims dropped in Python',
    accent: 'var(--rl-status-ok)',
  },
];

const NAV_ITEMS = [
  { href: '#evidence-graph', label: 'Evidence Graph' },
  { href: '#architecture', label: 'Memory Architecture' },
  { href: '#lineage', label: 'Lineage' },
  { href: '#local-first', label: 'Local-First' },
];

const NAVBAR_HEIGHT = 64;
let cancelGlide: (() => void) | null = null;

// Glide the window to `top` with our own animation, so it looks the same in every browser.
// Longer trips take a little longer (450–900 ms). Turning the wheel or touching the screen stops it.
const ARROW_DURATION_MS = 340;
const glideTo = (top: number, options: { durationMs?: number; onArrival?: () => void } = {}) => {
  cancelGlide?.();
  const start = window.scrollY;
  const distance = top - start;
  if (Math.abs(distance) < 2) {
    window.scrollTo(0, top);
    options.onArrival?.();
    return;
  }
  const duration = options.durationMs ?? Math.min(900, Math.max(450, Math.abs(distance) * 0.45));
  const startTime = performance.now();
  let frame = 0;

  const stop = () => {
    window.cancelAnimationFrame(frame);
    window.removeEventListener('wheel', stop);
    window.removeEventListener('touchstart', stop);
    window.removeEventListener('keydown', stop);
    cancelGlide = null;
  };
  const step = (now: number) => {
    const progress = Math.min(1, (now - startTime) / duration);
    window.scrollTo(0, start + distance * progress);
    if (progress < 1) frame = window.requestAnimationFrame(step);
    else {
      stop();
      options.onArrival?.();
    }
  };

  window.addEventListener('wheel', stop, { passive: true });
  window.addEventListener('touchstart', stop, { passive: true });
  window.addEventListener('keydown', stop);
  cancelGlide = stop;
  frame = window.requestAnimationFrame(step);
};

// Align section headings below the sticky navigation.
const scrollToSection = (event: React.MouseEvent<HTMLAnchorElement>, href: string, durationMs?: number) => {
  const target = document.querySelector<HTMLElement>(href);
  if (!target) return;
  event.preventDefault();
  window.history.replaceState(null, '', href);

  const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  // The sticky header is one row (64px) on desktop and two rows on phones; measure it.
  const headerHeight = document.querySelector('header')?.getBoundingClientRect().height ?? NAVBAR_HEIGHT;
  const top = Math.min(
    maxScroll,
    Math.max(0, target.getBoundingClientRect().top + window.scrollY - headerHeight),
  );
  glideTo(top, { durationMs });
};

// Fills the thin bar under the navbar as the page is scrolled (0% at the top, 100% at the bottom).
// Writes the transform directly so scrolling never re-renders the page.
const useScrollProgress = () => {
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      if (barRef.current) barRef.current.style.transform = `scaleX(${ratio})`;
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    // The page grows when the lineage panel opens, which changes the ratio without a scroll event.
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(document.body);

    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      resizeObserver.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return barRef;
};

export const LandingPage: React.FC = () => {
  const { user, loginDemo, logout } = useAuth();
  const navigate = useNavigate();
  const [lineageOpen, setLineageOpen] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);
  const [awayFromHero, setAwayFromHero] = useState(false);
  const heroRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => setAwayFromHero(entry.intersectionRatio < 0.25),
      { threshold: 0.25 },
    );
    if (heroRef.current) observer.observe(heroRef.current);
    return () => observer.disconnect();
  }, []);

  const openAccount = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const { pathname, search } = event.currentTarget;
    if (pathname !== '/auth') return;
    event.preventDefault();
    glideTo(0, { onArrival: () => navigate(pathname + search) });
  };

  const progressRef = useScrollProgress();
  useEffect(() => {
    if (!window.location.hash) window.scrollTo(0, 0);
    return () => cancelGlide?.();
  }, []);

  const handleJudgeDemo = async () => {
    setDemoError(null);
    setDemoLoading(true);
    try {
      await loginDemo();
      navigate('/dashboard');
    } catch (err) {
      setDemoError(err instanceof Error ? err.message : 'Unable to start demo session.');
    } finally {
      setDemoLoading(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
  };

  return (
    <div className="rl-scope min-h-screen flex flex-col">
      <section ref={heroRef} className="rt-home-hero" aria-labelledby="rt-home-title">
        <div className="rt-home-art" aria-hidden="true"><i /><i /><i /></div>
        <div className="rt-home-content">
          <p className="rt-home-kicker">Git for your body</p>
          <h1 id="rt-home-title"><span>Your body.</span> <span>Your evidence.</span></h1>
          <p className="rt-home-description">
            Turn the data your watch already collects into honest, structured experiments on your own body.
          </p>
          <div className="rt-home-actions">
            {user ? (
              <>
                <button type="button" className="rt-home-button" onClick={handleSignOut}>Sign out</button>
                <Link to="/dashboard" className="rt-home-button rt-home-button--primary">Open dashboard</Link>
              </>
            ) : (
              <>
                <Link onClick={openAccount} to="/auth?mode=signin" className="rt-home-button">Sign in</Link>
                <Link onClick={openAccount} to="/auth?mode=signup" className="rt-home-button rt-home-button--primary">Create account</Link>
              </>
            )}
          </div>
        </div>
        <a className="rt-scroll-control rt-scroll-down" href="#evidence-graph" onClick={event => scrollToSection(event, "#evidence-graph", ARROW_DURATION_MS)} aria-label="Scroll down to Evidence Graph"><ChevronDown /></a>
        <ul className="rt-home-promises">
          <li>Locked experiments</li>
          <li>Every claim cited</li>
          <li>See what the AI saw</li>
        </ul>
      </section>

      <header
        className="sticky top-0 z-30 border-b backdrop-blur-sm"
        style={{
          backgroundColor: 'rgba(247, 246, 242, 0.92)',
          borderColor: 'var(--rl-border-hairline)',
        }}
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="rt-brand text-[18px]" aria-label="RootTrace home">
            <RootTraceMark size={26} />
            <RootTraceWordmark />
          </Link>

          <nav aria-label="Primary sections" className="hidden md:flex items-center gap-7 text-[13.5px]">
            {NAV_ITEMS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={(event) => scrollToSection(event, item.href)}
                className="rl-nav-link"
              >
                {item.label}
              </a>
            ))}
          </nav>

          {/* Phones get shorter labels and padding so both buttons fit beside the logo. */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {user ? (
              <>
                <Link
                  to="/dashboard"
                  className="rl-btn-primary px-3 sm:px-4 py-2 text-[12.5px] sm:text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <span>
                    <span className="hidden sm:inline">Open </span>Dashboard
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="rl-btn-ghost px-3 sm:px-3.5 py-2 text-[12.5px] sm:text-[13px] font-medium whitespace-nowrap"
                >
                  Sign Out
                </button>
              </>
            ) : (
              <>
                <Link
                  onClick={openAccount} to="/auth?mode=signin"
                  className="rl-btn-ghost px-3 sm:px-4 py-2 text-[12.5px] sm:text-[13px] font-medium whitespace-nowrap"
                >
                  Sign In
                </Link>
                <Link
                  onClick={openAccount} to="/auth?mode=signup"
                  className="rl-btn-primary px-3 sm:px-4 py-2 text-[12.5px] sm:text-[13px] font-semibold whitespace-nowrap"
                >
                  New User
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Phones and small tablets: the section links in a second, sideways-scrolling row. */}
        <nav
          aria-label="Sections"
          className="md:hidden rl-no-scrollbar flex items-center gap-5 px-4 sm:px-6 h-10 overflow-x-auto whitespace-nowrap text-[13px] border-t"
          style={{ borderColor: 'var(--rl-border-hairline)' }}
        >
          {NAV_ITEMS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              onClick={(event) => scrollToSection(event, item.href)}
              className="rl-nav-link"
            >
              {item.label}
            </a>
          ))}
        </nav>

        {/* Scroll progress: fills left to right over the navbar's bottom border */}
        <div aria-hidden="true" className="absolute left-0 right-0 top-0 h-[2px] pointer-events-none">
          <div
            ref={progressRef}
            className="h-full origin-left"
            style={{ backgroundColor: 'var(--rl-accent-primary)', transform: 'scaleX(0)' }}
          />
        </div>
      </header>


      {awayFromHero && <button type="button" className="rt-scroll-control rt-scroll-up" aria-label="Back to top" onClick={() => glideTo(0, { durationMs: ARROW_DURATION_MS })}><ChevronUp /></button>}
      <main className="flex-1">
        {/* Interactive demo and existing product sections */}
        <section id="evidence-graph" className="scroll-mt-[104px] md:scroll-mt-16 max-w-6xl mx-auto px-4 sm:px-6 pt-12 pb-16 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            {/* Left Editorial Column (5 cols) */}
            <div className="lg:col-span-5 space-y-6">
              <div
                className="inline-flex items-center gap-2 px-3 py-1 rounded-full rl-mono text-[10.5px] font-medium tracking-wider"
                style={{
                  backgroundColor: 'var(--rl-bg-subtle)',
                  border: '1px solid var(--rl-border-hairline)',
                  color: 'var(--rl-accent-primary)',
                }}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ backgroundColor: 'var(--rl-accent-primary)' }}
                />
                LOCAL-FIRST PERSONAL HEALTH INTELLIGENCE
              </div>

              <h2
                className="rl-serif text-[46px] sm:text-[58px] leading-[1.03] tracking-[-0.015em]"
                style={{ color: 'var(--rl-ink-primary)' }}
              >
                Explore the evidence graph.
              </h2>

              <p
                className="text-[15.5px] sm:text-[16.5px] leading-[1.65]"
                style={{ color: 'var(--rl-ink-secondary)' }}
              >
                Synthesize wearable exports, daily habits, and notes into a living evidence
                graph—powered by deterministic change-point detection and a strictly read-only AI
                collaborator.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  onClick={openAccount} to={user ? '/dashboard' : '/auth?mode=signin'}
                  className="rl-btn-primary px-5 py-2.5 text-[13.5px] font-semibold inline-flex items-center gap-2"
                >
                  <span>{user ? 'Go to Dashboard' : 'Sign In to Dashboard'}</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  onClick={openAccount} to="/auth?mode=signup"
                  className="rl-btn-ghost px-5 py-2.5 text-[13.5px] font-semibold"
                >
                  Create New Account
                </Link>
              </div>

              <div className="pt-1 flex flex-col items-start gap-1.5">
                <button
                  type="button"
                  onClick={handleJudgeDemo}
                  disabled={demoLoading}
                  className="inline-flex items-center gap-1.5 text-[13px] font-medium rl-transition hover:underline disabled:opacity-60"
                  style={{ color: 'var(--rl-accent-primary)' }}
                >
                  <span>{demoLoading ? 'Starting demo workspace…' : 'Explore Judge Demo →'}</span>
                </button>
                {demoError && (
                  <p role="alert" className="text-[12px]" style={{ color: 'var(--rl-status-error)' }}>
                    {demoError}
                  </p>
                )}
              </div>

              <div
                className="pt-5 border-t grid grid-cols-2 gap-x-6 gap-y-4"
                style={{ borderColor: 'var(--rl-border-hairline)' }}
              >
                {[
                  { val: 'PostgreSQL', label: 'Structured health data store' },
                  { val: 'PELT + MAD', label: 'Deterministic stats' },
                  { val: 'Read-Only', label: 'AI write boundary' },
                  { val: '90+ Languages', label: 'ElevenLabs Scribe v3 · v4 Turbo (EN · हिन्दी · ಕನ್ನಡ)' },
                ].map((stat) => (
                  <div key={stat.label}>
                    <div className="rl-mono text-[12.5px] font-semibold" style={{ color: 'var(--rl-ink-primary)' }}>
                      {stat.val}
                    </div>
                    <div className="text-[11.5px] mt-0.5" style={{ color: 'var(--rl-ink-muted)' }}>
                      {stat.label}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right Interactive Evidence Graph Preview (7 cols) */}
            <div className="lg:col-span-7">
              <EvidenceGraphPreview />
            </div>
          </div>
        </section>

        {/* 3. THREE-TIER MEMORY ARCHITECTURE */}
        <section
          id="architecture"
          className="scroll-mt-[104px] md:scroll-mt-16 border-t py-16 lg:py-20"
          style={{ borderColor: 'var(--rl-border-hairline)', backgroundColor: 'var(--rl-bg-surface)' }}
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-10">
            <div className="max-w-2xl space-y-3">
              <div className="rl-mono text-[11px] uppercase tracking-[0.14em]" style={{ color: 'var(--rl-accent-primary)' }}>
                Memory Architecture
              </div>
              <h2 className="rl-serif text-[36px] sm:text-[42px] leading-[1.1]" style={{ color: 'var(--rl-ink-primary)' }}>
                Three tiers separated by math, not prompts.
              </h2>
              <p className="text-[15px] leading-relaxed" style={{ color: 'var(--rl-ink-secondary)' }}>
                Raw exports stay immutable. Statistical routines compute baselines and regime shifts
                before any language model is consulted.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {[
                {
                  num: '01 / Observational History',
                  body: 'Health readings and daily notes stored in your workspace.',
                  detail: 'Apple Health imports deduplicate source records and normalize units while keeping source and quality details.',
                },
                {
                  num: '02 / Hypotheses',
                  body: 'Deterministic change-point detection flags real shifts against your personal baseline.',
                  detail: 'Rolling 30-day median + MAD thresholds isolate genuine shifts and track competing explanations.',
                },
                {
                  num: '03 / Experiments',
                  body: 'Structured N=1 trials linking behavioral changes back to physiological outcomes.',
                  detail: 'Success criteria lock before tracking starts. Python evaluates the results.',
                },
              ].map((tier) => (
                <div
                  key={tier.num}
                  className="p-6 rounded-[12px] flex flex-col justify-between gap-4"
                  style={{
                    backgroundColor: 'var(--rl-bg-canvas)',
                    border: '1px solid var(--rl-border-hairline)',
                  }}
                >
                  <div className="space-y-3">
                    <div className="rl-mono text-[11.5px] font-semibold" style={{ color: 'var(--rl-accent-primary)' }}>
                      {tier.num}
                    </div>
                    <p className="text-[15px] font-semibold leading-snug" style={{ color: 'var(--rl-ink-primary)' }}>
                      {tier.body}
                    </p>
                    <p className="text-[13px] leading-relaxed" style={{ color: 'var(--rl-ink-secondary)' }}>
                      {tier.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* Permission Badge Strip */}
            <div
              className="rounded-[12px] px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--rl-bg-subtle)',
                border: '1px solid var(--rl-border-hairline)',
              }}
            >
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 shrink-0" style={{ color: 'var(--rl-accent-primary)' }} />
                <span className="rl-mono text-[11.5px] font-medium" style={{ color: 'var(--rl-ink-primary)' }}>
                  AI Collaborator Scope: read-only | writes: blocked | citations: mandatory
                </span>
              </div>
              <span className="rl-mono text-[10.5px]" style={{ color: 'var(--rl-ink-muted)' }}>
                Enforced at Python tool handler layer
              </span>
            </div>
          </div>
        </section>

        {/* 4. INTERACTIVE EVIDENCE LINEAGE CARD */}
        <section id="lineage" className="scroll-mt-[104px] md:scroll-mt-16 max-w-6xl mx-auto px-4 sm:px-6 py-16 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-4 space-y-3">
              <div className="rl-mono text-[11px] uppercase tracking-[0.14em]" style={{ color: 'var(--rl-accent-signal)' }}>
                Traceable Provenance
              </div>
              <h2 className="rl-serif text-[34px] sm:text-[40px] leading-[1.1]" style={{ color: 'var(--rl-ink-primary)' }}>
                Click any claim to see the exact records behind it.
              </h2>
              <p className="text-[14.5px] leading-relaxed" style={{ color: 'var(--rl-ink-secondary)' }}>
                Claims that reference nonexistent record IDs or mismatched numbers are dropped by
                Python before reaching the interface.
              </p>
            </div>

            <div className="lg:col-span-8">
              <div className="rl-card p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <span
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full rl-mono text-[10.5px] font-semibold"
                      style={{
                        backgroundColor: 'rgba(199, 119, 36, 0.12)',
                        color: 'var(--rl-accent-signal)',
                      }}
                    >
                      OBSERVED SHIFT · CE_1
                    </span>
                    <h3 className="text-[19px] sm:text-[21px] font-semibold leading-snug" style={{ color: 'var(--rl-ink-primary)' }}>
                      Sleep dropped 47 minutes from 3 November
                    </h3>
                    <p className="text-[13px]" style={{ color: 'var(--rl-ink-secondary)' }}>
                      Median over the 30 days before: 7h 06m → median over the next 10 days: 6h 19m (no missing nights).
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setLineageOpen((prev) => !prev)}
                    aria-expanded={lineageOpen}
                    aria-controls="lineage-chain-panel"
                    className="rl-btn-ghost px-4 py-2 text-[12.5px] font-semibold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <span>{lineageOpen ? 'Hide Evidence Lineage' : 'Inspect Evidence Lineage'}</span>
                    {lineageOpen ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>
                </div>

                {lineageOpen && (
                  <div
                    id="lineage-chain-panel"
                    className="pt-4 border-t space-y-4"
                    style={{ borderColor: 'var(--rl-border-hairline)' }}
                  >
                    {/* Traceable chain of chips */}
                    <div className="flex flex-wrap items-center gap-2">
                      {LINEAGE_CHAIN.map((item, idx) => (
                        <React.Fragment key={item.chip}>
                          <span
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full rl-mono text-[11px] font-medium"
                            style={{
                              backgroundColor: 'var(--rl-bg-subtle)',
                              border: '1px solid var(--rl-border-hairline)',
                              color: item.accent,
                            }}
                          >
                            <span style={{ color: 'var(--rl-ink-muted)' }}>{item.step}</span>
                            <span>{item.chip}</span>
                          </span>
                          {idx < LINEAGE_CHAIN.length - 1 && (
                            <span className="rl-mono text-[11px]" style={{ color: 'var(--rl-ink-muted)' }}>
                              →
                            </span>
                          )}
                        </React.Fragment>
                      ))}
                    </div>

                    {/* Audit metadata list */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {LINEAGE_CHAIN.map((item) => (
                        <div
                          key={item.step}
                          className="rounded-[8px] px-3.5 py-2.5"
                          style={{
                            backgroundColor: 'var(--rl-bg-canvas)',
                            border: '1px solid var(--rl-border-hairline)',
                          }}
                        >
                          <div className="rl-mono text-[10.5px] font-semibold" style={{ color: item.accent }}>
                            {item.step} · {item.chip}
                          </div>
                          <div className="text-[12px] mt-0.5" style={{ color: 'var(--rl-ink-secondary)' }}>
                            {item.meta}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* 5. LOCAL-FIRST COMPARISON STRIP */}
        <section
          id="local-first"
          className="scroll-mt-[104px] md:scroll-mt-16 border-t py-16 lg:py-20"
          style={{ borderColor: 'var(--rl-border-hairline)', backgroundColor: 'var(--rl-bg-surface)' }}
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-8">
            <div className="max-w-2xl space-y-2.5">
              <div className="rl-mono text-[11px] uppercase tracking-[0.14em]" style={{ color: 'var(--rl-accent-primary)' }}>
                Local-First Architecture
              </div>
              <h2 className="rl-serif text-[34px] sm:text-[40px] leading-[1.1]" style={{ color: 'var(--rl-ink-primary)' }}>
                How RootTrace differs from passive trackers.
              </h2>
            </div>

            <div className="rl-card overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[560px]">
                <thead>
                  <tr
                    style={{
                      backgroundColor: 'var(--rl-bg-subtle)',
                      borderBottom: '1px solid var(--rl-border-hairline)',
                    }}
                  >
                    <th className="py-3.5 px-5 rl-mono text-[11px] uppercase tracking-wider" style={{ color: 'var(--rl-ink-muted)' }}>
                      Dimension
                    </th>
                    <th className="py-3.5 px-5 rl-mono text-[11px] uppercase tracking-wider" style={{ color: 'var(--rl-ink-muted)' }}>
                      Generic Trackers
                    </th>
                    <th className="py-3.5 px-5 rl-mono text-[11px] uppercase tracking-wider" style={{ color: 'var(--rl-accent-primary)' }}>
                      RootTrace
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y text-[13.5px]" style={{ borderColor: 'var(--rl-border-hairline)' }}>
                  {[
                    {
                      dim: 'Data Ownership',
                      generic: 'Proprietary cloud silos; raw histories locked behind vendor accounts.',
                      roottrace: 'Download your health readings and investigation history as linked HTML pages and CSV files.',
                    },
                    {
                      dim: 'Insight Engine',
                      generic: 'Opaque readiness scores and unverified correlations against population averages.',
                      roottrace: 'Deterministic 30-day median baselines, PELT change points, and locked N=1 trials.',
                    },
                    {
                      dim: 'AI Boundaries',
                      generic: 'Chatbots reading raw uploads with free-form answers and no citation checks.',
                      roottrace: 'Strictly read-only collaborator; PII scrubbed first and every claim verified against record IDs.',
                    },
                    {
                      dim: 'Multilingual Voice',
                      generic: 'English-only dictation or unredacted audio transcripts stored in the cloud.',
                      roottrace: 'ElevenLabs Scribe v3 & v4 Turbo across 90+ languages (English, हिन्दी, ಕನ್ನಡ) with local PII scrubbing before synthesis.',
                    },
                  ].map((row) => (
                    <tr key={row.dim} style={{ borderColor: 'var(--rl-border-hairline)' }}>
                      <td className="py-4 px-5 font-semibold align-top" style={{ color: 'var(--rl-ink-primary)' }}>
                        {row.dim}
                      </td>
                      <td className="py-4 px-5 align-top" style={{ color: 'var(--rl-ink-secondary)' }}>
                        {row.generic}
                      </td>
                      <td className="py-4 px-5 align-top font-medium" style={{ color: 'var(--rl-ink-primary)' }}>
                        <span className="inline-flex items-start gap-2">
                          <ShieldCheck
                            className="w-4 h-4 mt-0.5 shrink-0"
                            style={{ color: 'var(--rl-accent-primary)' }}
                          />
                          <span>{row.roottrace}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </main>

      {/* 6. MINIMAL FOOTER */}
      <footer
        className="border-t py-8"
        style={{ borderColor: 'var(--rl-border-hairline)', backgroundColor: 'var(--rl-bg-canvas)' }}
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="rl-mono text-[12px] font-semibold" style={{ color: 'var(--rl-ink-primary)' }}>
              RootTrace · Personal Health Intelligence
            </div>
            <p className="text-[12.5px]" style={{ color: 'var(--rl-ink-muted)' }}>
              RootTrace stores health records in your account workspace and uses redacted questions and selected evidence for AI assistance.
            </p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-4 text-[13px] font-medium">
            <a href="/privacy.html" style={{ color: 'var(--rl-ink-secondary)' }} className="hover:underline">
              Privacy Policy
            </a>
            <a href="/terms.html" style={{ color: 'var(--rl-ink-secondary)' }} className="hover:underline">
              Terms of Service
            </a>
            <Link onClick={openAccount} to="/auth?mode=signin" style={{ color: 'var(--rl-ink-secondary)' }} className="hover:underline">
              Sign In
            </Link>
            <Link onClick={openAccount} to="/auth?mode=signup" style={{ color: 'var(--rl-accent-primary)' }} className="hover:underline">
              New User
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
};
