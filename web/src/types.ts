export type EnvName = 'staging' | 'production';

export type ActionStatus =
  | 'queued'
  | 'running'
  | 'finalizing'
  | 'success'
  | 'failed'
  | 'cancelled';

export type Severity = 'info' | 'warn' | 'danger';

export interface CommitNode {
  sha: string;
  short: string;
  subject: string;
  body: string;
  authorName: string;
  authorLogin: string | null;
  avatarUrl: string | null;
  date: string;
  url: string;
  parents: string[];
  branches: string[];
}

export interface BranchInfo {
  name: string;
  sha: string;
  protected: boolean;
  url: string;
  isEnv: boolean;
}

export interface WarningItem {
  code: string;
  severity: Severity;
  message: string;
  requiresOverride?: boolean;
}

export interface CheckRun {
  name: string;
  status: string;
  conclusion: string | null;
  url: string | null;
}

export interface ChecksSummary {
  state: 'success' | 'failure' | 'pending' | 'none';
  runs: CheckRun[];
}

export interface LiveInfo {
  env: EnvName;
  url: string;
  reachable: boolean;
  version?: string | null;
  buildId?: string | null;
  commit?: string | null;
  builtAt?: string | null;
  error?: string;
  checkedAt?: string;
}

export interface EnvOverview {
  env: EnvName;
  url: string;
  reachable: boolean;
  error?: string;
  buildId: string | null;
  version: string | null;
  builtAt: string | null;
  commit: string | null;
  source: 'live' | 'record' | 'none';
  checkedAt: string;
  lastSuccessActionId: string | null;
  branch: string;
  branchHead: string | null;
  workerUrl: string | null;
}

export interface MigrationState {
  ledgerAvailable: boolean;
  ledgerError?: string;
  pending: string[];
  pendingCount: number;
  schemaAheadCount: number;
  schemaAheadLatest: string[];
  destructive: string[];
  destructiveSql?: { name: string; sql: string }[];
}

export interface BranchPreview {
  name: string;
  headSha: string | null;
  exists: boolean;
  comparison: { status: string; aheadBy: number; behindBy: number; url: string | null } | null;
  forwardCommits: number;
  lostCommits: number;
  fastForward: boolean;
  isRollback: boolean;
}

export interface PreviewRequirements {
  typedConfirm: boolean;
  confirmPhrase: string;
  requiresOverride: boolean;
  requiresDestructiveAck: boolean;
}

export interface Preview {
  env: EnvName;
  sha: string;
  shortSha: string;
  branch: BranchPreview;
  eligible: boolean;
  legacy: boolean;
  checks: ChecksSummary;
  stagingPassed: boolean;
  migrations: MigrationState;
  live: LiveInfo;
  liveCommit: string | null;
  liveSource: 'live' | 'record' | 'none';
  warnings: WarningItem[];
  requirements: PreviewRequirements;
  allowed: boolean;
  blockReason: string | null;
  suggestResetStagingDb: boolean;
}

export type PreviewResult = Preview | { error: string };

export function isPreview(value: PreviewResult | null | undefined): value is Preview {
  return !!value && typeof value === 'object' && 'sha' in value && !('error' in value);
}

export interface Action {
  id: string;
  env: EnvName;
  kind: 'deploy' | 'refresh_staging_db' | string;
  triggerSource: 'ui' | 'auto' | string;
  mode: string;
  targetSha: string | null;
  targetShort: string | null;
  branch: string | null;
  branchHeadBefore: string | null;
  liveShaBefore: string | null;
  status: ActionStatus;
  reason: string | null;
  requestedBy: string;
  resetStagingDb: boolean;
  allowDestructive: boolean;
  overrideWarnings: boolean;
  workflowRunId: number | null;
  workflowUrl: string | null;
  error: string | null;
  warnings: WarningItem[];
  preview: Preview | null;
  migrations: unknown;
  backupRef: string | null;
  branchUpdateStatus: string | null;
  branchUpdateError: string | null;
  tagName: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  workflowDispatchedAt?: string | null;
}

export interface OverviewQueue {
  active: Record<string, string | null>;
  queues: Record<string, string[]>;
}

export interface SetupStatus {
  githubApp: boolean;
  webhook: boolean;
  oauth: boolean;
  bootstrapLogin: boolean;
}

export interface Overview {
  generatedAt: string;
  repo: { owner: string; name: string; url: string; defaultBranch: string };
  branches: BranchInfo[];
  branchHeads: Record<string, string>;
  histories: Record<string, string[]>;
  commits: Record<string, CommitNode>;
  environments: { staging: EnvOverview; production: EnvOverview };
  activeActions: Action[];
  queue: OverviewQueue;
  actions: Action[];
  setup: SetupStatus;
}

export interface Config {
  repo: { owner: string; name: string; url: string };
  uiUrl: string;
  auth: {
    owner: string;
    oauthEnabled: boolean;
    bootstrapEnabled: boolean;
    loginUrl: string;
  };
  setup: SetupStatus;
  environments: {
    staging: { url: string; workerUrl: string; branch: string; label: string };
    production: { url: string; workerUrl: string; branch: string; label: string };
  };
}

export interface SessionUser {
  login: string;
  id: number | null;
}

export interface SessionResponse {
  token: string;
  expiresAt: string;
  user: SessionUser & { tokenHash?: string };
}

export interface CommitFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch?: string;
}

export interface CommitDetail {
  commit: CommitNode & { stats?: { additions?: number; deletions?: number; total?: number } };
  files: CommitFile[];
  checks: ChecksSummary;
  previews: { staging: PreviewResult; production: PreviewResult };
  actions: Action[];
}

export interface DatabaseEnvInfo {
  dbName: string;
  branchHead: string | null;
  ledgerAvailable: boolean;
  ledgerError?: string;
  ledgerCount: number;
  latestAppliedAt: string | null;
  atBranchPending: string[];
  atBranchSchemaAhead: string[];
}

export interface DatabaseOverview {
  generatedAt: string;
  production: DatabaseEnvInfo;
  staging: DatabaseEnvInfo;
  lastStagingReset: Action | null;
}

export interface CreateActionBody {
  env: EnvName;
  sha: string;
  reason?: string;
  resetStagingDb?: boolean;
  overrideWarnings?: boolean;
  acknowledgeDestructive?: boolean;
  confirmText?: string;
}

export interface CreateActionResponse {
  action: Action | null;
  queuedPosition: number;
}
