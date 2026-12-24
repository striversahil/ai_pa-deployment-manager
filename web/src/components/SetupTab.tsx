import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  ExternalLink,
  GitBranch,
  Globe,
  KeyRound,
  MinusCircle,
  Server,
  Webhook,
  Workflow,
} from 'lucide-react';
import { API_BASE } from '../api';
import type { Config, Overview } from '../types';
import type { ToastInput } from '../hooks/useToasts';
import { CopyButton } from './ui';

interface SetupTabProps {
  overview: Overview | null;
  config: Config | null;
  pushToast?: (toast: ToastInput) => void;
}

interface ChecklistItem {
  key: string;
  label: string;
  ok: boolean;
  optional?: boolean;
  envVars: string;
  description: string;
  icon: typeof Workflow;
}

export interface SetupIssue {
  key: string;
  label: string;
  detail: string;
}

export function collectSetupIssues(overview: Overview | null): SetupIssue[] {
  if (!overview) return [];
  const issues: SetupIssue[] = [];
  const { setup, branches } = overview;
  if (!setup.githubApp) {
    issues.push({
      key: 'githubApp',
      label: 'GitHub App not configured',
      detail: 'Set GITHUB_APP_ID, GITHUB_APP_PRIVATE_KEY and GITHUB_APP_INSTALLATION_ID for branch updates, tags and workflow dispatch.',
    });
  }
  if (!setup.webhook) {
    issues.push({
      key: 'webhook',
      label: 'GitHub webhook not configured',
      detail: 'Set GITHUB_WEBHOOK_SECRET to receive push/PR/workflow events for live updates and auto staging deploys.',
    });
  }
  if (!setup.oauth && !setup.bootstrapLogin) {
    issues.push({
      key: 'oauth',
      label: 'No sign-in method configured',
      detail: 'Set GitHub OAuth credentials or BOOTSTRAP_ACCESS_KEY so the owner can sign in.',
    });
  }
  const names = new Set(branches.map((b) => b.name));
  const missingBranches = ['main', 'staging'].filter((name) => !names.has(name));
  if (missingBranches.length > 0) {
    issues.push({
      key: 'branches',
      label: `Missing branch${missingBranches.length === 1 ? '' : 'es'}: ${missingBranches.join(', ')}`,
      detail: 'Production deploys track main and staging deploys track staging. Create the branches in the repository.',
    });
  }
  return issues;
}

export function SetupTab({ overview, config }: SetupTabProps) {
  const setup = overview?.setup;
  const branches = overview?.branches || [];
  const branchNames = new Set(branches.map((b) => b.name));
  const mainExists = branchNames.has('main');
  const stagingExists = branchNames.has('staging');

  const items: ChecklistItem[] = [
    {
      key: 'githubApp',
      label: 'GitHub App',
      ok: !!setup?.githubApp,
      envVars: 'GITHUB_APP_ID · GITHUB_APP_PRIVATE_KEY · GITHUB_APP_INSTALLATION_ID',
      description: 'Mints installation tokens used to update branches, create deployment tags, list workflow runs and dispatch workflows.',
      icon: Workflow,
    },
    {
      key: 'webhook',
      label: 'GitHub webhook',
      ok: !!setup?.webhook,
      envVars: 'GITHUB_WEBHOOK_SECRET',
      description: 'Receives push, pull_request and workflow_run events — powers live updates and automatic staging deploys.',
      icon: Webhook,
    },
    {
      key: 'oauth',
      label: 'GitHub OAuth login',
      ok: !!setup?.oauth,
      envVars: 'GITHUB_OAUTH_CLIENT_ID · GITHUB_OAUTH_CLIENT_SECRET',
      description: 'Owner-only GitHub sign-in for the dashboard. Replaces the temporary bootstrap key.',
      icon: KeyRound,
    },
    {
      key: 'bootstrapLogin',
      label: 'Bootstrap access key',
      ok: !!setup?.bootstrapLogin,
      optional: true,
      envVars: 'BOOTSTRAP_ACCESS_KEY',
      description: 'Temporary owner access key fallback. Disable with ALLOW_BOOTSTRAP_LOGIN=false once OAuth works.',
      icon: KeyRound,
    },
  ];

  const repoUrl = overview?.repo.url || config?.repo.url || '#';
  const uiUrl = config?.uiUrl || '';
  const envUrls = config?.environments;

  return (
    <div className="tab-panel setup-tab">
      <div className="tab-scroll">
        <div className="setup-intro">
          <h3 className="setup-section-title">Worker setup checklist</h3>
          <p className="muted-note">
            Configuration status reported by the Deployment Manager Worker. Missing items degrade live updates
            or branch automation — deploy/refresh still re-checks server-side.
          </p>
        </div>

        <ul className="setup-list">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.key} className={`setup-item${item.ok ? ' is-ok' : item.optional ? ' is-optional' : ' is-missing'}`}>
                <span className="setup-item-icon" aria-hidden="true">
                  <Icon size={15} />
                </span>
                <div className="setup-item-body">
                  <div className="setup-item-top">
                    <span className="setup-item-label">{item.label}</span>
                    {item.ok ? (
                      <span className="setup-status setup-status-ok">
                        <CheckCircle2 size={12} aria-hidden="true" /> Configured
                      </span>
                    ) : item.optional ? (
                      <span className="setup-status setup-status-optional">
                        <MinusCircle size={12} aria-hidden="true" /> Not enabled
                      </span>
                    ) : (
                      <span className="setup-status setup-status-missing">
                        <AlertTriangle size={12} aria-hidden="true" /> Missing
                      </span>
                    )}
                  </div>
                  <p className="setup-item-desc">{item.description}</p>
                  <div className="setup-item-env mono">{item.envVars}</div>
                </div>
              </li>
            );
          })}

          <li className={`setup-item${mainExists && stagingExists ? ' is-ok' : ' is-missing'}`}>
            <span className="setup-item-icon" aria-hidden="true">
              <GitBranch size={15} />
            </span>
            <div className="setup-item-body">
              <div className="setup-item-top">
                <span className="setup-item-label">Environment branches</span>
                {mainExists && stagingExists ? (
                  <span className="setup-status setup-status-ok">
                    <CheckCircle2 size={12} aria-hidden="true" /> Present
                  </span>
                ) : (
                  <span className="setup-status setup-status-missing">
                    <AlertTriangle size={12} aria-hidden="true" /> Missing
                  </span>
                )}
              </div>
              <p className="setup-item-desc">
                Production deploys move <span className="mono">main</span> and tag the release; staging deploys
                move <span className="mono">staging</span>.
              </p>
              <div className="setup-branches">
                <span className={`branch-check${mainExists ? ' is-ok' : ' is-missing'}`}>
                  {mainExists ? <CheckCircle2 size={12} aria-hidden="true" /> : <Circle size={12} aria-hidden="true" />}
                  <span className="mono">main</span>
                  <span className="branch-check-tag">production</span>
                </span>
                <span className={`branch-check${stagingExists ? ' is-ok' : ' is-missing'}`}>
                  {stagingExists ? <CheckCircle2 size={12} aria-hidden="true" /> : <Circle size={12} aria-hidden="true" />}
                  <span className="mono">staging</span>
                  <span className="branch-check-tag">staging</span>
                </span>
              </div>
            </div>
          </li>
        </ul>

        <div className="setup-connections">
          <h3 className="setup-section-title">Connections</h3>
          <div className="setup-link-list">
            <div className="setup-link-row">
              <span className="setup-link-label">
                <Globe size={13} aria-hidden="true" /> Repository
              </span>
              <a className="inline-link truncate" href={repoUrl} target="_blank" rel="noreferrer noopener">
                {overview ? `${overview.repo.owner}/${overview.repo.name}` : 'GitHub repository'}
                <ExternalLink size={11} />
              </a>
            </div>
            <div className="setup-link-row">
              <span className="setup-link-label">
                <Server size={13} aria-hidden="true" /> API base
              </span>
              <span className="mono truncate" title={API_BASE}>
                {API_BASE}
              </span>
            </div>
            {uiUrl ? (
              <div className="setup-link-row">
                <span className="setup-link-label">
                  <Globe size={13} aria-hidden="true" /> UI origin
                </span>
                <span className="mono truncate" title={uiUrl}>
                  {uiUrl}
                </span>
              </div>
            ) : null}
            {envUrls ? (
              <>
                <div className="setup-link-row">
                  <span className="setup-link-label">Production site</span>
                  <a className="inline-link truncate" href={envUrls.production.url} target="_blank" rel="noreferrer noopener">
                    {envUrls.production.url.replace(/^https?:\/\//, '')}
                    <ExternalLink size={11} />
                  </a>
                </div>
                <div className="setup-link-row">
                  <span className="setup-link-label">Staging site</span>
                  <a className="inline-link truncate" href={envUrls.staging.url} target="_blank" rel="noreferrer noopener">
                    {envUrls.staging.url.replace(/^https?:\/\//, '')}
                    <ExternalLink size={11} />
                  </a>
                </div>
              </>
            ) : null}
          </div>
          {overview ? (
            <div className="setup-repo-sha">
              <span className="muted-note">Graph snapshot</span>
              <span className="mono">{overview.generatedAt}</span>
              <CopyButton text={overview.generatedAt} label="Copy snapshot timestamp" className="btn-xs" />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
