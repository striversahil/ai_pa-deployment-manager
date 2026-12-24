# Deployment Manager architecture

## Components

- **UI** (`web/`): React + Vite static bundle on GitHub Pages (`/ai_pa-deployment-manager/`).
  No secrets in the bundle; only talks to the Worker API with an owner session token.
- **Worker** (`worker/`): `src/index.ts` routes; `actions.ts` preview/create/finalize/queue;
  `github.ts` GitHub REST (App token or owner bootstrap fallback); `cloudflare.ts` D1 REST ledger;
  `auth.ts` GitHub OAuth + bootstrap access key + WebSocket tickets; `hub.ts` Durable Object
  per repository for environment locks, FIFO queue and live broadcasts; `reconcile.ts` scheduled
  reconciliation/polling.
- **D1 `deployment-manager-db`**: sessions, OAuth state, actions audit, repo state, expected
  managed branch updates, short-lived cache.
- **Control workflows** (`.github/workflows/control-deploy.yml`,
  `control-staging-db.yml`): stable execution from this repo; checkout exact `ai_pa` SHA.
- **Scripts** (`scripts/`): adapted from `ai_pa`, parameterised by `APP_ROOT`:
  `apply-migrations.mjs` (ledger + destructive refusal + JSON report),
  `staging-clone.mjs` + `db-restore-sql.js` (fresh staging D1 from R2 latest backup),
  `backup-d1.mjs` (verified gzipped D1 export to R2 before destructive prod SQL),
  `verify-release.mjs` (deep links, status, app-version, auth, staging proxy lock).

## Locking and queueing

`DeploymentHub` Durable Object keeps `{ active: {env: actionId}, queues: {env: [actionId]} }`.
Enqueue returns `start` when no active action exists. Worker dispatches workflow only for the
active action. Completion/cancel calls `/complete` which returns the next queued ID; Worker
then dispatches it. Scheduler reconciles stale queued/running/finalizing actions and dispatches
orphans.

## Branch updates

A production deploy that succeeds: creates tag `deploy-production/<utc>-<sha8>`, then moves
`main` force=true only if the current branch head matches `branch_head_before` observed at
action creation (compare-and-swap); otherwise records `conflict` and leaves the branch alone.
Staging manual deploys mark the target as an expected update before moving `staging` so
webhook/polling never re-triggers an auto-deploy loop. Auto staging actions are created when
`staging` moves and no expected update/seen state matches; the initial observed head seeds
state without deploying.

## Migrations / rollback law

Forward-only: pending migration files from the target tree are applied in filename order and
recorded in `_applied_migrations`. Schema is never reversed automatically. If the DB has
migrations the target commit does not contain, preview warns "schema ahead". Destructive SQL
(`DROP TABLE/COLUMN`, `TRUNCATE`, `DELETE FROM` without `WHERE`) is refused in `apply-migrations`
unless explicitly allowed; production requires preview acknowledgment + fresh backup upload to
R2 before the migration step. Staging reset runs from the latest verified production backup
with sessions/side-effect credentials sanitized and platform auth users preserved.

## Auth

Owner-only: GitHub OAuth with `GITHUB_OWNER` check; every session row must match owner login.
Bootstrap access key path exists only while `ALLOW_BOOTSTRAP_LOGIN` is not `false` and
`BOOTSTRAP_ACCESS_KEY` is set. GitHub App installation token preferred for API; fallback
`GITHUB_BOOTSTRAP_TOKEN` only if App credentials are absent or fail. Webhook HMAC-SHA256 is
verified against `GITHUB_WEBHOOK_SECRET`; internal workflow callbacks require
`x-manager-callback-secret` matching `CALLBACK_SECRET`.
