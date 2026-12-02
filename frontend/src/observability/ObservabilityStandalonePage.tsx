import React, { useLayoutEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { RootTraceMark, RootTraceWordmark } from '../components/public/RootTraceMark';
import { ObservabilityView } from './ObservabilityView';
import type { ThemeMode } from '../types';

const VALID_THEMES: ThemeMode[] = ['slate-pro', 'teal', 'warm-neuro', 'lab-ivory', 'ppt-light'];

export const ObservabilityStandalonePage: React.FC = () => {
  const [theme] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem('roottrace_theme') as ThemeMode | null;
      return saved && VALID_THEMES.includes(saved) ? saved : 'ppt-light';
    } catch {
      return 'ppt-light';
    }
  });

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg)', color: 'var(--t1)' }}
    >
      <header
        className="h-[52px] px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0"
        style={{
          backgroundColor: 'var(--s1)',
          borderBottom: '1px solid var(--border)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <RootTraceMark themed />
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[17px] text-t1 shrink-0">
              <RootTraceWordmark />
            </span>
            <span className="text-t3 font-mono text-[11px] shrink-0">·</span>
            <span className="font-mono text-[11.5px] font-semibold tracking-[0.08em] uppercase text-t2 truncate">
              Live Application Observability
            </span>
          </div>
        </div>

        <Link
          to="/dashboard"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-mono text-[11px] font-medium text-t2 hover:text-t1 transition-colors shrink-0"
          style={{
            backgroundColor: 'var(--s2)',
            border: '1px solid var(--border)',
          }}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Dashboard</span>
        </Link>
      </header>

      <main className="flex-1 min-h-0 overflow-hidden">
        <ObservabilityView standalone />
      </main>
    </div>
  );
};
