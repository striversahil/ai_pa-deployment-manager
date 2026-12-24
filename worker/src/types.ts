export interface Env {
  DB: D1Database;
  HUB: DurableObjectNamespace;
  GITHUB_OWNER: string;
  GITHUB_REPO: string;
  MANAGER_REPO: string;
  MANAGE_WORKFLOW: string;
  REFRESH_WORKFLOW: string;
  UI_URL: string;
  CORS_ORIGINS: string;
  CLOUDFLARE_ACCOUNT_ID: string;
  PROD_D1_ID: string;
  STAGING_D1_ID: string;
  STAGING_URL: string;
  PROD_URL: string;
  STAGING_WORKER_URL: string;
  PROD_WORKER_URL: string;
  ALLOW_BOOTSTRAP_LOGIN?: string;
  SESSION_TTL_HOURS?: string;
  GITHUB_OAUTH_CLIENT_ID?: string;
  GITHUB_OAUTH_CLIENT_SECRET?: string;
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GITHUB_APP_INSTALLATION_ID?: string;
  GITHUB_BOOTSTRAP_TOKEN?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  SESSION_SECRET: string;
  CALLBACK_SECRET: string;
  BOOTSTRAP_ACCESS_KEY?: string;
  CLOUDFLARE_API_TOKEN?: string;
  SLACK_WEBHOOK_URL?: string;
}

export type EnvName = "staging" | "production";

export interface ActionRow {
  id: string;
  env: EnvName;
  kind: string;
  trigger_source: string;
  mode: string;
  target_sha: string | null;
  target_short: string | null;
  branch: string | null;
  branch_head_before: string | null;
  live_sha_before: string | null;
  status: string;
  reason: string | null;
  requested_by: string;
  reset_staging_db: number;
  allow_destructive: number;
  override_warnings: number;
  acknowledge_destructive: number;
  workflow_run_id: number | null;
  workflow_url: string | null;
  error: string | null;
  warnings_json: string | null;
  preview_json: string | null;
  migrations_json: string | null;
  completion_json: string | null;
  backup_ref: string | null;
  branch_update_status: string | null;
  branch_update_error: string | null;
  tag_name: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
  workflow_dispatched_at: string | null;
  last_polled_at: string | null;
}

export interface SessionUser {
  login: string;
  id: number | null;
  tokenHash: string;
}

export interface CommitNode {
  sha: string;
  short: string;
  subject: string;
  body: string;
  authorName: string;
  authorLogin: string | null;
  avatarUrl: string | null;
  date: string;
  url: string;
  parents: string[];
  branches: string[];
}

export interface Warning {
  code: string;
  severity: "info" | "warn" | "danger";
  message: string;
}
