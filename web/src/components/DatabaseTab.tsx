import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  DatabaseBackup,
  GitBranch,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Workflow,
} from 'lucide-react';
import { api, errMessage, isUnauthorized } from '../api';
import type { Action, DatabaseEnvInfo, DatabaseOverview, EnvName, Overview } from '../types';
import { formatDateTime, relativeTime, shortSha } from '../lib/format';
import { ActionStatusBadge, CopyButton, EnvChip, Spinner } from './ui';

interface DatabaseTabProps {
  token: string;
  overview: Overview | null;
  now: number;
  refreshKey: string;
  onRefreshStaging: () => void;
  onSelectCommit?: (sha: string) => void;
  onCopyResult: (ok: boolean) => void;
}

export function DatabaseTab({
  token,
  overview,
  now,
  refreshKey,
  onRefreshStaging,
  onSelectCommit,
  onCopyResult,
}: DatabaseTabProps) {
  const [data, setData] = useState<DatabaseOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);

  const load = useCallback(
    async (mode: 'initial' | 'refresh') => {
      const id = ++reqRef.current;
      if (mode === 'refresh') setRefreshing(true);
      else setLoading(true);
      try {
        const result = await api.get<DatabaseOverview>('/api/database', token, { timeoutMs: 30000 });
        if (id !== reqRef.current) return;
        setData(result);
        setError(null);
      } catch (err) {
        if (id !== reqRef.current) return;
        if (isUnauthorized(err)) return;
        setError(errMessage(err));
      } finally {
        if (id === reqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [token],
  );

  useEffect(() => {
    setLoading(true);
    void load('initial');
    return () => {
      reqRef.current += 1;
    };
  }, [load, refreshKey]);

  const stagingBusy = (overview?.activeActions || []).some((a) => a.env === 'staging');

  return (
    <div className="tab-panel database-tab">
      <div className="tab-toolbar">
        <div className="tab-toolbar-info">
          <span className="tab-meta">
            {data ? `Read ${relativeTime(data.generatedAt, now)}` : 'Reading D1 migration ledgers…'}
          </span>
        </div>
        <button
          type="button"
          className="btn btn-icon btn-ghost btn-sm"
          onClick={() => void load('refresh')}
          disabled={refreshing || loading}
          aria-label="Refresh database status"
          title="Refresh database status"
        >
          {refreshing ? <Spinner size={14} /> : <RefreshCw size={14} />}
        </button>
      </div>

      <div className="tab-scroll">
        {error ? (
          <div className="alert alert-warn alert-compact" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <div>
              <p>Could not load database status: {error}</p>
              <button type="button" className="btn btn-xs btn-secondary" onClick={() => void load('refresh')}>
                <RefreshCw size={12} /> Retry
              </button>
            </div>
          </div>
        ) : null}

        {loading && !data ? (
          <div className="database-skeleton">
            <div className="skeleton skeleton-block" style={{ height: 210 }} />
            <div className="skeleton skeleton-block" style={{ height: 210 }} />
          </div>
        ) : data ? (
          <>
            <LastResetCard action={data.lastStagingReset} now={now} />

            <DbEnvCard
              env="production"
              info={data.production}
              now={now}
              onCopyResult={onCopyResult}
            />
            <DbEnvCard env="staging" info={data.staging} now={now} onCopyResult={onCopyResult} />

            {onSelectCommit && data.lastStagingReset?.targetSha ? (
              <button
                type="button"
                className="btn btn-sm btn-ghost db-jump-btn"
                onClick={() => onSelectCommit(data.lastStagingReset?.targetSha as string)}
              >
                <GitBranch size={13} /> Inspect last reset commit
              </button>
            ) : null}

            <div className="db-refresh-card">
              <div className="db-refresh-head">
                <span className="db-refresh-icon" aria-hidden="true">
                  <DatabaseBackup size={17} />
                </span>
                <div>
                  <h3 className="db-refresh-title">Refresh staging DB from latest backup</h3>
                  <p className="db-refresh-sub">
                    Clones the latest verified production backup into{' '}
                    <span className="mono">waba-worker-staging</span>, applies pending staging migrations
                    and clears staging sessions.
                  </p>
                </div>
              </div>
              {stagingBusy ? (
                <p className="db-busy-note">
                  <Spinner size={12} /> A staging action is in progress — a DB refresh will be queued behind
                  it.
                </p>
              ) : null}
              <button type="button" className="btn btn-secondary btn-block" onClick={onRefreshStaging}>
                <RotateCcw size={15} /> Refresh staging DB from latest backup…
              </button>
              <p className="db-refresh-foot">
                <ShieldAlert size={12} aria-hidden="true" /> Replaces staging data. Runs as{' '}
                <span className="mono">refresh_staging_db</span> on the staging pipeline.
              </p>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

function LastResetCard({ action, now }: { action: Action | null; now: number }) {
  if (!action) {
    return (
      <div className="last-reset-card is-empty">
        <span className="last-reset-icon" aria-hidden="true">
          <Database size={15} />
        </span>
        <div>
          <div className="last-reset-title">Last staging DB reset</div>
          <div className="last-reset-sub">No staging database refresh has been recorded yet.</div>
        </div>
      </div>
    );
  }
  return (
    <div className="last-reset-card">
      <span className="last-reset-icon" aria-hidden="true">
        <DatabaseBackup size={15} />
      </span>
      <div className="last-reset-body">
        <div className="last-reset-top">
          <span className="last-reset-title">Last staging DB reset</span>
          <ActionStatusBadge status={action.status} compact />
          <span className="last-reset-time" title={formatDateTime(action.createdAt)}>
            {relativeTime(action.createdAt, now)}
          </span>
        </div>
        <div className="last-reset-sub">
          by <span className="mono">{action.requestedBy}</span>
          {action.reason ? <> · “{action.reason}”</> : null}
          {action.backupRef ? (
            <>
              {' '}
              · backup <span className="mono">{action.backupRef.split('/').pop()}</span>
            </>
          ) : null}
        </div>
        {action.error ? (
          <div className="last-reset-error">
            <AlertTriangle size={12} aria-hidden="true" /> {action.error}
          </div>
        ) : null}
        {action.workflowUrl ? (
          <a
            className="btn btn-xs btn-ghost last-reset-link"
            href={action.workflowUrl}
            target="_blank"
            rel="noreferrer noopener"
          >
            <Workflow size={12} /> Workflow run
          </a>
        ) : null}
      </div>
    </div>
  );
}

function DbEnvCard({
  env,
  info,
  now,
  onCopyResult,
}: {
  env: EnvName;
  info: DatabaseEnvInfo;
  now: number;
  onCopyResult: (ok: boolean) => void;
}) {
  const isProd = env === 'production';
  const pending = info.atBranchPending || [];
  const ahead = info.atBranchSchemaAhead || [];
  return (
    <article className={`db-card db-card-${env}`}>
      <div className="db-card-accent" aria-hidden="true" />
      <header className="db-card-head">
        <div className="db-card-title-row">
          <EnvChip env={env} small />
          <span className="db-name mono" title="Cloudflare D1 database name">
            <Database size={12} aria-hidden="true" /> {info.dbName}
          </span>
        </div>
        {info.ledgerAvailable ? (
          <span className="db-ledger-pill db-ledger-ok" title="Migration ledger _applied_migrations is readable">
            <CheckCircle2 size={12} aria-hidden="true" /> Ledger readable
          </span>
        ) : (
          <span className="db-ledger-pill db-ledger-bad" title={info.ledgerError || 'Ledger unavailable'}>
            <AlertTriangle size={12} aria-hidden="true" /> Ledger unavailable
          </span>
        )}
      </header>

      {!info.ledgerAvailable ? (
        <div className="migration-alert migration-alert-danger">
          <ShieldAlert size={15} aria-hidden="true" />
          <div>
            <strong>Could not read migration ledger</strong>
            <p>{info.ledgerError || 'D1 ledger query failed. The workflow will re-check before applying migrations.'}</p>
          </div>
        </div>
      ) : (
        <>
          <div className="db-stats">
            <div className="db-stat">
              <span className="db-stat-value">{info.ledgerCount}</span>
              <span className="db-stat-label">Applied migrations</span>
            </div>
            <div className={`db-stat${pending.length > 0 ? ' is-pending' : ''}`}>
              <span className="db-stat-value">{pending.length}</span>
              <span className="db-stat-label">Pending at branch</span>
            </div>
            <div className={`db-stat${ahead.length > 0 ? ' is-warn' : ''}`}>
              <span className="db-stat-value">{ahead.length}</span>
              <span className="db-stat-label">Schema ahead</span>
            </div>
          </div>

          <div className="db-branch-row">
            <GitBranch size={12} aria-hidden="true" />
            <span className="db-branch-label">Branch head</span>
            <span className="mono">{shortSha(info.branchHead)}</span>
            {info.branchHead ? (
              <CopyButton text={info.branchHead} label="Copy branch head SHA" onResult={onCopyResult} className="btn-xs" />
            ) : null}
            <span className="db-branch-sep" aria-hidden="true">·</span>
            <span className="db-branch-label">Latest applied</span>
            <span title={info.latestAppliedAt ? formatDateTime(info.latestAppliedAt) : 'Unknown'}>
              {info.latestAppliedAt ? relativeTime(info.latestAppliedAt, now) : '—'}
            </span>
          </div>

          {pending.length > 0 ? (
            <div className="db-mig-block db-mig-pending">
              <div className="db-mig-title">Pending migrations on this database</div>
              <ul className="migration-list">
                {pending.map((name) => (
                  <li key={name}>
                    <span className="mono">{name}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {ahead.length > 0 ? (
            <div className="db-mig-block db-mig-warn">
              <div className="db-mig-title">
                <AlertTriangle size={12} aria-hidden="true" /> Database schema is ahead of the branch
              </div>
              <ul className="migration-list">
                {ahead.map((name) => (
                  <li key={name}>
                    <span className="mono">{name}</span>
                  </li>
                ))}
              </ul>
              <p className="db-mig-note">Schema is never rolled back automatically.</p>
            </div>
          ) : null}

          {pending.length === 0 && ahead.length === 0 ? (
            <p className="db-in-sync">
              <CheckCircle2 size={13} aria-hidden="true" /> Schema matches the branch migrations ({(isProd ? 'main' : 'staging')}).
            </p>
          ) : null}
        </>
      )}
    </article>
  );
}
