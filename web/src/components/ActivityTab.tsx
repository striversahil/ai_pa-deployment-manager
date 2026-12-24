import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AlertTriangle, History, Inbox, RefreshCw } from 'lucide-react';
import { api, errMessage, isUnauthorized } from '../api';
import type { Action, EnvName, Overview } from '../types';
import type { ToastInput } from '../hooks/useToasts';
import { ActionItem } from './ActionItem';
import { Spinner } from './ui';

type ActivityFilter = 'all' | 'active' | 'failed';

interface ActivityTabProps {
  token: string;
  overview: Overview | null;
  now: number;
  refreshKey: string;
  pushToast: (toast: ToastInput) => void;
  onSelectCommit: (sha: string) => void;
  onChanged: () => void;
  onCopyResult: (ok: boolean) => void;
  onRollback?: (env: EnvName, sha: string) => void;
}

export function ActivityTab({
  token,
  overview,
  now,
  refreshKey,
  pushToast,
  onSelectCommit,
  onChanged,
  onCopyResult,
  onRollback,
}: ActivityTabProps) {
  const [actions, setActions] = useState<Action[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const reqRef = useRef(0);

  const load = useCallback(
    async (mode: 'initial' | 'refresh') => {
      const id = ++reqRef.current;
      if (mode === 'refresh') setRefreshing(true);
      else setLoading(true);
      try {
        const data = await api.get<{ actions: Action[] }>('/api/actions?limit=50', token, {
          timeoutMs: 25000,
        });
        if (id !== reqRef.current) return;
        setActions(data.actions || []);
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

  const counts = useMemo(() => {
    const list = actions || [];
    const active = list.filter(
      (a) => a.status === 'queued' || a.status === 'running' || a.status === 'finalizing',
    ).length;
    const failed = list.filter((a) => a.status === 'failed').length;
    return { all: list.length, active, failed };
  }, [actions]);

  const filtered = useMemo(() => {
    const list = actions || [];
    if (filter === 'active') {
      return list.filter((a) => a.status === 'queued' || a.status === 'running' || a.status === 'finalizing');
    }
    if (filter === 'failed') return list.filter((a) => a.status === 'failed');
    return list;
  }, [actions, filter]);

  const handleChanged = () => {
    void load('refresh');
    onChanged();
  };

  return (
    <div className="tab-panel activity-tab">
      <div className="tab-toolbar">
        <div className="segmented" role="tablist" aria-label="Filter activity">
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'all'}
            className={`segmented-btn${filter === 'all' ? ' is-active' : ''}`}
            onClick={() => setFilter('all')}
          >
            All <span className="segmented-count">{counts.all}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'active'}
            className={`segmented-btn${filter === 'active' ? ' is-active' : ''}`}
            onClick={() => setFilter('active')}
          >
            Active <span className="segmented-count">{counts.active}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'failed'}
            className={`segmented-btn${filter === 'failed' ? ' is-active' : ''}`}
            onClick={() => setFilter('failed')}
          >
            Failed <span className="segmented-count">{counts.failed}</span>
          </button>
        </div>
        <button
          type="button"
          className="btn btn-icon btn-ghost btn-sm"
          onClick={() => void load('refresh')}
          disabled={refreshing || loading}
          aria-label="Refresh activity"
          title="Refresh activity"
        >
          {refreshing ? <Spinner size={14} /> : <RefreshCw size={14} />}
        </button>
      </div>

      <div className="tab-scroll">
        {error ? (
          <div className="alert alert-warn alert-compact" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            <div>
              <p>Could not load activity: {error}</p>
            </div>
          </div>
        ) : null}

        {loading && !actions ? (
          <div className="activity-skeleton">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="skeleton skeleton-block" style={{ height: 96 }} />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-panel">
            {filter === 'active' ? (
              <Activity size={24} aria-hidden="true" />
            ) : filter === 'failed' ? (
              <AlertTriangle size={24} aria-hidden="true" />
            ) : (
              <Inbox size={24} aria-hidden="true" />
            )}
            <h3>
              {filter === 'active'
                ? 'No actions in flight'
                : filter === 'failed'
                  ? 'No failed actions'
                  : 'No deployments recorded yet'}
            </h3>
            <p>
              {filter === 'active'
                ? 'Queued and running deployments will appear here in real time.'
                : filter === 'failed'
                  ? 'Every recorded deployment finished successfully or is still pending.'
                  : 'Deploy a commit from the timeline to start the history.'}
            </p>
          </div>
        ) : (
          <div className="action-list">
            {filter !== 'all' ? (
              <div className="list-caption">
                <History size={13} aria-hidden="true" />
                Showing {filtered.length} {filter === 'active' ? 'active' : 'failed'} action
                {filtered.length === 1 ? '' : 's'}
              </div>
            ) : null}
            {filtered.map((action) => (
              <ActionItem
                key={action.id}
                action={action}
                now={now}
                commits={overview?.commits}
                token={token}
                onSelectCommit={onSelectCommit}
                onChanged={handleChanged}
                pushToast={pushToast}
                onCopyResult={onCopyResult}
                onRollback={onRollback}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
