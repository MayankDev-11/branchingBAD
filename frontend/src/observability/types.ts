export interface RequestEvent {
  id: number;
  ts: number;
  iso_ts: string;
  method: string;
  path: string;
  route: string;
  status_code: number;
  duration_ms: number;
  is_error: boolean;
  error_class: 'none' | '4xx' | '5xx';
  user_hash: string;
  device_id: string;
  device_label: string;
  client_type: 'authenticated' | 'anonymous' | 'automation';
}

export interface TimelineBucket {
  ts: number;
  label: string;
  total: number;
  ok: number;
  errors: number;
  avg_ms: number;
  p95_ms: number;
}

export interface ActiveSession {
  device_id: string;
  device_label: string;
  user_hash: string;
  client_type: 'authenticated' | 'anonymous' | 'automation';
  last_seen_iso: string;
  last_seen_ago_sec: number;
  request_count: number;
}

export interface EndpointBreakdown {
  method: string;
  route: string;
  count: number;
  errors: number;
  error_rate_pct: number;
  avg_ms: number;
  p95_ms: number;
  last_status: number;
  last_seen_iso: string;
}

export interface DbHealth {
  status: 'ok' | 'error';
  latency_ms: number;
}

export interface ObservabilitySummary {
  generated_at: string;
  window_minutes: number;
  uptime_seconds: number;
  db_health: DbHealth;
  rpm_current: number;
  requests_window: number;
  requests_total: number;
  timeline: TimelineBucket[];
  errors_total: number;
  errors_window: number;
  errors_4xx: number;
  errors_5xx: number;
  errors_last_min: number;
  error_rate_pct: number;
  recent_errors: RequestEvent[];
  avg_latency_ms: number;
  p50_latency_ms: number;
  p95_latency_ms: number;
  p99_latency_ms: number;
  max_latency_ms: number;
  active_window_sec: number;
  active_users: number;
  active_devices: number;
  active_sessions: ActiveSession[];
  endpoints: EndpointBreakdown[];
  recent_events: RequestEvent[];
}

export type StreamStatus = 'live' | 'connecting' | 'polling' | 'paused' | 'denied';
