import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileCode2,
  FlaskConical,
  GitCommitHorizontal,
  Github,
  RefreshCw,
  Rocket,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { api, errMessage, isUnauthorized } from '../api';
import type { CommitDetail, CommitNode, EnvName, Overview, Preview, PreviewResult } from '../types';
import { isPreview } from '../types';
import { formatDateTime, formatNumber, relativeTime, shortSha } from '../lib/format';
import type { ToastInput } from '../hooks/useToasts';
import { ActionItem } from './ActionItem';
import { PreviewDetails } from './PreviewDetails';
import {
  Avatar,
  CopyButton,
  EnvChip,
  Section,
  Spinner,
} from './ui';

interface CommitTabProps {
  sha: string;
  token: string;
  overview: Overview;
  now: number;
  detailNonce: number;
  pushToast: (toast: ToastInput) => void;
  onCopyResult: (ok: boolean) => void;
  onDeploy: (env: EnvName, preview: Preview) => void;
  onActionChanged: () => void;
  onRollback?: (env: EnvName, sha: string) => void;
}

type PreviewEnv = 'production' | 'staging';

const FILE_PREVIEW_LIMIT = 40;

function fileStatusClass(status: string): string {
  switch (status) {
    case 'added':
      return 'file-status-added';
    case 'removed':
      return 'file-status-removed';
    case 'renamed':
      return 'file-status-renamed';
    case 'modified':
      return 'file-status-modified';
    default:
      return 'file-status-changed';
  }
}

function fileStatusLetter(status: string): string {
  switch (status) {
    case 'added':
      return 'A';
    case 'removed':
      return 'D';
    case 'renamed':
      return 'R';
    case 'modified':
      return 'M';
    default:
      return 'C';
  }
}

export function CommitTab({
  sha,
  token,
  overview,
  now,
  detailNonce,
  pushToast,
  onCopyResult,
  onDeploy,
  onActionChanged,
  onRollback,
}: CommitTabProps) {
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewEnv, setPreviewEnv] = useState<PreviewEnv>('production');
  const [openFiles, setOpenFiles] = useState<Set<string>>(new Set());
  const [showAllFiles, setShowAllFiles] = useState(false);
  const reqRef = useRef(0);

  const load = useCallback(
    async (mode: 'initial' | 'refresh') => {
      const id = ++reqRef.current;
      if (mode === 'refresh') setRefreshing(true);
      else {
        setLoading(true);
        setError(null);
      }
      try {
        const data = await api.get<CommitDetail>(`/api/commit/${encodeURIComponent(sha)}`, token, {
          timeoutMs: 45000,
        });
        if (id !== reqRef.current) return;
        setDetail(data);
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
    [sha, token],
  );

  useEffect(() => {
    setDetail(null);
    setError(null);
    setLoading(true);
    setOpenFiles(new Set());
    setShowAllFiles(false);
    setPreviewEnv('production');
    void load('initial');
    return () => {
      reqRef.current += 1;
    };
  }, [sha, detailNonce, load]);

  const fallbackCommit = overview.commits[sha] || null;
  const commit: (CommitNode & { stats?: { additions?: number; deletions?: number; total?: number } }) | null =
    detail?.commit || fallbackCommit;
  const files = detail?.files || [];
  const stagingPreview: PreviewResult | undefined = detail?.previews?.staging;
  const productionPreview: PreviewResult | undefined = detail?.previews?.production;

  const staging = isPreview(stagingPreview) ? stagingPreview : null;
  const production = isPreview(productionPreview) ? productionPreview : null;

  const eligibility: 'eligible' | 'legacy' | null = staging
    ? staging.eligible
      ? 'eligible'
      : 'legacy'
    : production
      ? production.eligible
        ? 'eligible'
        : 'legacy'
      : null;

  const activePreviewResult = previewEnv === 'production' ? productionPreview : stagingPreview;

  const filesTotals = useMemo(() => {
    let additions = 0;
    let deletions = 0;
    for (const file of files) {
      additions += file.additions || 0;
      deletions += file.deletions || 0;
    }
    return {
      additions: commit?.stats?.additions ?? additions,
      deletions: commit?.stats?.deletions ?? deletions,
      count: files.length,
    };
  }, [files, commit]);

  const visibleFiles = showAllFiles ? files : files.slice(0, FILE_PREVIEW_LIMIT);

  const toggleFile = (filename: string) => {
    setOpenFiles((prev) => {
      const next = new Set(prev);
      if (next.has(filename)) next.delete(filename);
      else next.add(filename);
      return next;
    });
  };

  const stagingDisabled = !staging || !staging.allowed;
  const productionDisabled = !production || !production.allowed;

  const stagingSub = staging
    ? !staging.allowed
      ? 'Blocked by preflight'
      : staging.legacy
        ? 'Legacy override required in confirm dialog'
        : staging.requirements.requiresOverride
          ? 'Warnings require override in confirm dialog'
          : staging.liveCommit === staging.sha
            ? 'This commit is already live on staging'
            : 'Fast-forward staging and run preflight'
    : 'Preflight unavailable';

  const productionSub = production
    ? !production.allowed
      ? 'Blocked by preflight'
      : production.requirements.requiresDestructiveAck
        ? 'Destructive SQL · requires acknowledgement'
        : !production.stagingPassed
          ? 'Not yet staged · override required'
          : production.checks.state === 'failure'
            ? 'CI failing · override required'
            : production.requirements.requiresOverride
              ? 'Warnings require override in confirm dialog'
              : 'Promote to production from main'
    : 'Preflight unavailable';

  return (
    <div className="commit-tab">
      <div className="inspector-scroll">
        {loading && !detail ? (
          <div className="commit-loading">
            <div className="skeleton skeleton-line" style={{ width: '42%', height: 14 }} />
            <div className="skeleton skeleton-line" style={{ width: '92%', height: 22 }} />
            <div className="skeleton skeleton-line" style={{ width: '70%', height: 22 }} />
            <div className="skeleton skeleton-block" style={{ height: 84 }} />
            <div className="skeleton skeleton-block" style={{ height: 220 }} />
            <div className="skeleton skeleton-block" style={{ height: 140 }} />
          </div>
        ) : !commit ? (
          <div className="empty-panel">
            <AlertTriangle size={22} aria-hidden="true" />
            <h3>Commit not found</h3>
            <p className="mono">{sha}</p>
            <p>{error || 'This commit is not part of the loaded repository graph.'}</p>
            <button type="button" className="btn btn-secondary" onClick={() => void load('initial')}>
              <RefreshCw size={14} /> Retry
            </button>
          </div>
        ) : (
          <>
            <header className="commit-head">
              <div className="commit-head-top">
                <div className="commit-branches">
                  {commit.branches.length > 0 ? (
                    commit.branches.map((branch) => (
                      <span key={branch} className="branch-tag mono">
                        {branch}
                      </span>
                    ))
                  ) : (
                    <span className="muted-note">No branch refs at this commit</span>
                  )}
                </div>
                <div className="commit-head-actions">
                  {eligibility ? (
                    <span className={`elig-badge elig-${eligibility}`} title="Versioned-deploy baseline eligibility">
                      {eligibility === 'eligible' ? <ShieldCheck size={12} aria-hidden="true" /> : <ShieldAlert size={12} aria-hidden="true" />}
                      {eligibility === 'eligible' ? 'Eligible' : 'Legacy staging only'}
                    </span>
                  ) : (
                    <span className="elig-badge elig-unknown">Eligibility unknown</span>
                  )}
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost btn-xs"
                    onClick={() => void load('refresh')}
                    disabled={refreshing || loading}
                    title="Refresh commit details and preflight"
                    aria-label="Refresh commit details"
                  >
                    {refreshing ? <Spinner size={14} /> : <RefreshCw size={14} />}
                  </button>
                </div>
              </div>

              <h2 className="commit-subject">{commit.subject}</h2>

              {commit.body && commit.body.trim() !== commit.subject ? (
                <details className="commit-body-details">
                  <summary>Full commit message</summary>
                  <pre className="commit-body-pre">{commit.body}</pre>
                </details>
              ) : null}

              <div className="commit-author-row">
                <Avatar url={commit.avatarUrl} name={commit.authorName} size={28} />
                <div className="commit-author-text">
                  <span className="commit-author-name">{commit.authorName}</span>
                  <span className="commit-author-sub">
                    {commit.authorLogin ? <span className="mono">@{commit.authorLogin}</span> : null}
                    {commit.authorLogin ? <span aria-hidden="true"> · </span> : null}
                    <span title={formatDateTime(commit.date)}>
                      {relativeTime(commit.date, now)} · {formatDateTime(commit.date)}
                    </span>
                  </span>
                </div>
                <a
                  className="btn btn-sm btn-secondary commit-gh-link"
                  href={commit.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  title="Open commit on GitHub"
                >
                  <Github size={14} aria-hidden="true" />
                  GitHub
                  <ExternalLink size={11} aria-hidden="true" />
                </a>
              </div>

              <div className="commit-sha-row">
                <span className="commit-sha-label">SHA</span>
                <span className="commit-sha mono" title={commit.sha}>
                  {commit.sha}
                </span>
                <CopyButton text={commit.sha} label="Copy full commit SHA" onResult={onCopyResult} />
              </div>
            </header>

            {error ? (
              <div className="alert alert-warn alert-compact" role="status">
                <AlertTriangle size={15} aria-hidden="true" />
                <div>
                  <p>Could not refresh details: {error}. Showing the last loaded preflight.</p>
                </div>
              </div>
            ) : null}

            <Section
              title="Deploy this commit"
              icon={<Rocket size={14} aria-hidden="true" />}
              className="deploy-section"
            >
              <div className="deploy-grid">
                <button
                  type="button"
                  className="deploy-btn deploy-btn-staging"
                  onClick={() => staging && onDeploy('staging', staging)}
                  disabled={stagingDisabled}
                  title={staging && !staging.allowed ? staging.blockReason || 'Blocked by preflight' : 'Open staging deploy confirmation'}
                >
                  <span className="deploy-btn-icon" aria-hidden="true">
                    <FlaskConical size={17} />
                  </span>
                  <span className="deploy-btn-body">
                    <span className="deploy-btn-title">Deploy to Staging</span>
                    <span className="deploy-btn-sub">{stagingSub}</span>
                  </span>
                  <Rocket size={15} className="deploy-btn-go" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  className="deploy-btn deploy-btn-production"
                  onClick={() => production && onDeploy('production', production)}
                  disabled={productionDisabled}
                  title={production && !production.allowed ? production.blockReason || 'Blocked by preflight' : 'Open production deploy confirmation'}
                >
                  <span className="deploy-btn-icon" aria-hidden="true">
                    <Rocket size={17} />
                  </span>
                  <span className="deploy-btn-body">
                    <span className="deploy-btn-title">Deploy to Production</span>
                    <span className="deploy-btn-sub">{productionSub}</span>
                  </span>
                  <Rocket size={15} className="deploy-btn-go" aria-hidden="true" />
                </button>
              </div>

              {!staging && stagingPreview && 'error' in stagingPreview ? (
                <p className="deploy-preview-error">
                  <AlertTriangle size={13} aria-hidden="true" /> Staging preflight unavailable: {stagingPreview.error}
                </p>
              ) : null}
              {!production && productionPreview && 'error' in productionPreview ? (
                <p className="deploy-preview-error">
                  <AlertTriangle size={13} aria-hidden="true" /> Production preflight unavailable: {productionPreview.error}
                </p>
              ) : null}
              {!detail && loading ? (
                <p className="deploy-preview-note">
                  <Spinner size={13} /> Building preflight checks for both environments…
                </p>
              ) : (
                <p className="deploy-preview-note">
                  Each deploy opens a confirmation dialog with fresh preflight checks, warnings and database
                  migration impact.
                </p>
              )}
            </Section>

            <Section
              title="Preflight summary"
              icon={<ShieldCheck size={14} aria-hidden="true" />}
              className="preflight-section"
              action={
                <div className="segmented" role="tablist" aria-label="Preflight environment">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewEnv === 'production'}
                    className={`segmented-btn${previewEnv === 'production' ? ' is-active' : ''}`}
                    onClick={() => setPreviewEnv('production')}
                  >
                    Production
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={previewEnv === 'staging'}
                    className={`segmented-btn${previewEnv === 'staging' ? ' is-active' : ''}`}
                    onClick={() => setPreviewEnv('staging')}
                  >
                    Staging
                  </button>
                </div>
              }
            >
              <div className="preflight-env-label">
                <EnvChip env={previewEnv} small />
                <span className="muted-note">
                  {previewEnv === 'production' ? 'Promoting main' : 'Updating staging branch'}
                </span>
              </div>
              {!activePreviewResult ? (
                loading || refreshing ? (
                  <div className="preview-loading" role="status">
                    <Spinner size={17} />
                    <div>
                      <strong>Building preflight…</strong>
                      <p>Comparing branch, checks, migrations and live version.</p>
                    </div>
                  </div>
                ) : (
                  <p className="muted-note">Preflight is not available for this environment.</p>
                )
              ) : !isPreview(activePreviewResult) ? (
                <div className="alert alert-warn" role="alert">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <div>
                    <strong>{previewEnv === 'production' ? 'Production' : 'Staging'} preflight failed</strong>
                    <p>{activePreviewResult.error}</p>
                  </div>
                </div>
              ) : (
                <PreviewDetails preview={activePreviewResult} commits={overview.commits} />
              )}
            </Section>

            <Section
              title={`Files changed${files.length ? ` (${files.length})` : ''}`}
              icon={<FileCode2 size={14} aria-hidden="true" />}
              className="files-section"
              action={
                files.length > 0 ? (
                  <span className="files-totals mono">
                    <span className="diff-add">+{formatNumber(filesTotals.additions)}</span>
                    <span className="diff-del">−{formatNumber(filesTotals.deletions)}</span>
                  </span>
                ) : undefined
              }
            >
              {loading && !detail ? (
                <div className="files-skeleton">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="skeleton skeleton-line" style={{ height: 32, width: '100%' }} />
                  ))}
                </div>
              ) : files.length === 0 ? (
                <p className="muted-note">
                  {detail ? 'No file changes were reported for this commit.' : 'File changes load with the commit detail.'}
                </p>
              ) : (
                <div className="file-list">
                  {visibleFiles.map((file) => {
                    const open = openFiles.has(file.filename);
                    return (
                      <div key={file.filename} className={`file-item${open ? ' is-open' : ''}`}>
                        <button
                          type="button"
                          className="file-row"
                          onClick={() => toggleFile(file.filename)}
                          aria-expanded={open}
                        >
                          {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                          <span className={`file-status ${fileStatusClass(file.status)}`} title={file.status}>
                            {fileStatusLetter(file.status)}
                          </span>
                          <span className="file-name mono" title={file.filename}>
                            {file.filename}
                          </span>
                          <span className="file-diff mono">
                            {file.additions > 0 ? <span className="diff-add">+{file.additions}</span> : null}
                            {file.deletions > 0 ? <span className="diff-del">−{file.deletions}</span> : null}
                          </span>
                        </button>
                        {open ? (
                          <div className="file-patch-wrap">
                            {file.patch ? (
                              <pre className="file-patch">{file.patch}</pre>
                            ) : (
                              <p className="muted-note file-patch-empty">
                                No patch preview available (binary file, rename only, or diff truncated by GitHub).
                              </p>
                            )}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                  {files.length > FILE_PREVIEW_LIMIT ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost file-more"
                      onClick={() => setShowAllFiles((prev) => !prev)}
                    >
                      {showAllFiles
                        ? 'Show fewer files'
                        : `Show all ${files.length} files`}
                    </button>
                  ) : null}
                </div>
              )}
            </Section>

            <Section
              title={`Actions for this commit${detail?.actions?.length ? ` (${detail.actions.length})` : ''}`}
              icon={<GitCommitHorizontal size={14} aria-hidden="true" />}
              className="commit-actions-section"
            >
              {detail ? (
                detail.actions.length > 0 ? (
                  <div className="action-list">
                    {detail.actions.map((action) => (
                      <ActionItem
                        key={action.id}
                        action={action}
                        now={now}
                        commits={overview.commits}
                        token={token}
                        compact
                        onChanged={onActionChanged}
                        pushToast={pushToast}
                        onCopyResult={onCopyResult}
                        onRollback={onRollback}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="muted-note">No deployments have been recorded for this commit yet.</p>
                )
              ) : (
                <p className="muted-note">Loading commit actions…</p>
              )}
            </Section>
          </>
        )}
      </div>
    </div>
  );
}
