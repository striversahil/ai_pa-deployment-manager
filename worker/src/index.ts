import type { Env } from "./types";
import {
  bootstrapEnabled,
  bootstrapLogin,
  configAuth,
  exchangeLoginCode,
  issueWsTicket,
  logout,
  oauthCallback,
  oauthEnabled,
  oauthStart,
  requireUser,
  verifyWsTicket,
  webhookEnabled,
} from "./auth";
import {
  broadcast,
  buildPreview,
  cancelAction,
  completeAction,
  createAction,
  createAutoStagingAction,
  dispatchAction,
  getActionPublic,
  getCommitDetail,
  getDatabaseOverview,
  getOverview,
  listHistory,
  markActionRunning,
  refreshStagingDatabase,
} from "./actions";
import { getBranchHead } from "./github";
import { runScheduled } from "./reconcile";
import { cacheDelPrefix, consumeExpectedBranchUpdate, stateSet } from "./store";
import {
  HttpError,
  allowedOrigins,
  corsHeaders,
  hmacSha256Hex,
  json,
  readJson,
  timingSafeEqual,
} from "./util";

export { DeploymentHub } from "./hub";

async function verifyWebhook(env: Env, request: Request, rawBody: string): Promise<boolean> {
  const secret = env.GITHUB_WEBHOOK_SECRET;
  if (!secret) return false;
  const sigHeader = request.headers.get("X-Hub-Signature-256") || "";
  if (!sigHeader.startsWith("sha256=")) return false;
  const expected = "sha256=" + (await hmacSha256Hex(secret, rawBody));
  return timingSafeEqual(expected, sigHeader);
}

async function handleWebhook(env: Env, request: Request): Promise<Response> {
  if (!env.GITHUB_WEBHOOK_SECRET) {
    throw new HttpError(503, "webhook_not_configured", "GitHub webhook secret is not configured on the Worker");
  }
  const raw = await request.text();
  if (!(await verifyWebhook(env, request, raw))) throw new HttpError(401, "invalid_signature", "Invalid webhook signature");
  const event = request.headers.get("X-GitHub-Event") || "";
  let payload: Record<string, any> = {};
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new HttpError(400, "invalid_json");
  }
  if (event === "ping") return json({ ok: true });
  const body = payload;

  if (event === "push") {
    const ref = String(body.ref || "");
    const branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : "";
    const after = String(body.after || "");
    const deleted = body.deleted === true || /^0+$/.test(after);
    if (branch === "staging" || branch === "main" || branch.startsWith("feature") || branch.length > 0) {
      await cacheDelPrefix(env, "graph:");
      await env.DB.prepare("DELETE FROM cache WHERE key = 'checks:" + after + "'").run().catch(() => {});
      await broadcast(env, { type: "branch-changed", branch, sha: after, deleted });
    }
    if (branch === "staging") {
      if (deleted) return json({ ok: true, deleted: true });
      const managed = await consumeExpectedBranchUpdate(env, "staging", after);
      await stateSet(env, "seen:staging", after);
      if (!managed) {
        const action = await createAutoStagingAction(env, after);
        return json({ ok: true, autoDeployAction: action?.id || null });
      }
      return json({ ok: true, managerBranchUpdate: true });
    }
    if (branch === "main" && !deleted) await stateSet(env, "seen:main", after);
    return json({ ok: true });
  }

  if (event === "pull_request") {
    await cacheDelPrefix(env, "graph:");
    await broadcast(env, { type: "repo-changed" });
    return json({ ok: true });
  }

  if (event === "workflow_run") {
    await broadcast(env, { type: "workflow-run" });
    return json({ ok: true });
  }

  await broadcast(env, { type: "repo-changed" });
  return json({ ok: true });
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") return new Response(null, { status: 204 });

  if (path === "/health" || path === "/") {
    return json({ ok: true, service: "ai-pa-deployment-manager", time: new Date().toISOString() });
  }

  if (path === "/api/config" && method === "GET") {
    return json({
      repo: {
        owner: env.GITHUB_OWNER,
        name: env.GITHUB_REPO,
        url: `https://github.com/${env.GITHUB_OWNER}/${env.GITHUB_REPO}`,
      },
      uiUrl: env.UI_URL,
      auth: configAuth(env),
      setup: {
        githubApp: !!(env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY && env.GITHUB_APP_INSTALLATION_ID),
        webhook: webhookEnabled(env),
        oauth: oauthEnabled(env),
        bootstrapLogin: bootstrapEnabled(env),
      },
      environments: {
        staging: { url: env.STAGING_URL, workerUrl: env.STAGING_WORKER_URL, branch: "staging", label: "Staging" },
        production: { url: env.PROD_URL, workerUrl: env.PROD_WORKER_URL, branch: "main", label: "Production" },
      },
    });
  }

  if (path === "/auth/github" && method === "GET") return await oauthStart(request, env);
  if (path === "/auth/github/callback" && method === "GET") return await oauthCallback(request, env);

  if (path === "/api/auth/exchange" && method === "POST") {
    const body = await readJson<{ code?: string }>(request);
    const sess = await exchangeLoginCode(env, String(body.code || ""));
    return json(sess);
  }

  if (path === "/api/auth/bootstrap" && method === "POST") {
    const body = await readJson<{ key?: string }>(request);
    const sess = await bootstrapLogin(env, body);
    return json(sess);
  }

  if (path === "/api/github/webhook" && method === "POST") return await handleWebhook(env, request);

  if (path === "/internal/run-scheduled" && method === "POST") {
    const secret = request.headers.get("x-manager-callback-secret") || "";
    if (!env.CALLBACK_SECRET || !timingSafeEqual(secret, env.CALLBACK_SECRET)) {
      throw new HttpError(401, "invalid_callback_secret");
    }
    try {
      await runScheduled(env);
      return json({ ok: true, ranAt: new Date().toISOString() });
    } catch (err) {
      return json({ ok: false, error: err instanceof Error ? err.message : String(err), stack: err instanceof Error ? err.stack : undefined }, { status: 500 });
    }
  }

  if (path.startsWith("/internal/actions/")) {
    const secret = request.headers.get("x-manager-callback-secret") || "";
    if (!env.CALLBACK_SECRET || !timingSafeEqual(secret, env.CALLBACK_SECRET)) {
      throw new HttpError(401, "invalid_callback_secret");
    }
    const parts = path.split("/");
    const actionId = parts[3] || "";
    const actionVerb = parts[4] || "";
    if (method === "POST" && actionVerb === "running") {
      const body = await readJson<Record<string, unknown>>(request);
      return json({ action: await markActionRunning(env, actionId, body) });
    }
    if (method === "POST" && actionVerb === "complete") {
      const body = await readJson<Record<string, unknown>>(request);
      return json({ action: await completeAction(env, actionId, body) });
    }
    throw new HttpError(404, "not_found");
  }

  if (path === "/api/ws" && method === "GET") {
    const ticket = url.searchParams.get("ticket") || "";
    if (!(await verifyWsTicket(env, ticket))) throw new HttpError(401, "invalid_ws_ticket");
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") throw new HttpError(426, "upgrade_required");
    const stub = env.HUB.get(env.HUB.idFromName(`${env.GITHUB_OWNER}/${env.GITHUB_REPO}`));
    const doReq = new Request("https://hub.internal/ws", request);
    const res = await stub.fetch(doReq);
    if (res.status !== 101 || !res.webSocket) return json({ error: "websocket_upgrade_failed" }, { status: 500 });
    return new Response(null, { status: 101, webSocket: res.webSocket } as ResponseInit);
  }

  // Everything below requires an authenticated owner session.
  if (path.startsWith("/api/")) {
    const user = await requireUser(request, env);
    if (path === "/api/me" && method === "GET") {
      return json({ user: { login: user.login, id: user.id }, owner: env.GITHUB_OWNER });
    }
    if (path === "/api/auth/logout" && method === "POST") {
      await logout(request, env);
      return json({ ok: true });
    }
    if (path === "/api/overview" && method === "GET") {
      const force = url.searchParams.get("refresh") === "1";
      if (force) await cacheDelPrefix(env, "graph:");
      return json(await getOverview(env));
    }
    if (path === "/api/actions/preview" && method === "POST") {
      const body = await readJson<{ env?: string; sha?: string }>(request);
      if (body.env !== "staging" && body.env !== "production") throw new HttpError(400, "invalid_env");
      return json(await buildPreview(env, body.env, String(body.sha || "")));
    }
    if (path === "/api/actions" && method === "POST") {
      const body = await readJson<Record<string, unknown>>(request);
      return json(await createAction(env, body as any, user));
    }
    if (path === "/api/actions" && method === "GET") {
      return json(await listHistory(env, url.searchParams.get("limit")));
    }
    if (path === "/api/database" && method === "GET") {
      return json(await getDatabaseOverview(env));
    }
    if (path === "/api/database/refresh-staging" && method === "POST") {
      const body = await readJson<{ reason?: string }>(request);
      return json(await refreshStagingDatabase(env, body, user));
    }
    if (path === "/api/ws-ticket" && method === "POST") {
      return json({ ticket: await issueWsTicket(env, user) });
    }
    if (path.startsWith("/api/commit/") && method === "GET") {
      const sha = decodeURIComponent(path.slice("/api/commit/".length));
      return json(await getCommitDetail(env, sha));
    }
    if (path.startsWith("/api/actions/")) {
      const parts = path.split("/");
      const id = parts[3] || "";
      if (parts[4] === "cancel" && method === "POST") return json({ action: await cancelAction(env, id) });
      if (!parts[4] && method === "GET") return json({ action: await getActionPublic(env, id) });
    }
    throw new HttpError(404, "not_found");
  }

  throw new HttpError(404, "not_found");
}

function withCors(response: Response, request: Request, env: Env): Response {
  if (response.status === 101) return response;
  const extra = corsHeaders(env, request);
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const res = await route(request, env);
      return withCors(res, request, env);
    } catch (err) {
      const origin = request.headers.get("Origin");
      const extra: Record<string, string> = origin && allowedOrigins(env).includes(origin)
        ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", Vary: "Origin" }
        : {};
      if (err instanceof HttpError) {
        return json({ error: err.code, message: err.message, details: err.details }, { status: err.status }, extra);
      }
      console.error("unhandled error:", err);
      return json({ error: "internal_error", message: err instanceof Error ? err.message : "Unexpected error" }, { status: 500 }, extra);
    }
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduled(env));
  },
};
