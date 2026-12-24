import type { ActionRow, CommitNode, Env, EnvName, SessionUser, Warning } from "./types";
import {
  compareCommits,
  createTag,
  dispatchWorkflow,
  getBranchHead,
  getChecks,
  getCommitFiles,
  getFileRaw,
  getGraph,
  getTreeMeta,
  listWorkflowRuns,
  repoPath,
  ghFetch,
  updateBranchRef,
} from "./github";
import { getLedger, invalidateLedgerCache } from "./cloudflare";
import {
  cacheGet,
  cacheSet,
  findRecentActionForTarget,
  getAction,
  hasSuccessfulStagingDeploy,
  latestActionByKind,
  latestSuccessfulAction,
  listActiveActions,
  listRecentActions,
  markExpectedBranchUpdate,
  publicAction,
  stateSet,
} from "./store";
import {
  HttpError,
  clampInt,
  mapLimit,
  nowIso,
  safeJson,
  sha256Hex,
  shortSha,
  uuid,
} from "./util";

export const DESTRUCTIVE_SQL = /\bDROP\s+(?:TABLE|COLUMN)\b|\bDELETE\s+FROM\b(?![\s\S]*?\bWHERE\b)|\bTRUNCATE\b/i;
const SHA_RE = /^[0-9a-f]{40}$/i;
const TERMINAL = new Set(["success", "failed", "cancelled"]);

function hubStub(env: Env): DurableObjectStub {
  return env.HUB.get(env.HUB.idFromName(`${env.GITHUB_OWNER}/${env.GITHUB_REPO}`));
}

export async function broadcast(env: Env, payload: unknown): Promise<void> {
  try {
    await hubStub(env).fetch("https://hub.internal/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.warn("broadcast failed:", err instanceof Error ? err.message : err);
  }
}

export function hubState(env: Env): Promise<{ active: Record<string, string | null>; queues: Record<string, string[]> }> {
  return hubStub(env)
    .fetch("https://hub.internal/state")
    .then((r) => r.json())
    .catch(() => ({ active: {}, queues: {} })) as Promise<{ active: Record<string, string | null>; queues: Record<string, string[]> }>;
}

async function hubEnqueue(env: Env, envName: EnvName, actionId: string): Promise<{ start: boolean; position: number }> {
  const res = await hubStub(env).fetch("https://hub.internal/enqueue", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ env: envName, actionId }),
  });
  return (await res.json()) as { start: boolean; position: number };
}

async function hubComplete(env: Env, envName: EnvName, actionId: string): Promise<{ nextId: string | null }> {
  const res = await hubStub(env).fetch("https://hub.internal/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ env: envName, actionId }),
  });
  return (await res.json()) as { nextId: string | null };
}

async function hubCancel(env: Env, envName: EnvName, actionId: string): Promise<{ cancelled: boolean; active: boolean }> {
  const res = await hubStub(env).fetch("https://hub.internal/cancel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ env: envName, actionId }),
  });
  return (await res.json()) as { cancelled: boolean; active: boolean };
}

function envUrls(env: Env, envName: EnvName) {
  return envName === "production"
    ? { site: env.PROD_URL, worker: env.PROD_WORKER_URL, branch: "main", label: "Production" }
    : { site: env.STAGING_URL, worker: env.STAGING_WORKER_URL, branch: "staging", label: "Staging" };
}

export interface LiveVersion {
  env: EnvName;
  url: string;
  reachable: boolean;
  version?: string;
  buildId?: string;
  commit?: string;
  builtAt?: string;
  error?: string;
  checkedAt: string;
}

export async function getLiveVersion(env: Env, envName: EnvName, force = false): Promise<LiveVersion> {
  const key = `live:${envName}`;
  if (!force) {
    const cached = await cacheGet<LiveVersion>(env, key);
    if (cached) return cached;
  }
  const urls = envUrls(env, envName);
  let out: LiveVersion;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`${urls.site}/api/app-version`, {
      headers: { "cache-control": "no-cache" },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { version?: string; buildId?: string; commit?: string; builtAt?: string };
    out = {
      env: envName,
      url: urls.site,
      reachable: true,
      version: data.version,
      buildId: data.buildId,
      commit: data.commit,
      builtAt: data.builtAt,
      checkedAt: nowIso(),
    };
  } catch (err) {
    out = {
      env: envName,
      url: urls.site,
      reachable: false,
      error: err instanceof Error ? (err.name === "AbortError" ? "timed out" : err.message) : String(err),
      checkedAt: nowIso(),
    };
  }
  await cacheSet(env, key, out, 12);
  return out;
}

export interface Preview {
  env: EnvName;
  sha: string;
  shortSha: string;
  branch: {
    name: string;
    headSha: string | null;
    exists: boolean;
    comparison: { status: string; aheadBy: number; behindBy: number; url: string | null } | null;
    forwardCommits: number;
    lostCommits: number;
    fastForward: boolean;
    isRollback: boolean;
  };
  eligible: boolean;
  legacy: boolean;
  checks: { state: "success" | "failure" | "pending" | "none"; runs: { name: string; status: string; conclusion: string | null; url: string | null }[] };
  stagingPassed: boolean;
  migrations: {
    ledgerAvailable: boolean;
    ledgerError?: string;
    pending: string[];
    pendingCount: number;
    schemaAheadCount: number;
    schemaAheadLatest: string[];
    destructive: string[];
    destructiveSql: { name: string; sql: string }[];
  };
  live: LiveVersion;
  liveCommit: string | null;
  liveSource: "live" | "record" | "none";
  warnings: (Warning & { requiresOverride?: boolean })[];
  requirements: {
    typedConfirm: boolean;
    confirmPhrase: string;
    requiresOverride: boolean;
    requiresDestructiveAck: boolean;
  };
  allowed: boolean;
  blockReason: string | null;
  suggestResetStagingDb: boolean;
}

export async function buildPreview(env: Env, envName: EnvName, sha: string): Promise<Preview> {
  if (!SHA_RE.test(sha)) throw new HttpError(400, "invalid_sha", "Expected a full 40-character commit SHA");
  const urls = envUrls(env, envName);
  const branchName = urls.branch;
  const [tree, branchHead, checks, ledger, stagingPassed, live, latestSuccess] = await Promise.all([
    getTreeMeta(env, sha),
    getBranchHead(env, branchName),
    getChecks(env, sha),
    getLedger(env, envName),
    hasSuccessfulStagingDeploy(env, sha),
    getLiveVersion(env, envName),
    latestSuccessfulAction(env, envName),
  ]);

  let comparison: Preview["branch"]["comparison"] = null;
  if (branchHead) {
    const cmp = await compareCommits(env, branchHead, sha).catch(() => null);
    if (cmp) {
      comparison = { status: cmp.status, aheadBy: cmp.aheadBy, behindBy: cmp.behindBy, url: cmp.url };
    }
  }
  const lostCommits = comparison?.behindBy ?? 0;
  const forwardCommits = comparison?.aheadBy ?? 0;
  const fastForward = !branchHead || lostCommits === 0;

  const targetMigrations = tree.migrations;
  const targetSet = new Set(targetMigrations);
  const ledgerSet = new Set(ledger.names);
  const pending = ledger.available ? targetMigrations.filter((n) => !ledgerSet.has(n)) : [];
  const schemaAhead = ledger.available ? ledger.names.filter((n) => !targetSet.has(n)) : [];
  const destructive: string[] = [];
  const destructiveSql: { name: string; sql: string }[] = [];
  if (pending.length && (envName === "production" || pending.length <= 12)) {
    await mapLimit(pending, 4, async (name) => {
      try {
        const sql = await getFileRaw(env, `founder-os_backend/migrations/${name}`, sha);
        if (DESTRUCTIVE_SQL.test(sql)) {
          destructive.push(name);
          destructiveSql.push({ name, sql: sql.slice(0, 12000) });
        }
      } catch (err) {
        if (envName === "production") console.warn(`could not inspect migration ${name}:`, err instanceof Error ? err.message : err);
      }
    });
  }
  destructive.sort();
  destructiveSql.sort((a, b) => a.name.localeCompare(b.name));

  const eligible = tree.eligible;
  const legacy = !eligible;
  const warnings: (Warning & { requiresOverride?: boolean })[] = [];
  let allowed = true;
  let blockReason: string | null = null;
  let requiresOverride = false;

  if (envName === "production" && legacy) {
    allowed = false;
    blockReason = "This commit predates the versioned-deploy baseline (missing app-update / app-version contract) and cannot be sent to production. It is available on staging only as a legacy override.";
    warnings.push({ code: "legacy_commit", severity: "danger", message: blockReason });
  } else if (envName === "staging" && legacy) {
    requiresOverride = true;
    warnings.push({
      code: "legacy_commit",
      severity: "warn",
      message: "Legacy commit: it predates the versioned frontend / controlled-update baseline. Staging deploy is best-effort and verification may fail.",
      requiresOverride: true,
    });
  }

  if (checks.state === "failure") {
    const msg = "One or more CI checks failed for this commit.";
    warnings.push({ code: "ci_failed", severity: "warn", message: msg, requiresOverride: envName === "production" });
    if (envName === "production") requiresOverride = true;
  } else if (checks.state === "pending") {
    warnings.push({ code: "ci_pending", severity: "info", message: "CI checks are still running or incomplete." });
  } else if (checks.state === "none") {
    warnings.push({ code: "ci_none", severity: "info", message: "No CI checks are attached to this commit." });
  }

  if (envName === "production" && !stagingPassed) {
    warnings.push({
      code: "not_staged",
      severity: "warn",
      message: "This exact commit has not completed a successful staging deployment.",
      requiresOverride: true,
    });
    requiresOverride = true;
  }

  if (!ledger.available) {
    const msg = `Could not read the ${envName} migration ledger: ${ledger.error || "unknown error"}. The workflow will re-check before applying migrations.`;
    warnings.push({ code: "ledger_unavailable", severity: "danger", message: msg, requiresOverride: envName === "production" });
    if (envName === "production") requiresOverride = true;
  } else {
    if (pending.length) {
      warnings.push({
        code: "pending_migrations",
        severity: destructive.length ? "danger" : "info",
        message: `${pending.length} pending migration${pending.length === 1 ? "" : "s"} will run before deployment: ${pending.slice(0, 4).join(", ")}${pending.length > 4 ? "…" : ""}`,
      });
    }
    if (schemaAhead.length) {
      warnings.push({
        code: "schema_ahead",
        severity: "warn",
        message: `The ${envName} database already has ${schemaAhead.length} applied migration${schemaAhead.length === 1 ? "" : "s"} that this commit does not contain (schema is ahead of code). Schema is never rolled back automatically.`,
      });
    }
    if (destructive.length) {
      if (envName === "production") {
        warnings.push({
          code: "destructive_migrations",
          severity: "danger",
          message: `Destructive SQL detected in ${destructive.join(", ")}. A fresh verified D1 export is required before migration; schema changes are not reversible.`,
          requiresOverride: true,
        });
        requiresOverride = true;
      } else {
        warnings.push({
          code: "destructive_migrations",
          severity: "warn",
          message: `Destructive SQL detected in ${destructive.join(", ")}. It will run on staging only.`,
        });
      }
    }
  }

  const isRollback = lostCommits > 0 || (comparison?.status === "diverged" && lostCommits > 0);
  if (lostCommits > 0) {
    warnings.push({
      code: "branch_rewind",
      severity: "warn",
      message: `Moving ${branchName} to this commit will drop ${lostCommits} commit${lostCommits === 1 ? "" : "s"} from the branch pointer (history is preserved by deployment tags).`,
    });
  }
  if (comparison?.status === "diverged") {
    warnings.push({
      code: "branch_diverged",
      severity: "warn",
      message: `${branchName} and this commit have diverged (${forwardCommits} forward / ${lostCommits} lost). The branch will be reset to this exact commit.`,
    });
  }

  const liveCommit = live.reachable && live.commit ? live.commit : latestSuccess?.target_sha || null;
  const liveSource: Preview["liveSource"] = live.reachable && live.commit ? "live" : latestSuccess ? "record" : "none";

  return {
    env: envName,
    sha,
    shortSha: shortSha(sha),
    branch: {
      name: branchName,
      headSha: branchHead,
      exists: !!branchHead,
      comparison,
      forwardCommits,
      lostCommits,
      fastForward,
      isRollback,
    },
    eligible,
    legacy,
    checks,
    stagingPassed,
    migrations: {
      ledgerAvailable: ledger.available,
      ledgerError: ledger.error,
      pending,
      pendingCount: pending.length,
      schemaAheadCount: schemaAhead.length,
      schemaAheadLatest: schemaAhead.slice(-5),
      destructive,
      destructiveSql,
    },
    live,
    liveCommit,
    liveSource,
    warnings,
    requirements: {
      typedConfirm: envName === "production",
      confirmPhrase: envName === "production" ? "production" : "",
      requiresOverride,
      requiresDestructiveAck: envName === "production" && destructive.length > 0,
    },
    allowed,
    blockReason,
    suggestResetStagingDb: envName === "staging" && isRollback,
  };
}

interface CreateActionBody {
  env?: string;
  sha?: string;
  reason?: string;
  resetStagingDb?: boolean;
  overrideWarnings?: boolean;
  acknowledgeDestructive?: boolean;
  confirmText?: string;
}

export async function createAction(env: Env, body: CreateActionBody, user: SessionUser) {
  const envName = body.env === "production" || body.env === "staging" ? (body.env as EnvName) : null;
  if (!envName) throw new HttpError(400, "invalid_env", "env must be staging or production");
  const sha = String(body.sha || "").toLowerCase();
  if (!SHA_RE.test(sha)) throw new HttpError(400, "invalid_sha", "Expected a full 40-character commit SHA");

  const preview = await buildPreview(env, envName, sha);
  if (!preview.allowed) {
    throw new HttpError(409, "not_allowed", preview.blockReason || "Deployment is not allowed for this commit", { preview });
  }
  const confirmText = String(body.confirmText || "");
  if (preview.requirements.typedConfirm && confirmText !== preview.requirements.confirmPhrase) {
    throw new HttpError(400, "confirm_text_required", `Type "${preview.requirements.confirmPhrase}" to confirm this production change`, { preview });
  }
  if (preview.requirements.requiresOverride && body.overrideWarnings !== true) {
    throw new HttpError(400, "override_required", "This deployment has warnings that require an explicit override", { preview });
  }
  if (preview.requirements.requiresDestructiveAck) {
    if (body.acknowledgeDestructive !== true) {
      throw new HttpError(400, "destructive_ack_required", "Destructive SQL requires explicit acknowledgement and a fresh backup", { preview });
    }
  }
  const resetStagingDb = envName === "staging" && body.resetStagingDb === true;
  const allowDestructive = envName === "production" && preview.requirements.requiresDestructiveAck && body.acknowledgeDestructive === true;

  const reason = String(body.reason || "").trim().slice(0, 500) || (envName === "production" ? "Manual production deployment" : "Manual staging deployment");
  const id = uuid();
  const now = nowIso();
  const branch = envUrls(env, envName).branch;
  const liveShaBefore = preview.liveCommit;

  await env.DB.prepare(
    `INSERT INTO actions (
      id, env, kind, trigger_source, mode, target_sha, target_short, branch,
      branch_head_before, live_sha_before, status, reason, requested_by,
      reset_staging_db, allow_destructive, override_warnings, acknowledge_destructive,
      warnings_json, preview_json, created_at, updated_at
    ) VALUES (?, ?, 'deploy', 'ui', 'manual', ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      envName,
      sha,
      shortSha(sha),
      branch,
      preview.branch.headSha,
      liveShaBefore,
      reason,
      user.login,
      resetStagingDb ? 1 : 0,
      allowDestructive ? 1 : 0,
      body.overrideWarnings === true ? 1 : 0,
      body.acknowledgeDestructive === true ? 1 : 0,
      JSON.stringify(preview.warnings),
      JSON.stringify(preview),
      now,
      now,
    )
    .run();

  const enqueue = await hubEnqueue(env, envName, id);
  if (enqueue.start) await dispatchAction(env, id);
  await broadcast(env, { type: "actions-changed", env: envName });
  const row = await getAction(env, id);
  return { action: row ? publicAction(row) : null, queuedPosition: enqueue.position };
}

export async function dispatchAction(env: Env, actionId: string): Promise<void> {
  const action = await getAction(env, actionId);
  if (!action || action.status !== "queued") return;
  const now = nowIso();
  await env.DB.prepare(
    "UPDATE actions SET status = 'running', started_at = ?, workflow_dispatched_at = ?, updated_at = ? WHERE id = ? AND status = 'queued'",
  )
    .bind(now, now, now, actionId)
    .run();

  try {
    if (action.kind === "refresh_staging_db") {
      await dispatchWorkflow(env, env.REFRESH_WORKFLOW, {
        actionId: action.id,
        sha: action.target_sha || "",
      });
    } else {
      await dispatchWorkflow(env, env.MANAGE_WORKFLOW, {
        environment: action.env,
        sha: action.target_sha || "",
        actionId: action.id,
        resetStagingDb: action.reset_staging_db ? "true" : "false",
        allowDestructive: action.allow_destructive ? "true" : "false",
        expectedBranchHead: action.branch_head_before || "",
        requestedBy: action.requested_by,
      });
    }
    await broadcast(env, { type: "action-updated", actionId: action.id, env: action.env });
  } catch (err) {
    const message = `Workflow dispatch failed: ${err instanceof Error ? err.message : String(err)}`;
    await finishActionWithoutWorkflow(env, action, false, message);
  }
}

async function finishActionWithoutWorkflow(env: Env, action: ActionRow, success: boolean, error?: string): Promise<void> {
  const now = nowIso();
  await env.DB.prepare(
    "UPDATE actions SET status = ?, error = ?, completed_at = ?, updated_at = ? WHERE id = ? AND status IN ('queued', 'running')",
  )
    .bind(success ? "success" : "failed", error || null, now, now, action.id)
    .run();
  await releaseQueue(env, action.env, action.id);
  await broadcast(env, { type: "action-updated", actionId: action.id, env: action.env });
}

export async function refreshStagingDatabase(env: Env, body: { reason?: string }, user: SessionUser) {
  const head = await getBranchHead(env, "staging");
  if (!head) throw new HttpError(409, "staging_branch_missing", "The staging branch does not exist yet");
  const id = uuid();
  const now = nowIso();
  const reason = String(body.reason || "").trim().slice(0, 500) || "Refresh staging DB from latest production backup";
  await env.DB.prepare(
    `INSERT INTO actions (
      id, env, kind, trigger_source, mode, target_sha, target_short, branch,
      branch_head_before, status, reason, requested_by, created_at, updated_at
    ) VALUES (?, 'staging', 'refresh_staging_db', 'ui', 'reset', ?, ?, 'staging', ?, 'queued', ?, ?, ?, ?)`,
  )
    .bind(id, head, shortSha(head), head, reason, user.login, now, now)
    .run();
  const enqueue = await hubEnqueue(env, "staging", id);
  if (enqueue.start) await dispatchAction(env, id);
  await broadcast(env, { type: "actions-changed", env: "staging" });
  const row = await getAction(env, id);
  return { action: row ? publicAction(row) : null, queuedPosition: enqueue.position };
}

export interface CompletionPayload {
  status?: string;
  conclusion?: string;
  workflowRunId?: number | string;
  workflowUrl?: string;
  error?: string;
  backupRef?: string;
  migrationsApplied?: string[];
  destructive?: boolean;
  source?: string;
}

export async function markActionRunning(env: Env, actionId: string, body: CompletionPayload) {
  const action = await getAction(env, actionId);
  if (!action) throw new HttpError(404, "action_not_found");
  if (TERMINAL.has(action.status) || action.status === "finalizing") return publicAction(action);
  const runId = body.workflowRunId != null ? Number(body.workflowRunId) || null : action.workflow_run_id;
  const runUrl = body.workflowUrl || action.workflow_url;
  await env.DB.prepare(
    "UPDATE actions SET status = 'running', workflow_run_id = COALESCE(?, workflow_run_id), workflow_url = COALESCE(?, workflow_url), started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ?",
  )
    .bind(runId, runUrl, nowIso(), nowIso(), actionId)
    .run();
  await broadcast(env, { type: "action-updated", actionId, env: action.env });
  const row = await getAction(env, actionId);
  return row ? publicAction(row) : null;
}

export async function completeAction(env: Env, actionId: string, body: CompletionPayload) {
  const action = await getAction(env, actionId);
  if (!action) throw new HttpError(404, "action_not_found");
  if (TERMINAL.has(action.status)) return publicAction(action);
  const rawStatus = String(body.status || body.conclusion || "").toLowerCase();
  const failed = rawStatus !== "success" && rawStatus !== "succeeded";
  const completion = {
    status: failed ? "failed" : "success",
    workflowRunId: body.workflowRunId != null ? Number(body.workflowRunId) || null : action.workflow_run_id,
    workflowUrl: body.workflowUrl || action.workflow_url,
    error: failed ? body.error || `Workflow completed with status ${rawStatus || "failure"}` : undefined,
    backupRef: body.backupRef,
    migrationsApplied: Array.isArray(body.migrationsApplied) ? body.migrationsApplied.map(String) : undefined,
    destructive: body.destructive === true,
    source: body.source || "callback",
  };
  const now = nowIso();
  const res = await env.DB.prepare(
    `UPDATE actions SET status = 'finalizing', completion_json = ?, error = COALESCE(?, error),
      workflow_run_id = COALESCE(?, workflow_run_id), workflow_url = COALESCE(?, workflow_url), updated_at = ?
     WHERE id = ? AND status IN ('queued', 'running')`,
  )
    .bind(
      JSON.stringify(completion),
      completion.error || null,
      completion.workflowRunId,
      completion.workflowUrl,
      now,
      actionId,
    )
    .run();
  if ((res.meta?.changes || 0) === 0) {
    const latest = await getAction(env, actionId);
    if (latest && latest.status === "finalizing") await finishFinalizing(env, actionId);
    return latest ? publicAction(latest) : null;
  }
  await finishFinalizing(env, actionId);
  const final = await getAction(env, actionId);
  return final ? publicAction(final) : null;
}

export async function finishFinalizing(env: Env, actionId: string): Promise<void> {
  const action = await getAction(env, actionId);
  if (!action || action.status !== "finalizing") return;
  const completion = safeJson<{
    status: string;
    error?: string;
    backupRef?: string;
    migrationsApplied?: string[];
    workflowRunId?: number;
    workflowUrl?: string;
    source?: string;
  }>(action.completion_json, { status: "failed", error: "Missing completion payload" });
  const success = completion.status === "success";
  const now = nowIso();
  let branchUpdateStatus: string | null = null;
  let branchUpdateError: string | null = null;
  let tagName: string | null = null;

  if (success && action.kind === "deploy" && action.target_sha) {
    const branch = action.env === "production" ? "main" : "staging";
    const target = action.target_sha;
    if (action.env === "production") {
      const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace("T", "-");
      tagName = `deploy-production/${stamp}-${target.slice(0, 8)}`;
      try {
        await createTag(env, tagName, target);
      } catch (err) {
        branchUpdateError = `Tag creation failed: ${err instanceof Error ? err.message : String(err)}`;
        tagName = null;
      }
    }
    try {
      const current = await getBranchHead(env, branch);
      if (current === target) {
        branchUpdateStatus = "already_at_target";
      } else if (current && action.branch_head_before && current !== action.branch_head_before) {
        branchUpdateStatus = "conflict";
        branchUpdateError = `${branch} moved from ${shortSha(action.branch_head_before)} to ${shortSha(current)} while the deployment was running; branch was not overwritten.`;
      } else if (!current) {
        branchUpdateStatus = "conflict";
        branchUpdateError = `Branch ${branch} no longer exists; live deployment succeeded but branch was not moved.`;
      } else {
        if (branch === "staging") {
          await markExpectedBranchUpdate(env, "staging", target);
          await stateSet(env, "seen:staging", target);
        } else {
          await stateSet(env, "seen:main", target);
        }
        const result = await updateBranchRef(env, branch, target, true);
        if (result.ok) {
          branchUpdateStatus = "updated";
        } else {
          branchUpdateStatus = "failed";
          branchUpdateError = result.error || "Branch update failed";
        }
      }
    } catch (err) {
      branchUpdateStatus = "failed";
      branchUpdateError = err instanceof Error ? err.message : String(err);
    }
  }

  const migrationsPayload = completion.migrationsApplied
    ? JSON.stringify({ applied: completion.migrationsApplied })
    : action.migrations_json;
  await env.DB.prepare(
    `UPDATE actions SET status = ?, error = ?, completed_at = ?, updated_at = ?,
      backup_ref = COALESCE(?, backup_ref), migrations_json = COALESCE(?, migrations_json),
      branch_update_status = COALESCE(?, branch_update_status),
      branch_update_error = COALESCE(?, branch_update_error),
      tag_name = COALESCE(?, tag_name)
     WHERE id = ?`,
  )
    .bind(
      success ? "success" : "failed",
      success ? null : completion.error || "Deployment failed",
      now,
      now,
      completion.backupRef || null,
      migrationsPayload || null,
      branchUpdateStatus,
      branchUpdateError,
      tagName,
      actionId,
    )
    .run();

  if (success) invalidateLedgerCache(action.env);
  await releaseQueue(env, action.env, actionId);
  await broadcast(env, { type: "action-finished", actionId, env: action.env, status: success ? "success" : "failed" });
  await notifySlack(env, action, success, completion.error || branchUpdateError || undefined).catch(() => {});
}

async function releaseQueue(env: Env, envName: EnvName, actionId: string): Promise<void> {
  try {
    const { nextId } = await hubComplete(env, envName, actionId);
    if (nextId && nextId !== actionId) await dispatchAction(env, nextId);
  } catch (err) {
    console.warn("releaseQueue failed:", err instanceof Error ? err.message : err);
  }
}

async function notifySlack(env: Env, action: ActionRow, success: boolean, warning?: string): Promise<void> {
  if (!env.SLACK_WEBHOOK_URL) return;
  if (success && action.env !== "production") return;
  const icon = success ? "🚀" : "❌";
  const title = action.kind === "refresh_staging_db"
    ? `Staging DB refresh ${success ? "completed" : "FAILED"}`
    : `${action.env === "production" ? "Production" : "Staging"} ${success ? "deployed" : "deploy FAILED"}`;
  const lines = [
    `${icon} *${title}*`,
    action.target_sha ? `Commit: \`${action.target_sha.slice(0, 8)}\` ${action.target_sha.slice(0, 8) === action.target_short ? "" : ""}` : "",
    `By: ${action.requested_by}${action.trigger_source === "auto" ? " (auto staging push)" : ""}`,
    action.workflow_url ? `<${action.workflow_url}|View workflow>` : "",
    warning ? `Note: ${warning}` : "",
  ].filter(Boolean);
  await fetch(env.SLACK_WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: lines.join("\n") }),
  });
}

export async function cancelAction(env: Env, actionId: string) {
  const action = await getAction(env, actionId);
  if (!action) throw new HttpError(404, "action_not_found");
  if (action.status !== "queued") {
    throw new HttpError(409, "not_cancellable", "Only queued actions can be cancelled; an in-flight deployment is never cancelled");
  }
  const now = nowIso();
  const res = await env.DB.prepare(
    "UPDATE actions SET status = 'cancelled', completed_at = ?, updated_at = ?, error = 'Cancelled while queued' WHERE id = ? AND status = 'queued'",
  )
    .bind(now, now, actionId)
    .run();
  if ((res.meta?.changes || 0) === 0) throw new HttpError(409, "not_cancellable", "Action is no longer queued");
  const hub = await hubCancel(env, action.env, actionId);
  if (hub.active) {
    await releaseQueue(env, action.env, actionId);
  }
  await broadcast(env, { type: "action-updated", actionId, env: action.env });
  const row = await getAction(env, actionId);
  return row ? publicAction(row) : null;
}

export async function getOverview(env: Env) {
  const [graph, active, recent, hub, liveStaging, liveProd, latestStaging, latestProd] = await Promise.all([
    getGraph(env),
    listActiveActions(env),
    listRecentActions(env, 18),
    hubState(env),
    getLiveVersion(env, "staging"),
    getLiveVersion(env, "production"),
    latestSuccessfulAction(env, "staging"),
    latestSuccessfulAction(env, "production"),
  ]);

  const liveFor = (live: LiveVersion, latest: ActionRow | null) => {
    const fromLive = live.reachable && live.commit ? live.commit : null;
    return {
      env: live.env,
      url: live.url,
      reachable: live.reachable,
      error: live.error,
      buildId: live.buildId || (latest ? `${latest.target_sha}-?` : null),
      version: live.version || null,
      builtAt: live.builtAt || latest?.completed_at || null,
      commit: fromLive || latest?.target_sha || null,
      source: fromLive ? "live" : latest ? "record" : "none",
      checkedAt: live.checkedAt,
      lastSuccessActionId: latest?.id || null,
    };
  };

  return {
    generatedAt: nowIso(),
    repo: graph.repo,
    branches: graph.branches,
    branchHeads: graph.branchHeads,
    histories: graph.histories,
    commits: graph.commits,
    environments: {
      staging: {
        ...liveFor(liveStaging, latestStaging),
        branch: "staging",
        branchHead: graph.branchHeads.staging || null,
        workerUrl: env.STAGING_WORKER_URL,
      },
      production: {
        ...liveFor(liveProd, latestProd),
        branch: "main",
        branchHead: graph.branchHeads.main || null,
        workerUrl: env.PROD_WORKER_URL,
      },
    },
    activeActions: active.map(publicAction),
    queue: hub,
    actions: recent.map(publicAction),
    setup: {
      githubApp: !!(env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY && env.GITHUB_APP_INSTALLATION_ID),
      webhook: !!env.GITHUB_WEBHOOK_SECRET,
      oauth: !!(env.GITHUB_OAUTH_CLIENT_ID && env.GITHUB_OAUTH_CLIENT_SECRET),
      bootstrapLogin: !!env.BOOTSTRAP_ACCESS_KEY && env.ALLOW_BOOTSTRAP_LOGIN !== "false",
    },
  };
}

export async function getCommitDetail(env: Env, sha: string) {
  if (!SHA_RE.test(sha)) throw new HttpError(400, "invalid_sha", "Expected a full 40-character commit SHA");
  const [commitRaw, files, checks, stagingPreview, productionPreview, actions] = await Promise.all([
    ghFetch<{
      sha: string;
      html_url: string;
      commit?: { message?: string; author?: { name?: string; date?: string }; committer?: { date?: string } };
      author?: { login?: string; avatar_url?: string } | null;
      parents?: { sha: string }[];
      stats?: { additions?: number; deletions?: number; total?: number };
    }>(env, repoPath(env, `/commits/${sha}`)),
    getCommitFiles(env, sha).catch(() => []),
    getChecks(env, sha).catch(() => ({ state: "none" as const, runs: [] })),
    buildPreview(env, "staging", sha).catch((err) => ({ error: err instanceof Error ? err.message : String(err) })),
    buildPreview(env, "production", sha).catch((err) => ({ error: err instanceof Error ? err.message : String(err) })),
    env.DB.prepare("SELECT * FROM actions WHERE target_sha = ? ORDER BY created_at DESC LIMIT 12").bind(sha).all<ActionRow>(),
  ]);
  const message = commitRaw.commit?.message || "";
  const commit: CommitNode & { stats?: { additions?: number; deletions?: number; total?: number } } = {
    sha: commitRaw.sha,
    short: shortSha(commitRaw.sha),
    subject: message.split("\n")[0] || shortSha(sha),
    body: message,
    authorName: commitRaw.commit?.author?.name || commitRaw.author?.login || "Unknown",
    authorLogin: commitRaw.author?.login || null,
    avatarUrl: commitRaw.author?.avatar_url || null,
    date: commitRaw.commit?.author?.date || commitRaw.commit?.committer?.date || new Date(0).toISOString(),
    url: commitRaw.html_url,
    parents: (commitRaw.parents || []).map((p) => p.sha),
    branches: [],
    stats: commitRaw.stats,
  };
  const graph = await getGraph(env).catch(() => null);
  const graphNode = graph?.commits[sha];
  if (graphNode) commit.branches = graphNode.branches;
  return {
    commit,
    files,
    checks,
    previews: { staging: stagingPreview, production: productionPreview },
    actions: (actions.results || []).map(publicAction),
  };
}

export async function listHistory(env: Env, limitRaw: unknown) {
  const limit = clampInt(limitRaw, 1, 100, 40);
  const { results } = await env.DB.prepare("SELECT * FROM actions ORDER BY created_at DESC LIMIT ?").bind(limit).all<ActionRow>();
  return { actions: (results || []).map(publicAction) };
}

export async function getDatabaseOverview(env: Env) {
  const [prodLedger, stagingLedger, mainHead, stagingHead, lastReset, treeMain, treeStaging] = await Promise.all([
    getLedger(env, "production", true),
    getLedger(env, "staging", true),
    getBranchHead(env, "main"),
    getBranchHead(env, "staging"),
    latestActionByKind(env, "staging", "refresh_staging_db"),
    getBranchHead(env, "main").then((h) => (h ? getTreeMeta(env, h).catch(() => null) : null)),
    getBranchHead(env, "staging").then((h) => (h ? getTreeMeta(env, h).catch(() => null) : null)),
  ]);
  const buildEnvInfo = (ledger: Awaited<ReturnType<typeof getLedger>>, tree: Awaited<ReturnType<typeof getTreeMeta>> | null, head: string | null, dbName: string) => {
    const ledgerSet = new Set(ledger.names);
    const targetSet = new Set(tree?.migrations || []);
    return {
      dbName,
      branchHead: head,
      ledgerAvailable: ledger.available,
      ledgerError: ledger.error,
      ledgerCount: ledger.count,
      latestAppliedAt: ledger.latestAppliedAt,
      atBranchPending: ledger.available && tree ? tree.migrations.filter((n) => !ledgerSet.has(n)) : [],
      atBranchSchemaAhead: ledger.available && tree ? ledger.names.filter((n) => !targetSet.has(n)) : [],
    };
  };
  return {
    generatedAt: nowIso(),
    production: buildEnvInfo(prodLedger, treeMain, mainHead, "waba-worker"),
    staging: buildEnvInfo(stagingLedger, treeStaging, stagingHead, "waba-worker-staging"),
    lastStagingReset: lastReset ? publicAction(lastReset) : null,
  };
}

export async function clearGraphCacheMaybe(env: Env): Promise<void> {
  await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'graph:%'").run().catch(() => {});
}

export async function createAutoStagingAction(env: Env, sha: string): Promise<ActionRow | null> {
  if (!SHA_RE.test(sha)) return null;
  const existing = await findRecentActionForTarget(env, "staging", sha, 20);
  if (existing) return existing;
  const tree = await getTreeMeta(env, sha).catch(() => null);
  if (!tree) return null;
  const liveBefore = await getLiveVersion(env, "staging");
  const latest = await latestSuccessfulAction(env, "staging");
  const liveShaBefore = liveBefore.reachable && liveBefore.commit ? liveBefore.commit : latest?.target_sha || null;
  if (!tree.eligible) {
    const id = uuid();
    const now = nowIso();
    await env.DB.prepare(
      `INSERT INTO actions (id, env, kind, trigger_source, mode, target_sha, target_short, branch, branch_head_before, live_sha_before, status, reason, requested_by, error, created_at, updated_at, completed_at)
       VALUES (?, 'staging', 'deploy', 'auto', 'auto', ?, ?, 'staging', ?, ?, 'failed', 'Auto staging deploy', 'github', ?, ?, ?, ?)`,
    )
      .bind(id, sha, shortSha(sha), sha, liveShaBefore, "Legacy commit requires a manual staging override; auto-deploy skipped.", now, now, now)
      .run();
    await broadcast(env, { type: "action-finished", actionId: id, env: "staging", status: "failed" });
    return await getAction(env, id);
  }
  const id = uuid();
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO actions (id, env, kind, trigger_source, mode, target_sha, target_short, branch, branch_head_before, live_sha_before, status, reason, requested_by, created_at, updated_at)
     VALUES (?, 'staging', 'deploy', 'auto', 'auto', ?, ?, 'staging', ?, ?, 'queued', 'Auto-deploy on staging push', 'github', ?, ?)`,
  )
    .bind(id, sha, shortSha(sha), sha, liveShaBefore, now, now)
    .run();
  await broadcast(env, { type: "actions-changed", env: "staging" });
  const enqueue = await hubEnqueue(env, "staging", id);
  if (enqueue.start) await dispatchAction(env, id);
  return await getAction(env, id);
}

export async function reconcileActionWithGithub(env: Env, action: ActionRow): Promise<unknown> {
  const workflow = action.kind === "refresh_staging_db" ? env.REFRESH_WORKFLOW : env.MANAGE_WORKFLOW;
  let runId = action.workflow_run_id;
  if (!runId) {
    try {
      const runs = await listWorkflowRuns(env, workflow);
      const found = runs.find((r) => (r.display_title || "").includes(`[${action.id}]`) || (r.name || "").includes(`[${action.id}]`));
      if (found) {
        runId = found.id;
        await env.DB.prepare(
          "UPDATE actions SET workflow_run_id = ?, workflow_url = ?, updated_at = ?, last_polled_at = ? WHERE id = ?",
        )
          .bind(found.id, found.html_url, nowIso(), nowIso(), action.id)
          .run();
      }
    } catch (err) {
      console.warn("reconcile list runs failed:", err instanceof Error ? err.message : err);
    }
  }
  if (!runId) {
    const dispatched = action.workflow_dispatched_at ? Date.parse(action.workflow_dispatched_at) : 0;
    if (dispatched && Date.now() - dispatched > 8 * 60_000) {
      await finishActionWithoutWorkflow(env, action, false, "Workflow run could not be found after 8 minutes");
      return await getAction(env, action.id);
    }
    return null;
  }
  const run = await listWorkflowRuns(env, workflow).then((runs) => runs.find((r) => r.id === runId) || null).catch(() => null);
  const updated = await env.DB.prepare("UPDATE actions SET last_polled_at = ?, updated_at = ? WHERE id = ?")
    .bind(nowIso(), nowIso(), action.id)
    .run();
  if (!run) return null;
  if (run.status === "completed") {
    const completedAt = Date.parse(run.updated_at || run.created_at || "") || 0;
    // Give the workflow callback a 90s head start so backup/migration metadata is recorded.
    if (Date.now() - completedAt > 90_000) {
      const ok = run.conclusion === "success";
      return await completeAction(env, action.id, {
        status: ok ? "success" : "failed",
        workflowRunId: run.id,
        workflowUrl: run.html_url,
        error: ok ? undefined : `Workflow ${run.conclusion || "failed"} (reconciled by scheduler)`,
        source: "scheduler",
      });
    }
  }
  return null;
}

export async function cancelStaleFinalizing(env: Env): Promise<void> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM actions WHERE status = 'finalizing' AND updated_at < ?",
  )
    .bind(new Date(Date.now() - 30_000).toISOString())
    .all<ActionRow>();
  for (const action of results || []) {
    await finishFinalizing(env, action.id);
  }
}

export async function findActionByCallback(env: Env, id: string): Promise<ActionRow | null> {
  return await getAction(env, id);
}

export async function getActionPublic(env: Env, id: string) {
  const row = await getAction(env, id);
  if (!row) throw new HttpError(404, "action_not_found");
  return publicAction(row);
}

export async function hashCallbackSecret(secret: string): Promise<string> {
  return await sha256Hex(secret);
}
