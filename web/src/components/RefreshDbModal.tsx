import { useState, type FormEvent } from 'react';
import { AlertTriangle, DatabaseBackup, RefreshCw, X } from 'lucide-react';
import { api, errMessage } from '../api';
import type { Action, EnvName } from '../types';
import { useDialog } from '../hooks/useDialog';
import { Spinner } from './ui';

interface RefreshDbModalProps {
  token: string;
  onClose: () => void;
  onQueued: (action: Action | null, queuedPosition: number, env: EnvName) => void;
}

export function RefreshDbModal({ token, onClose, onQueued }: RefreshDbModalProps) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useDialog<HTMLDivElement>(onClose, submitting);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await api.post<{ action: Action | null; queuedPosition: number }>(
        '/api/database/refresh-staging',
        { reason: reason.trim() || undefined },
        token,
        { timeoutMs: 30000 },
      );
      onQueued(result.action, result.queuedPosition, 'staging');
    } catch (err) {
      setError(errMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="refresh-db-title"
        tabIndex={-1}
      >
        <header className="modal-head">
          <div className="modal-head-main">
            <span className="modal-env-icon modal-env-danger" aria-hidden="true">
              <DatabaseBackup size={18} />
            </span>
            <div>
              <h2 id="refresh-db-title" className="modal-title">
                Refresh staging database from backup
              </h2>
              <div className="modal-subtitle">
                <span className="mono">waba-worker-staging</span>
                <span>· queued on the staging pipeline</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close dialog"
            title="Close"
          >
            <X size={17} />
          </button>
        </header>

        <form className="modal-form" onSubmit={submit} noValidate>
          <div className="modal-body">
            <div className="alert alert-warn" role="alert">
              <AlertTriangle size={17} aria-hidden="true" />
              <div>
                <strong>This replaces all data in the staging database</strong>
                <p>
                  Staging will be cloned from the latest verified production backup (R2{' '}
                  <span className="mono">founder-os-db-backups</span>), pending staging-branch migrations
                  will be applied, and staging sessions will be cleared. Production is not modified.
                </p>
              </div>
            </div>

            <ul className="refresh-points">
              <li>Staging-only data, test records and local changes will be lost.</li>
              <li>Runs after any deployment already queued on staging; you can cancel only while queued.</li>
              <li>Login sessions on staging are cleared so old production sessions stay invalid there.</li>
            </ul>

            <div className="field">
              <label className="label" htmlFor="refresh-db-reason">
                Reason <span className="label-optional">optional</span>
              </label>
              <textarea
                id="refresh-db-reason"
                className="input textarea"
                rows={2}
                placeholder="e.g. Staging drifted from production schema"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                disabled={submitting}
                maxLength={500}
                data-autofocus
              />
            </div>

            {error ? (
              <div className="alert alert-danger" role="alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <div>
                  <strong>Could not queue staging DB refresh</strong>
                  <p>{error}</p>
                </div>
              </div>
            ) : null}
          </div>

          <footer className="modal-foot">
            <div className="modal-foot-hint">
              {submitting ? (
                <span>
                  <Spinner size={12} /> Queueing refresh…
                </span>
              ) : (
                <span>Staging deploy jobs run sequentially.</span>
              )}
            </div>
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="btn btn-danger" disabled={submitting}>
              {submitting ? <Spinner size={15} /> : <RefreshCw size={15} />}
              <span>{submitting ? 'Queueing…' : 'Refresh staging DB'}</span>
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}
