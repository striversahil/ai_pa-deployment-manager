import type { CommitNode, Env } from "./types";
import { cacheGet, cacheSet } from "./store";
import { HttpError, bytesToBase64Url, bytesToHex, mapLimit, shortSha, utf8Base64Url } from "./util";

const API = "https://api.github.com";
let cachedToken: { token: string; expiresAt: number } | null = null;

function pemToDer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

async function appJwt(env: Env): Promise<string> {
  const appId = env.GITHUB_APP_ID;
  const privateKey = (env.GITHUB_APP_PRIVATE_KEY || "").replace(/\\n/g, "\n");
  if (!appId || !privateKey) throw new Error("GitHub App credentials are not configured");
  const now = Math.floor(Date.now() / 1000);
  const header = utf8Base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = utf8Base64Url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }));
  const data = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(data));
  return `${data}.${bytesToBase64Url(sig)}`;
}

export async function getGithubToken(env: Env): Promise<string> {
  if (env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY && env.GITHUB_APP_INSTALLATION_ID) {
    if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token;
    try {
      const jwt = await appJwt(env);
      const res = await fetch(`${API}/app/installations/${env.GITHUB_APP_INSTALLATION_ID}/access_tokens`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${jwt}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "ai-pa-deployment-manager",
        },
      });
      if (!res.ok) throw new Error(`installation token ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const data = (await res.json()) as { token: string; expires_at: string };
      cachedToken = { token: data.token, expiresAt: Date.parse(data.expires_at) || Date.now() + 50 * 60_000 };
      return data.token;
    } catch (err) {
      if (env.GITHUB_BOOTSTRAP_TOKEN) {
        console.warn("GitHub App token failed, using bootstrap token:", err instanceof Error ? err.message : err);
        return env.GITHUB_BOOTSTRAP_TOKEN;
      }
      throw err;
    }
  }
  if (env.GITHUB_BOOTSTRAP_TOKEN) return env.GITHUB_BOOTSTRAP_TOKEN;
  throw new Error("No GitHub token configured. Set up the GitHub App or GITHUB_BOOTSTRAP_TOKEN.");
}

export function hasGithubApp(env: Env): boolean {
  return !!(env.GITHUB_APP_ID && env.GITHUB_APP_PRIVATE_KEY && env.GITHUB_APP_INSTALLATION_ID);
}

export async function ghFetch<T = unknown>(env: Env, path: string, init: RequestInit = {}, allow404 = false): Promise<T> {
  const token = await getGithubToken(env);
  const url = path.startsWith("http") ? path : `${API}${path}`;
  const headers = new Headers(init.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("Accept", headers.get("Accept") || "application/vnd.github+json");
  headers.set("X-GitHub-Api-Version", "2022-11-28");
  headers.set("User-Agent", "ai-pa-deployment-manager");
  const res = await fetch(url, { ...init, headers });
  if (res.status === 404 && allow404) return null as T;
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new HttpError(502, "github_api_error", `GitHub API ${init.method || "GET"} ${path} failed (${res.status}): ${body.slice(0, 300)}`);
  }
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("application/json")) return (await res.json()) as T;
  return (await res.text()) as unknown as T;
}

export { API as GITHUB_API };

export function repoPath(env: Env, suffix = ""): string {
  return `/repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}${suffix}`;
}

function managerRepoPath(env: Env, suffix = ""): string {
  return `/repos/${env.MANAGER_REPO}${suffix}`;
}

export interface GhBranch {
  name: string;
  commit: { sha: string };
  protected?: boolean;
}

interface GhCommitListItem {
  sha: string;
  html_url: string;
  commit: {
    message: string;
    author?: { name?: string; date?: string };
    committer?: { date?: string };
  };
  author?: { login?: string; avatar_url?: string } | null;
  parents?: { sha: string }[];
}

export async function listBranches(env: Env): Promise<GhBranch[]> {
  return await ghFetch<GhBranch[]>(env, repoPath(env, "/branches?per_page=100"));
}

export async function getBranchHead(env: Env, branch: string): Promise<string | null> {
  const data = await ghFetch<{ object?: { sha?: string } } | null>(
    env,
    repoPath(env, `/git/ref/heads/${encodeURIComponent(branch)}`),
    {},
    true,
  );
  return data?.object?.sha || null;
}

export async function getBranchHeads(env: Env, branches: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  await Promise.all(
    branches.map(async (b) => {
      out[b] = await getBranchHead(env, b).catch(() => null);
    }),
  );
  return out;
}

async function fetchCommitList(env: Env, sha: string, perPage: number): Promise<GhCommitListItem[]> {
  return await ghFetch<GhCommitListItem[]>(
    env,
    repoPath(env, `/commits?sha=${encodeURIComponent(sha)}&per_page=${perPage}`),
  );
}

export interface GraphData {
  repo: { owner: string; name: string; url: string; defaultBranch: string };
  branches: { name: string; sha: string; protected: boolean; url: string; isEnv: boolean }[];
  branchHeads: Record<string, string>;
  histories: Record<string, string[]>;
  commits: Record<string, CommitNode>;
  generatedAt: string;
}

function mapCommit(c: GhCommitListItem): CommitNode {
  const message = c.commit?.message || "";
  const subject = message.split("\n")[0] || shortSha(c.sha);
  return {
    sha: c.sha,
    short: shortSha(c.sha),
    subject,
    body: message,
    authorName: c.commit?.author?.name || c.author?.login || "Unknown",
    authorLogin: c.author?.login || null,
    avatarUrl: c.author?.avatar_url || null,
    date: c.commit?.author?.date || c.commit?.committer?.date || new Date(0).toISOString(),
    url: c.html_url,
    parents: (c.parents || []).map((p) => p.sha),
    branches: [],
  };
}

export async function getGraph(env: Env, force = false): Promise<GraphData> {
  const cacheKey = "graph:overview";
  if (!force) {
    const cached = await cacheGet<GraphData>(env, cacheKey);
    if (cached) return cached;
  }

  const [repoInfo, branches, openPrs] = await Promise.all([
    ghFetch<{ default_branch: string; html_url: string; owner?: { login: string }; name?: string }>(env, repoPath(env)),
    listBranches(env),
    ghFetch<{ head?: { ref?: string } }[]>(env, repoPath(env, "/pulls?state=open&per_page=30")).catch(() => []),
  ]);

  const envBranches = ["main", "staging"];
  const branchNames = new Set(branches.map((b) => b.name));
  const prBranches = openPrs.map((p) => p.head?.ref || "").filter((n) => n && branchNames.has(n));
  const featureBranches = [...new Set([...prBranches, ...branches.map((b) => b.name)])]
    .filter((n) => !envBranches.includes(n))
    .slice(0, 10);
  const historyBranches = [...envBranches.filter((n) => branchNames.has(n)), ...featureBranches];

  const histories: Record<string, string[]> = {};
  const commits: Record<string, CommitNode> = {};
  const branchHeads: Record<string, string> = {};

  await mapLimit(historyBranches, 5, async (branchName) => {
    const branch = branches.find((b) => b.name === branchName);
    if (!branch) return;
    branchHeads[branchName] = branch.commit.sha;
    try {
      const list = await fetchCommitList(env, branch.commit.sha, envBranches.includes(branchName) ? 60 : 14);
      histories[branchName] = list.map((c) => c.sha);
      for (const c of list) {
        if (!commits[c.sha]) commits[c.sha] = mapCommit(c);
      }
    } catch (err) {
      console.warn(`graph history failed for ${branchName}:`, err instanceof Error ? err.message : err);
      histories[branchName] = [];
    }
  });

  for (const b of branches) {
    if (!branchHeads[b.name]) branchHeads[b.name] = b.commit.sha;
  }
  const envSet = new Set(envBranches);
  const branchOut = branches.map((b) => ({
    name: b.name,
    sha: b.commit.sha,
    protected: !!b.protected,
    url: `https://github.com/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/tree/${encodeURIComponent(b.name)}`,
    isEnv: envSet.has(b.name),
  }));

  for (const b of branches) {
    const node = commits[b.commit.sha];
    if (node && !node.branches.includes(b.name)) node.branches.push(b.name);
  }

  const data: GraphData = {
    repo: {
      owner: env.GITHUB_OWNER,
      name: env.GITHUB_REPO,
      url: repoInfo.html_url || `https://github.com/${env.GITHUB_OWNER}/${env.GITHUB_REPO}`,
      defaultBranch: repoInfo.default_branch || "main",
    },
    branches: branchOut,
    branchHeads,
    histories,
    commits,
    generatedAt: new Date().toISOString(),
  };
  await cacheSet(env, cacheKey, data, 35);
  return data;
}

export interface TreeMeta {
  sha: string;
  migrations: string[];
  markers: {
    appUpdate: boolean;
    appVersionApi: boolean;
    postbuild: boolean;
    wrangler: boolean;
  };
  eligible: boolean;
  totalPaths: number;
  truncated: boolean;
}

export async function getTreeMeta(env: Env, sha: string): Promise<TreeMeta> {
  const cacheKey = `tree:${sha}`;
  const cached = await cacheGet<TreeMeta>(env, cacheKey);
  if (cached) return cached;
  const tree = await ghFetch<{ tree?: { path?: string; type?: string }[]; truncated?: boolean }>(
    env,
    repoPath(env, `/git/trees/${sha}?recursive=1`),
  );
  const paths = (tree.tree || []).map((x) => x.path || "");
  const migrations = paths
    .filter((p) => /^founder-os_backend\/migrations\/\d+_[^/]+\.sql$/.test(p))
    .map((p) => p.split("/").pop() as string)
    .sort();
  const has = (p: string) => paths.includes(p);
  const markers = {
    appUpdate: has("founder-os_frontend/src/lib/app-update.ts"),
    appVersionApi: has("founder-os_frontend/functions/api/[[path]].ts"),
    postbuild: has("founder-os_frontend/scripts/postbuild.mjs"),
    wrangler: has("founder-os_backend/wrangler.toml"),
  };
  const meta: TreeMeta = {
    sha,
    migrations,
    markers,
    eligible: markers.appUpdate && markers.appVersionApi && markers.postbuild && markers.wrangler,
    totalPaths: paths.length,
    truncated: !!tree.truncated,
  };
  await cacheSet(env, cacheKey, meta, 1800);
  return meta;
}

export async function getFileRaw(env: Env, path: string, ref: string): Promise<string> {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return await ghFetch<string>(
    env,
    repoPath(env, `/contents/${encoded}?ref=${encodeURIComponent(ref)}`),
    { headers: { Accept: "application/vnd.github.raw+json" } },
  );
}

export async function getCommitFiles(env: Env, sha: string): Promise<{ filename: string; status: string; additions: number; deletions: number; patch?: string }[]> {
  const data = await ghFetch<{ files?: { filename: string; status: string; additions: number; deletions: number; patch?: string }[] }>(
    env,
    repoPath(env, `/commits/${sha}`),
  );
  return (data.files || []).map((f) => ({
    filename: f.filename,
    status: f.status,
    additions: f.additions,
    deletions: f.deletions,
    patch: f.patch ? f.patch.slice(0, 1200) : undefined,
  }));
}

export interface ChecksSummary {
  state: "success" | "failure" | "pending" | "none";
  runs: { name: string; status: string; conclusion: string | null; url: string | null }[];
}

export async function getChecks(env: Env, sha: string): Promise<ChecksSummary> {
  const cacheKey = `checks:${sha}`;
  const cached = await cacheGet<ChecksSummary>(env, cacheKey);
  if (cached) return cached;
  const data = await ghFetch<{ check_runs?: { name: string; status: string; conclusion: string | null; html_url?: string; details_url?: string }[] }>(
    env,
    repoPath(env, `/commits/${sha}/check-runs?per_page=50`),
  );
  const allRuns = (data.check_runs || []).map((r) => ({
    name: r.name,
    status: r.status,
    conclusion: r.conclusion,
    url: r.html_url || r.details_url || null,
  }));
  // Commits often carry dozens of scheduled cron check-runs; keep the
  // verify/build/test checks that actually describe code health.
  const relevant = allRuns.filter((r) =>
    /guard|verify|build|smoke|lint|typecheck|release|deploy|test|frontend|backend|worker|core/i.test(r.name),
  );
  const runs = (relevant.length ? relevant : allRuns).slice(0, 12);
  let state: ChecksSummary["state"] = "none";
  if (runs.length) {
    if (runs.some((r) => r.status !== "completed")) state = "pending";
    else if (runs.some((r) => ["failure", "timed_out", "cancelled", "action_required", "startup_failure"].includes(r.conclusion || ""))) state = "failure";
    else if (runs.every((r) => ["success", "skipped", "neutral"].includes(r.conclusion || ""))) state = "success";
    else state = "pending";
  }
  const summary = { state, runs };
  await cacheSet(env, cacheKey, summary, 45);
  return summary;
}

export interface CompareResult {
  status: "ahead" | "behind" | "diverged" | "identical";
  aheadBy: number;
  behindBy: number;
  totalCommits: number;
  url: string | null;
}

export async function compareCommits(env: Env, base: string, head: string): Promise<CompareResult | null> {
  const data = await ghFetch<{
    status?: string;
    ahead_by?: number;
    behind_by?: number;
    total_commits?: number;
    html_url?: string;
  } | null>(env, repoPath(env, `/compare/${base}...${head}`), {}, true);
  if (!data) return null;
  const status = (["ahead", "behind", "diverged", "identical"].includes(data.status || "") ? data.status : "diverged") as CompareResult["status"];
  return {
    status,
    aheadBy: data.ahead_by ?? 0,
    behindBy: data.behind_by ?? 0,
    totalCommits: data.total_commits ?? 0,
    url: data.html_url ?? null,
  };
}

export async function dispatchWorkflow(env: Env, workflowFile: string, inputs: Record<string, string>): Promise<void> {
  await ghFetch(env, managerRepoPath(env, `/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main", inputs }),
  });
}

export interface WorkflowRun {
  id: number;
  status: string;
  conclusion: string | null;
  html_url: string;
  display_title?: string;
  name?: string;
  created_at: string;
  updated_at?: string;
}

export async function listWorkflowRuns(env: Env, workflowFile: string): Promise<WorkflowRun[]> {
  const data = await ghFetch<{ workflow_runs?: WorkflowRun[] }>(
    env,
    managerRepoPath(env, `/actions/workflows/${encodeURIComponent(workflowFile)}/runs?event=workflow_dispatch&per_page=30`),
  );
  return data.workflow_runs || [];
}

export async function getWorkflowRun(env: Env, runId: number): Promise<WorkflowRun | null> {
  return await ghFetch<WorkflowRun | null>(env, managerRepoPath(env, `/actions/runs/${runId}`), {}, true);
}

export async function createTag(env: Env, tagName: string, sha: string): Promise<void> {
  await ghFetch(env, repoPath(env, "/git/refs"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ref: `refs/tags/${tagName}`, sha }),
  }).catch((err) => {
    if (err instanceof HttpError && err.message.includes("(422)")) return;
    throw err;
  });
}

export async function updateBranchRef(env: Env, branch: string, sha: string, force = true): Promise<{ ok: boolean; error?: string }> {
  try {
    await ghFetch(env, repoPath(env, `/git/refs/heads/${encodeURIComponent(branch)}`), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sha, force }),
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function getOpenPullRequests(env: Env): Promise<{ number: number; title: string; url: string; head: string; base: string }[]> {
  try {
    const list = await ghFetch<{ number: number; title: string; html_url: string; head?: { ref?: string }; base?: { ref?: string } }[]>(
      env,
      repoPath(env, "/pulls?state=open&per_page=30"),
    );
    return list.map((p) => ({
      number: p.number,
      title: p.title,
      url: p.html_url,
      head: p.head?.ref || "",
      base: p.base?.ref || "",
    }));
  } catch {
    return [];
  }
}

export function githubTokenScopesHint(env: Env): string {
  return hasGithubApp(env) ? "GitHub App installation token" : env.GITHUB_BOOTSTRAP_TOKEN ? "Owner bootstrap token" : "none";
}

export { bytesToHex };
