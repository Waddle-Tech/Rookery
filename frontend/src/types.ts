export type Severity = 'info' | 'warn' | 'critical';
export type AlertStatus = 'firing' | 'acked' | 'resolved';

export interface User {
  id: number;
  username: string;
  display_name: string;
  role: 'admin' | 'member';
  signal_number: string;
  quiet_enabled: boolean;
  quiet_start: string;
  quiet_end: string;
  quiet_allow_critical: boolean;
  created_at: string;
  channel_ids?: number[];
  push_device_count?: number;
}

export interface FolderItem {
  id: number;
  name: string;
  channel_count: number;
}

export interface Channel {
  id: number;
  slug: string;
  name: string;
  color: string;
  description: string;
  signal_fallback: boolean;
  sms_enabled?: boolean;
  folder?: string;
  subscribed?: boolean;
  min_severity?: Severity;
  muted_until?: string | null;
  firing_count?: number;
  total_count?: number;
}

export interface AlertItem {
  id: number;
  channel_id: number;
  channel_slug: string;
  channel_name: string;
  channel_color: string;
  source_id: number | null;
  source_name: string;
  title: string;
  message: string;
  severity: Severity;
  status: AlertStatus;
  external_key: string | null;
  url: string | null;
  tags: string[];
  would_notify?: string;
  occurrence_count: number;
  created_at: string;
  updated_at: string;
  acked_at: string | null;
  acked_by: string | null;
  resolved_at: string | null;
}

export interface PushSubscriptionItem {
  id: number;
  endpoint: string;
  device_label: string;
  user_agent: string;
  created_at: string;
  last_success_at: string | null;
}

export interface SourceItem {
  id: number;
  name: string;
  adapter: string;
  default_channel_id: number | null;
  default_channel_slug: string | null;
  token_prefix: string;
  enabled: boolean;
  maintenance_mode?: boolean;
  auto_resolve?: boolean;
  last_used_at: string | null;
  created_at: string;
}

export interface SystemSettings {
  signal_enabled: string;
  signal_api_url: string;
  signal_sender_number: string;
  signal_mode: string;
  sms_enabled: string;
  sms_provider: string;
  sms_auth_type: string;
  sms_api_url: string;
  sms_token_url: string;
  sms_client_id: string;
  sms_has_secret?: string;
  sms_scope: string;
  sms_has_api_token?: string;
  sms_basic_user: string;
  sms_has_basic_pass?: string;
  sms_from_number: string;
  sms_to_number: string;
  sms_payload_template: string;
  sms_twilio_sid: string;
  sms_has_twilio_token?: string;
  sms_mode: string;
  oidc_enabled?: string;
  oidc_issuer_url?: string;
  oidc_client_id?: string;
  oidc_scopes?: string;
  oidc_display_name?: string;
  oidc_auto_provision?: string;
  oidc_admin_group?: string;
  oidc_has_secret?: string;
  oidc_redirect_uri?: string;
  message_template: string;
  dedup_window_sec: string;
  retention_days: string;
  app_name: string;
  app_tagline: string;
  accent_color: string;
  bg_color: string;
  card_color: string;
  logo_updated_at: string;
}

export interface BrandConfig {
  app_name: string;
  app_tagline: string;
  accent_color: string;
  bg_color: string;
  card_color: string;
  has_logo: boolean;
  logo_url: string | null;
}

export interface AuthProviders {
  passkey_enabled: boolean;
  oidc_enabled: boolean;
  oidc_display_name: string;
}

export interface PasskeyItem {
  id: number;
  label: string;
  created_at: string;
  last_used_at: string | null;
}

export interface IgnoredRule {
  id: number;
  channel_id: number;
  channel_slug: string;
  channel_name: string;
  channel_color: string;
  title: string;
  external_key: string | null;
  created_by: string;
  created_at: string;
}

export interface AlertRule {
  id: number;
  channel_id: number | null;
  channel_name: string | null;
  channel_color: string | null;
  match_text: string;
  override_severity: '' | 'info' | 'warn' | 'critical';
  push_action?: 'default' | 'force' | 'suppress';
  sms_action: 'default' | 'force' | 'suppress';
  signal_action: 'default' | 'force' | 'suppress';
  created_at: string;
}

export interface AboutInfo {
  version: string;
  latest_version: string | null;
  update_available: boolean;
  release_url: string;
  checked_at: string;
  repo_url: string;
  changelog_url: string;
  license: string;
  config_source: 'config.yaml' | 'env';
  has_custom_logo: boolean;
  delivery: {
    push: boolean;
    sms: boolean;
    signal: boolean;
    signal_mode?: string;
    sms_mode?: string;
  };
  auth: {
    passkeys: boolean;
    oidc: boolean;
  };
}

export interface AdminAboutInfo extends AboutInfo {
  config_file: string;
  db_size_bytes: number;
  python_version: string;
  tz: string;
  counts: {
    users: number;
    channels: number;
    folders: number;
    sources: number;
    alerts: number;
    push_subscriptions: number;
    passkeys: number;
  };
}
