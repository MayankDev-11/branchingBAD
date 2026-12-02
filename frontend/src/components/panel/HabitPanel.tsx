import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Flame,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Send,
  Settings2,
  ShieldCheck,
  SkipForward,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { api } from '../../api';
import {
  formatTargetWithUnit,
  formatTime12h,
  normalizeStrictHHMM,
} from '../../utils/habitIntentParser';
import type {
  HabitChannel,
  HabitCheckInDay,
  HabitCheckInStatus,
  HabitConfigInput,
  HabitConfiguredResponse,
  HabitDashboardResponse,
  HabitMetricOption,
  HabitScheduleDay,
  HabitStatus,
} from '../../types';

interface HabitPanelProps {
  branchId: string;
  branchTitle: string;
  onBranchStatusChange?: () => void;
}

const WEEKDAY_PILLS: Array<{ id: HabitScheduleDay; label: string }> = [
  { id: 'mon', label: 'Mon' },
  { id: 'tue', label: 'Tue' },
  { id: 'wed', label: 'Wed' },
  { id: 'thu', label: 'Thu' },
  { id: 'fri', label: 'Fri' },
  { id: 'sat', label: 'Sat' },
  { id: 'sun', label: 'Sun' },
];

// How often an open panel quietly re-reads the habit, so a Done / Skip tapped in Telegram shows up
// without a manual refresh.
const HABIT_SYNC_INTERVAL_MS = 10_000;

const UNIT_OPTIONS = ['minutes', 'sessions', 'steps', 'pages', 'ml', 'hours', 'reps', 'cups', 'km', 'cutoff'];

const STATUS_BADGE: Record<
  HabitStatus,
  { label: string; color: string; bg: string; border: string }
> = {
  active: {
    label: 'Active',
    color: 'var(--ok)',
    bg: 'rgba(134, 239, 172, 0.14)',
    border: 'rgba(134, 239, 172, 0.45)',
  },
  paused: {
    label: 'Paused',
    color: 'var(--amb)',
    bg: 'rgba(245, 196, 81, 0.14)',
    border: 'rgba(245, 196, 81, 0.45)',
  },
  completed: {
    label: 'Completed',
    color: 'var(--branch-open)',
    bg: 'rgba(20, 184, 166, 0.14)',
    border: 'rgba(20, 184, 166, 0.45)',
  },
  discontinued: {
    label: 'Discontinued',
    color: 'var(--t3)',
    bg: 'rgba(148, 163, 184, 0.12)',
    border: 'var(--border-strong)',
  },
};

const CHECKIN_STYLE: Record<
  HabitCheckInStatus,
  { label: string; short: string; color: string; bg: string; border: string }
> = {
  done: {
    label: 'Completed',
    short: 'Done',
    color: 'var(--ok)',
    bg: 'rgba(134, 239, 172, 0.18)',
    border: 'rgba(134, 239, 172, 0.55)',
  },
  auto_verified: {
    label: 'Auto-verified by wearable',
    short: 'Wearable',
    color: 'var(--sub-cyan)',
    bg: 'rgba(103, 232, 249, 0.16)',
    border: 'rgba(103, 232, 249, 0.5)',
  },
  skipped: {
    label: 'Skipped',
    short: 'Skip',
    color: 'var(--amb)',
    bg: 'rgba(245, 196, 81, 0.14)',
    border: 'rgba(245, 196, 81, 0.45)',
  },
  pending: {
    label: 'Pending check-in',
    short: 'Due',
    color: 'var(--t2)',
    bg: 'var(--bg)',
    border: 'var(--border-strong)',
  },
  unscheduled: {
    label: 'Rest day (unscheduled)',
    short: 'Rest',
    color: 'var(--t3)',
    bg: 'transparent',
    border: 'var(--border)',
  },
  before_start: {
    label: 'Before habit started',
    short: '—',
    color: 'var(--t3)',
    bg: 'transparent',
    border: 'var(--border)',
  },
};

function formatNumber(val: number | null, unit: string): string {
  if (val === null || Number.isNaN(val)) return '—';
  const rounded = Math.abs(val) >= 100 ? Math.round(val) : Math.round(val * 10) / 10;
  return `${rounded}${unit ? ` ${unit}` : ''}`;
}

function formatDelta(val: number | null, unit: string): string {
  if (val === null || Number.isNaN(val)) return '—';
  const sign = val > 0 ? '+' : '';
  const rounded = Math.abs(val) >= 100 ? Math.round(val) : Math.round(val * 10) / 10;
  return `${sign}${rounded}${unit ? ` ${unit}` : ''}`;
}

function formatShortDate(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

interface ConfigFormProps {
  branchTitle: string;
  availableMetrics: HabitMetricOption[];
  initial?: HabitConfiguredResponse['config'] | null;
  submitLabel: string;
  onSave: (input: HabitConfigInput) => Promise<void>;
  onCancel?: () => void;
}

const HabitConfigForm: React.FC<ConfigFormProps> = ({
  branchTitle,
  availableMetrics,
  initial = null,
  submitLabel,
  onSave,
  onCancel,
}) => {
  const [habitName, setHabitName] = useState(initial?.habit_name ?? branchTitle);
  const [targetValue, setTargetValue] = useState(String(initial?.target_value ?? 30));
  const [targetUnit, setTargetUnit] = useState(initial?.target_unit ?? 'minutes');
  const [scheduleDays, setScheduleDays] = useState<HabitScheduleDay[]>(
    initial?.schedule_days?.length ? initial.schedule_days : ['mon', 'tue', 'wed', 'thu', 'fri'],
  );
  const [reminderTime, setReminderTime] = useState(normalizeStrictHHMM(initial?.reminder_time, '18:00'));
  const [channel, setChannel] = useState<HabitChannel>(initial?.channel ?? 'telegram');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [monitoredMetrics, setMonitoredMetrics] = useState<string[]>(
    initial !== null
      ? initial.monitored_metrics
      : ['steps', 'exercise_min', 'resting_hr_bpm', 'sleep_min'],
  );
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const toggleDay = (day: HabitScheduleDay) => {
    setScheduleDays((prev) => {
      if (prev.includes(day)) return prev.length > 1 ? prev.filter((d) => d !== day) : prev;
      return WEEKDAY_PILLS.map((w) => w.id).filter((id) => id === day || prev.includes(id));
    });
  };

  const toggleMetric = (key: string) => {
    setMonitoredMetrics((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedTarget = Number(targetValue);
    if (!habitName.trim()) {
      setFormError('Habit name is required.');
      return;
    }
    if (!Number.isFinite(parsedTarget) || parsedTarget <= 0) {
      setFormError('Target value must be greater than 0.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const timezone =
        initial?.timezone ||
        (typeof Intl !== 'undefined' && Intl.DateTimeFormat
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'
          : 'Asia/Kolkata');

      await onSave({
        habit_name: habitName.trim(),
        target_value: parsedTarget,
        target_unit: targetUnit.trim() || 'minutes',
        target_metric: initial?.target_metric ?? null,
        target_op: initial?.target_op ?? null,
        frequency_per_week: scheduleDays.length || 5,
        schedule_days: scheduleDays,
        reminder_time: reminderTime || '18:00',
        timezone,
        channel,
        channel_target:
          channel === 'telegram' && telegramChatId.trim() ? telegramChatId.trim() : undefined,
        n8n_enabled: channel === 'telegram',
        source_branch_id: initial?.source_branch_id ?? null,
        source_knowledge_id: initial?.source_knowledge_id ?? null,
        monitored_metrics: monitoredMetrics,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save habit configuration.');
    } finally {
      setSaving(false);
    }
  };

  const unitList = UNIT_OPTIONS.includes(targetUnit)
    ? UNIT_OPTIONS
    : [targetUnit, ...UNIT_OPTIONS];

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div>
        <label className="block font-mono text-[9.5px] uppercase text-t3 mb-1">Habit Goal</label>
        <input
          type="text"
          value={habitName}
          onChange={(e) => setHabitName(e.target.value)}
          className="w-full rounded-lg px-2.5 py-1.5 text-[12px] text-t1 focus:outline-none"
          style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
        />
      </div>

      <div className="grid grid-cols-3 gap-2">
        <label className="block space-y-1">
          <span className="block font-mono text-[9.5px] uppercase text-t3">Target</span>
          <input
            type="number"
            min="0.1"
            step="any"
            value={targetValue}
            onChange={(e) => setTargetValue(e.target.value)}
            className="w-full rounded-lg px-2 py-1.5 font-mono text-[11.5px] text-t1 focus:outline-none"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
          />
        </label>
        <label className="block space-y-1">
          <span className="block font-mono text-[9.5px] uppercase text-t3">Unit</span>
          <input
            type="text"
            maxLength={32}
            list="habit-panel-unit-options"
            value={targetUnit}
            onChange={(e) => setTargetUnit(e.target.value)}
            placeholder="e.g. pages, minutes"
            className="w-full rounded-lg px-2 py-1.5 text-[11.5px] text-t1 focus:outline-none"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
          />
          <datalist id="habit-panel-unit-options">
            {unitList.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
        </label>
        <label className="block space-y-1">
          <span className="block font-mono text-[9.5px] uppercase text-t3">Reminder</span>
          <input
            type="time"
            value={normalizeStrictHHMM(reminderTime)}
            onChange={(e) => setReminderTime(normalizeStrictHHMM(e.target.value, reminderTime))}
            className="w-full rounded-lg px-2 py-1.5 font-mono text-[11.5px] text-t1 focus:outline-none"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
          />
        </label>
      </div>

      <div>
        <span className="block font-mono text-[9.5px] uppercase text-t3 mb-1">
          Schedule ({scheduleDays.length}x / week)
        </span>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAY_PILLS.map((d) => {
            const active = scheduleDays.includes(d.id);
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => toggleDay(d.id)}
                className="px-2 py-1 rounded-md font-mono text-[10.5px] font-medium"
                style={{
                  backgroundColor: active ? 'rgba(20, 184, 166, 0.16)' : 'var(--bg)',
                  border: active ? '1px solid var(--branch-open)' : '1px solid var(--border)',
                  color: active ? 'var(--branch-open)' : 'var(--t3)',
                }}
              >
                {d.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <label className="block space-y-1">
          <span className="block font-mono text-[9.5px] uppercase text-t3">Channel</span>
          <select
            value={channel}
            onChange={(e) => setChannel(e.target.value as HabitChannel)}
            className="w-full rounded-lg px-2 py-1.5 text-[11.5px] text-t1 focus:outline-none"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
          >
            <option value="telegram">Telegram (via n8n)</option>
            <option value="none">In-app only</option>
          </select>
        </label>
        {channel === 'telegram' && (
          <label className="block space-y-1">
            <span className="block font-mono text-[9.5px] uppercase text-t3">
              Telegram Chat ID{' '}
              {initial?.channel_target_masked ? `(saved: ${initial.channel_target_masked})` : ''}
            </span>
            <input
              type="text"
              value={telegramChatId}
              onChange={(e) => setTelegramChatId(e.target.value)}
              placeholder={
                initial?.channel_target_masked
                  ? 'Leave blank to keep saved ID'
                  : 'e.g. 123456789'
              }
              className="w-full rounded-lg px-2 py-1.5 font-mono text-[11px] text-t1 placeholder:text-t3 focus:outline-none"
              style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
            />
          </label>
        )}
      </div>

      {availableMetrics.length > 0 && (
        <div>
          <span className="block font-mono text-[9.5px] uppercase text-t3 mb-1">
            Monitored Biometrics
          </span>
          <div className="flex flex-wrap gap-1.5">
            {availableMetrics.map((m) => {
              const selected = monitoredMetrics.includes(m.key);
              return (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => toggleMetric(m.key)}
                  className="px-2 py-0.5 rounded-full text-[10.5px] font-medium"
                  style={{
                    backgroundColor: selected ? 'rgba(103, 232, 249, 0.14)' : 'var(--bg)',
                    border: selected ? '1px solid var(--sub-cyan)' : '1px solid var(--border)',
                    color: selected ? 'var(--sub-cyan)' : 'var(--t3)',
                  }}
                >
                  {m.title}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {formError && (
        <p role="alert" className="text-[11px] text-change">
          {formError}
        </p>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg text-[11.5px] text-t2 hover:text-t1"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[11.5px] font-semibold disabled:opacity-50"
          style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
          <span>{saving ? 'Saving...' : submitLabel}</span>
        </button>
      </div>
    </form>
  );
};

export const HabitPanel: React.FC<HabitPanelProps> = ({
  branchId,
  branchTitle,
  onBranchStatusChange,
}) => {
  const [data, setData] = useState<HabitDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [expandedNotifs, setExpandedNotifs] = useState<Record<string, boolean>>({});

  const loadHabit = useCallback(async () => {
    setError('');
    try {
      const res = await api.getHabit(branchId);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load habit dashboard.');
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    setLoading(true);
    setFeedback(null);
    setEditOpen(false);
    loadHabit();
  }, [loadHabit]);

  // Keep the latest response in a ref so the background sync can compare against it.
  const dataRef = useRef<HabitDashboardResponse | null>(null);
  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  // Background sync: re-read the habit every few seconds while the tab is visible, and as soon as the
  // tab regains focus. Paused while a request or the edit form is open so it never overwrites them.
  useEffect(() => {
    if (loading || busyAction || editOpen) return undefined;
    let cancelled = false;

    const syncQuietly = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const res = await api.getHabit(branchId);
        const before = dataRef.current;
        if (cancelled || JSON.stringify(before) === JSON.stringify(res)) return;
        setData(res);
        if (before?.configured && res.configured) {
          const previous = new Map(before.check_ins_14d.map((day) => [day.date, day.status]));
          const changed = res.check_ins_14d.find(
            (day) => previous.get(day.date) !== day.status && day.source?.startsWith('n8n_'),
          );
          if (changed) {
            setFeedback({
              tone: 'ok',
              text: `${formatShortDate(changed.date)} marked ${changed.status.replace('_', ' ')} from Telegram.`,
            });
          }
        }
      } catch {
        // Stay quiet: the Refresh button still reports errors, and the next tick retries.
      }
    };

    const timer = window.setInterval(syncQuietly, HABIT_SYNC_INTERVAL_MS);
    window.addEventListener('focus', syncQuietly);
    document.addEventListener('visibilitychange', syncQuietly);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', syncQuietly);
      document.removeEventListener('visibilitychange', syncQuietly);
    };
  }, [branchId, loading, busyAction, editOpen]);

  const handleSaveConfig = async (input: HabitConfigInput) => {
    const updated = await api.saveHabit(branchId, input);
    setData(updated);
    setEditOpen(false);
    setFeedback({ tone: 'ok', text: 'Habit schedule and baseline snapshot saved.' });
    onBranchStatusChange?.();
  };

  const handleCheckIn = async (status: 'done' | 'skipped', date?: string) => {
    setBusyAction(`checkin:${date ?? 'today'}:${status}`);
    setFeedback(null);
    setError('');
    try {
      const updated = await api.logHabitCheckIn(branchId, { date, status });
      setData(updated);
      setFeedback({
        tone: 'ok',
        text: `${date ? formatShortDate(date) : 'Today'} marked ${status}.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update check-in.');
    } finally {
      setBusyAction('');
    }
  };

  const handleStatusChange = async (status: HabitStatus) => {
    setBusyAction(`status:${status}`);
    setFeedback(null);
    setError('');
    try {
      const updated = await api.updateHabitStatus(branchId, status);
      setData(updated);
      setFeedback({ tone: 'ok', text: `Habit status updated to ${status}.` });
      onBranchStatusChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update habit status.');
    } finally {
      setBusyAction('');
    }
  };

  const handleNudgeNow = async () => {
    setBusyAction('nudge');
    setFeedback(null);
    setError('');
    try {
      const res = await api.sendHabitNudgeNow(branchId);
      setData(res.habit);
      if (res.dispatched) {
        setFeedback({
          tone: 'ok',
          text: 'Telegram reminder dispatched via n8n. Check your phone and click Refresh after replying.',
        });
      } else {
        setFeedback({
          tone: 'warn',
          text: `Reminder logged (${res.notification.error_code ?? 'dispatch skipped/failed'}). See Notification Audit Log below.`,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not dispatch reminder.');
    } finally {
      setBusyAction('');
    }
  };

  const toggleDayTile = (day: HabitCheckInDay) => {
    if (day.status === 'auto_verified') return;
    const nextStatus: 'done' | 'skipped' = day.status === 'done' ? 'skipped' : 'done';
    handleCheckIn(nextStatus, day.date);
  };

  if (loading) {
    return (
      <div
        className="rounded-xl p-4 flex items-center gap-2.5 text-[12px] text-t2"
        style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
      >
        <Loader2 className="w-4 h-4 animate-spin text-branchOpen" />
        <span>Loading Habit Branch engine...</span>
      </div>
    );
  }

  if (!data) {
    return (
      <div
        className="rounded-xl p-4 space-y-2"
        style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
      >
        <p className="text-[12px] text-change">{error || 'Habit data unavailable.'}</p>
        <button
          type="button"
          onClick={loadHabit}
          className="px-3 py-1 rounded-lg text-[11px] font-medium text-t1"
          style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data.configured) {
    return (
      <div
        className="rounded-xl p-4 space-y-3"
        style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
      >
        <div>
          <div className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-branchOpen">
            Habit Setup Required
          </div>
          <h3 className="text-[13.5px] font-semibold text-t1 mt-0.5">
            Configure this Habit Branch
          </h3>
          <p className="text-[11.5px] text-t2 mt-0.5">
            Lock a pre-habit baseline from PostgreSQL and enable daily Telegram nudges via n8n.
          </p>
        </div>
        <HabitConfigForm
          branchTitle={branchTitle}
          availableMetrics={data.available_metrics}
          submitLabel="Save Habit & Lock Baseline"
          onSave={handleSaveConfig}
        />
      </div>
    );
  }

  const { config } = data;
  const statusStyle = STATUS_BADGE[config.status];
  const todayStyle = CHECKIN_STYLE[data.today_status];
  const todayAutoVerified = data.today_status === 'auto_verified';
  const canNudge = config.channel === 'telegram' && config.status === 'active';

  return (
    <div className="space-y-3">
      {/* 1. Header & Lifecycle Status Bar */}
      <div
        className="rounded-xl p-3.5 space-y-2.5"
        style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10px] font-semibold uppercase"
                style={{
                  color: statusStyle.color,
                  backgroundColor: statusStyle.bg,
                  border: `1px solid ${statusStyle.border}`,
                }}
              >
                {statusStyle.label}
              </span>
              {config.source_branch_id && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[9.5px]"
                  style={{
                    color: 'var(--sub-cyan)',
                    backgroundColor: 'rgba(103, 232, 249, 0.1)',
                    border: '1px solid rgba(103, 232, 249, 0.3)',
                  }}
                >
                  <Sparkles className="w-2.5 h-2.5" />
                  from {config.source_branch_id}
                </span>
              )}
            </div>
            <div className="text-[12px] text-t2 mt-1">
              Target:{' '}
              <span className="font-mono font-semibold text-t1">
                {formatTargetWithUnit(config.target_value, config.target_unit)}
              </span>{' '}
              · {config.schedule_days.map((d) => d.toUpperCase()).join(', ')} at{' '}
              <span className="font-mono text-t1" title={normalizeStrictHHMM(config.reminder_time)}>
                {formatTime12h(config.reminder_time)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {config.status === 'active' && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => handleStatusChange('paused')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-t2 hover:text-t1"
                style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
              >
                <Pause className="w-3 h-3" />
                <span>Pause</span>
              </button>
            )}
            {(config.status === 'paused' || config.status === 'discontinued' || config.status === 'completed') && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => handleStatusChange('active')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-ok"
                style={{ backgroundColor: 'var(--bg)', border: '1px solid rgba(134, 239, 172, 0.4)' }}
              >
                <Play className="w-3 h-3" />
                <span>Resume</span>
              </button>
            )}
            {config.status !== 'completed' && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => handleStatusChange('completed')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-branchOpen"
                style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
              >
                <Check className="w-3 h-3" />
                <span>Complete</span>
              </button>
            )}
            {config.status !== 'discontinued' && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => handleStatusChange('discontinued')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-t3 hover:text-t1"
                style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
              >
                <XCircle className="w-3 h-3" />
                <span>Discontinue</span>
              </button>
            )}
          </div>
        </div>

        {/* 2. Today Check-In & Telegram Dispatch */}
        <div
          className="rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2"
          style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
        >
          <div className="flex items-center gap-2">
            <Clock className="w-3.5 h-3.5 text-t3" />
            <span className="text-[11.5px] text-t2">Today:</span>
            <span
              className="px-2 py-0.5 rounded-md font-mono text-[10.5px] font-semibold"
              style={{
                color: todayStyle.color,
                backgroundColor: todayStyle.bg,
                border: `1px solid ${todayStyle.border}`,
              }}
            >
              {todayStyle.label}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={todayAutoVerified || Boolean(busyAction)}
              title={
                todayAutoVerified
                  ? 'Auto-verified from wearable record; cannot be overridden manually.'
                  : 'Log today as completed'
              }
              onClick={() => handleCheckIn('done')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold disabled:opacity-45"
              style={{
                backgroundColor: 'rgba(134, 239, 172, 0.16)',
                border: '1px solid rgba(134, 239, 172, 0.45)',
                color: 'var(--ok)',
              }}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Mark Done</span>
            </button>

            <button
              type="button"
              disabled={todayAutoVerified || Boolean(busyAction)}
              onClick={() => handleCheckIn('skipped')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-t2 disabled:opacity-45"
              style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span>Skip</span>
            </button>

            <button
              type="button"
              disabled={!canNudge || Boolean(busyAction)}
              title={
                !canNudge
                  ? 'Set channel to Telegram and status to Active to send a reminder.'
                  : 'Dispatch immediate reminder via n8n webhook'
              }
              onClick={handleNudgeNow}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold disabled:opacity-45"
              style={{
                backgroundColor: 'rgba(20, 184, 166, 0.15)',
                border: '1px solid rgba(20, 184, 166, 0.45)',
                color: 'var(--branch-open)',
              }}
            >
              {busyAction === 'nudge' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Send Telegram Reminder (n8n)</span>
            </button>

            <button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={loadHabit}
              title="Refresh check-ins from Telegram / wearable sync"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-t2 hover:text-t1"
              style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
            >
              <RefreshCw className="w-3 h-3" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {(feedback || error) && (
          <div
            role={error ? 'alert' : 'status'}
            className="rounded-lg px-2.5 py-1.5 text-[11px]"
            style={{
              backgroundColor: error
                ? 'rgba(251, 146, 60, 0.12)'
                : feedback?.tone === 'warn'
                  ? 'rgba(245, 196, 81, 0.12)'
                  : 'rgba(134, 239, 172, 0.12)',
              border: error
                ? '1px solid rgba(251, 146, 60, 0.4)'
                : feedback?.tone === 'warn'
                  ? '1px solid rgba(245, 196, 81, 0.4)'
                  : '1px solid rgba(134, 239, 172, 0.4)',
              color: error
                ? 'var(--change)'
                : feedback?.tone === 'warn'
                  ? 'var(--amb)'
                  : 'var(--ok)',
            }}
          >
            {error || feedback?.text}
          </div>
        )}
      </div>

      {/* 3. Streak & Adherence KPIs + 14-day Strip */}
      <div
        className="rounded-xl p-3.5 space-y-2.5"
        style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
      >
        <div className="grid grid-cols-3 gap-2">
          <div
            className="rounded-lg p-2.5"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
          >
            <div className="flex items-center gap-1 font-mono text-[9.5px] uppercase text-t3">
              <Flame className="w-3 h-3 text-amb" />
              <span>Streak</span>
            </div>
            <div className="font-mono text-[16px] font-semibold text-t1 mt-0.5">
              {data.streak_days} {data.streak_days === 1 ? 'day' : 'days'}
            </div>
          </div>

          <div
            className="rounded-lg p-2.5"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
          >
            <div className="flex items-center gap-1 font-mono text-[9.5px] uppercase text-t3">
              <Calendar className="w-3 h-3 text-branchOpen" />
              <span>14d Adherence</span>
            </div>
            <div className="font-mono text-[16px] font-semibold text-t1 mt-0.5">
              {data.adherence_pct === null ? '—' : `${data.adherence_pct}%`}
            </div>
          </div>

          <div
            className="rounded-lg p-2.5"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
          >
            <div className="font-mono text-[9.5px] uppercase text-t3">Channel</div>
            <div className="font-mono text-[11.5px] font-semibold text-t1 mt-1 truncate">
              {config.channel === 'telegram'
                ? config.channel_target_masked
                  ? `TG ${config.channel_target_masked}`
                  : 'Telegram (no ID)'
                : config.channel}
            </div>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <span className="font-mono text-[9.5px] uppercase text-t3">
              14-Day Check-In Strip (click day to toggle done / skip)
            </span>
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {data.check_ins_14d.map((day) => {
              const st = CHECKIN_STYLE[day.status] ?? CHECKIN_STYLE.before_start;
              const locked = day.status === 'auto_verified' || day.status === 'before_start';
              return (
                <button
                  key={day.date}
                  type="button"
                  disabled={locked || Boolean(busyAction)}
                  onClick={() => toggleDayTile(day)}
                  title={`${day.date} (${day.weekday.toUpperCase()}) · ${st.label}${day.source ? ` · via ${day.source}` : ''}`}
                  className="rounded-lg px-1.5 py-1.5 text-center transition-opacity disabled:opacity-80"
                  style={{
                    backgroundColor: st.bg,
                    border: `1px solid ${st.border}`,
                    color: st.color,
                  }}
                >
                  <div className="font-mono text-[9px] uppercase opacity-80">{day.weekday}</div>
                  <div className="font-mono text-[10px] font-semibold text-t1">
                    {day.date.slice(8)}
                  </div>
                  <div className="font-mono text-[8.5px] mt-0.5 truncate">{st.short}</div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 4. Baseline vs Current Health Metrics */}
      <div
        className="rounded-xl p-3.5 space-y-2.5"
        style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-subCyan" />
            <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-t1 font-semibold">
              Pre-Habit Baseline vs Habit Period
            </span>
          </div>
        </div>

        {/* Mandatory explicit causality disclosure */}
        <div
          className="rounded-lg px-2.5 py-1.5 flex items-start gap-2 text-[11px] text-t2"
          style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
        >
          <AlertTriangle className="w-3.5 h-3.5 text-amb shrink-0 mt-0.5" />
          <span>{data.causality_note}</span>
        </div>

        {data.metric_comparisons.length === 0 ? (
          <p className="text-[11.5px] text-t3">
            No monitored biometric metrics selected. Edit settings below to add metrics.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {data.metric_comparisons.map((m) => (
              <div
                key={m.metric}
                className="rounded-lg p-2.5 space-y-1"
                style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-semibold text-t1">{m.label}</span>
                  {!m.missing && m.delta !== null && (
                    <span
                      className="font-mono text-[10.5px] font-semibold"
                      style={{ color: m.delta >= 0 ? 'var(--ok)' : 'var(--amb)' }}
                    >
                      {formatDelta(m.delta, m.unit)}
                    </span>
                  )}
                </div>

                {m.missing ? (
                  <div className="text-[11px] text-t3">
                    No synced wearable data{m.reason ? ` (${m.reason})` : ''}
                  </div>
                ) : (
                  <div className="flex items-center justify-between font-mono text-[10.5px] text-t2">
                    <span>
                      Base: <strong className="text-t1">{formatNumber(m.baseline_median, m.unit)}</strong>{' '}
                      (n={m.baseline_n})
                    </span>
                    <span>
                      Now: <strong className="text-t1">{formatNumber(m.current_median, m.unit)}</strong>{' '}
                      (n={m.current_n})
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 5. Notification Audit Log & Privacy Disclosure */}
      <div
        className="rounded-xl p-3.5 space-y-2"
        style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Bell className="w-3.5 h-3.5 text-branchOpen" />
            <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-t1 font-semibold">
              Notification Audit Log
            </span>
          </div>
          <span className="inline-flex items-center gap-1 font-mono text-[9.5px] text-ok">
            <ShieldCheck className="w-3 h-3" />
            Zero biometric rows sent
          </span>
        </div>

        {data.notifications.length === 0 ? (
          <p className="text-[11px] text-t3">
            No reminders dispatched yet. Click &ldquo;Send Telegram Reminder (n8n)&rdquo; above to test delivery.
          </p>
        ) : (
          <div className="space-y-1.5">
            {data.notifications.slice(0, 6).map((n) => {
              const isOpen = Boolean(expandedNotifs[n.id]);
              return (
                <div
                  key={n.id}
                  className="rounded-lg p-2"
                  style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 font-mono text-t1">
                      <span>{n.scheduled_date}</span>
                      <span className="text-t3">· {n.kind}</span>
                      <span className="text-t3">· {n.channel}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className="font-mono text-[10px] uppercase"
                        style={{
                          color:
                            n.delivery_status === 'failed'
                              ? 'var(--change)'
                              : n.delivery_status === 'replied'
                                ? 'var(--ok)'
                                : 'var(--branch-open)',
                        }}
                      >
                        {n.delivery_status}
                        {n.error_code ? ` (${n.error_code})` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedNotifs((prev) => ({ ...prev, [n.id]: !prev[n.id] }))
                        }
                        className="inline-flex items-center gap-0.5 font-mono text-[10px] text-subCyan hover:underline"
                      >
                        {isOpen ? (
                          <ChevronDown className="w-3 h-3" />
                        ) : (
                          <ChevronRight className="w-3 h-3" />
                        )}
                        <span>What n8n saw</span>
                      </button>
                    </div>
                  </div>
                  {isOpen && (
                    <pre
                      className="mt-2 p-2 rounded-md font-mono text-[10px] text-t2 overflow-x-auto"
                      style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
                    >
                      {JSON.stringify(n.sent_payload, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 6. Collapsible Edit Schedule / Telegram Chat ID */}
      <div
        className="rounded-xl p-3"
        style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
      >
        <button
          type="button"
          onClick={() => setEditOpen((v) => !v)}
          className="w-full flex items-center justify-between text-[11.5px] font-medium text-t1"
        >
          <span className="inline-flex items-center gap-1.5">
            <Settings2 className="w-3.5 h-3.5 text-t2" />
            <span>Edit Schedule / Telegram Chat ID</span>
          </span>
          {editOpen ? <ChevronDown className="w-3.5 h-3.5 text-t3" /> : <ChevronRight className="w-3.5 h-3.5 text-t3" />}
        </button>

        {editOpen && (
          <div className="mt-3 pt-3 border-t border-border">
            <HabitConfigForm
              branchTitle={branchTitle}
              availableMetrics={data.available_metrics}
              initial={config}
              submitLabel="Update Habit Settings"
              onSave={handleSaveConfig}
              onCancel={() => setEditOpen(false)}
            />
          </div>
        )}
      </div>
    </div>
  );
};
