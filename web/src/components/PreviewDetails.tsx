import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowRight,
  ArrowUpCircle,
  CheckCircle2,
  CircleAlert,
  CircleX,
  Clock,
  Database,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  Info,
  ListChecks,
  MinusCircle,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { ChecksSummary, CommitNode, EnvName, Preview, WarningItem } from '../types';
import { formatDateTimeCompact, shortSha } from '../lib/format';

export function WarningsList({ warnings }: { warnings: WarningItem[] }) {
  if (!warnings.length) {
    return (
      <div className="preview-ok-row">
        <CheckCircle2 size={15} aria-hidden="true" />
        <span>No preflight warnings</span>
      </div>
    );
  }
  return (
    <ul className="warnings-list">
      {warnings.map((warning, index) => {
        const Icon =
          warning.severity === 'danger'
            ? CircleX
            : warning.severity === 'warn'
              ? AlertTriangle
              : Info;
        return (
          <li key={`${warning.code}-${index}`} className={`warning-item warning-${warning.severity}`}>
            <Icon size={15} aria-hidden="true" />
            <div className="warning-text">
              <span>{warning.message}</span>
              {warning.requiresOverride ? <span className="warning-tag">Override required</span> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ChecksBadge({ state }: { state: ChecksSummary['state'] }) {
  const meta = {
    success: { label: 'CI passing', icon: CheckCircle2, cls: 'check-ok' },
    failure: { label: 'CI failing', icon: XCircle, cls: 'check-fail' },
    pending: { label: 'CI pending', icon: Clock, cls: 'check-pending' },
    none: { label: 'No CI checks', icon: MinusCircle, cls: 'check-none' },
  }[state];
  const Icon = meta.icon;
  return (
    <span className={`checks-badge ${meta.cls}`}>
      <Icon size={13} aria-hidden="true" />
      {meta.label}
    </span>
  );
}

export function ChecksList({ checks }: { checks: ChecksSummary }) {
  if (!checks.runs.length) {
    return <p className="muted-note">No CI check runs are attached to this commit.</p>;
  }
  return (
    <ul className="checks-list">
      {checks.runs.map((run, index) => {
        const failed = ['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure'].includes(
          run.conclusion || '',
        );
        const ok = ['success', 'skipped', 'neutral'].includes(run.conclusion || '');
        const pending = run.status !== 'completed';
        const Icon = pending ? Clock : failed ? XCircle : ok ? CheckCircle2 : CircleAlert;
        const cls = pending ? 'check-pending' : failed ? 'check-fail' : 'check-ok';
        const conclusion = run.conclusion || run.status;
        return (
          <li key={`${run.name}-${index}`} className="check-item">
            <Icon size={14} className={cls} aria-hidden="true" />
            <span className="check-name">{run.name}</span>
            <span className={`check-state ${cls}`}>{conclusion}</span>
            {run.url ? (
              <a
                className="icon-link"
                href={run.url}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={`Open ${run.name} check in GitHub`}
                title="Open check in GitHub"
              >
                <ExternalLink size={13} />
              </a>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function MigrationsPanel({ preview }: { preview: Preview }) {
  const { migrations } = preview;
  const pending = migrations.pending || [];
  const schemaAhead = migrations.schemaAheadLatest || [];
  const destructive = migrations.destructive || [];
  const destructiveSql = migrations.destructiveSql || [];
  return (
    <div className="migrations-panel">
      {!migrations.ledgerAvailable ? (
        <div className="migration-alert migration-alert-danger">
          <ShieldAlert size={15} aria-hidden="true" />
          <div>
            <strong>Migration ledger unavailable</strong>
            <p>{migrations.ledgerError || 'The database ledger could not be read. The workflow will re-check before applying migrations.'}</p>
          </div>
        </div>
      ) : (
        <>
          <div className="migration-stats">
            <div className={`migration-stat${migrations.pendingCount > 0 ? ' is-pending' : ''}`}>
              <span className="migration-stat-value">{migrations.pendingCount}</span>
              <span className="migration-stat-label">Pending migrations</span>
            </div>
            <div className={`migration-stat${migrations.schemaAheadCount > 0 ? ' is-warn' : ''}`}>
              <span className="migration-stat-value">{migrations.schemaAheadCount}</span>
              <span className="migration-stat-label">Schema ahead</span>
            </div>
            <div className={`migration-stat${destructive.length > 0 ? ' is-danger' : ''}`}>
              <span className="migration-stat-value">{destructive.length}</span>
              <span className="migration-stat-label">Destructive</span>
            </div>
          </div>

          {pending.length > 0 ? (
            <div className="migration-block">
              <div className="migration-block-title">
                <ArrowUpCircle size={13} aria-hidden="true" /> Will apply before deploy
              </div>
              <ul className="migration-list">
                {pending.map((name) => (
                  <li key={name} className={destructive.includes(name) ? 'is-destructive' : undefined}>
                    <span className="mono">{name}</span>
                    {destructive.includes(name) ? <span className="chip chip-danger">destructive SQL</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="migration-empty">
              <CheckCircle2 size={14} aria-hidden="true" /> No pending migrations — database schema is up to date for this commit.
            </div>
          )}

          {migrations.schemaAheadCount > 0 ? (
            <div className="migration-block migration-block-warn">
              <div className="migration-block-title">
                <AlertTriangle size={13} aria-hidden="true" /> Database is ahead of this commit ({migrations.schemaAheadCount})
              </div>
              <p className="migration-note">
                Schema is never rolled back automatically. Latest applied migrations not in this commit:
              </p>
              <ul className="migration-list">
                {schemaAhead.map((name) => (
                  <li key={name}>
                    <span className="mono">{name}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {destructive.length > 0 ? (
            <div className="migration-block migration-block-danger">
              <div className="migration-block-title">
                <ShieldAlert size={13} aria-hidden="true" /> Destructive SQL detected
              </div>
              <ul className="migration-list">
                {destructive.map((name) => (
                  <li key={name}>
                    <span className="mono">{name}</span>
                  </li>
                ))}
              </ul>
              {destructiveSql.length > 0 ? (
                <div className="destructive-sql-list">
                  {destructiveSql.map((item) => (
                    <details key={item.name} className="destructive-sql" open>
                      <summary className="mono">{item.name}</summary>
                      <pre className="migration-sql">{item.sql}</pre>
                    </details>
                  ))}
                </div>
              ) : null}
              <p className="migration-note">
                {preview.env === 'production'
                  ? 'A fresh verified D1 export is required before migration; schema changes are not reversible.'
                  : 'Destructive statements will run on staging only.'}
              </p>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function BranchMovementSummary({ preview }: { preview: Preview }) {
  const { branch } = preview;
  let icon = <GitBranch size={15} aria-hidden="true" />;
  let tone = 'neutral';
  let text: string;
  if (!branch.exists || !branch.headSha) {
    tone = 'info';
    text = `Branch ${branch.name} does not exist yet and will be created at this commit.`;
  } else if (branch.lostCommits > 0) {
    tone = 'warn';
    icon = <ArrowDownCircle size={15} aria-hidden="true" />;
    text =
      branch.comparison?.status === 'diverged'
        ? `Diverged from ${branch.name} — resets the branch to this commit, dropping ${branch.lostCommits} commit${branch.lostCommits === 1 ? '' : 's'} (${branch.forwardCommits} forward).`
        : `Rewind — moves ${branch.name} back to this commit, dropping ${branch.lostCommits} commit${branch.lostCommits === 1 ? '' : 's'} from the branch pointer (history preserved by deployment tags).`;
  } else if (branch.forwardCommits > 0) {
    tone = 'ok';
    icon = <ArrowUpCircle size={15} aria-hidden="true" />;
    text = `Fast-forward — ${branch.name} will advance ${branch.forwardCommits} commit${branch.forwardCommits === 1 ? '' : 's'} to this commit.`;
  } else {
    tone = 'ok';
    text = `${branch.name} already points at this commit (no branch movement).`;
  }
  return (
    <div className={`movement-row movement-${tone}`}>
      {icon}
      <div className="movement-body">
        <span>{text}</span>
        {branch.isRollback ? <span className="chip chip-warn">rollback</span> : null}
        {branch.comparison?.url ? (
          <a
            className="inline-link"
            href={branch.comparison.url}
            target="_blank"
            rel="noreferrer noopener"
          >
            Compare on GitHub <ExternalLink size={11} />
          </a>
        ) : null}
      </div>
    </div>
  );
}

export function PreviewDetails({
  preview,
  commits,
  detailsOpen = true,
}: {
  preview: Preview;
  commits?: Record<string, CommitNode>;
  detailsOpen?: boolean;
}) {
  const liveSubject = preview.liveCommit ? commits?.[preview.liveCommit]?.subject : undefined;
  const alreadyLive = !!preview.liveCommit && preview.liveCommit === preview.sha;
  return (
    <div className="preview-details">
      {!preview.allowed && preview.blockReason ? (
        <div className="alert alert-danger" role="alert">
          <CircleX size={16} aria-hidden="true" />
          <div>
            <strong>Deployment blocked</strong>
            <p>{preview.blockReason}</p>
          </div>
        </div>
      ) : null}

      <div className="preview-section">
        <div className="preview-section-title">
          <GitBranch size={14} aria-hidden="true" /> Branch movement
        </div>
        <BranchMovementSummary preview={preview} />
        <div className="kv-grid">
          <div className="kv">
            <span className="kv-label">Branch</span>
            <span className="kv-value mono">{preview.branch.name}</span>
          </div>
          <div className="kv">
            <span className="kv-label">Current head</span>
            <span className="kv-value mono">{shortSha(preview.branch.headSha)}</span>
          </div>
          <div className="kv">
            <span className="kv-label">Forward commits</span>
            <span className="kv-value">{preview.branch.forwardCommits}</span>
          </div>
          <div className="kv">
            <span className="kv-label">Lost commits</span>
            <span className={`kv-value${preview.branch.lostCommits > 0 ? ' text-warn' : ''}`}>
              {preview.branch.lostCommits}
            </span>
          </div>
        </div>
      </div>

      <div className="preview-section">
        <div className="preview-section-title">
          <ListChecks size={14} aria-hidden="true" /> CI checks
          <ChecksBadge state={preview.checks.state} />
        </div>
        <ChecksList checks={preview.checks} />
      </div>

      <div className="preview-section">
        <div className="preview-section-title">
          <GitCommitHorizontal size={14} aria-hidden="true" /> Live version comparison
        </div>
        <div className="live-compare">
          <div className="live-compare-side">
            <span className="kv-label">Currently live</span>
            <div className="live-compare-sha mono">{shortSha(preview.liveCommit)}</div>
            <div className="live-compare-sub">
              {preview.liveCommit
                ? liveSubject || `Source: ${preview.liveSource}`
                : 'No live deployment recorded'}
            </div>
          </div>
          <ArrowRight size={16} className="live-compare-arrow" aria-hidden="true" />
          <div className="live-compare-side">
            <span className="kv-label">New commit</span>
            <div className="live-compare-sha mono accent-text">{preview.shortSha}</div>
            <div className="live-compare-sub">
              {alreadyLive ? 'Already live on this environment' : 'Will replace the live build'}
            </div>
          </div>
        </div>
        <div className="live-meta">
          {preview.live.reachable ? (
            <span className="meta-pill meta-ok">
              <CheckCircle2 size={12} aria-hidden="true" /> Site reachable
            </span>
          ) : (
            <span className="meta-pill meta-danger" title={preview.live.error || 'Environment unreachable'}>
              <AlertTriangle size={12} aria-hidden="true" /> Site unreachable
              {preview.live.error ? `: ${preview.live.error}` : ''}
            </span>
          )}
          {preview.liveCommit ? (
            <span className="meta-pill">
              Source: {preview.liveSource === 'live' ? 'live app-version' : preview.liveSource === 'record' ? 'last deploy record' : 'none'}
            </span>
          ) : null}
          {preview.live.reachable && preview.live.builtAt ? (
            <span className="meta-pill">Built {formatDateTimeCompact(preview.live.builtAt)}</span>
          ) : null}
        </div>
      </div>

      {preview.env === 'production' ? (
        <div className={`staging-pass-row ${preview.stagingPassed ? 'is-pass' : 'is-warn'}`}>
          {preview.stagingPassed ? (
            <ShieldCheck size={15} aria-hidden="true" />
          ) : (
            <ShieldAlert size={15} aria-hidden="true" />
          )}
          <span>
            {preview.stagingPassed
              ? 'This exact commit has completed a successful staging deployment.'
              : 'This exact commit has not completed a successful staging deployment.'}
          </span>
        </div>
      ) : null}

      {detailsOpen ? (
        <>
          <div className="preview-section">
            <div className="preview-section-title">
              <Database size={14} aria-hidden="true" /> Migrations
            </div>
            <MigrationsPanel preview={preview} />
          </div>

          <div className="preview-section">
            <div className="preview-section-title">
              <AlertTriangle size={14} aria-hidden="true" /> Preflight warnings
            </div>
            <WarningsList warnings={preview.warnings} />
          </div>
        </>
      ) : null}
    </div>
  );
}

export function PreviewErrorBox({ env, message }: { env: EnvName; message: string }) {
  return (
    <div className="alert alert-warn">
      <AlertTriangle size={16} aria-hidden="true" />
      <div>
        <strong>Could not build {env === 'production' ? 'Production' : 'Staging'} preflight</strong>
        <p>{message}</p>
      </div>
    </div>
  );
}
