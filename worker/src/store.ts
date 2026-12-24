import type { ActionRow, Env } from "./types";
import { nowIso } from "./util";

export async function cacheGet<T>(env: Env, key: string): Promise<T | null> {
  const row = await env.DB.prepare("SELECT value, expires_at FROM cache WHERE key = ?").bind(key).first<{ value: string; expires_at: number }>();
  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    await env.DB.prepare("DELETE FROM cache WHERE key = ?").bind(key).run().catch(() => {});
    return null;
  }
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export async function cacheSet(env: Env, key: string, value: unknown, ttlSeconds: number): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO cache (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at",
  )
    .bind(key, JSON.stringify(value), Date.now() + ttlSeconds * 1000)
    .run();
}

export async function cacheDelPrefix(env: Env, prefix: string): Promise<void> {
  await env.DB.prepare("DELETE FROM cache WHERE key LIKE ?").bind(prefix.replace(/%/g, "\\%") + "%").run().catch(() => {});
}

export async function stateGet(env: Env, key: string): Promise<string | null> {
  const row = await env.DB.prepare("SELECT value FROM repo_state WHERE key = ?").bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function stateSet(env: Env, key: string, value: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO repo_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  )
    .bind(key, value, nowIso())
    .run();
}

export async function stateDel(env: Env, key: string): Promise<void> {
  await env.DB.prepare("DELETE FROM repo_state WHERE key = ?").bind(key).run().catch(() => {});
}

export async function markExpectedBranchUpdate(env: Env, branch: string, sha: string, ttlSeconds = 600): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO expected_branch_updates (branch, sha, expires_at) VALUES (?, ?, ?) ON CONFLICT(branch, sha) DO UPDATE SET expires_at = excluded.expires_at",
  )
    .bind(branch, sha, Date.now() + ttlSeconds * 1000)
    .run();
}

export async function consumeExpectedBranchUpdate(env: Env, branch: string, sha: string): Promise<boolean> {
  const now = Date.now();
  const row = await env.DB.prepare(
    "SELECT sha FROM expected_branch_updates WHERE branch = ? AND sha = ? AND expires_at > ?",
  )
    .bind(branch, sha, now)
    .first<{ sha: string }>();
  if (!row) return false;
  await env.DB.prepare("DELETE FROM expected_branch_updates WHERE branch = ? AND sha = ?").bind(branch, sha).run();
  return true;
}

export async function cleanupExpired(env: Env): Promise<void> {
  const now = nowIso();
  const nowMs = String(Date.now());
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM login_codes WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM oauth_states WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM expected_branch_updates WHERE expires_at <= ?").bind(Number(nowMs)),
    env.DB.prepare("DELETE FROM cache WHERE expires_at <= ?").bind(Number(nowMs)),
  ]).catch(() => {});
}

export async function getAction(env: Env, id: string): Promise<ActionRow | null> {
  return await env.DB.prepare("SELECT * FROM actions WHERE id = ?").bind(id).first<ActionRow>();
}

export async function listRecentActions(env: Env, limit = 30): Promise<ActionRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM actions ORDER BY created_at DESC LIMIT ?").bind(limit).all<ActionRow>();
  return results || [];
}

export async function listActiveActions(env: Env): Promise<ActionRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM actions WHERE status IN ('queued', 'running', 'finalizing') ORDER BY created_at ASC",
  ).all<ActionRow>();
  return results || [];
}

export async function latestSuccessfulAction(env: Env, envName: string): Promise<ActionRow | null> {
  return await env.DB.prepare(
    "SELECT * FROM actions WHERE env = ? AND kind = 'deploy' AND status = 'success' ORDER BY completed_at DESC, created_at DESC LIMIT 1",
  )
    .bind(envName)
    .first<ActionRow>();
}

export async function latestActionByKind(env: Env, envName: string, kind: string): Promise<ActionRow | null> {
  return await env.DB.prepare(
    "SELECT * FROM actions WHERE env = ? AND kind = ? ORDER BY created_at DESC LIMIT 1",
  )
    .bind(envName, kind)
    .first<ActionRow>();
}

export async function hasSuccessfulStagingDeploy(env: Env, sha: string): Promise<boolean> {
  const row = await env.DB.prepare(
    "SELECT id FROM actions WHERE env = 'staging' AND kind = 'deploy' AND target_sha = ? AND status = 'success' LIMIT 1",
  )
    .bind(sha)
    .first<{ id: string }>();
  return !!row;
}

export async function findRecentActionForTarget(env: Env, envName: string, sha: string, withinMinutes = 15): Promise<ActionRow | null> {
  const cutoff = new Date(Date.now() - withinMinutes * 60_000).toISOString();
  return await env.DB.prepare(
    "SELECT * FROM actions WHERE env = ? AND kind = 'deploy' AND target_sha = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1",
  )
    .bind(envName, sha, cutoff)
    .first<ActionRow>();
}

export function publicAction(row: ActionRow) {
  return {
    id: row.id,
    env: row.env,
    kind: row.kind,
    triggerSource: row.trigger_source,
    mode: row.mode,
    targetSha: row.target_sha,
    targetShort: row.target_short,
    branch: row.branch,
    branchHeadBefore: row.branch_head_before,
    liveShaBefore: row.live_sha_before,
    status: row.status,
    reason: row.reason,
    requestedBy: row.requested_by,
    resetStagingDb: !!row.reset_staging_db,
    allowDestructive: !!row.allow_destructive,
    overrideWarnings: !!row.override_warnings,
    workflowRunId: row.workflow_run_id,
    workflowUrl: row.workflow_url,
    error: row.error,
    warnings: row.warnings_json ? safeParse(row.warnings_json, []) : [],
    preview: row.preview_json ? safeParse(row.preview_json, null) : null,
    migrations: row.migrations_json ? safeParse(row.migrations_json, null) : null,
    backupRef: row.backup_ref,
    branchUpdateStatus: row.branch_update_status,
    branchUpdateError: row.branch_update_error,
    tagName: row.tag_name,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    updatedAt: row.updated_at,
    workflowDispatchedAt: row.workflow_dispatched_at,
  };
}

function safeParse<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
