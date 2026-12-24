import type { ActionRow, Env, EnvName } from "./types";
import { getBranchHead } from "./github";
import {
  broadcast,
  cancelStaleFinalizing,
  createAutoStagingAction,
  dispatchAction,
  finishFinalizing,
  hubState,
  reconcileActionWithGithub,
} from "./actions";
import {
  cleanupExpired,
  consumeExpectedBranchUpdate,
  getAction,
  markExpectedBranchUpdate,
  stateGet,
  stateSet,
} from "./store";
import { nowIso } from "./util";

function hubStub(env: Env): DurableObjectStub {
  return env.HUB.get(env.HUB.idFromName(`${env.GITHUB_OWNER}/${env.GITHUB_REPO}`));
}

async function hubEnqueue(env: Env, envName: EnvName, actionId: string): Promise<{ start: boolean }> {
  const res = await hubStub(env).fetch("https://hub.internal/enqueue", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ env: envName, actionId }),
  });
  return (await res.json()) as { start: boolean };
}

async function hubComplete(env: Env, envName: EnvName, actionId: string): Promise<{ nextId: string | null }> {
  const res = await hubStub(env).fetch("https://hub.internal/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ env: envName, actionId }),
  });
  return (await res.json()) as { nextId: string | null };
}

function hubStateStub(env: Env): Promise<{ active: Record<string, string | null>; queues: Record<string, string[]> }> {
  return hubStub(env)
    .fetch("https://hub.internal/state")
    .then((r) => r.json())
    .catch(() => ({ active: {}, queues: {} })) as Promise<{ active: Record<string, string | null>; queues: Record<string, string[]> }>;
}

async function pollBranchHeads(env: Env): Promise<void> {
  const [staging, main] = await Promise.all([getBranchHead(env, "staging"), getBranchHead(env, "main")]);
  for (const [branch, head] of [["staging", staging], ["main", main]] as const) {
    const key = `seen:${branch}`;
    if (!head) continue;
    const previous = await stateGet(env, key);
    if (!previous) {
      await stateSet(env, key, head);
      continue;
    }
    if (previous === head) continue;
    const managed = await consumeExpectedBranchUpdate(env, branch, head);
    await stateSet(env, key, head);
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'graph:%'").run().catch(() => {});
    await broadcast(env, { type: "branch-changed", branch, sha: head });
    if (branch === "staging" && !managed) {
      await createAutoStagingAction(env, head);
    }
  }
}

async function reconcileQueue(env: Env): Promise<void> {
  const hub = await hubStateStub(env);
  for (const envName of ["staging", "production"] as EnvName[]) {
    const activeId = hub.active?.[envName] || null;
    if (activeId) {
      const action = await getAction(env, activeId);
      if (!action) {
        const { nextId } = await hubComplete(env, envName, activeId);
        if (nextId) await dispatchAction(env, nextId);
        continue;
      }
      if (["success", "failed", "cancelled"].includes(action.status)) {
        const { nextId } = await hubComplete(env, envName, action.id);
        if (nextId) await dispatchAction(env, nextId);
        continue;
      }
      if (action.status === "finalizing") {
        const updated = Date.parse(action.updated_at || "") || 0;
        if (Date.now() - updated > 20_000) await finishFinalizing(env, action.id);
        continue;
      }
      if (action.status === "queued") {
        const queuedAt = Date.parse(action.created_at || "") || 0;
        if (Date.now() - queuedAt > 15_000) await dispatchAction(env, action.id);
        continue;
      }
      if (action.status === "running") {
        await reconcileActionWithGithub(env, action);
      }
    } else {
      const queued = await env.DB.prepare(
        "SELECT * FROM actions WHERE env = ? AND status = 'queued' ORDER BY created_at ASC LIMIT 1",
      )
        .bind(envName)
        .first<ActionRow>();
      if (queued) {
        const enq = await hubEnqueue(env, envName, queued.id);
        if (enq.start) await dispatchAction(env, queued.id);
      }
    }
  }
}

export async function runScheduled(env: Env): Promise<void> {
  const started = Date.now();
  await cleanupExpired(env).catch(() => {});
  await pollBranchHeads(env).catch((err) => console.warn("pollBranchHeads:", err instanceof Error ? err.message : err));
  await cancelStaleFinalizing(env).catch((err) => console.warn("cancelStaleFinalizing:", err instanceof Error ? err.message : err));
  await reconcileQueue(env).catch((err) => console.warn("reconcileQueue:", err instanceof Error ? err.message : err));
  if (Date.now() - started > 20_000) console.warn(`scheduled run took ${Date.now() - started}ms`);
}

export async function noteSeenBranchHead(env: Env, branch: string, sha: string): Promise<void> {
  await stateSet(env, `seen:${branch}`, sha);
}

export async function expectBranchUpdate(env: Env, branch: string, sha: string): Promise<void> {
  await markExpectedBranchUpdate(env, branch, sha);
  await stateSet(env, `seen:${branch}`, sha);
}

export function scheduleStamp(): string {
  return nowIso();
}
