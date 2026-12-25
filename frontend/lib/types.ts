export type MonitorStatus = "pending" | "up" | "down" | "paused";

export interface CheckPoint {
  checked_at: string;
  is_up: boolean;
  status_code: number | null;
  latency_ms: number | null;
  error: string | null;
}

export interface Monitor {
  id: number;
  name: string;
  url: string;
  method: "GET" | "HEAD";
  interval_seconds: number;
  expected_status: number;
  timeout_seconds: number;
  is_active: boolean;
  status: MonitorStatus;
  consecutive_failures: number;
  last_checked_at: string | null;
  last_latency_ms: number | null;
  last_status_code: number | null;
  last_error: string | null;
  ssl_expires_at: string | null;
  created_at: string;
  uptime_24h: number | null;
  uptime_7d: number | null;
  avg_latency_24h: number | null;
  recent_checks: CheckPoint[];
}

export interface MonitorInput {
  name: string;
  url: string;
  method: "GET" | "HEAD";
  interval_seconds: number;
  expected_status: number;
  timeout_seconds: number;
}

export interface Incident {
  id: number;
  monitor_id: number;
  monitor_name: string;
  started_at: string;
  resolved_at: string | null;
  reason: string;
  duration_seconds: number;
  ongoing: boolean;
}

export interface StatusPage {
  id: number;
  slug: string;
  title: string;
  description: string;
  monitor_ids: number[];
  created_at: string;
}

export interface PublicStatus {
  slug: string;
  title: string;
  description: string;
  overall: "operational" | "partial_outage" | "major_outage" | "no_data";
  monitors: {
    id: number;
    name: string;
    status: MonitorStatus;
    uptime_24h: number | null;
    uptime_7d: number | null;
    avg_latency_24h: number | null;
    recent_checks: { checked_at: string; is_up: boolean; latency_ms: number | null }[];
  }[];
  active_incidents: { monitor_name: string; started_at: string; reason: string }[];
  generated_at: string;
}

export interface AppSettings {
  telegram_chat_id: string;
  telegram_bot_token_set: boolean;
  telegram_bot_token_source: "env" | "dashboard" | null;
  telegram_bot_token_hint: string;
  alert_email: string;
  smtp_configured: boolean;
  failure_threshold: number;
  admin_token_required: boolean;
}

export interface TestAlertResult {
  telegram: { ok: boolean; detail: string };
  email: { ok: boolean; detail: string };
}

export type OutageCause = "power" | "battery" | "fiber" | "ups_device" | "upstream" | "core" | "unknown";

export interface AreaInput {
  name: string;
  parent_id: number | null;
  mains_monitor_id: number | null;
  ups_monitor_id: number | null;
}

export interface Area extends AreaInput {
  id: number;
  mains_status: MonitorStatus | null;
  ups_status: MonitorStatus | null;
  cause: OutageCause | "ok";
  label: string;
  action: string;
  action_bn: string;
  evidence: string;
  since: string | null;
}

export interface Outage {
  id: number;
  area_name: string;
  cause: OutageCause;
  label: string;
  evidence: string;
  confirmed_cause: string | null;
  started_at: string;
  resolved_at: string | null;
  duration_seconds: number;
}
