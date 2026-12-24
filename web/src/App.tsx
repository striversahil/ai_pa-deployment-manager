import { useCallback, useEffect, useRef, useState } from 'react';
import { setUnauthorizedHandler } from './api';
import type { CreateActionResponse, EnvName, Preview } from './types';
import { useAuth } from './hooks/useAuth';
import { useTheme } from './hooks/useTheme';
import { useToasts } from './hooks/useToasts';
import { useNow } from './hooks/useNow';
import { useOverview } from './hooks/useOverview';
import { useLive } from './hooks/useLive';
import { LoginScreen } from './components/LoginScreen';
import { TopBar, type PanelKey } from './components/TopBar';
import { EnvStrip } from './components/EnvStrip';
import { CommitGraph, GraphErrorState, GraphSkeleton } from './components/CommitGraph';
import { Inspector } from './components/Inspector';
import { DeployModal } from './components/DeployModal';
import { RefreshDbModal } from './components/RefreshDbModal';
import { SetupBanner } from './components/SetupBanner';
import { collectSetupIssues } from './components/SetupTab';
import { Toasts } from './components/Toasts';
import { BrandMark, Spinner } from './components/ui';

interface DeployTarget {
  env: EnvName;
  sha: string;
  preview: Preview | null;
}

export default function App() {
  const auth = useAuth();
  const theme = useTheme();
  const toasts = useToasts();
  const overviewState = useOverview(auth.token);
  const { overview, loading, refreshing, error, staleError, refresh } = overviewState;

  const [panel, setPanel] = useState<PanelKey | null>(null);
  const [selectedSha, setSelectedSha] = useState<string | null>(null);
  const [deployTarget, setDeployTarget] = useState<DeployTarget | null>(null);
  const [refreshModalOpen, setRefreshModalOpen] = useState(false);
  const [detailNonce, setDetailNonce] = useState(0);

  const hasActive = (overview?.activeActions?.length ?? 0) > 0;
  const now = useNow(hasActive ? 1000 : 20000);

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const debounceRef = useRef<number | null>(null);

  const handleLiveSignal = useCallback(() => {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void refreshRef.current(false, 'live');
    }, 400);
  }, []);

  const liveStatus = useLive(auth.token, handleLiveSignal);

  useEffect(
    () => () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    },
    [],
  );

  useEffect(() => {
    setUnauthorizedHandler(() => {
      auth.sessionLost('Your session expired. Sign in again to continue.');
    });
    return () => setUnauthorizedHandler(null);
  }, [auth.sessionLost]);

  // Escape closes the inspector when no modal is handling it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (deployTarget || refreshModalOpen) return;
      if (panel) {
        setPanel(null);
        setSelectedSha(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [panel, deployTarget, refreshModalOpen]);

  // Reset transient UI when the session ends or changes.
  useEffect(() => {
    if (!auth.token) {
      setPanel(null);
      setSelectedSha(null);
      setDeployTarget(null);
      setRefreshModalOpen(false);
    }
  }, [auth.token]);

  const pushToast = toasts.push;

  const onCopyResult = useCallback(
    (ok: boolean) => {
      if (ok) pushToast({ kind: 'success', title: 'Copied to clipboard' });
      else
        pushToast({
          kind: 'error',
          title: 'Copy failed',
          message: 'Clipboard access is unavailable in this browser.',
        });
    },
    [pushToast],
  );

  const selectCommit = useCallback((sha: string) => {
    setSelectedSha(sha);
    setPanel('commit');
  }, []);

  const closeInspector = useCallback(() => {
    setPanel(null);
    setSelectedSha(null);
  }, []);

  const handleOpenPanel = useCallback(
    (next: PanelKey) => {
      if (panel === next) {
        setPanel(null);
        setSelectedSha(null);
        return;
      }
      setPanel(next);
    },
    [panel],
  );

  const handleSelectPanel = useCallback((next: PanelKey) => {
    setPanel(next);
  }, []);

  const handleDeployClick = useCallback((env: EnvName, preview: Preview) => {
    setDeployTarget({ env, sha: preview.sha, preview });
  }, []);

  const openDeployForCommit = useCallback((env: EnvName, sha: string) => {
    setDeployTarget({ env, sha, preview: null });
  }, []);

  const handleActionChanged = useCallback(() => {
    setDetailNonce((n) => n + 1);
    void refresh(false, 'manual');
  }, [refresh]);

  const handleDeployQueued = useCallback(
    (result: CreateActionResponse, env: EnvName) => {
      const target = result.action?.targetShort || deployTarget?.sha.slice(0, 7) || '';
      const queueNote =
        result.queuedPosition > 1 ? ` · queue position #${result.queuedPosition}` : ' · starting now';
      pushToast({
        kind: 'success',
        title: `Deploy queued for ${env === 'production' ? 'Production' : 'Staging'}`,
        message: `${target}${queueNote}`,
      });
      setDeployTarget(null);
      setDetailNonce((n) => n + 1);
      void refresh(false, 'manual');
    },
    [deployTarget, pushToast, refresh],
  );

  const handleRefreshDbQueued = useCallback(
    (_action: unknown, queuedPosition: number) => {
      pushToast({
        kind: 'success',
        title: 'Staging DB refresh queued',
        message:
          queuedPosition > 1
            ? `Runs on the staging pipeline · queue position #${queuedPosition}`
            : 'Runs on the staging pipeline · starting now',
      });
      setRefreshModalOpen(false);
      void refresh(false, 'manual');
    },
    [pushToast, refresh],
  );

  if (auth.status === 'loading') {
    return (
      <div className="boot-screen">
        <div className="boot-card">
          <BrandMark size={48} />
          <div className="boot-title">Deployment Manager</div>
          <div className="boot-status">
            <Spinner size={16} /> Restoring your session…
          </div>
        </div>
      </div>
    );
  }

  if (auth.status !== 'authed' || !auth.token || !auth.user) {
    return (
      <div className="app-root">
        <LoginScreen
          config={auth.config}
          configLoading={auth.configLoading}
          configError={auth.configError}
          loginError={auth.loginError}
          busy={auth.busy}
          onRetryConfig={auth.retryConfig}
          onBootstrap={auth.bootstrap}
        />
        <Toasts controller={toasts} />
      </div>
    );
  }

  const setupIssues = collectSetupIssues(overview);
  const refreshKey = overview?.generatedAt || '';

  return (
    <div className="app-shell">
      <TopBar
        config={auth.config}
        overview={overview}
        user={auth.user}
        liveStatus={liveStatus}
        refreshing={refreshing}
        theme={theme.theme}
        panel={panel}
        selectedSha={selectedSha}
        activeCount={overview?.activeActions.length ?? 0}
        setupIssueCount={setupIssues.length}
        now={now}
        onRefresh={() => void refresh(true, 'manual')}
        onToggleTheme={theme.toggleTheme}
        onOpenPanel={handleOpenPanel}
        onSignOut={() => void auth.logout()}
        onSelectCommit={selectCommit}
      />

      <SetupBanner issues={setupIssues} onOpenSetup={() => setPanel('setup')} />

      <main className="app-main">
        {overview ? (
          <EnvStrip
            overview={overview}
            config={auth.config}
            now={now}
            onSelectCommit={selectCommit}
            onCopyResult={onCopyResult}
          />
        ) : (
          <EnvStripSkeleton />
        )}

        <div className="workspace">
          {overview ? (
            <CommitGraph
              overview={overview}
              selectedSha={selectedSha}
              onSelectCommit={selectCommit}
              now={now}
              staleError={staleError}
              onRefresh={() => void refresh(true, 'manual')}
            />
          ) : error && !loading ? (
            <GraphErrorState message={error} onRetry={() => void refresh(true, 'manual')} />
          ) : (
            <GraphSkeleton />
          )}

          {panel ? (
            <Inspector
              panel={panel}
              selectedSha={selectedSha}
              token={auth.token}
              overview={overview}
              config={auth.config}
              now={now}
              detailNonce={detailNonce}
              refreshKey={refreshKey}
              pushToast={pushToast}
              onCopyResult={onCopyResult}
              onClose={closeInspector}
              onSelectPanel={handleSelectPanel}
              onSelectCommit={selectCommit}
              onDeploy={handleDeployClick}
              onActionChanged={handleActionChanged}
              onRefreshStaging={() => setRefreshModalOpen(true)}
              onRollback={openDeployForCommit}
            />
          ) : null}
        </div>
      </main>

      {deployTarget ? (
        <DeployModal
          env={deployTarget.env}
          sha={deployTarget.sha}
          initialPreview={deployTarget.preview}
          overview={overview as NonNullable<typeof overview>}
          token={auth.token}
          onClose={() => setDeployTarget(null)}
          onQueued={handleDeployQueued}
        />
      ) : null}

      {refreshModalOpen ? (
        <RefreshDbModal
          token={auth.token}
          onClose={() => setRefreshModalOpen(false)}
          onQueued={handleRefreshDbQueued}
        />
      ) : null}

      <Toasts controller={toasts} />
    </div>
  );
}

function EnvStripSkeleton() {
  return (
    <section className="env-strip" aria-label="Loading environment status" aria-busy="true">
      {[0, 1].map((i) => (
        <div key={i} className="env-card env-card-skeleton glass">
          <div className="env-skeleton-head">
            <span className="skeleton skeleton-circle" style={{ width: 34, height: 34 }} />
            <div className="env-skeleton-lines">
              <span className="skeleton skeleton-line" style={{ width: 120, height: 13 }} />
              <span className="skeleton skeleton-line" style={{ width: 180, height: 10 }} />
            </div>
            <span className="skeleton skeleton-pill" style={{ width: 68, height: 22 }} />
          </div>
          <span className="skeleton skeleton-line" style={{ width: '82%', height: 20 }} />
          <span className="skeleton skeleton-line" style={{ width: '60%', height: 12 }} />
        </div>
      ))}
    </section>
  );
}
