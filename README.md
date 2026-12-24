# ai_pa Deployment Manager

Mission-control UI and control plane for deploying `striversahil/ai_pa`.

- **UI**: React + Vite static app on GitHub Pages:
  <https://striversahil.github.io/ai_pa-deployment-manager/>
- **Control plane**: Cloudflare Worker `deployment-manager-api`
  (D1 `deployment-manager-db` + Durable Object `DeploymentHub` for per-env locks/queue + WebSocket fan-out).
- **Execution**: stable workflows in **this** repository checkout the exact target SHA
  from `ai_pa`, verify, build, migrate, deploy and verify. Old `ai_pa` commits can never
  break the pipeline because the pipeline never runs from `ai_pa`.

## Branch model

| Branch | Environment | Who moves it |
| --- | --- | --- |
| `staging` | Staging (`founder-os-frontend-staging.pages.dev`) | Auto-deploy on push/PR merge into `staging`; UI can jump it to any deployable commit (legacy override allowed). |
| `main` | Production (`founder-os-frontend.pages.dev`) | Locked. Only the Deployment Manager moves it after a successful production deploy. |
| other branches | Feature lanes | Humans. Never deploy environments. |

Deploys always run from the **exact commit SHA**. A successful production deploy
tags `deploy-production/<utc>-<sha8>` and then moves `main` with a compare-and-swap
check on the branch head observed when the action was created. Failed deploys never
move branches.

## Flow

1. Owner signs in (GitHub OAuth, or bootstrap access key while OAuth is not configured).
2. UI loads the commit graph from GitHub (`/api/overview`).
3. Choosing a commit opens previews for staging/production:
   - branch movement (forward / behind / diverged / lost commits)
   - CI check state
   - whether that exact SHA already deployed successfully to staging
   - pending D1 migrations vs `_applied_migrations`, schema-ahead warnings, destructive SQL detection
   - live `app-version` comparison
4. Confirmation modal enforces what the preview requires:
   - production: type `production`; override checkbox for warnings; destructive acknowledgment
   - staging: legacy override checkbox when commit predates versioning; optional "reset staging DB from latest backup" (default on for backward jumps)
5. Worker enqueues the action on the environment's DO queue and dispatches
   `control-deploy.yml` in this repo.
6. Control workflow checks out `ai_pa@SHA`, runs guards/core-guard/worker smoke/tsc/webpack build,
   optionally resets staging DB from latest backup, backs up D1 before destructive production SQL,
   applies forward-only migrations, deploys Worker + Pages, verifies `app-version` build id,
   then calls the Worker completion callback.
7. Worker finalizes: creates audit tag/updates branch only on success, invalidates caches,
   releases the per-env queue, broadcasts to live tabs.

In-flight deployments are never cancelled; queued actions can be cancelled. Failed automatic
staging deploys leave `staging` at the pushed commit and surface a one-click rollback to the
previous live SHA.

## Local development

```bash
cd worker && npm install && npx tsc --noEmit && npx wrangler dev
cd web && npm install && npm run dev       # http://localhost:5173
```

Worker vars live in `worker/wrangler.toml`; secrets are Cloudflare Worker secrets:
`CALLBACK_SECRET`, `SESSION_SECRET`, `BOOTSTRAP_ACCESS_KEY`, `GITHUB_BOOTSTRAP_TOKEN`,
`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, plus optional `GITHUB_WEBHOOK_SECRET`,
`SLACK_WEBHOOK_URL`, and GitHub App/OAuth credentials listed below.

Manager repo Actions secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`,
`MANAGER_CALLBACK_SECRET` (= Worker `CALLBACK_SECRET`); optional `SHARED_SECRET` for
production EventHub app-update notifications.

## Manual owner setup still required

These require browser/GitHub settings and cannot be created from CI:

1. **GitHub App** (for `main` lock + managed refs):
   - Settings → Developer settings → GitHub Apps → New GitHub App.
   - Permissions: Repository contents **Read and write**, Pull requests **Read and write**,
     Actions **Read and write**, Checks **Read and write**, Metadata **Read**.
   - Install on `striversahil/ai_pa` only.
   - Set Worker secrets: `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` (PKCS#8 PEM),
     `GITHUB_APP_INSTALLATION_ID`.
2. **OAuth App** (owner-only login):
   - Authorization callback URL: `https://deployment-manager-api.connect-bui2.workers.dev/auth/github/callback`
   - Set Worker secrets: `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`.
   - Remove/disable `BOOTSTRAP_ACCESS_KEY` and set `ALLOW_BOOTSTRAP_LOGIN=false` in `wrangler.toml`
     (redeploy Worker) after verifying GitHub login works.
3. **Webhook** (instant staging auto-deploy; scheduler polling works without it):
   - GitHub App or repo webhook URL: `https://deployment-manager-api.connect-bui2.workers.dev/api/github/webhook`
   - Content type `application/json`, events: pushes, pull requests, workflow runs.
   - Secret must match Worker secret `GITHUB_WEBHOOK_SECRET`.
4. **Branch rules** on `striversahil/ai_pa`:
   - `main`: require PR? At minimum restrict pushes/force-pushes/deletions to the manager GitHub App
     (ruleset: block force pushes + deletions, require changes via manager app).
   - `staging`: allow manager App and owner; never force-lock away manager updates.
   - Make `staging` the default branch (recommended) so PRs target integration first.
5. **Retire legacy `ai_pa` release workflow**: after cutover, remove `release.yml` /
   `rollback.yml` production approval path and update `AGENTS.md` / `architecture.md`.
