import {
  Activity,
  Database,
  GitCommitHorizontal,
  Settings2,
  X,
} from 'lucide-react';
import type { Config, EnvName, Overview, Preview } from '../types';
import type { ToastInput } from '../hooks/useToasts';
import type { PanelKey } from './TopBar';
import { ActivityTab } from './ActivityTab';
import { CommitTab } from './CommitTab';
import { DatabaseTab } from './DatabaseTab';
import { SetupTab } from './SetupTab';
import { shortSha } from '../lib/format';

interface InspectorProps {
  panel: PanelKey;
  selectedSha: string | null;
  token: string;
  overview: Overview | null;
  config: Config | null;
  now: number;
  detailNonce: number;
  refreshKey: string;
  pushToast: (toast: ToastInput) => void;
  onCopyResult: (ok: boolean) => void;
  onClose: () => void;
  onSelectPanel: (panel: PanelKey) => void;
  onSelectCommit: (sha: string) => void;
  onDeploy: (env: EnvName, preview: Preview) => void;
  onActionChanged: () => void;
  onRefreshStaging: () => void;
  onRollback: (env: EnvName, sha: string) => void;
}

export function Inspector({
  panel,
  selectedSha,
  token,
  overview,
  config,
  now,
  detailNonce,
  refreshKey,
  pushToast,
  onCopyResult,
  onClose,
  onSelectPanel,
  onSelectCommit,
  onDeploy,
  onActionChanged,
  onRefreshStaging,
  onRollback,
}: InspectorProps) {
  const activeCount = overview?.activeActions.length ?? 0;

  const meta: Record<PanelKey, { title: string; subtitle: string; icon: typeof Activity }> = {
    commit: {
      title: selectedSha ? `Commit ${shortSha(selectedSha)}` : 'Commit details',
      subtitle: selectedSha && overview?.commits[selectedSha] ? overview.commits[selectedSha].subject : 'Inspect a commit from the timeline',
      icon: GitCommitHorizontal,
    },
    activity: {
      title: 'Activity & history',
      subtitle: activeCount > 0 ? `${activeCount} active action${activeCount === 1 ? '' : 's'}` : 'Recent deployments and queue',
      icon: Activity,
    },
    database: {
      title: 'Database & migrations',
      subtitle: 'D1 migration ledgers and staging refresh',
      icon: Database,
    },
    setup: {
      title: 'Setup checklist',
      subtitle: 'Worker integrations and branch wiring',
      icon: Settings2,
    },
  };
  const current = meta[panel];
  const HeaderIcon = current.icon;

  const tabs: { key: PanelKey; label: string; icon: typeof Activity; disabled?: boolean }[] = [
    {
      key: 'commit',
      label: 'Commit',
      icon: GitCommitHorizontal,
      disabled: !selectedSha,
    },
    {
      key: 'activity',
      label: 'Activity',
      icon: Activity,
    },
    { key: 'database', label: 'Database', icon: Database },
    { key: 'setup', label: 'Setup', icon: Settings2 },
  ];

  return (
    <>
      <button
        type="button"
        className="inspector-backdrop"
        onClick={onClose}
        aria-label="Close inspector"
        tabIndex={-1}
      />
      <aside className="inspector glass" aria-label="Inspector panel">
        <header className="inspector-head">
          <div className="inspector-head-main">
            <span className="inspector-head-icon" aria-hidden="true">
              <HeaderIcon size={18} />
            </span>
            <div className="inspector-head-text">
              <h2 className="inspector-title">{current.title}</h2>
              <p className="inspector-subtitle" title={current.subtitle}>
                {current.subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onClose}
            aria-label="Close inspector"
            title="Close (Esc)"
          >
            <X size={17} />
          </button>
        </header>

        <nav className="inspector-tabs" role="tablist" aria-label="Inspector sections">
          {tabs.map((tab) => {
            const TabIcon = tab.icon;
            const active = panel === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`inspector-panel-${tab.key}`}
                className={`inspector-tab${active ? ' is-active' : ''}`}
                onClick={() => onSelectPanel(tab.key)}
                disabled={tab.disabled}
                title={tab.disabled ? 'Select a commit in the timeline first' : undefined}
              >
                <TabIcon size={14} aria-hidden="true" />
                <span>{tab.label}</span>
                {tab.key === 'activity' && activeCount > 0 ? (
                  <span className="tab-badge">{activeCount}</span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div
          className="inspector-body"
          id={`inspector-panel-${panel}`}
          role="tabpanel"
        >
          {panel === 'commit' && selectedSha && overview ? (
            <CommitTab
              sha={selectedSha}
              token={token}
              overview={overview}
              now={now}
              detailNonce={detailNonce}
              pushToast={pushToast}
              onCopyResult={onCopyResult}
              onDeploy={onDeploy}
              onActionChanged={onActionChanged}
              onRollback={onRollback}
            />
          ) : null}
          {panel === 'activity' ? (
            <ActivityTab
              token={token}
              overview={overview}
              now={now}
              refreshKey={refreshKey}
              pushToast={pushToast}
              onSelectCommit={onSelectCommit}
              onChanged={onActionChanged}
              onCopyResult={onCopyResult}
              onRollback={onRollback}
            />
          ) : null}
          {panel === 'database' ? (
            <DatabaseTab
              token={token}
              overview={overview}
              now={now}
              refreshKey={refreshKey}
              onRefreshStaging={onRefreshStaging}
              onSelectCommit={onSelectCommit}
              onCopyResult={onCopyResult}
            />
          ) : null}
          {panel === 'setup' ? <SetupTab overview={overview} config={config} /> : null}
          {panel === 'commit' && !selectedSha ? (
            <div className="empty-panel">
              <GitCommitHorizontal size={24} aria-hidden="true" />
              <h3>No commit selected</h3>
              <p>Click a commit node in the timeline or an action target to inspect it.</p>
            </div>
          ) : null}
        </div>
      </aside>
    </>
  );
}
