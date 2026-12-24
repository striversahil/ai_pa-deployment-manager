import type { Env, EnvName } from "./types";
import { HttpError } from "./util";

interface D1QueryResponse {
  success?: boolean;
  errors?: { message?: string }[];
  result?: { results?: Record<string, unknown>[]; success?: boolean }[];
}

const ledgerCache = new Map<string, { data: LedgerInfo; expiresAt: number }>();

export interface LedgerInfo {
  available: boolean;
  error?: string;
  count: number;
  latestAppliedAt: string | null;
  names: string[];
  appliedAt: Record<string, string>;
}

export function d1IdFor(env: Env, envName: EnvName): string {
  const id = envName === "production" ? env.PROD_D1_ID : env.STAGING_D1_ID;
  if (!id) throw new HttpError(500, "d1_not_configured", `${envName} D1 id is not configured`);
  return id;
}

export function d1NameFor(envName: EnvName): string {
  return envName === "production" ? "waba-worker" : "waba-worker-staging";
}

export async function queryD1(env: Env, dbId: string, sql: string): Promise<Record<string, unknown>[]> {
  if (!env.CLOUDFLARE_API_TOKEN) throw new HttpError(500, "cloudflare_token_missing", "CLOUDFLARE_API_TOKEN secret is not configured on the Worker");
  const url = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/d1/database/${dbId}/query`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ sql }),
  });
  const data = (await res.json().catch(() => ({}))) as D1QueryResponse;
  if (!res.ok || !data.success) {
    const msg = (data.errors || []).map((e) => e.message).filter(Boolean).join("; ") || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  const first = (data.result || [])[0];
  return first?.results || [];
}

export async function getLedger(env: Env, envName: EnvName, force = false): Promise<LedgerInfo> {
  const cacheKey = `${envName}:${d1IdFor(env, envName)}`;
  const cached = ledgerCache.get(cacheKey);
  if (!force && cached && cached.expiresAt > Date.now()) return cached.data;
  try {
    const rows = await queryD1(
      env,
      d1IdFor(env, envName),
      'SELECT "name", "appliedAt" FROM "_applied_migrations" ORDER BY "name"',
    );
    const names = rows.map((r) => String(r.name || "")).filter(Boolean);
    const appliedAt: Record<string, string> = {};
    for (const r of rows) appliedAt[String(r.name || "")] = String(r.appliedAt || "");
    const sortedDates = Object.values(appliedAt).filter(Boolean).sort();
    const info: LedgerInfo = {
      available: true,
      count: names.length,
      latestAppliedAt: sortedDates.length ? sortedDates[sortedDates.length - 1] : null,
      names,
      appliedAt,
    };
    ledgerCache.set(cacheKey, { data: info, expiresAt: Date.now() + 30_000 });
    return info;
  } catch (err) {
    const info: LedgerInfo = {
      available: false,
      error: err instanceof Error ? err.message : String(err),
      count: 0,
      latestAppliedAt: null,
      names: [],
      appliedAt: {},
    };
    ledgerCache.set(cacheKey, { data: info, expiresAt: Date.now() + 10_000 });
    return info;
  }
}

export function invalidateLedgerCache(envName?: EnvName): void {
  if (!envName) {
    ledgerCache.clear();
    return;
  }
  for (const key of [...ledgerCache.keys()]) {
    if (key.startsWith(`${envName}:`)) ledgerCache.delete(key);
  }
}
