import React, { useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import {
  CheckCircle2,
  Clock,
  FlaskConical,
  Mic,
  Plus,
  Repeat,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  Watch,
  X,
} from 'lucide-react';
import { api } from '../../api';
import {
  formatTargetWithUnit,
  formatTime12h,
  normalizeStrictHHMM,
  parseHabitIntent,
  type ParsedHabitIntent,
} from '../../utils/habitIntentParser';
import type {
  BranchPrefill,
  CreateBranchInput,
  HabitChannel,
  HabitConfigInput,
  HabitScheduleDay,
  HabitTargetOp,
} from '../../types';

export type NewBranchPrefill = BranchPrefill & {
  anchorDate?: string;
  outcome?: CreateBranchInput['outcome'];
};

interface NewBranchModalProps {
  open: boolean;
  initialMode: 'manual' | 'voice';
  timelineDate: string;
  prefill?: NewBranchPrefill | null;
  onClose: () => void;
  onCreate: (input: CreateBranchInput, onSaved: () => void, habitConfig?: HabitConfigInput) => Promise<void>;
}

const WEEKDAY_OPTIONS: Array<{ id: HabitScheduleDay; label: string }> = [
  { id: 'mon', label: 'Mon' },
  { id: 'tue', label: 'Tue' },
  { id: 'wed', label: 'Wed' },
  { id: 'thu', label: 'Thu' },
  { id: 'fri', label: 'Fri' },
  { id: 'sat', label: 'Sat' },
  { id: 'sun', label: 'Sun' },
];

const DEFAULT_SCHEDULE_DAYS: HabitScheduleDay[] = ['mon', 'tue', 'wed', 'thu', 'fri'];

const HABIT_UNIT_OPTIONS = [
  'minutes',
  'sessions',
  'steps',
  'pages',
  'ml',
  'hours',
  'km',
  'reps',
  'cups',
  'chapters',
  'doses',
  'cutoff',
] as const;

const METRIC_LABELS: Record<string, string> = {
  steps: 'Steps',
  exercise_min: 'Exercise min',
  distance_km: 'Distance km',
  water_ml: 'Water ml',
  caffeine_pm: 'Late caffeine',
  sleep_min: 'Sleep duration',
  screen_late_min: 'Late screen time',
  resting_hr_bpm: 'Resting HR',
  hrv_ms: 'HRV',
  lights_out: 'Lights out',
};

const HABIT_METRIC_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'steps', label: 'Daily steps' },
  { key: 'exercise_min', label: 'Exercise minutes' },
  { key: 'resting_hr_bpm', label: 'Resting HR' },
  { key: 'sleep_min', label: 'Sleep duration' },
  { key: 'hrv_ms', label: 'HRV (ms)' },
  { key: 'water_ml', label: 'Water intake' },
  { key: 'screen_late_min', label: 'Late screen time' },
  { key: 'caffeine_pm', label: 'Afternoon caffeine' },
];

const DEFAULT_MONITORED_METRICS = ['steps', 'exercise_min', 'resting_hr_bpm', 'sleep_min'];

const VOICE_INPUT_LANGUAGES = [
  { id: 'auto', label: 'Auto (90+)' },
  { id: 'en', label: 'EN' },
  { id: 'hi', label: 'हिन्दी' },
  { id: 'kn', label: 'ಕನ್ನಡ' },
] as const;

type VoiceInputLang = (typeof VOICE_INPUT_LANGUAGES)[number]['id'];

const VOICE_PRESETS = [
  {
    label: 'Afternoon crash (3 PM)',
    transcript:
      'I keep crashing around 3 PM every afternoon. Maybe it is heavy rice lunches, late sleep, or skipping my morning walk.',
    parsed: {
      title: 'Why do I crash at 3 PM every afternoon?',
      branch_type: 'investigation' as const,
      outcome: 'afternoon_energy' as NonNullable<CreateBranchInput['outcome']>,
      hypotheses: [],
    },
  },
  {
    label: 'Morning walk habit',
    transcript:
      'Start a new habit branch to walk 25 minutes every morning before 9 AM and see if my daily energy improves.',
    parsed: {
      title: 'Walk 25 min every morning before 9 AM',
      branch_type: 'habit' as const,
      outcome: 'auto' as NonNullable<CreateBranchInput['outcome']>,
      hypotheses: [],
    },
  },
  {
    label: 'Guitar practice habit',
    transcript: 'Practice guitar 25 mins Mon Wed Fri at 8 PM',
    parsed: {
      title: 'Practice guitar 25 mins Mon Wed Fri at 8 PM',
      branch_type: 'habit' as const,
      outcome: 'auto' as NonNullable<CreateBranchInput['outcome']>,
      hypotheses: [],
    },
  },
];

const HABIT_LANGUAGE_CUE_RE =
  /\b(habit|routine|every\s+(?:day|morning|afternoon|evening|night|other\s+day)|daily|weekdays?|weekends?|days?\s+(?:a|per|\/)\s*w(?:ee)?k|times?\s+(?:a|per|\/)\s*w(?:ee)?k|x\s*(?:a|per|\/)\s*w(?:ee)?k|once\s+a\s+week|twice\s+a\s+week|start\s+(?:walking|running|reading|practicing|meditating|journaling))\b/i;

function extractStructuredFromTranscript(transcript: string, englishSource?: string): {
  title: string;
  branch_type: 'investigation' | 'habit';
  outcome: NonNullable<CreateBranchInput['outcome']>;
  hypotheses: string[];
} {
  const analysisText = (englishSource || transcript).trim();
  const isHabit = HABIT_LANGUAGE_CUE_RE.test(analysisText);

  const cleanedTitle = analysisText
    .replace(/^(create|start|log|add)\s+(a\s+)?(new\s+)?(branch|habit|investigation)\s*(for|to|about)?\s*/i, '')
    .trim();
  const shortTitle = isHabit
    ? analysisText
    : cleanedTitle.length > 58
    ? `${cleanedTitle.slice(0, 56).trim()}…`
    : cleanedTitle || 'New health investigation';

  return {
    title: shortTitle,
    branch_type: isHabit ? 'habit' : 'investigation',
    outcome: 'auto',
    hypotheses: [],
  };
}

export const NewBranchModal: React.FC<NewBranchModalProps> = ({
  open,
  initialMode,
  timelineDate,
  prefill = null,
  onClose,
  onCreate,
}) => {
  const [mode, setMode] = useState<'manual' | 'voice'>(initialMode);
  const [branchType, setBranchType] = useState<'investigation' | 'habit'>('investigation');
  const [title, setTitle] = useState('');
  const [hypInput, setHypInput] = useState('');
  const [outcome, setOutcome] = useState<NonNullable<CreateBranchInput['outcome']>>('auto');
  const [startDate, setStartDate] = useState(timelineDate);

  // Habit Branch configuration state
  const [habitName, setHabitName] = useState('');
  const [targetValue, setTargetValue] = useState('30');
  const [targetUnit, setTargetUnit] = useState('minutes');
  const [targetMetric, setTargetMetric] = useState<string | null>(null);
  const [targetOp, setTargetOp] = useState<HabitTargetOp | null>(null);
  const [scheduleDays, setScheduleDays] = useState<HabitScheduleDay[]>(DEFAULT_SCHEDULE_DAYS);
  const [reminderTime, setReminderTime] = useState('18:00');
  const [channel, setChannel] = useState<HabitChannel>('telegram');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [monitoredMetrics, setMonitoredMetrics] = useState<string[]>(DEFAULT_MONITORED_METRICS);
  const [dirtyFields, setDirtyFields] = useState<Set<string>>(() => new Set());
  const [parsedPreview, setParsedPreview] = useState<ParsedHabitIntent>(() => parseHabitIntent(''));

  const syncHabitFromText = (rawText: string, overrideDirty?: Set<string>) => {
    const parsed = parseHabitIntent(rawText);
    setParsedPreview(parsed);
    const activeDirty = overrideDirty ?? dirtyFields;

    if (!activeDirty.has('habitName')) {
      setHabitName(parsed.habitName);
    }
    if (!activeDirty.has('targetValue')) {
      setTargetValue(String(parsed.targetValue));
    }
    if (!activeDirty.has('targetUnit')) {
      setTargetUnit(parsed.targetUnit);
    }
    if (!activeDirty.has('reminderTime')) {
      setReminderTime(normalizeStrictHHMM(parsed.reminderTime));
    }
    if (!activeDirty.has('scheduleDays')) {
      setScheduleDays(parsed.scheduleDays);
    }
    if (!activeDirty.has('monitoredMetrics')) {
      setMonitoredMetrics(parsed.monitoredMetrics);
    }
    if (!activeDirty.has('targetMetric')) {
      setTargetMetric(parsed.targetMetric);
      setTargetOp(parsed.targetOp);
    }
  };

  useEffect(() => {
    if (!open) return;
    setStartDate(prefill?.anchorDate ?? timelineDate);
    if (prefill) {
      const seedText = prefill.title ?? '';
      const parsed = parseHabitIntent(seedText);
      const nextDirty = new Set<string>();
      setMode('manual');
      setBranchType(prefill.branchType ?? 'habit');
      setTitle(seedText);
      setHypInput('');
      setOutcome(prefill.outcome ?? 'auto');
      setParsedPreview(parsed);
      setHabitName(parsed.habitName || seedText);

      if (prefill.targetValue && prefill.targetValue > 0) {
        setTargetValue(String(prefill.targetValue));
        nextDirty.add('targetValue');
      } else {
        setTargetValue(String(parsed.targetValue));
      }
      if (prefill.targetUnit) {
        setTargetUnit(prefill.targetUnit);
        nextDirty.add('targetUnit');
      } else {
        setTargetUnit(parsed.targetUnit);
      }
      if (prefill.targetMetric !== undefined) {
        setTargetMetric(prefill.targetMetric);
        setTargetOp(prefill.targetOp ?? (prefill.targetMetric ? '>=' : null));
        nextDirty.add('targetMetric');
      } else {
        setTargetMetric(parsed.targetMetric);
        setTargetOp(parsed.targetOp);
      }
      setReminderTime(normalizeStrictHHMM(parsed.reminderTime));
      setScheduleDays(parsed.scheduleDays);
      if (prefill.monitoredMetrics) {
        setMonitoredMetrics(prefill.monitoredMetrics);
        nextDirty.add('monitoredMetrics');
      } else {
        setMonitoredMetrics(parsed.monitoredMetrics);
      }
      setDirtyFields(nextDirty);
    } else {
      const blankParsed = parseHabitIntent('');
      setBranchType('investigation');
      setTitle('');
      setHabitName('');
      setHypInput('');
      setOutcome('auto');
      setTargetValue('30');
      setTargetUnit('minutes');
      setTargetMetric(null);
      setTargetOp(null);
      setScheduleDays(DEFAULT_SCHEDULE_DAYS);
      setReminderTime('18:00');
      setChannel('telegram');
      setTelegramChatId('');
      setMonitoredMetrics(DEFAULT_MONITORED_METRICS);
      setDirtyFields(new Set());
      setParsedPreview(blankParsed);
    }
  }, [open, timelineDate, prefill]);
  const [submitStage, setSubmitStage] = useState<'saving' | 'drafting' | 'updating' | null>(null);
  const submitting = submitStage !== null;
  const submitInProgress = useRef(false);
  const [submitError, setSubmitError] = useState('');

  // Voice + ElevenLabs state
  const [voicePhase, setVoicePhase] = useState<'idle' | 'requesting' | 'recording' | 'transcribing'>('idle');
  const [voiceInputLang, setVoiceInputLang] = useState<VoiceInputLang>('auto');
  const [transcript, setTranscript] = useState('');
  const [englishTranscript, setEnglishTranscript] = useState('');
  const [detectedLanguage, setDetectedLanguage] = useState('');
  const [voiceStatus, setVoiceStatus] = useState('');
  const isRecording = voicePhase === 'recording';
  const voiceBusy = voicePhase !== 'idle';

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const captureVersion = useRef(0);

  useEffect(() => {
    setVoicePhase('idle');
    setVoiceStatus('');
    setSubmitError('');
    return () => {
      captureVersion.current += 1;
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        recorder.onstop = null;
        recorder.ondataavailable = null;
        recorder.onerror = null;
        if (recorder.state !== 'inactive') recorder.stop();
        recorder.stream.getTracks().forEach((track) => track.stop());
      }
      mediaRecorderRef.current = null;
    };
  }, [open, mode]);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode, open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitInProgress.current) onClose();
    };
    if (open) window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const applyParsedDraft = (parsed: {
    title: string;
    branch_type: 'investigation' | 'habit';
    outcome?: NonNullable<CreateBranchInput['outcome']>;
    hypotheses: string[];
  }) => {
    const resolvedType = branchType === 'habit' ? 'habit' : parsed.branch_type;
    setTitle(parsed.title);
    setBranchType(resolvedType);
    setHypInput(parsed.hypotheses.join(', '));
    setOutcome(parsed.outcome ?? 'auto');
    if (resolvedType === 'habit') {
      const freshDirty = new Set<string>();
      setDirtyFields(freshDirty);
      syncHabitFromText(parsed.title, freshDirty);
    }
  };

  const startVoiceCapture = async () => {
    if (voiceBusy) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceStatus('Microphone recording requires a supported browser on localhost or HTTPS.');
      return;
    }
    const version = ++captureVersion.current;
    setTranscript('');
    setEnglishTranscript('');
    setDetectedLanguage('');
    setVoicePhase('requesting');
    setVoiceStatus('Allow microphone access if your browser asks.');

    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (captureVersion.current !== version) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const releaseRecorder = () => {
        recorder.stream.getTracks().forEach((track) => track.stop());
        mediaRecorderRef.current = null;
      };
      recorder.ondataavailable = ({ data }) => {
        if (data.size > 0) chunks.push(data);
      };
      recorder.onerror = () => {
        recorder.onstop = null;
        recorder.ondataavailable = null;
        chunks.length = 0;
        releaseRecorder();
        setVoicePhase('idle');
        setVoiceStatus('Recording was interrupted. Check your microphone and try again.');
      };
      recorder.onstop = async () => {
        releaseRecorder();
        if (captureVersion.current !== version) return;
        const blob = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type || 'audio/webm' });
        chunks.length = 0;
        try {
          if (!blob.size) {
            setVoiceStatus('No audio was captured. Start a new recording and speak before stopping.');
            return;
          }
          setVoicePhase('transcribing');
          setVoiceStatus('Transcribing with ElevenLabs Scribe v3…');
          const result = await api.transcribeVoiceWithElevenLabs(
            blob,
            voiceInputLang === 'auto' ? undefined : voiceInputLang
          );
          if (captureVersion.current !== version) return;
          const nativeText = result.text;
          const resolvedLang = result.language_code || (voiceInputLang === 'auto' ? 'en' : voiceInputLang);
          const englishDraft = result.english_text || nativeText;
          setTranscript(nativeText);
          setDetectedLanguage(resolvedLang);
          setEnglishTranscript(englishDraft !== nativeText ? englishDraft : '');
          const parsed = extractStructuredFromTranscript(nativeText, englishDraft);
          applyParsedDraft(parsed);
          setVoiceStatus(
            resolvedLang !== 'en'
              ? `Transcribed via ElevenLabs Scribe v3 (${resolvedLang.toUpperCase()}) · Review & approve branch below`
              : 'Transcribed via ElevenLabs Scribe v3 · Review & approve branch below'
          );
        } catch (error) {
          if (captureVersion.current === version) {
            setVoiceStatus(error instanceof Error ? error.message : 'Transcription failed. Try again or type the branch.');
          }
        } finally {
          if (captureVersion.current === version) setVoicePhase('idle');
        }
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setVoicePhase('recording');
      setVoiceStatus('Recording. Speak, then select Stop and transcribe.');
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      if (captureVersion.current !== version) return;
      setVoicePhase('idle');
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'NotAllowedError') {
        setVoiceStatus('Microphone access is blocked. Allow it in this site’s permissions and try again.');
      } else if (name === 'NotFoundError') {
        setVoiceStatus('No microphone was found. Connect or enable one and try again.');
      } else {
        setVoiceStatus('Could not start the microphone. Check your browser or system input settings.');
      }
    }
  };

  const stopVoiceCapture = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    setVoicePhase('transcribing');
    setVoiceStatus('Preparing recording…');
    recorder.stop();
  };

  const runVoicePreset = (preset: (typeof VOICE_PRESETS)[number]) => {
    setTranscript(preset.transcript);
    setEnglishTranscript('');
    setDetectedLanguage('en');
    applyParsedDraft(preset.parsed);
    setVoiceStatus('Sample voice draft ready · Review before creating the branch');
  };

  const markDirty = (field: string) => {
    setDirtyFields((prev) => {
      if (prev.has(field)) return prev;
      const next = new Set(prev);
      next.add(field);
      return next;
    });
  };

  const toggleScheduleDay = (day: HabitScheduleDay) => {
    markDirty('scheduleDays');
    setScheduleDays((prev) => {
      if (prev.includes(day)) {
        return prev.length > 1 ? prev.filter((d) => d !== day) : prev;
      }
      return WEEKDAY_OPTIONS.map((w) => w.id).filter((id) => id === day || prev.includes(id));
    });
  };

  const toggleMonitoredMetric = (metricKey: string) => {
    markDirty('monitoredMetrics');
    setMonitoredMetrics((prev) =>
      prev.includes(metricKey) ? prev.filter((k) => k !== metricKey) : [...prev, metricKey],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitInProgress.current || !title.trim()) return;

    const cleanHabitTitle = (habitName.trim() || title.trim()).slice(0, 200);
    let habitConfig: HabitConfigInput | undefined;
    if (branchType === 'habit') {
      const parsedTarget = Number(targetValue);
      if (!Number.isFinite(parsedTarget) || parsedTarget <= 0) {
        setSubmitError('Target value must be greater than 0.');
        return;
      }
      const cleanUnit = targetUnit.trim();
      if (!cleanUnit) {
        setSubmitError('Please enter a target unit (e.g. minutes, sessions, pages).');
        return;
      }
      const timezone =
        typeof Intl !== 'undefined' && Intl.DateTimeFormat
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'
          : 'Asia/Kolkata';
      habitConfig = {
        habit_name: cleanHabitTitle,
        target_value: parsedTarget,
        target_unit: cleanUnit.slice(0, 32),
        target_metric: targetMetric,
        target_op: targetMetric ? targetOp ?? '>=' : null,
        frequency_per_week: scheduleDays.length || 5,
        schedule_days: scheduleDays,
        reminder_time: reminderTime || '18:00',
        timezone,
        channel,
        channel_target: channel === 'telegram' && telegramChatId.trim() ? telegramChatId.trim() : null,
        n8n_enabled: channel === 'telegram',
        source_branch_id: prefill?.sourceBranchId ?? null,
        source_knowledge_id: prefill?.sourceKnowledgeId ?? null,
        monitored_metrics: monitoredMetrics,
      };
    }

    const hypotheses = hypInput.split(',').map((text) => text.trim()).filter(Boolean);
    const generateDrafts = branchType === 'investigation' && hypotheses.length === 0;
    submitInProgress.current = true;
    setSubmitStage(generateDrafts ? 'drafting' : 'saving');
    setSubmitError('');
    try {
      await onCreate(
        {
          title: branchType === 'habit' ? cleanHabitTitle : title.trim(),
          branch_type: branchType,
          start_date: startDate,
          metrics: branchType === 'habit' ? monitoredMetrics : [],
          outcome,
          hypotheses: branchType === 'habit' ? [] : hypotheses,
          generate_drafts: generateDrafts,
          created_via: mode === 'voice' ? 'elevenlabs_voice' : 'manual',
          voice_transcript: mode === 'voice' ? transcript : undefined,
        },
        () => setSubmitStage('updating'),
        habitConfig,
      );
      setTitle('');
      setHabitName('');
      setDirtyFields(new Set());
      setHypInput('');
      setOutcome('auto');
      setTranscript('');
      setEnglishTranscript('');
      setDetectedLanguage('');
      setTelegramChatId('');
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not create branch.');
    } finally {
      submitInProgress.current = false;
      setSubmitStage(null);
    }
  };

  const progressMessage = submitStage === 'updating' ? 'Branch saved. Updating the timeline…'
    : submitStage === 'drafting' ? 'Checking linked evidence…'
    : 'Saving your branch…';

  const modal = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-md"
      style={{ backgroundColor: 'var(--overlay)' }}
      onClick={() => { if (!submitInProgress.current) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-branch-heading"
        className="w-full max-w-[580px] rounded-2xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto"
        style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border-strong)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-mono text-[9.5px] uppercase tracking-[0.14em] text-branchOpen">
              Grow Your Root Graph
            </div>
            <h2 id="new-branch-heading" className="font-serif text-[22px] text-t1 leading-tight">Create a New Branch</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close New Branch"
            className="w-8 h-8 rounded-full flex items-center justify-center text-t2 hover:text-t1 disabled:opacity-45"
            style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Toggle: Manual vs Speak (ElevenLabs) */}
        <div
          className="mt-4 grid grid-cols-2 p-1 rounded-xl gap-1"
          style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
        >
          <button
            type="button"
            onClick={() => setMode('manual')}
            disabled={submitting}
            className="py-2 rounded-lg text-[12.5px] font-semibold flex items-center justify-center gap-2 transition-all"
            style={{
              backgroundColor: mode === 'manual' ? 'rgba(20, 184, 166, 0.18)' : 'transparent',
              color: mode === 'manual' ? 'var(--branch-open)' : 'var(--t3)',
            }}
          >
            <Plus className="w-4 h-4" />
            <span>Create Manually</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('voice')}
            disabled={submitting}
            className="py-2 rounded-lg text-[12.5px] font-semibold flex items-center justify-center gap-2 transition-all"
            style={{
              backgroundColor: mode === 'voice' ? 'rgba(20, 184, 166, 0.18)' : 'transparent',
              color: mode === 'voice' ? 'var(--branch-open)' : 'var(--t3)',
            }}
          >
            <Mic className="w-4 h-4" />
            <span>Speak with ElevenLabs</span>
          </button>
        </div>

        {/* ELEVENLABS VOICE CAPTURE PANEL */}
        {mode === 'voice' && (
          <div
            className="mt-4 rounded-xl p-4 space-y-3.5"
            style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold text-branchOpen">
                <Volume2 className="w-3.5 h-3.5" />
                ELEVENLABS VOICE BRANCH CAPTURE
              </span>
              <div
                role="group"
                aria-label="Spoken input language"
                className="inline-flex items-center p-0.5 rounded-full gap-0.5"
                style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
              >
                {VOICE_INPUT_LANGUAGES.map((opt) => {
                  const active = voiceInputLang === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setVoiceInputLang(opt.id)}
                      disabled={submitting || voiceBusy}
                      aria-pressed={active}
                      className="px-2 py-0.5 rounded-full font-mono text-[9.5px] font-semibold transition-colors disabled:opacity-50"
                      style={{
                        backgroundColor: active ? 'var(--trunk)' : 'transparent',
                        color: active ? 'var(--btn-ink)' : 'var(--t2)',
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <p className="text-[11px] text-t3">
              Recording uses ElevenLabs Scribe v3 across 90+ languages (Auto-detect, EN, हिन्दी, ಕನ್ನಡ). Use a demo sample or type to keep the input local.
            </p>

            {/* Big Interactive Mic Button + Live Waveform */}
            <div className="flex flex-col items-center py-2">
              <button
                type="button"
                onClick={isRecording ? stopVoiceCapture : startVoiceCapture}
                disabled={submitting || (voiceBusy && !isRecording)}
                className="flex items-center gap-2 rounded-full px-4 py-2.5 text-[12.5px] font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: isRecording ? 'var(--change)' : 'var(--trunk)',
                  color: isRecording ? '#ffffff' : 'var(--btn-ink)',
                  boxShadow: isRecording
                    ? '0 0 28px rgba(255, 77, 109, 0.5)'
                    : '0 0 24px var(--trunk-glow)',
                }}
              >
                {isRecording ? <Square className="h-4 w-4 fill-current" /> : <Mic className="h-4 w-4" />}
                {isRecording ? 'Stop and transcribe' : 'Start recording'}
              </button>
              {voiceStatus && <p role="status" className="mt-2.5 text-[11px] text-t2 text-center">{voiceStatus}</p>}

              {/* Quick Demo Voice Samples */}
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <span className="font-mono text-[9.5px] text-t3">Quick demo samples:</span>
                {VOICE_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => runVoicePreset(p)}
                    disabled={submitting || voiceBusy}
                    className="px-2.5 py-1 rounded-full font-mono text-[10px] text-t2 hover:text-t1 transition-colors"
                    style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
                  >
                    <Sparkles className="w-3 h-3 inline mr-1 text-branchOpen" />
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {transcript && (
              <div
                className="rounded-lg p-3 font-mono text-[11px] text-t2 space-y-1.5"
                style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border)' }}
              >
                <div className="flex items-center justify-between gap-2 text-[9px] uppercase text-t3">
                  <span>
                    Captured Transcript{detectedLanguage ? ` · ${detectedLanguage.toUpperCase()}` : ''}
                  </span>
                  {englishTranscript && (
                    <button
                      type="button"
                      onClick={() => setTitle(transcript.slice(0, 120))}
                      className="font-mono text-[9.5px] text-branchOpen hover:underline normal-case"
                    >
                      Use native wording as title
                    </button>
                  )}
                </div>
                <div className="text-t1">“{transcript}”</div>
                {englishTranscript && (
                  <div className="text-[10.5px] text-t3 pt-1 border-t" style={{ borderColor: 'var(--border)' }}>
                    English match: “{englishTranscript}”
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center gap-1.5 font-mono text-[9.5px] text-t3">
              <ShieldCheck className="w-3.5 h-3.5 text-ok shrink-0" />
              <span>Opt-in voice: avoid saying personal names · audio discarded from RAM after parse.</span>
            </div>
          </div>
        )}

        {/* STRUCTURED CONFIRMATION / MANUAL FORM */}
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <fieldset disabled={submitting} className="min-w-0 space-y-4">
          {/* Type Switcher */}
          <div className="grid grid-cols-2 gap-2.5">
            {[
              {
                id: 'investigation' as const,
                icon: <FlaskConical className="w-4 h-4" />,
                title: 'Investigation Branch',
                sub: 'Explore competing hypotheses',
              },
              {
                id: 'habit' as const,
                icon: <Repeat className="w-4 h-4" />,
                title: 'Habit Branch',
                sub: 'Track goal & bio adherence',
              },
            ].map((opt) => {
              const active = branchType === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setBranchType(opt.id);
                    if (opt.id === 'habit' && title.trim()) {
                      syncHabitFromText(title);
                    }
                  }}
                  className="p-3 rounded-xl text-left flex items-start gap-2.5 transition-all"
                  style={{
                    backgroundColor: active ? 'var(--s2)' : 'var(--bg)',
                    border: active ? '1.5px solid var(--branch-open)' : '1px solid var(--border)',
                  }}
                >
                  <span className="mt-0.5 text-branchOpen">{opt.icon}</span>
                  <div>
                    <div className="text-[12.5px] font-semibold text-t1">{opt.title}</div>
                    <div className="text-[10.5px] text-t3">{opt.sub}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {prefill?.sourceBranchId && (
            <div
              className="rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-[11.5px]"
              style={{
                backgroundColor: 'rgba(16, 185, 129, 0.10)',
                border: '1px solid rgba(16, 185, 129, 0.40)',
                color: 'var(--ok)',
              }}
            >
              <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">
                  Sprouted from verified experiment
                  {prefill.provenanceSummary ? `: ${prefill.provenanceSummary}` : ''}
                </div>
                <div className="text-t2 text-[11px] mt-0.5">
                  Source investigation <span className="font-mono text-t1">{prefill.sourceBranchId}</span>
                  {prefill.sourceKnowledgeId ? (
                    <>
                      {' '}· Evidence <span className="font-mono text-t1">{prefill.sourceKnowledgeId}</span>
                    </>
                  ) : null}
                  . Schedule, target, and Telegram reminders are auto-filled below.
                </div>
              </div>
            </div>
          )}

          {/* Question / Universal Habit Goal Input */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="new-branch-title" className="block font-mono text-[10px] uppercase text-t3">
                {branchType === 'habit' ? 'Describe Any Habit Goal (Natural Language or Voice)' : 'Investigation Question'}
              </label>
              {branchType === 'habit' && dirtyFields.size > 0 && title.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    const cleanDirty = new Set<string>();
                    setDirtyFields(cleanDirty);
                    syncHabitFromText(title, cleanDirty);
                  }}
                  className="inline-flex items-center gap-1 font-mono text-[10px] text-branchOpen hover:underline"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Re-parse from text</span>
                </button>
              )}
            </div>
            <input
              id="new-branch-title"
              type="text"
              required
              value={title}
              onChange={(e) => {
                const next = e.target.value;
                setTitle(next);
                setSubmitError('');
                if (branchType === 'habit') {
                  syncHabitFromText(next);
                }
              }}
              placeholder={
                branchType === 'habit'
                  ? 'Describe any habit — e.g. Walk at 6pm 4 days a week, Read 15 pages before bed, Practice guitar 20 min Mon Wed Fri...'
                  : 'e.g. Why do I crash at 3 PM after lunch?'
              }
              className="w-full px-3.5 py-2.5 rounded-xl text-[13.5px] text-t1 placeholder:text-t3 focus:outline-none"
              style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
            />

            {/* Live Auto-Parsed Pill Strip for Universal Habit Composition */}
            {branchType === 'habit' && (habitName.trim() || title.trim()) && (
              <div
                className="mt-2.5 rounded-xl p-2.5 space-y-2"
                style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
              >
                <div className="flex items-center justify-between gap-2 font-mono text-[9.5px] uppercase tracking-wider text-t3">
                  <span className="inline-flex items-center gap-1 text-branchOpen">
                    <Sparkles className="w-3 h-3" />
                    Live auto-parsed schedule &amp; verification
                  </span>
                  {dirtyFields.size > 0 && (
                    <span className="text-t3">Manual edits preserved</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium text-t1"
                    style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
                  >
                    <Sparkles className="w-3 h-3 text-branchOpen" />
                    {habitName.trim() || title.trim()}
                  </span>
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-t1"
                    style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
                  >
                    <span>
                      Target: {formatTargetWithUnit(targetValue || 1, targetUnit.trim() || 'sessions')}
                    </span>
                    {parsedPreview.inferredDefaults.target && !dirtyFields.has('targetValue') && !dirtyFields.has('targetUnit') && (
                      <span className="text-[9.5px] text-t3">(default)</span>
                    )}
                  </span>
                  {parsedPreview.detectedTimes.length > 1 ? (
                    <span
                      className="inline-flex flex-wrap items-center gap-1 px-2 py-0.5 rounded-full font-mono text-t1"
                      style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
                    >
                      <Clock className="w-3 h-3 text-amb shrink-0" />
                      <span className="text-[9.5px] text-t3 mr-0.5">Pick time:</span>
                      {parsedPreview.detectedTimes.map((t) => {
                        const activeTime = reminderTime === t;
                        return (
                          <button
                            key={t}
                            type="button"
                            onClick={() => {
                              markDirty('reminderTime');
                              setReminderTime(normalizeStrictHHMM(t));
                            }}
                            className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold transition-colors"
                            style={
                              activeTime
                                ? { backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }
                                : { backgroundColor: 'var(--s2)', color: 'var(--t2)' }
                            }
                          >
                            {formatTime12h(t)}
                          </button>
                        );
                      })}
                    </span>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-t1"
                      style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
                    >
                      <Clock className="w-3 h-3 text-amb" />
                      {formatTime12h(reminderTime)}
                    </span>
                  )}
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-t1"
                    style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
                  >
                    {scheduleDays.length}x/wk ·{' '}
                    {scheduleDays
                      .map((d) => d.charAt(0).toUpperCase() + d.slice(1))
                      .join(', ')}
                  </span>
                  {targetMetric ? (
                    <button
                      type="button"
                      title="Click to switch to check-in only mode"
                      onClick={() => {
                        markDirty('targetMetric');
                        setTargetMetric(null);
                        setTargetOp(null);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono font-medium"
                      style={{
                        backgroundColor: 'rgba(103, 232, 249, 0.14)',
                        border: '1px solid var(--sub-cyan)',
                        color: 'var(--sub-cyan)',
                      }}
                    >
                      <Watch className="w-3 h-3" />
                      Auto-verify: {METRIC_LABELS[targetMetric] ?? targetMetric} {targetOp ?? '>='} {targetValue}
                    </button>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono font-medium"
                      style={{
                        backgroundColor: 'rgba(16, 185, 129, 0.12)',
                        border: '1px solid rgba(16, 185, 129, 0.35)',
                        color: 'var(--ok)',
                      }}
                    >
                      ✓ Check-in habit (Telegram + UI)
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {branchType === 'habit' ? (
            <div
              className="rounded-xl p-3.5 space-y-3.5"
              style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
            >
              {/* Clean parsed habit name */}
              <label className="block space-y-1">
                <span className="block font-mono text-[10px] uppercase text-t3">Habit Title (for branch &amp; reminders)</span>
                <input
                  type="text"
                  value={habitName}
                  onChange={(e) => {
                    markDirty('habitName');
                    setHabitName(e.target.value);
                  }}
                  placeholder="Clean habit label (auto-extracted from your goal)"
                  className="w-full rounded-lg px-2.5 py-1.5 text-[12px] text-t1 placeholder:text-t3 focus:outline-none"
                  style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border-strong)' }}
                />
              </label>

              {/* Target + Freeform/Preset Unit + Reminder time */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label className="block space-y-1">
                  <span className="block font-mono text-[10px] uppercase text-t3">Target</span>
                  <input
                    type="number"
                    min="0.1"
                    step="any"
                    required
                    value={targetValue}
                    onChange={(e) => {
                      markDirty('targetValue');
                      setTargetValue(e.target.value);
                      setSubmitError('');
                    }}
                    className="w-full rounded-lg px-2.5 py-1.5 font-mono text-[12px] text-t1 focus:outline-none"
                    style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border-strong)' }}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="block font-mono text-[10px] uppercase text-t3">Unit (any)</span>
                  <input
                    type="text"
                    required
                    maxLength={32}
                    list="new-branch-habit-units"
                    value={targetUnit}
                    onChange={(e) => {
                      markDirty('targetUnit');
                      setTargetUnit(e.target.value);
                      setSubmitError('');
                    }}
                    placeholder="minutes, pages, sessions…"
                    className="w-full rounded-lg px-2.5 py-1.5 text-[12px] text-t1 placeholder:text-t3 focus:outline-none"
                    style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border-strong)' }}
                  />
                  <datalist id="new-branch-habit-units">
                    {HABIT_UNIT_OPTIONS.map((unit) => (
                      <option key={unit} value={unit} />
                    ))}
                  </datalist>
                </label>
                <label className="block space-y-1">
                  <span className="block font-mono text-[10px] uppercase text-t3">Reminder time</span>
                  <input
                    type="time"
                    value={normalizeStrictHHMM(reminderTime)}
                    onChange={(e) => {
                      markDirty('reminderTime');
                      setReminderTime(normalizeStrictHHMM(e.target.value));
                    }}
                    className="w-full rounded-lg px-2.5 py-1.5 font-mono text-[12px] text-t1 focus:outline-none"
                    style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border-strong)' }}
                  />
                </label>
              </div>

              {/* Weekday schedule pills */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-mono text-[10px] uppercase text-t3">Schedule Days</span>
                  <span className="font-mono text-[10px] text-t3">{scheduleDays.length}x / week</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAY_OPTIONS.map((day) => {
                    const selected = scheduleDays.includes(day.id);
                    return (
                      <button
                        key={day.id}
                        type="button"
                        onClick={() => toggleScheduleDay(day.id)}
                        className="px-2.5 py-1 rounded-lg font-mono text-[11px] font-medium transition-all"
                        style={{
                          backgroundColor: selected ? 'rgba(20, 184, 166, 0.16)' : 'var(--s1)',
                          border: selected ? '1px solid var(--branch-open)' : '1px solid var(--border)',
                          color: selected ? 'var(--branch-open)' : 'var(--t3)',
                        }}
                      >
                        {day.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Channel + Telegram Chat ID */}
              <div className="space-y-2">
                <label className="block space-y-1">
                  <span className="block font-mono text-[10px] uppercase text-t3">Reminder Channel</span>
                  <select
                    value={channel}
                    onChange={(e) => setChannel(e.target.value as HabitChannel)}
                    className="w-full rounded-lg px-2.5 py-1.5 text-[12px] text-t1 focus:outline-none"
                    style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border-strong)' }}
                  >
                    <option value="telegram">Telegram (via n8n)</option>
                    <option value="none">In-app only</option>
                    <option value="whatsapp" disabled>
                      WhatsApp (coming next)
                    </option>
                  </select>
                </label>

                {channel === 'telegram' && (
                  <div className="space-y-1">
                    <label htmlFor="habit-telegram-chat-id" className="block font-mono text-[10px] uppercase text-t3">
                      Telegram Chat ID
                    </label>
                    <input
                      id="habit-telegram-chat-id"
                      type="text"
                      value={telegramChatId}
                      onChange={(e) => setTelegramChatId(e.target.value)}
                      placeholder="e.g. 123456789 (optional for in-app check-ins)"
                      className="w-full rounded-lg px-2.5 py-1.5 font-mono text-[11.5px] text-t1 placeholder:text-t3 focus:outline-none"
                      style={{ backgroundColor: 'var(--s1)', border: '1px solid var(--border-strong)' }}
                    />
                    <p className="text-[10.5px] text-t3">
                      Stored encrypted (Fernet) in <span className="font-mono">rt_connections</span> for n8n reminders. Get your Chat ID from @userinfobot.
                    </p>
                  </div>
                )}
              </div>

              {/* Monitored metrics (optional — clearable for non-biometric habits) */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="font-mono text-[10px] uppercase text-t3">
                    Biometric metrics to monitor (optional)
                  </span>
                  {monitoredMetrics.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        markDirty('monitoredMetrics');
                        setMonitoredMetrics([]);
                      }}
                      className="font-mono text-[10px] text-t3 hover:text-t1 underline"
                    >
                      Clear metrics
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        markDirty('monitoredMetrics');
                        setMonitoredMetrics(['sleep_min', 'resting_hr_bpm', 'hrv_ms']);
                      }}
                      className="font-mono text-[10px] text-branchOpen hover:underline"
                    >
                      Monitor recovery
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {HABIT_METRIC_OPTIONS.map((m) => {
                    const active = monitoredMetrics.includes(m.key);
                    return (
                      <button
                        key={m.key}
                        type="button"
                        onClick={() => toggleMonitoredMetric(m.key)}
                        className="px-2.5 py-1 rounded-full text-[11px] font-medium transition-all"
                        style={{
                          backgroundColor: active ? 'rgba(103, 232, 249, 0.14)' : 'var(--s1)',
                          border: active ? '1px solid var(--sub-cyan)' : '1px solid var(--border)',
                          color: active ? 'var(--sub-cyan)' : 'var(--t3)',
                        }}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Sub-branches (Hypotheses) */}
              <div>
                <label className="block font-mono text-[10px] uppercase text-t3 mb-1.5">
                  Possible factors (optional, comma-separated)
                </label>
                <input
                  type="text"
                  placeholder="e.g. short sleep, late caffeine"
                  value={hypInput}
                  onChange={(e) => setHypInput(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl font-mono text-[11.5px] text-t2 focus:outline-none"
                  style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border)' }}
                />
              </div>

              <label className="block space-y-1.5">
                <span className="block font-mono text-[10px] uppercase text-t3">Outcome to explain</span>
                <select
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value as NonNullable<CreateBranchInput['outcome']>)}
                  className="w-full rounded-lg px-2.5 py-1.5 text-[11px] text-t1"
                  style={{ backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)' }}
                >
                  <option value="auto">Infer from my question</option>
                  <option value="headache">Headache days</option>
                  <option value="sleep_min">Short sleep</option>
                  <option value="afternoon_energy">Afternoon energy (manual check-in)</option>
                  <option value="untracked">Other outcome</option>
                </select>
              </label>
            </>
          )}

          <p className="text-[11.5px] text-t2">
            RootTrace links relevant tracked metrics automatically. You can review the evidence after saving.
          </p>
          <label className="block space-y-1.5">
            <span className="block font-mono text-[10px] uppercase text-t3">Anchor date</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-lg border border-border bg-bg px-2.5 py-1.5 font-mono text-[11px] text-t1"
            />
          </label>

          </fieldset>

          {submitError && (
            <p role="alert" className="text-[12px] text-change">
              {submitError}
            </p>
          )}

          <div role="status" aria-atomic="true" className="sr-only">
            {submitting && progressMessage}
          </div>
          {submitting ? (
            <div className="flex min-h-12 items-center gap-3 rounded-xl border border-border-strong bg-s2 px-3.5 py-2.5" aria-hidden="true">
              <span className="branch-submit-animation">
                <span /><span /><span />
              </span>
              <span className="text-[12.5px] font-semibold text-t1">{progressMessage}</span>
            </div>
          ) : <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-[12.5px] font-medium text-t2 hover:text-t1"
              style={{ backgroundColor: 'var(--s2)', border: '1px solid var(--border)' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!title.trim()}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl text-[12.5px] font-semibold transition-opacity disabled:opacity-45"
              style={{ backgroundColor: 'var(--trunk)', color: 'var(--btn-ink)' }}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Approve & Grow Branch</span>
            </button>
          </div>}
        </form>
      </div>
    </div>
  );

  return ReactDOM.createPortal(modal, document.body);
};
