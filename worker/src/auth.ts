import type { Env, SessionUser } from "./types";
import { HttpError, hmacSha256Hex, nowIso, randomToken, sha256Hex, timingSafeEqual } from "./util";

const SESSION_PREFIX = "dm_sess_";

export function oauthEnabled(env: Env): boolean {
  return !!(env.GITHUB_OAUTH_CLIENT_ID && env.GITHUB_OAUTH_CLIENT_SECRET);
}

export function bootstrapEnabled(env: Env): boolean {
  return !!(env.BOOTSTRAP_ACCESS_KEY && env.ALLOW_BOOTSTRAP_LOGIN !== "false");
}

export function webhookEnabled(env: Env): boolean {
  return !!env.GITHUB_WEBHOOK_SECRET;
}

function sessionTtlHours(env: Env): number {
  const n = Number(env.SESSION_TTL_HOURS || 168);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 24 * 30) : 168;
}

export async function createSession(env: Env, login: string, userId: number | null): Promise<{ token: string; expiresAt: string }> {
  const token = SESSION_PREFIX + randomToken(32);
  const tokenHash = await sha256Hex(token);
  const now = new Date();
  const expires = new Date(now.getTime() + sessionTtlHours(env) * 3600_000);
  await env.DB.prepare(
    "INSERT INTO sessions (token_hash, user_login, user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(tokenHash, login, userId, now.toISOString(), expires.toISOString())
    .run();
  return { token, expiresAt: expires.toISOString() };
}

export async function authenticate(request: Request, env: Env): Promise<SessionUser | null> {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  if (!token.startsWith(SESSION_PREFIX)) return null;
  const hash = await sha256Hex(token);
  const row = await env.DB.prepare(
    "SELECT user_login, user_id, expires_at FROM sessions WHERE token_hash = ?",
  )
    .bind(hash)
    .first<{ user_login: string; user_id: number | null; expires_at: string }>();
  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) {
    await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run().catch(() => {});
    return null;
  }
  if (row.user_login !== env.GITHUB_OWNER) return null;
  return { login: row.user_login, id: row.user_id, tokenHash: hash };
}

export async function requireUser(request: Request, env: Env): Promise<SessionUser> {
  const user = await authenticate(request, env);
  if (!user) throw new HttpError(401, "unauthorized", "Sign in with GitHub to continue");
  return user;
}

export async function logout(request: Request, env: Env): Promise<void> {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return;
  const hash = await sha256Hex(token);
  await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
}

export async function bootstrapLogin(env: Env, body: { key?: string }): Promise<{ token: string; expiresAt: string; user: SessionUser }> {
  if (!bootstrapEnabled(env)) throw new HttpError(403, "bootstrap_disabled", "Bootstrap access is disabled");
  const supplied = String(body.key || "");
  if (!supplied || !env.BOOTSTRAP_ACCESS_KEY || !timingSafeEqual(supplied, env.BOOTSTRAP_ACCESS_KEY)) {
    throw new HttpError(401, "invalid_access_key", "Invalid owner access key");
  }
  const sess = await createSession(env, env.GITHUB_OWNER, null);
  const tokenHash = await sha256Hex(sess.token);
  return { ...sess, user: { login: env.GITHUB_OWNER, id: null, tokenHash } };
}

export async function oauthStart(request: Request, env: Env): Promise<Response> {
  if (!oauthEnabled(env)) throw new HttpError(503, "oauth_not_configured", "GitHub OAuth is not configured yet");
  const state = randomToken(20);
  const expires = new Date(Date.now() + 10 * 60_000).toISOString();
  await env.DB.prepare("INSERT INTO oauth_states (state, expires_at) VALUES (?, ?)").bind(state, expires).run();
  const redirectUri = new URL("/auth/github/callback", request.url).toString();
  const authorize = new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id", env.GITHUB_OAUTH_CLIENT_ID || "");
  authorize.searchParams.set("redirect_uri", redirectUri);
  authorize.searchParams.set("scope", "read:user");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("allow_signup", "false");
  return Response.redirect(authorize.toString(), 302);
}

export async function oauthCallback(request: Request, env: Env): Promise<Response> {
  if (!oauthEnabled(env)) throw new HttpError(503, "oauth_not_configured", "GitHub OAuth is not configured yet");
  const url = new URL(request.url);
  const error = url.searchParams.get("error");
  const uiBase = env.UI_URL.replace(/\/$/, "");
  if (error) return Response.redirect(`${uiBase}/?auth_error=${encodeURIComponent(error)}`, 302);
  const code = url.searchParams.get("code") || "";
  const state = url.searchParams.get("state") || "";
  if (!code || !state) return Response.redirect(`${uiBase}/?auth_error=missing_code`, 302);
  const stateRow = await env.DB.prepare("SELECT expires_at FROM oauth_states WHERE state = ?").bind(state).first<{ expires_at: string }>();
  await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?").bind(state).run().catch(() => {});
  if (!stateRow || Date.parse(stateRow.expires_at) <= Date.now()) {
    return Response.redirect(`${uiBase}/?auth_error=invalid_state`, 302);
  }
  const redirectUri = new URL("/auth/github/callback", request.url).toString();
  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "ai-pa-deployment-manager" },
    body: JSON.stringify({
      client_id: env.GITHUB_OAUTH_CLIENT_ID,
      client_secret: env.GITHUB_OAUTH_CLIENT_SECRET,
      code,
      redirect_uri: redirectUri,
    }),
  });
  if (!tokenRes.ok) return Response.redirect(`${uiBase}/?auth_error=token_exchange_failed`, 302);
  const tokenJson = (await tokenRes.json()) as { access_token?: string; error?: string };
  if (!tokenJson.access_token) return Response.redirect(`${uiBase}/?auth_error=${encodeURIComponent(tokenJson.error || "no_token")}`, 302);
  const userRes = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "ai-pa-deployment-manager",
    },
  });
  if (!userRes.ok) return Response.redirect(`${uiBase}/?auth_error=user_fetch_failed`, 302);
  const user = (await userRes.json()) as { login?: string; id?: number };
  if (!user.login || user.login.toLowerCase() !== env.GITHUB_OWNER.toLowerCase()) {
    return Response.redirect(`${uiBase}/?auth_error=not_owner`, 302);
  }
  const loginCode = randomToken(24);
  const hash = await sha256Hex(loginCode);
  await env.DB.prepare("INSERT INTO login_codes (code_hash, user_login, user_id, expires_at) VALUES (?, ?, ?, ?)")
    .bind(hash, user.login, user.id ?? null, new Date(Date.now() + 120_000).toISOString())
    .run();
  return Response.redirect(`${uiBase}/?code=${encodeURIComponent(loginCode)}`, 302);
}

export async function exchangeLoginCode(env: Env, code: string): Promise<{ token: string; expiresAt: string; user: SessionUser }> {
  if (!code) throw new HttpError(400, "missing_code", "Missing login code");
  const hash = await sha256Hex(code);
  const row = await env.DB.prepare("SELECT user_login, user_id, expires_at FROM login_codes WHERE code_hash = ?")
    .bind(hash)
    .first<{ user_login: string; user_id: number | null; expires_at: string }>();
  await env.DB.prepare("DELETE FROM login_codes WHERE code_hash = ?").bind(hash).run().catch(() => {});
  if (!row || Date.parse(row.expires_at) <= Date.now()) throw new HttpError(401, "invalid_code", "Login code is invalid or expired");
  if (row.user_login !== env.GITHUB_OWNER) throw new HttpError(403, "not_owner", "This account is not allowed to operate the deployment manager");
  const sess = await createSession(env, row.user_login, row.user_id);
  const tokenHash = await sha256Hex(sess.token);
  return { ...sess, user: { login: row.user_login, id: row.user_id, tokenHash } };
}

export async function issueWsTicket(env: Env, user: SessionUser): Promise<string> {
  const exp = Date.now() + 60_000;
  const payload = `${user.tokenHash}.${exp}`;
  const sig = await hmacSha256Hex(env.SESSION_SECRET, payload);
  return `${payload}.${sig}`;
}

export async function verifyWsTicket(env: Env, ticket: string): Promise<boolean> {
  const parts = ticket.split(".");
  if (parts.length !== 3) return false;
  const [tokenHash, expRaw, sig] = parts;
  if (!/^[a-f0-9]+$/.test(tokenHash)) return false;
  if (Number(expRaw) <= Date.now()) return false;
  const expected = await hmacSha256Hex(env.SESSION_SECRET, `${tokenHash}.${expRaw}`);
  if (!timingSafeEqual(expected, sig)) return false;
  const row = await env.DB.prepare("SELECT expires_at FROM sessions WHERE token_hash = ?").bind(tokenHash).first<{ expires_at: string }>();
  return !!row && Date.parse(row.expires_at) > Date.now();
}

export function configAuth(env: Env) {
  return {
    owner: env.GITHUB_OWNER,
    oauthEnabled: oauthEnabled(env),
    bootstrapEnabled: bootstrapEnabled(env),
    loginUrl: "/auth/github",
  };
}

export function nowIsoExport() {
  return nowIso();
}
