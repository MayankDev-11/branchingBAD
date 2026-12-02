import { useCallback, useEffect, useRef, useState } from 'react';
import type { ObservabilitySummary, StreamStatus } from './types';

const SUMMARY_URL = '/api/observability/summary';
const STREAM_URL = '/api/observability/stream';
const RESET_URL = '/api/observability/reset';

const MAX_SSE_ERRORS_BEFORE_POLL = 3;
const POLL_INTERVAL_MS = 2000;
const FLASH_DURATION_MS = 1500;

export interface UseObservabilityStreamResult {
  data: ObservabilitySummary | null;
  status: StreamStatus;
  paused: boolean;
  setPaused: (value: boolean | ((prev: boolean) => boolean)) => void;
  resetWindow: () => Promise<void>;
  flashIds: Set<number>;
  lastUpdatedAt: string | null;
}

export function useObservabilityStream(): UseObservabilityStreamResult {
  const [data, setData] = useState<ObservabilitySummary | null>(null);
  const [status, setStatus] = useState<StreamStatus>('connecting');
  const [paused, setPaused] = useState(false);
  const [flashIds, setFlashIds] = useState<Set<number>>(() => new Set());
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const initializedRef = useRef(false);
  const seenIdsRef = useRef<Set<number>>(new Set());
  const flashTimersRef = useRef<Map<number, number>>(new Map());
  const consecutiveErrorsRef = useRef(0);
  const deniedRef = useRef(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const clearAllFlashTimers = useCallback(() => {
    for (const timerId of flashTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    flashTimersRef.current.clear();
  }, []);

  const applySummary = useCallback((summary: ObservabilitySummary) => {
    const events = summary.recent_events ?? [];

    if (!initializedRef.current) {
      initializedRef.current = true;
      seenIdsRef.current = new Set(events.map((ev) => ev.id));
    } else {
      const newlyArrived: number[] = [];
      for (const ev of events) {
        if (!seenIdsRef.current.has(ev.id)) {
          seenIdsRef.current.add(ev.id);
          newlyArrived.push(ev.id);
        }
      }

      if (seenIdsRef.current.size > 1000) {
        seenIdsRef.current = new Set(events.map((ev) => ev.id));
      }

      if (newlyArrived.length > 0) {
        setFlashIds((prev) => {
          const next = new Set(prev);
          for (const id of newlyArrived) {
            next.add(id);
          }
          return next;
        });

        for (const id of newlyArrived) {
          const existingTimer = flashTimersRef.current.get(id);
          if (existingTimer !== undefined) {
            window.clearTimeout(existingTimer);
          }
          const timerId = window.setTimeout(() => {
            flashTimersRef.current.delete(id);
            setFlashIds((prev) => {
              if (!prev.has(id)) return prev;
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
          }, FLASH_DURATION_MS);
          flashTimersRef.current.set(id, timerId);
        }
      }
    }

    setData(summary);
    setLastUpdatedAt(summary.generated_at || new Date().toISOString());
  }, []);

  const fetchSummaryOnce = useCallback(async () => {
    try {
      const res = await fetch(SUMMARY_URL, {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (res.status === 401 || res.status === 403) {
        deniedRef.current = true;
        setStatus('denied');
        return;
      }
      if (!res.ok) return;
      const summary = (await res.json()) as ObservabilitySummary;
      applySummary(summary);
    } catch {
      // Non-fatal network error; SSE or next poll cycle will retry.
    }
  }, [applySummary]);

  // Initial fetch on mount so data appears immediately while SSE handshakes.
  useEffect(() => {
    void fetchSummaryOnce();
  }, [fetchSummaryOnce]);

  // Manage single EventSource lifecycle + automatic polling fallback + pause/resume.
  useEffect(() => {
    if (paused) {
      setStatus('paused');
      return;
    }
    if (deniedRef.current) {
      setStatus('denied');
      return;
    }

    let cancelled = false;
    let eventSource: EventSource | null = null;
    let pollTimer: number | null = null;

    consecutiveErrorsRef.current = 0;
    setStatus('connecting');

    const startPollingFallback = () => {
      if (cancelled || pollTimer !== null) return;
      setStatus('polling');
      void fetchSummaryOnce();
      pollTimer = window.setInterval(() => {
        if (!cancelled && !pausedRef.current && !deniedRef.current) {
          void fetchSummaryOnce();
        }
      }, POLL_INTERVAL_MS);
    };

    const handleStreamMessage = (event: MessageEvent<string>) => {
      if (cancelled || pausedRef.current) return;
      try {
        const parsed = JSON.parse(event.data) as ObservabilitySummary;
        consecutiveErrorsRef.current = 0;
        setStatus('live');
        applySummary(parsed);
      } catch {
        // Ignore malformed frame
      }
    };

    if (typeof window !== 'undefined' && typeof window.EventSource === 'function') {
      eventSource = new window.EventSource(STREAM_URL, { withCredentials: true });

      eventSource.onopen = () => {
        if (cancelled) return;
        consecutiveErrorsRef.current = 0;
        setStatus('live');
      };

      eventSource.addEventListener('snapshot', handleStreamMessage as EventListener);
      eventSource.addEventListener('update', handleStreamMessage as EventListener);

      eventSource.onerror = () => {
        if (cancelled) return;
        consecutiveErrorsRef.current += 1;
        if (consecutiveErrorsRef.current === 1) {
          // EventSource hides the status code; ask the summary route whether we were refused.
          void fetchSummaryOnce().then(() => {
            if (deniedRef.current) {
              cancelled = true;
              eventSource?.close();
              eventSource = null;
              if (pollTimer !== null) window.clearInterval(pollTimer);
            }
          });
        }
        if (consecutiveErrorsRef.current >= MAX_SSE_ERRORS_BEFORE_POLL) {
          eventSource?.close();
          eventSource = null;
          startPollingFallback();
        } else {
          setStatus('connecting');
        }
      };
    } else {
      startPollingFallback();
    }

    return () => {
      cancelled = true;
      if (eventSource) {
        eventSource.removeEventListener('snapshot', handleStreamMessage as EventListener);
        eventSource.removeEventListener('update', handleStreamMessage as EventListener);
        eventSource.close();
        eventSource = null;
      }
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };
  }, [paused, applySummary, fetchSummaryOnce]);

  // Clear pending flash timeouts on unmount.
  useEffect(() => {
    return () => {
      clearAllFlashTimers();
    };
  }, [clearAllFlashTimers]);

  const resetWindow = useCallback(async () => {
    try {
      const res = await fetch(RESET_URL, {
        method: 'POST',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      clearAllFlashTimers();
      seenIdsRef.current.clear();
      initializedRef.current = true;
      setFlashIds(new Set());

      if (res.ok) {
        // Immediately reflect reset even while paused or in polling mode.
        await fetchSummaryOnce();
      }
    } catch {
      // Ignore transient network failure
    }
  }, [clearAllFlashTimers, fetchSummaryOnce]);

  return {
    data,
    status,
    paused,
    setPaused,
    resetWindow,
    flashIds,
    lastUpdatedAt,
  };
}
