import {
  Activity,
  Database,
  ExternalLink,
  LogOut,
  Moon,
  RefreshCw,
  Settings2,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { Config, EnvName, Overview, SessionUser } from '../types';
import type { LiveStatus } from '../hooks/useLive';
import type { Theme } from '../hooks/useTheme';
import { relativeTime, shortSha } from '../lib/format';
import { BrandMark, Spinner } from './ui';

export type PanelKey = 'commit' | 'activity' | 'database' | 'setup';

interface TopBarProps {
  config: Config | null;
  overview: Overview | null;
  user: SessionUser;
  liveStatus: LiveStatus;
  refreshing: boolean;
  theme: Theme;
  panel: PanelKey | null;
  selectedSha: string | null;
  activeCount: number;
  setupIssueCount: number;
  now: number;
  onRefresh: () => void;
  onToggleTheme: () => void;
  onOpenPanel: (panel: PanelKey) => void;
  onSignOut: () => void;
  onSelectCommit: (sha: string) => void;
}

const LIVE_LABELS: Record<LiveStatus, string> = {
  live: 'Live',
  connecting: 'Connecting',
  reconnecting: 'Reconnecting',
  offline: 'Polling',
};

export function TopBar({
  config,
  overview,
  user,
  liveStatus,
  refreshing,
  theme,
  panel,
  selectedSha,
  activeCount,
  setupIssueCount,
  now,
  onRefresh,
  onToggleTheme,
  onOpenPanel,
  onSignOut,
  onSelectCommit,
}: TopBarProps) {
  const owner = overview?.repo.owner || config?.repo.owner || '';
  const repoName = overview?.repo.name || config?.repo.name || 'ai_pa';
  const repoUrl = overview?.repo.url || config?.repo.url || '#';

  const envPill = (env: EnvName) => {
    const info = overview?.environments[env];
    if (!info) return null;
    const live = info.reachable;
    const sha = info.commit ? shortSha(info.commit) : '—';
    const subject = info.commit ? overview?.commits[info.commit]?.subject : undefined;
    return (
      <button
        type="button"
        className={`top-env-pill top-env-${env}${live ? '' : ' is-offline'}`}
        onClick={() => {
          if (info.commit && overview?.commits[info.commit]) onSelectCommit(info.commit);
        }}
        disabled={!info.commit || !overview?.commits[info.commit]}
        title={`${env === 'production' ? 'Production' : 'Staging'} live ${sha}${subject ? ` — ${subject}` : ''} · checked ${relativeTime(info.checkedAt, now)}`}
      >
        <span className={`env-dot${live ? ' pulse-dot' : ''}`} aria-hidden="true" />
        <span className="top-env-label">{env === 'production' ? 'Prod' : 'Staging'}</span>
        <span className="top-env-sha mono">{sha}</span>
      </button>
    );
  };

  const LiveIcon = liveStatus === 'live' ? Wifi : WifiOff;

  return (
    <header className="topbar">
      <div className="topbar-brand">
        <BrandMark size={36} />
        <div className="topbar-titles">
          <div className="topbar-title-row">
            <h1 className="topbar-title">Deployment Manager</h1>
            <a
              className="repo-chip hide-sm"
              href={repoUrl}
              target="_blank"
              rel="noreferrer noopener"
              title="Open repository on GitHub"
            >
              <span className="repo-chip-owner">{owner}/</span>
              <span>{repoName}</span>
              <ExternalLink size={11} aria-hidden="true" />
            </a>
          </div>
          <div className="topbar-sub hide-sm">
            {overview
              ? `Updated ${relativeTime(overview.generatedAt, now)}`
              : 'Connecting to control plane…'}
          </div>
        </div>
      </div>

      <div className="topbar-env-pills hide-md">
        {envPill('production')}
        {envPill('staging')}
      </div>

      <div className="topbar-spacer" />

      <nav className="topbar-nav" aria-label="Panels">
        <button
          type="button"
          className={`topbar-btn${panel === 'activity' ? ' is-active' : ''}`}
          onClick={() => onOpenPanel('activity')}
          aria-label="Activity and history"
          title="Activity & history"
        >
          <Activity size={16} aria-hidden="true" />
          <span className="hide-lg">Activity</span>
          {activeCount > 0 ? <span className="nav-badge nav-badge-live">{activeCount}</span> : null}
        </button>
        <button
          type="button"
          className={`topbar-btn${panel === 'database' ? ' is-active' : ''}`}
          onClick={() => onOpenPanel('database')}
          aria-label="Database status"
          title="Database & migrations"
        >
          <Database size={16} aria-hidden="true" />
          <span className="hide-lg">Database</span>
        </button>
        <button
          type="button"
          className={`topbar-btn${panel === 'setup' ? ' is-active' : ''}`}
          onClick={() => onOpenPanel('setup')}
          aria-label="Setup checklist"
          title="Setup checklist"
        >
          <Settings2 size={16} aria-hidden="true" />
          <span className="hide-lg">Setup</span>
          {setupIssueCount > 0 ? <span className="nav-dot nav-dot-warn" aria-label="Setup needs attention" /> : null}
        </button>
      </nav>

      <div className="topbar-divider hide-sm" aria-hidden="true" />

      <div className={`conn-pill conn-${liveStatus}`} title="Real-time event stream status">
        <LiveIcon size={13} aria-hidden="true" />
        <span className="conn-label">{LIVE_LABELS[liveStatus]}</span>
      </div>

      <button
        type="button"
        className="btn btn-icon btn-ghost topbar-icon-btn"
        onClick={onRefresh}
        aria-label="Refresh overview"
        title="Refresh overview"
        disabled={refreshing}
      >
        {refreshing ? <Spinner size={16} /> : <RefreshCw size={16} />}
      </button>
      <button
        type="button"
        className="btn btn-icon btn-ghost topbar-icon-btn"
        onClick={onToggleTheme}
        aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
      >
        {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
      </button>

      <div className="user-chip" title={`Signed in as @${user.login}`}>
        <span className="user-avatar" aria-hidden="true">
          {user.login.slice(0, 2).toUpperCase()}
        </span>
        <span className="user-login hide-md mono">@{user.login}</span>
      </div>
      <button
        type="button"
        className="btn btn-icon btn-ghost topbar-icon-btn"
        onClick={onSignOut}
        aria-label="Sign out"
        title="Sign out"
      >
        <LogOut size={16} />
      </button>
      {selectedSha && panel === 'commit' ? <span className="sr-only">Commit selected</span> : null}
    </header>
  );
}
