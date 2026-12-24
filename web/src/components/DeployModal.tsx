import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Info,
  RefreshCw,
  Rocket,
  ShieldAlert,
  X,
} from 'lucide-react';
import { api, ApiError, errMessage } from '../api';
import type { CreateActionResponse, EnvName, Overview, Preview } from '../types';
import { isPreview } from '../types';
import { useDialog } from '../hooks/useDialog';
import { shortSha } from '../lib/format';
import { EnvChip, Spinner } from './ui';
import { PreviewDetails } from './PreviewDetails';

interface DeployModalProps {
  env: EnvName;
  sha: string;
  initialPreview: Preview | null;
  overview: Overview;
  token: string;
  onClose: () => void;
  onQueued: (result: CreateActionResponse, env: EnvName) => void;
}

export function DeployModal({
  env,
  sha,
  initialPreview,
  overview,
  token,
  onClose,
  onQueued,
}: DeployModalProps) {
  const [preview, setPreview] = useState<Preview | null>(initialPreview);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [resetDb, setResetDb] = useState(initialPreview?.suggestResetStagingDb ?? false);
  const resetTouchedRef = useRef(false);
  const [overrideChecked, setOverrideChecked] = useState(false);
  const [destructiveChecked, setDestructiveChecked] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const requestRef = useRef(0);
  const previewRef = useRef<Preview | null>(initialPreview);
  previewRef.current = preview;
  const isProd = env === 'production';

  const dialogRef = useDialog<HTMLDivElement>(onClose, submitting);

  const fetchPreview = useCallback(async () => {
    const id = ++requestRef.current;
    setLoadingPreview(true);
    setPreviewError(null);
    setPreviewNotice(null);
    try {
      const fresh = await api.post<Preview>('/api/actions/preview', { env, sha }, token, {
        timeoutMs: 45000,
      });
      if (id !== requestRef.current) return;
      if (isPreview(fresh)) {
        setPreview(fresh);
        if (!resetTouchedRef.current) setResetDb(fresh.suggestResetStagingDb);
      } else {
        setPreviewError('The server returned an unexpected preview payload.');
      }
    } catch (err) {
      if (id !== requestRef.current) return;
      const message = errMessage(err);
      setPreviewError(message);
      if (previewRef.current) {
        setPreviewNotice(`Could not refresh preflight: ${message} Showing the last preview.`);
      }
    } finally {
      if (id === requestRef.current) setLoadingPreview(false);
    }
  }, [env, sha, token]);

  useEffect(() => {
    void fetchPreview();
    return () => {
      requestRef.current += 1;
    };
  }, [fetchPreview]);

  const req = preview?.requirements;
  const needsReason = isProd;
  const reasonOk = !needsReason || reason.trim().length >= 4;
  const typedOk = !req?.typedConfirm || confirmText.trim() === req.confirmPhrase;
  const overrideOk = !req?.requiresOverride || overrideChecked;
  const destructiveOk = !req?.requiresDestructiveAck || destructiveChecked;
  const allowedOk = !!preview && preview.allowed;
  const canSubmit =
    !!preview && allowedOk && !loadingPreview && !submitting && reasonOk && typedOk && overrideOk && destructiveOk;

  let missingHint = '';
  if (preview && allowedOk) {
    if (!reasonOk) missingHint = 'Add a deployment reason to continue.';
    else if (!overrideOk) missingHint = 'Tick the warning override confirmation.';
    else if (!destructiveOk) missingHint = 'Acknowledge the destructive migration warning.';
    else if (!typedOk) missingHint = `Type “${req?.confirmPhrase || 'production'}” exactly to confirm.`;
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!preview || !canSubmit) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const body: Record<string, unknown> = {
        env,
        sha,
        reason: reason.trim() || undefined,
      };
      if (env === 'staging') body.resetStagingDb = resetDb;
      if (preview.requirements.requiresOverride) body.overrideWarnings = overrideChecked;
      if (preview.requirements.requiresDestructiveAck) body.acknowledgeDestructive = destructiveChecked;
      if (preview.requirements.typedConfirm) body.confirmText = confirmText.trim();
      const result = await api.post<CreateActionResponse>('/api/actions', body, token, {
        timeoutMs: 45000,
      });
      onQueued(result, env);
    } catch (err) {
      if (err instanceof ApiError) {
        setSubmitError(err.message);
        const details = err.details as { preview?: unknown } | undefined;
        if (details && isPreview(details.preview as Preview)) {
          setPreview(details.preview as Preview);
        }
      } else {
        setSubmitError(errMessage(err));
      }
      setSubmitting(false);
    }
  };

  const targetCommit = overview.commits[sha];

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal deploy-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="deploy-modal-title"
        tabIndex={-1}
      >
        <header className="modal-head">
          <div className="modal-head-main">
            <span className={`modal-env-icon modal-env-${env}`} aria-hidden="true">
              <Rocket size={18} />
            </span>
            <div>
              <div className="modal-title-row">
                <h2 id="deploy-modal-title" className="modal-title">
                  Deploy to {isProd ? 'Production' : 'Staging'}
                </h2>
                <EnvChip env={env} small />
              </div>
              <div className="modal-subtitle">
                <span className="mono modal-sha">{shortSha(sha, 10)}</span>
                <span className="modal-subject">{targetCommit?.subject || 'Commit details from preflight'}</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close deploy dialog"
            title="Close"
          >
            <X size={17} />
          </button>
        </header>

        <form className="modal-form" onSubmit={submit} noValidate>
          <div className="modal-body">
            <div className="preview-toolbar">
              <div className="preview-toolbar-title">
                <Info size={14} aria-hidden="true" /> Preflight for {isProd ? 'Production' : 'Staging'}
              </div>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => void fetchPreview()}
                disabled={loadingPreview || submitting}
                title="Re-run preflight checks"
              >
                {loadingPreview ? <Spinner size={12} /> : <RefreshCw size={12} />}
                {loadingPreview ? 'Checking…' : 'Refresh preflight'}
              </button>
            </div>

            {previewNotice ? (
              <div className="alert alert-warn alert-compact" role="status">
                <AlertTriangle size={15} aria-hidden="true" />
                <div>
                  <p>{previewNotice}</p>
                </div>
              </div>
            ) : null}

            {!preview && loadingPreview ? (
              <div className="preview-loading" role="status">
                <Spinner size={18} />
                <div>
                  <strong>Running preflight checks…</strong>
                  <p>Comparing branch, CI checks, staging verification and database migrations.</p>
                </div>
              </div>
            ) : null}

            {!preview && !loadingPreview && previewError ? (
              <div className="alert alert-danger" role="alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <div>
                  <strong>Preflight failed</strong>
                  <p>{previewError}</p>
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => void fetchPreview()}>
                    <RefreshCw size={13} /> Retry preflight
                  </button>
                </div>
              </div>
            ) : null}

            {preview ? (
              <div className={loadingPreview ? 'preview-refreshing' : undefined}>
                <PreviewDetails preview={preview} commits={overview.commits} />
              </div>
            ) : null}

            {preview && preview.allowed ? (
              <div className="confirm-form">
                <h3 className="confirm-heading">Confirm deployment</h3>

                <div className="field">
                  <label className="label" htmlFor="deploy-reason">
                    Reason {needsReason ? <span className="label-required">required</span> : <span className="label-optional">optional</span>}
                  </label>
                  <textarea
                    id="deploy-reason"
                    className="input textarea"
                    rows={isProd ? 3 : 2}
                    placeholder={
                      isProd
                        ? 'e.g. Release December batch: enquiry fixes + migrations'
                        : 'e.g. Verify latest enquiry changes before production'
                    }
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    disabled={submitting}
                    maxLength={500}
                    data-autofocus
                  />
                  <p className="field-hint">
                    Recorded in deployment history. {isProd ? 'Required for production (4+ characters).' : 'Optional for staging.'}
                  </p>
                </div>

                {env === 'staging' ? (
                  <label className={`check-card${resetDb ? ' is-checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={resetDb}
                      onChange={(event) => {
                        resetTouchedRef.current = true;
                        setResetDb(event.target.checked);
                      }}
                      disabled={submitting}
                    />
                    <span className="check-card-text">
                      <span className="check-card-title">Also reset staging DB from latest backup</span>
                      <span className="check-card-sub">
                        Replaces staging data with the latest verified production backup before deploying.
                        {preview?.suggestResetStagingDb
                          ? ' Suggested because this deploy rewinds the staging branch.'
                          : ''}
                      </span>
                    </span>
                  </label>
                ) : null}

                {preview?.requirements.requiresOverride ? (
                  <label className={`check-card check-card-warn${overrideChecked ? ' is-checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={overrideChecked}
                      onChange={(event) => setOverrideChecked(event.target.checked)}
                      disabled={submitting}
                    />
                    <span className="check-card-text">
                      <span className="check-card-title">Override preflight warnings</span>
                      <span className="check-card-sub">
                        I understand the warnings above and want to deploy anyway.
                      </span>
                    </span>
                  </label>
                ) : null}

                {preview?.requirements.requiresDestructiveAck ? (
                  <label className={`check-card check-card-danger${destructiveChecked ? ' is-checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={destructiveChecked}
                      onChange={(event) => setDestructiveChecked(event.target.checked)}
                      disabled={submitting}
                    />
                    <span className="check-card-text">
                      <span className="check-card-title">
                        <ShieldAlert size={13} aria-hidden="true" /> Acknowledge destructive migrations
                      </span>
                      <span className="check-card-sub">
                        Destructive SQL (DROP/DELETE/TRUNCATE) will run on production. A fresh verified backup is
                        required; schema changes are not reversible.
                      </span>
                    </span>
                  </label>
                ) : null}

                {preview?.requirements.typedConfirm ? (
                  <div className="field">
                    <label className="label" htmlFor="deploy-confirm">
                      Type <span className="mono confirm-phrase">{preview.requirements.confirmPhrase}</span> to confirm
                    </label>
                    <input
                      id="deploy-confirm"
                      className="input mono"
                      type="text"
                      value={confirmText}
                      onChange={(event) => setConfirmText(event.target.value)}
                      placeholder={preview.requirements.confirmPhrase}
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      disabled={submitting}
                      aria-invalid={confirmText.length > 0 && !typedOk}
                    />
                    {confirmText.length > 0 && !typedOk ? (
                      <p className="field-error">Confirmation does not match “{preview.requirements.confirmPhrase}”.</p>
                    ) : null}
                  </div>
                ) : null}

                {submitting ? (
                  <div className="submit-progress" role="status">
                    <Spinner size={15} />
                    <span>Queueing {isProd ? 'production' : 'staging'} deployment…</span>
                  </div>
                ) : null}
              </div>
            ) : null}

            {submitError ? (
              <div className="alert alert-danger" role="alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <div>
                  <strong>Deployment was not queued</strong>
                  <p>{submitError}</p>
                </div>
              </div>
            ) : null}
          </div>

          <footer className="modal-foot">
            <div className="modal-foot-hint">
              {preview && !preview.allowed ? (
                <span className="text-danger">
                  <AlertTriangle size={13} aria-hidden="true" /> Blocked by server preflight
                </span>
              ) : missingHint ? (
                <span>{missingHint}</span>
              ) : canSubmit ? (
                <span className="text-ok">
                  <CheckCircle2 size={13} aria-hidden="true" /> Ready to queue
                </span>
              ) : loadingPreview ? (
                <span>Waiting for fresh preflight…</span>
              ) : null}
            </div>
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button
              type="submit"
              className={`btn ${isProd ? 'btn-prod' : 'btn-staging'}`}
              disabled={!canSubmit}
              title={preview?.allowed === false ? 'Deployment is blocked by preflight' : undefined}
            >
              {submitting ? <Spinner size={15} /> : <Rocket size={15} />}
              <span>
                {submitting ? 'Queueing…' : `Deploy to ${isProd ? 'Production' : 'Staging'}`}
              </span>
              {!submitting ? <ArrowRight size={14} aria-hidden="true" /> : null}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}
