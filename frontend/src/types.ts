export type ThemeMode = 'slate-pro' | 'teal' | 'warm-neuro' | 'lab-ivory' | 'ppt-light';
export type NavView = 'dashboard' | 'investigations' | 'insights' | 'history' | 'profile' | 'observability' | 'privacy' | 'connect';

export interface TrunkDay {
  date: string;
  sleep_min: number | null;
  steps: number | null;
  water_ml: number | null;
  headache: boolean | null;
}

export interface ChangeEvent {
  id: string;
  metric: string;
  date: string;
  delta: number;
  label: string;
  record_ids: string[];
}

export interface GraphBranch {
  id: string;
  title: string;
  status: 'open' | 'concluded' | 'inconclusive';
  branch_type?: 'investigation' | 'habit';
  start_date: string;
  end_date: string | null;
  lane: number;
}

export interface KnowledgeItem {
  id: string;
  date: string;
  statement: string;
  confidence: string;
}

export interface GraphResponse {
  range: { start: string; end: string };
  trunk: TrunkDay[];
  change_events: ChangeEvent[];
  branches: GraphBranch[];
  knowledge: KnowledgeItem[];
}

export interface ClaimItem {
  text: string;
  record_ids: string[];
}

export interface BranchHypothesis {
  rank: number;
  label?: string;
  text?: string;
  confidence?: number;
  claims: ClaimItem[];
  test: string;
  test_days?: number;
  metric?: string;
  metric_label?: string;
  paired_days?: number;
  ranking_reason?: string;
  ai_priority?: { percentage: number; days: number };
  observed_chance?: Record<'with_factor' | 'without_factor', { events: number; days: number; percent: number }>;
  factor_frequency?: { percentage: number; days: number; total: number; condition: string; rule_description?: string; threshold_source?: string };
  comparison?: {
    k: number;
    n: number;
    j: number;
    m: number;
    outcome_label: string;
    control_label: string;
    factor_condition: string;
    outcome_condition: string;
    lag_days?: number;
    source?: 'check_ins';
  };
}

export interface ExperimentInfo {
  id: string;
  hypothesis_rank: number;
  description: string;
  start_date: string;
  duration_days: number;
  days_elapsed: number;
  adherence_pct: number;
  success_criterion: string;
  locked: boolean;
  locked_at: string | null;
  status: string;
}

export interface EvidenceRow {
  id: string;
  date: string;
  metric: string;
  value: number;
  label: string;
  device: string;
  source_id: string;
}

export interface BranchDetailResponse {
  id: string;
  title: string;
  status: 'open' | 'concluded' | 'inconclusive';
  branch_type?: 'investigation' | 'habit';
  start_date: string;
  outcome_metric?: string;
  change_event?: { id: string; label: string; record_ids: string[] };
  hypotheses: BranchHypothesis[];
  experiment?: ExperimentInfo;
  experiments?: ExperimentInfo[];
  evidence: EvidenceRow[];
  guidance?: { title: string; message: string };
  draft_summary?: string;
}

export interface BranchDraftContext {
  can_generate: boolean;
  sent_to_ai: string;
  provider?: string;
  related_resolutions: Array<{ id: string; title: string; date: string; note: string }>;
}

export interface WorkspaceTestCheckIn {
  date: string;
  exposed: boolean;
  outcome: boolean;
}

export interface WorkspaceTestProtocol {
  minimum_days: number;
  minimum_days_per_group: number;
  threshold_points: number;
  proposals: Array<{
    rank: number;
    factor: string;
    plan: string;
    factor_question: string;
    outcome_question: string;
  }>;
}

export interface WorkspaceTest {
  id: string;
  branch_id: string;
  rank: number;
  factor: string;
  outcome_label: string;
  factor_question: string;
  outcome_question: string;
  plan: string;
  start_date: string;
  latest_date: string;
  status: 'active' | 'completed' | 'cancelled';
  check_ins: WorkspaceTestCheckIn[];
  minimum_days: number;
  minimum_days_per_group: number;
  threshold_points: number;
  counts: {
    exposed_days: number;
    unexposed_days: number;
    exposed_outcomes: number;
    unexposed_outcomes: number;
  };
  can_finish: boolean;
  result: {
    direction: 'supported' | 'weakened' | 'inconclusive';
    difference_points: number;
    exposed_rate: number;
    unexposed_rate: number;
    summary: string;
  } | null;
  finished_date: string | null;
}

export type BranchAction = 'resolve' | 'dissolve';

export interface WorkspaceHistoryEntry {
  id: string;
  title: string;
  branch_type: 'investigation' | 'habit';
  start_date: string;
  lifecycle: 'open' | 'resolved' | 'dissolved';
  closed_date: string | null;
  resolution: string | null;
}

export interface CreateBranchInput {
  title: string;
  branch_type: 'investigation' | 'habit';
  start_date: string;
  metrics: string[];
  outcome?: 'auto' | 'headache' | 'sleep_min' | 'afternoon_energy' | 'untracked';
  hypotheses: string[];
  created_via: 'manual' | 'elevenlabs_voice';
  voice_transcript?: string;
  generate_drafts?: boolean;
}

export interface RecordDetailResponse {
  id: string;
  metric: string;
  value: number;
  unit: string;
  display: string;
  date: string;
  time: string;
  device: string;
  source_id: string;
  source_file: string;
  data_quality: number;
  normalization: string;
}

// GET /api/insights (contracts/sample_insights.json). Every number on the Insights,
// Profile and Data & help pages comes from here, computed in Python (rule 9).
export interface InsightsDay {
  date: string;
  sleep: number | null;
  sleep_id: string | null;
  water: number | null;
  water_id: string | null;
  screen: number | null;
  screen_id: string | null;
  headache: boolean | null;
  headache_id: string | null;
}

export interface InsightsHypothesis {
  branch_id: string;
  branch_title: string;
  rank: number;
  label: string;
  metric: string;
  op: string;
  threshold: number;
  exposure_text: string;
  confidence: number;
  k: number | null;
  n: number | null;
  j: number | null;
  m: number | null;
  claim: string;
  record_ids: string[];
}

export interface InsightsExperimentNight {
  date: string;
  value: number | null;
  record_id: string | null;
  met: boolean | null;
}

export interface InsightsMetricPoint {
  date: string;
  value: number;
  record_id: string;
}

export interface InsightsMetricChangeEvent {
  id: string;
  date: string;
  delta: number;
  label: string;
  before_median: number;
  after_median: number;
  record_ids: string[];
}

export interface InsightsMetricSeries {
  metric: string;
  title: string;
  unit: string;
  total_days: number;
  points: InsightsMetricPoint[];
  latest: InsightsMetricPoint;
  median: number;
  min: number;
  max: number;
  normal_low: number | null;
  normal_high: number | null;
  normal_median: number | null;
  change_event: InsightsMetricChangeEvent | null;
}

export interface InsightsResponse {
  as_of: string;
  sleep_shift: {
    change_event_id: string;
    date: string;
    delta_min: number;
    before_median_min: number;
    after_median_min: number;
    post_window_days: number;
    normal_low_min: number | null;
    normal_high_min: number | null;
    normal_median_min: number | null;
    baseline_days: number | null;
    record_ids: string[];
  } | null;
  days: InsightsDay[];
  screen: {
    weeks: { week_start: string; avg_min: number; days: number }[];
    before_avg_min: number | null;
    after_avg_min: number | null;
  };
  hypotheses: InsightsHypothesis[];
  experiment: {
    id: string;
    branch_id: string;
    description: string;
    success_criterion: string;
    metric: string;
    threshold: number;
    min_days: number | null;
    duration_days: number;
    days_elapsed: number;
    adherence_pct: number;
    status: string;
    nights: InsightsExperimentNight[];
    nights_met: number;
    nights_logged: number;
  } | null;
  knowledge_count: number;
  coverage: {
    total_observations: number;
    excluded: number;
    days: number;
    metrics: { metric: string; title: string; count: number; coverage_pct: number }[];
    sources: { source_file: string; device: string; count: number }[];
    weekly: { week_start: string; apple_health: number; other: number }[];
  };
  metric_series?: InsightsMetricSeries[];
}

// /api/connect/google/* : Fitbit / Pixel Watch through the Google Health API
export interface GoogleHealthSync {
  synced_at: string;
  range: { start: string; end: string };
  nights: number;
  avg_sleep_min: number | null;
  step_days: number;
  avg_steps: number | null;
  new_observations: Record<string, number>;
  already_present: number;
  excluded: number;
  change_events: { date: string; label: string }[];
  missing_scopes: string[];
  recent: { date: string; sleep_min: number | null; sleep_id: string | null; steps: number | null; steps_id: string | null }[];
}

export interface GoogleHealthStatus {
  configured: boolean;
  simulated: boolean; // true only for the Judge Demo account: simulated Google sign-in, made-up data
  connected: boolean;
  needs_reconnect: boolean;
  linked_at: string | null;
  last_sync: GoogleHealthSync | null;
}

// POST /api/import/apple-health
export interface ImportSummary {
  source_file: string;
  source_type?: 'apple_health' | 'health_connect' | 'csv' | string;
  import_mode?: 'initial' | 'merged' | 'replaced' | string;
  import_reason?: string;
  records_read: number;
  records_used: number;
  records_skipped: number;
  profile_skipped: boolean;
  raw_inserted: number;
  observations: Record<string, number>;
  excluded: number;
  already_present: number;
  first_date: string | null;
  last_date: string | null;
}

export interface AskResponse {
  red_flag: boolean;
  hypotheses: BranchHypothesis[];
  dropped_claims: number;
  sent_to_ai: string;
}

export interface BranchPreflightResponse {
  mode: 'direct_answer' | 'missing_data' | 'investigate';
  kind: string | null;
  reason: string;
  answer: AskResponse | null;
  available_metrics: Array<{ metric: string; title: string; days: number }>;
  suggested_questions: string[];
  missing_metrics: string[];
}

export type VoicePresetKey = 'sarah' | 'laura' | 'george' | 'charlie';
export type VoiceLanguageCode = 'en' | 'hi' | 'kn';

export interface VoicePreset {
  key: VoicePresetKey;
  label: string;
  gender: 'female' | 'male';
  style: string;
}

export interface VoiceLanguageOption {
  code: VoiceLanguageCode;
  label: string;
  native_label: string;
}

export interface VoicePresetsResponse {
  presets: VoicePreset[];
  languages: VoiceLanguageOption[];
  total_languages: string;
  default_voice: VoicePresetKey;
  default_language: VoiceLanguageCode;
}

export interface TranscribeVoiceResult {
  text: string;
  language_code: string;
  english_text: string;
  red_flag?: boolean;
}

export interface SynthesizeVoiceOptions {
  voiceKey?: VoicePresetKey;
  languageCode?: VoiceLanguageCode;
  translate?: boolean;
}

export type HabitScheduleDay = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type HabitTargetOp = '>=' | '<=' | '==';
export type HabitChannel = 'telegram' | 'whatsapp' | 'email' | 'none';
export type HabitStatus = 'active' | 'paused' | 'completed' | 'discontinued';
export type HabitCheckInStatus = 'done' | 'auto_verified' | 'skipped' | 'pending' | 'unscheduled' | 'before_start';

export interface HabitMetricOption {
  key: string;
  title: string;
  unit: string;
}

export interface HabitBaselineEntry {
  median: number | null;
  n: number;
  unit: string;
  label: string;
  missing: boolean;
  reason: string | null;
}

export interface HabitConfigInput {
  habit_name: string;
  target_value: number;
  target_unit: string;
  target_metric?: string | null;
  target_op?: HabitTargetOp | null;
  frequency_per_week?: number;
  schedule_days?: HabitScheduleDay[];
  reminder_time?: string;
  timezone?: string;
  channel?: HabitChannel;
  channel_target?: string | null;
  n8n_enabled?: boolean;
  source_branch_id?: string | null;
  source_knowledge_id?: string | null;
  monitored_metrics?: string[];
}

export interface HabitConfig {
  branch_id: string;
  habit_name: string;
  target_value: number;
  target_unit: string;
  target_metric: string | null;
  target_op: HabitTargetOp | null;
  frequency_per_week: number;
  schedule_days: HabitScheduleDay[];
  reminder_time: string;
  timezone: string;
  channel: HabitChannel;
  channel_target_masked: string | null;
  n8n_enabled: boolean;
  source_branch_id: string | null;
  source_knowledge_id: string | null;
  status: HabitStatus;
  monitored_metrics: string[];
  baseline_snapshot: Record<string, HabitBaselineEntry>;
  created_at: string;
  updated_at: string;
}

export interface HabitCheckInDay {
  date: string;
  weekday: HabitScheduleDay;
  scheduled: boolean;
  status: HabitCheckInStatus;
  source: 'ui' | 'n8n_telegram' | 'n8n_whatsapp' | 'biometric' | null;
  evidence_record_id: string | null;
}

export interface HabitMetricComparison {
  metric: string;
  label: string;
  unit: string;
  baseline_median: number | null;
  baseline_n: number;
  current_median: number | null;
  current_n: number;
  delta: number | null;
  missing: boolean;
  reason: string | null;
}

export interface HabitNotificationItem {
  id: string;
  branch_id: string;
  scheduled_date: string;
  kind: 'primary' | 'followup' | 'test';
  channel: string;
  delivery_status: 'dispatched' | 'replied' | 'failed';
  dispatched_at: string;
  responded_at: string | null;
  error_code: string | null;
  sent_payload: Record<string, unknown>;
}

export interface HabitUnconfiguredResponse {
  configured: false;
  branch_id: string;
  available_metrics: HabitMetricOption[];
}

export interface HabitConfiguredResponse {
  configured: true;
  branch_id: string;
  config: HabitConfig;
  streak_days: number;
  adherence_pct: number | null;
  today_status: HabitCheckInStatus;
  check_ins_14d: HabitCheckInDay[];
  metric_comparisons: HabitMetricComparison[];
  missing_data: boolean;
  missing_data_metrics: string[];
  notifications: HabitNotificationItem[];
  causality_note: string;
  available_metrics: HabitMetricOption[];
}

export type HabitDashboardResponse = HabitUnconfiguredResponse | HabitConfiguredResponse;

export interface HabitNudgeResponse {
  dispatched: boolean;
  notification: HabitNotificationItem;
  habit: HabitDashboardResponse;
}

export interface BranchPrefill {
  branchType?: 'investigation' | 'habit';
  title?: string;
  sourceBranchId?: string;
  sourceKnowledgeId?: string;
  monitoredMetrics?: string[];
  targetValue?: number;
  targetUnit?: string;
  targetMetric?: string | null;
  targetOp?: HabitTargetOp | null;
  provenanceSummary?: string;
}
