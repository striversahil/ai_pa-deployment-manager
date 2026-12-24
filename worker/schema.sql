PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_login TEXT NOT NULL,
  user_id INTEGER,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_codes (
  code_hash TEXT PRIMARY KEY,
  user_login TEXT NOT NULL,
  user_id INTEGER,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS actions (
  id TEXT PRIMARY KEY,
  env TEXT NOT NULL CHECK (env IN ('staging', 'production')),
  kind TEXT NOT NULL DEFAULT 'deploy',
  trigger_source TEXT NOT NULL DEFAULT 'ui',
  mode TEXT NOT NULL DEFAULT 'manual',
  target_sha TEXT,
  target_short TEXT,
  branch TEXT,
  branch_head_before TEXT,
  live_sha_before TEXT,
  status TEXT NOT NULL,
  reason TEXT,
  requested_by TEXT NOT NULL,
  reset_staging_db INTEGER NOT NULL DEFAULT 0,
  allow_destructive INTEGER NOT NULL DEFAULT 0,
  override_warnings INTEGER NOT NULL DEFAULT 0,
  acknowledge_destructive INTEGER NOT NULL DEFAULT 0,
  workflow_run_id INTEGER,
  workflow_url TEXT,
  error TEXT,
  warnings_json TEXT,
  preview_json TEXT,
  migrations_json TEXT,
  completion_json TEXT,
  backup_ref TEXT,
  branch_update_status TEXT,
  branch_update_error TEXT,
  tag_name TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  updated_at TEXT NOT NULL,
  workflow_dispatched_at TEXT,
  last_polled_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_actions_env_created ON actions(env, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_actions_target ON actions(env, target_sha, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_actions_status ON actions(status, created_at);

CREATE TABLE IF NOT EXISTS repo_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS expected_branch_updates (
  branch TEXT NOT NULL,
  sha TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (branch, sha)
);

CREATE TABLE IF NOT EXISTS cache (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
