import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  DatabaseBackup,
  ExternalLink,
  GitCommitHorizontal,
  GitMerge,
  History,
  RotateCcw,
  ShieldAlert,
  Workflow,
} from 'lucide-react';
import { api, errMessage } from '../api';
import type { Action, CommitNode, EnvName } from '../types';
import { ApiError } from '../api';
import { actionDuration, extractAppliedMigrations, formatDateTime, relativeTime, shortSha } from '../lib/format';
import type { ToastInput } from '../hooks/useToasts';
import { ActionStatusBadge, CopyButton, EnvChip, Spinner } from './ui';

interface ActionItemProps {
  action: Action;
  now: number;
  commits?: Record<string, CommitNode>;
  token: string;
  compact?: boolean;
  onSelectCommit?: (sha: string) => void;
  onChanged: () => void;
  pushToast: (toast: ToastInput) => void;
  onCopyResult?: (ok: boolean) => void;
  onRollback?: (env: EnvName, sha: string) => void;
}

export function ActionItem({
  action,
  now,
  commits,
  token,
  compact = false,
  onSelectCommit,
  onChanged,
  pushToast,
  onCopyResult,
  onRollback,
}: ActionItemProps) {
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const isRefresh = action.kind === 'refresh_staging_db';
  const isActive = action.status === 'queued' || action.status === 'running' || action.status === 'finalizing';
  const subject = action.targetSha ? commits?.[action.targetSha]?.subject : undefined;
  const applied = extractAppliedMigrations(action.migrations);
  const canCancel = action.status === 'queued';
  const canJump = !!action.targetSha && !!onSelectCommit;
  const rollbackSha =
    action.status === 'failed' &&
    action.env === 'staging' &&
    action.triggerSource === 'auto' &&
    action.kind === 'deploy' &&
    action.liveShaBefore &&
    action.liveShaBefore !== action.targetSha
      ? action.liveShaBefore
      : null;
  const canRollback = !!rollbackSha && !rollingBack;

  const cancel = async () => {
    if (cancelling) return;
    setCancelling(true);
    setCancelError(null);
    try {
      await api.post(`/api/actions/${encodeURIComponent(action.id)}/cancel`, {}, token, {
        timeoutMs: 15000,
      });
      pushToast({ kind: 'success', title: 'Queued action cancelled', message: `${action.env === 'production' ? 'Production' : 'Staging'} · ${action.targetShort || action.id.slice(0, 8)}` });
      onChanged();
    } catch (err) {
      const message = errMessage(err);
      setCancelError(message);
      pushToast({ kind: 'error', title: 'Could not cancel action', message });
    } finally {
      setCancelling(false);
    }
  };

  const rollback = async () => {
    if (!rollbackSha || rollingBack) return;
    setRollingBack(true);
    try {
      await api.post(
        '/api/actions',
        {
          env: 'staging',
          sha: rollbackSha,
          reason: 'Rollback staging to last live commit after failed auto-deploy',
        },
        token,
        { timeoutMs: 45000 },
      );
      pushToast({
        kind: 'success',
        title: 'Staging rollback queued',
        message: `Rolling staging back to ${shortSha(rollbackSha)}`,
      });
      onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'override_required') {
        pushToast({
          kind: 'info',
          title: 'Rollback needs confirmation',
          message: 'Review the preflight warnings and confirm the rollback.',
        });
        onRollback?.('staging', rollbackSha);
      } else {
        pushToast({
          kind: 'error',
          title: 'Could not queue rollback',
          message: errMessage(err),
        });
      }
    } finally {
      setRollingBack(false);
    }
  };

  return (
    <article
      className={`action-item action-${action.status}${compact ? ' is-compact' : ''}${isActive ? ' is-active' : ''}`}
      data-status={action.status}
    >
      <div className="action-main">
        <div className="action-top">
          <ActionStatusBadge status={action.status} compact />
          <EnvChip env={action.env} small />
          <span className="action-kind">
            {isRefresh ? <DatabaseBackup size={12} aria-hidden="true" /> : <GitCommitHorizontal size={12} aria-hidden="true" />}
            {isRefresh ? 'Staging DB refresh' : action.mode === 'auto' ? 'Auto staging deploy' : 'Deploy'}
          </span>
          {action.triggerSource === 'auto' ? <span className="chip chip-auto">auto</span> : null}
          <span className="action-spacer" />
          <span className="action-time" title={formatDateTime(action.createdAt)}>
            {relativeTime(action.createdAt, now)}
          </span>
        </div>

        <div className="action-target">
          {isRefresh ? (
            <span className="action-target-subject">
              Clone latest production backup into staging
              {action.targetShort ? (
                <>
                  {' '}
                  <span className="action-inline-sha mono">at {action.targetShort}</span>
                </>
              ) : null}
            </span>
          ) : action.targetSha ? (
            <>
              {canJump ? (
                <button
                  type="button"
                  className="sha-link mono"
                  onClick={() => onSelectCommit?.(action.targetSha as string)}
                  title={`Inspect ${action.targetSha}`}
                >
                  {shortSha(action.targetSha)}
                  <ArrowUpRight size={11} aria-hidden="true" />
                </button>
              ) : (
                <span className="sha-link mono">{shortSha(action.targetSha)}</span>
              )}
              <CopyButton
                text={action.targetSha}
                label="Copy target SHA"
                className="btn-xs"
                onResult={onCopyResult}
              />
              <span className="action-target-subject" title={subject || action.targetSha}>
                {subject || `Commit ${shortSha(action.targetSha)}`}
              </span>
            </>
          ) : (
            <span className="action-target-subject">No target commit</span>
          )}
        </div>

        {!compact && action.reason ? (
          <p className="action-reason" title={action.reason}>
            “{action.reason}”
          </p>
        ) : null}

        <div className="action-meta-row">
          <span className="action-meta-item">
            <History size={11} aria-hidden="true" /> {action.requestedBy || 'unknown'}
          </span>
          <span className="action-meta-item">{actionDuration(action, now)}</span>
          {action.resetStagingDb ? (
            <span className="chip chip-staging">
              <RotateCcw size={10} aria-hidden="true" /> reset staging DB
            </span>
          ) : null}
          {action.overrideWarnings ? <span className="chip chip-warn">override warnings</span> : null}
          {action.allowDestructive ? (
            <span className="chip chip-danger">
              <ShieldAlert size={10} aria-hidden="true" /> destructive approved
            </span>
          ) : null}
          {action.tagName ? (
            <span className="chip chip-muted mono" title="Deployment tag">
              tag {action.tagName}
            </span>
          ) : null}
          {action.branchUpdateStatus ? (
            <span
              className={`chip ${
                action.branchUpdateStatus === 'conflict' || action.branchUpdateStatus === 'failed'
                  ? 'chip-danger'
                  : 'chip-ok'
              }`}
              title={action.branchUpdateError || 'Branch pointer update after deploy'}
            >
              <GitMerge size={10} aria-hidden="true" />
              {action.branchUpdateStatus === 'updated'
                ? 'branch moved'
                : action.branchUpdateStatus === 'already_at_target'
                  ? 'branch at target'
                  : `branch ${action.branchUpdateStatus}`}
            </span>
          ) : null}
          {applied.length > 0 ? (
            <span className="chip chip-muted" title={applied.join(', ')}>
              {applied.length} migration{applied.length === 1 ? '' : 's'} applied
            </span>
          ) : null}
          {action.backupRef ? (
            <span className="chip chip-muted mono mono-chip" title={action.backupRef}>
              backup {action.backupRef.split('/').pop()}
            </span>
          ) : null}
          {action.warnings.length > 0 ? (
            <span className="chip chip-warn" title={action.warnings.map((w) => w.message).join('\n')}>
              <AlertTriangle size={10} aria-hidden="true" /> {action.warnings.length} warning{action.warnings.length === 1 ? '' : 's'}
            </span>
          ) : null}
        </div>

        {action.error ? (
          <div className="action-error" role="note">
            <AlertTriangle size={13} aria-hidden="true" />
            <span>{action.error}</span>
          </div>
        ) : null}
        {action.branchUpdateError && !action.error ? (
          <div className="action-error action-error-soft" role="note">
            <GitMerge size={13} aria-hidden="true" />
            <span>{action.branchUpdateError}</span>
          </div>
        ) : null}
        {cancelError ? (
          <div className="action-error" role="alert">
            <AlertTriangle size={13} aria-hidden="true" />
            <span>Cancel failed: {cancelError}</span>
          </div>
        ) : null}

        {(action.workflowUrl || canCancel || rollbackSha) && (
          <div className="action-actions">
            {action.workflowUrl ? (
              <a
                className="btn btn-xs btn-secondary"
                href={action.workflowUrl}
                target="_blank"
                rel="noreferrer noopener"
              >
                <Workflow size={12} aria-hidden="true" /> Workflow run
                <ExternalLink size={11} aria-hidden="true" />
              </a>
            ) : null}
            {canCancel ? (
              <button
                type="button"
                className="btn btn-xs btn-danger-ghost"
                onClick={() => void cancel()}
                disabled={cancelling}
                title="Only queued actions can be cancelled"
              >
                {cancelling ? <Spinner size={12} /> : <Ban size={12} aria-hidden="true" />}
                {cancelling ? 'Cancelling…' : 'Cancel queued action'}
              </button>
            ) : null}
            {rollbackSha ? (
              <button
                type="button"
                className="btn btn-xs btn-secondary"
                onClick={() => void rollback()}
                disabled={!canRollback}
                title={`Redeploy ${rollbackSha} to staging and move staging back to it`}
              >
                {rollingBack ? <Spinner size={12} /> : <RotateCcw size={12} aria-hidden="true" />}
                {rollingBack ? 'Queueing rollback…' : `Roll back to ${shortSha(rollbackSha)}`}
              </button>
            ) : null}
          </div>
        )}
      </div>
    </article>
  );
}
