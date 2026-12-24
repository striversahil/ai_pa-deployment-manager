import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  FlaskConical,
  GitBranch,
  HeartPulse,
  Rocket,
  Workflow,
} from 'lucide-react';
import type { Action, Config, EnvName, EnvOverview, Overview } from '../types';
import {
  actionElapsed,
  branchAheadCount,
  formatDateTime,
  formatDuration,
  relativeTime,
  shortSha,
} from '../lib/format';
import { ActionStatusBadge, CopyButton, isSpinningStatus } from './ui';

interface EnvStripProps {
  overview: Overview;
  config: Config | null;
  now: number;
  onSelectCommit: (sha: string) => void;
  onCopyResult: (ok: boolean) => void;
}

export function EnvStrip({ overview, config, now, onSelectCommit, onCopyResult }: EnvStripProps) {
  return (
    <section className="env-strip" aria-label="Environment status">
      <EnvCard
        env="production"
        overview={overview}
        config={config}
        now={now}
        onSelectCommit={onSelectCommit}
        onCopyResult={onCopyResult}
      />
      <EnvCard
        env="staging"
        overview={overview}
        config={config}
        now={now}
        onSelectCommit={onSelectCommit}
        onCopyResult={onCopyResult}
      />
    </section>
  );
}

interface EnvCardProps {
  env: EnvName;
  overview: Overview;
  config: Config | null;
  now: number;
  onSelectCommit: (sha: string) => void;
  onCopyResult: (ok: boolean) => void;
}

function EnvCard({ env, overview, config, now, onSelectCommit, onCopyResult }: EnvCardProps) {
  const info: EnvOverview = overview.environments[env];
  const isProd = env === 'production';
  const label = isProd ? 'Production' : 'Staging';
  const branch = info.branch || (isProd ? 'main' : 'staging');
  const liveCommit = info.commit;
  const subject = liveCommit ? overview.commits[liveCommit]?.subject : undefined;
  const head = info.branchHead;
  const history = overview.histories[branch];
  const inGraph = !!liveCommit && !!overview.commits[liveCommit];

  let driftTone: 'ok' | 'warn' | 'muted' = 'muted';
  let driftText = 'Branch head unknown';
  if (head && liveCommit) {
    if (head === liveCommit) {
      driftTone = 'ok';
      driftText = 'Branch in sync with live';
    } else {
      const ahead = branchAheadCount(history, liveCommit);
      driftTone = 'warn';
      driftText =
        ahead !== null
          ? `Branch is ahead of live by ${ahead} commit${ahead === 1 ? '' : 's'}`
          : 'Branch differs from live';
    }
  } else if (!liveCommit) {
    driftText = 'No live deployment recorded';
  }

  const branchInfo = overview.branches.find((b) => b.name === branch);
  const repoBase = overview.repo.url || config?.repo.url || '#';
  const branchUrl = branchInfo?.url || `${repoBase}/tree/${encodeURIComponent(branch)}`;
  const siteUrl = info.url || config?.environments[env]?.url || '#';
  const workerUrl = info.workerUrl || config?.environments[env]?.workerUrl || '';
  const workerHealthUrl = workerUrl ? `${workerUrl.replace(/\/+$/, '')}/health` : '';
  const envActions = overview.activeActions.filter((a) => a.env === env);
  const primaryAction: Action | undefined = envActions[0];
  const queueList = overview.queue?.queues?.[env] || [];
  const queuePos = primaryAction ? queueList.indexOf(primaryAction.id) + 1 : 0;
  const Icon = isProd ? Rocket : FlaskConical;

  const openCommit = () => {
    if (liveCommit && inGraph) onSelectCommit(liveCommit);
  };

  return (
    <article className={`env-card env-card-${env}`} aria-label={`${label} environment`}>
      <div className="env-card-accent" aria-hidden="true" />
      <div className="env-card-head">
        <div className="env-identity">
          <span className="env-icon" aria-hidden="true">
            <Icon size={17} />
          </span>
          <div className="env-identity-text">
            <div className="env-name-row">
              <h2 className="env-name">{label}</h2>
              <span className="branch-chip">
                <GitBranch size={11} aria-hidden="true" />
                <span className="mono">{branch}</span>
              </span>
            </div>
            <a className="env-url" href={siteUrl} target="_blank" rel="noreferrer noopener" title={siteUrl}>
              {siteUrl.replace(/^https?:\/\//, '')}
              <ExternalLink size={11} aria-hidden="true" />
            </a>
          </div>
        </div>
        <div className="env-head-right">
          <span className={`live-badge${info.reachable ? '' : ' is-offline'}`} title={info.reachable ? 'Environment app-version endpoint reachable' : `Unreachable: ${info.error || 'unknown error'}`}>
            <span className="live-dot" aria-hidden="true" />
            LIVE
          </span>
          <span
            className={`reach-pill ${info.reachable ? 'reach-ok' : 'reach-bad'}`}
            title={
              info.reachable
                ? `Checked ${relativeTime(info.checkedAt, now)}`
                : `Site unreachable: ${info.error || 'unknown error'} (checked ${relativeTime(info.checkedAt, now)})`
            }
          >
            {info.reachable ? <CheckCircle2 size={12} aria-hidden="true" /> : <AlertTriangle size={12} aria-hidden="true" />}
            {info.reachable ? 'Reachable' : 'Unreachable'}
          </span>
        </div>
      </div>

      <div className="env-card-main">
        <div className="env-commit-row">
          {liveCommit ? (
            <button
              type="button"
              className="env-sha-btn mono"
              onClick={openCommit}
              disabled={!inGraph}
              title={inGraph ? `Inspect ${liveCommit}` : liveCommit}
            >
              {shortSha(liveCommit)}
            </button>
          ) : (
            <span className="env-sha-btn mono is-empty">no-commit</span>
          )}
          <span className="env-subject" title={subject || (liveCommit ? liveCommit : 'No live commit reported')}>
            {subject || (liveCommit ? (info.source === 'record' ? 'From last successful deployment record' : liveCommit) : 'Waiting for first deployment')}
          </span>
          {liveCommit ? (
            <CopyButton
              text={liveCommit}
              label="Copy live commit SHA"
              onResult={onCopyResult}
              className="env-copy"
            />
          ) : null}
        </div>
        <div className="env-meta-row">
          <span className="meta-chip" title="Build ID reported by /api/app-version">
            <span className="meta-chip-label">Build</span>
            <span className="mono">{info.buildId || '—'}</span>
          </span>
          {info.version ? (
            <span className="meta-chip">
              <span className="meta-chip-label">Version</span>
              <span className="mono">{info.version}</span>
            </span>
          ) : null}
          <span className="meta-chip meta-chip-time" title={info.builtAt ? formatDateTime(info.builtAt) : 'Unknown build time'}>
            <Clock size={11} aria-hidden="true" />
            <span>{info.builtAt ? `Deployed ${relativeTime(info.builtAt, now)}` : 'Deploy time unknown'}</span>
          </span>
          {info.source === 'record' ? (
            <span className="meta-chip meta-chip-warn" title="Live site did not report a commit; using last successful deployment record">
              last record
            </span>
          ) : null}
        </div>
      </div>

      <div className="env-card-foot">
        <div className={`drift-pill drift-${driftTone}`} title={`Branch head ${head || 'unknown'} · live ${liveCommit || 'unknown'}`}>
          <GitBranch size={12} aria-hidden="true" />
          <span className="drift-label">Head</span>
          <span className="mono">{shortSha(head)}</span>
          <span className="drift-sep" aria-hidden="true">·</span>
          <span>{driftText}</span>
          {driftTone === 'warn' ? <ArrowRight size={12} aria-hidden="true" /> : null}
        </div>
        <div className="env-links">
          <a className="btn btn-sm btn-ghost" href={siteUrl} target="_blank" rel="noreferrer noopener">
            <ExternalLink size={13} aria-hidden="true" /> Site
          </a>
          {workerHealthUrl ? (
            <a className="btn btn-sm btn-ghost" href={workerHealthUrl} target="_blank" rel="noreferrer noopener">
              <HeartPulse size={13} aria-hidden="true" /> Worker health
            </a>
          ) : null}
          <a className="btn btn-sm btn-ghost" href={branchUrl} target="_blank" rel="noreferrer noopener">
            <GitBranch size={13} aria-hidden="true" /> Branch
          </a>
        </div>
      </div>

      {primaryAction ? (
        <ActiveStrip
          action={primaryAction}
          env={env}
          now={now}
          queuePosition={queuePos}
          queuedCount={envActions.length}
          onSelectCommit={onSelectCommit}
        />
      ) : null}
    </article>
  );
}

function ActiveStrip({
  action,
  env,
  now,
  queuePosition,
  queuedCount,
  onSelectCommit,
}: {
  action: Action;
  env: EnvName;
  now: number;
  queuePosition: number;
  queuedCount: number;
  onSelectCommit: (sha: string) => void;
}) {
  const elapsedMs = actionElapsed(action, now);
  const elapsedLabel =
    action.status === 'queued'
      ? `queued ${relativeTime(action.createdAt, now)}`
      : elapsedMs !== null
        ? `${formatDuration(elapsedMs)} elapsed`
        : 'starting';
  const title =
    action.kind === 'refresh_staging_db'
      ? 'Refreshing staging database from backup'
      : `${action.status === 'queued' ? 'Queued deploy' : 'Deploying'} ${action.targetShort || ''}`;
  return (
    <div className={`env-active env-active-${env}`} role="status">
      <span className="env-active-progress" aria-hidden="true" />
      <div className="env-active-row">
        <ActionStatusBadge status={action.status} compact />
        <span className="env-active-title">{title}</span>
        {action.targetShort ? <span className="env-active-sha mono">{action.targetShort}</span> : null}
        {action.triggerSource === 'auto' ? <span className="chip chip-auto">auto</span> : null}
        <span className="env-active-spacer" />
        {action.status === 'queued' && queuePosition > 0 ? (
          <span className="env-active-meta">queue #{queuePosition}{queuedCount > 1 ? ` of ${queuedCount}` : ''}</span>
        ) : null}
        <span className="env-active-meta">{elapsedLabel}</span>
        {action.targetSha && (
          <button
            type="button"
            className="btn btn-icon btn-ghost btn-xs"
            onClick={() => onSelectCommit(action.targetSha as string)}
            title="Inspect target commit"
            aria-label="Inspect target commit"
          >
            <ArrowRight size={13} />
          </button>
        )}
        {action.workflowUrl ? (
          <a
            className="btn btn-icon btn-ghost btn-xs"
            href={action.workflowUrl}
            target="_blank"
            rel="noreferrer noopener"
            title="Open GitHub Actions workflow run"
            aria-label="Open workflow run"
          >
            <Workflow size={13} />
          </a>
        ) : null}
      </div>
    </div>
  );
}
