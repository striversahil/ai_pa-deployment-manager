import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Github,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { API_BASE } from '../api';
import type { Config } from '../types';
import { BrandMark, Spinner } from './ui';

interface LoginScreenProps {
  config: Config | null;
  configLoading: boolean;
  configError: string | null;
  loginError: string | null;
  busy: 'exchange' | 'bootstrap' | null;
  onRetryConfig: () => void;
  onBootstrap: (key: string) => Promise<boolean>;
}

function resolveLoginUrl(config: Config): string {
  const loginUrl = config.auth.loginUrl || '/auth/github';
  if (/^https?:\/\//i.test(loginUrl)) return loginUrl;
  return `${API_BASE}${loginUrl.startsWith('/') ? '' : '/'}${loginUrl}`;
}

export function LoginScreen({
  config,
  configLoading,
  configError,
  loginError,
  busy,
  onRetryConfig,
  onBootstrap,
}: LoginScreenProps) {
  const [accessKey, setAccessKey] = useState('');

  const oauthEnabled = !!config?.auth.oauthEnabled;
  const bootstrapEnabled = !!config?.auth.bootstrapEnabled;
  const repoLabel = config ? `${config.repo.owner}/${config.repo.name}` : 'ai_pa';

  const handleBootstrap = async (event: FormEvent) => {
    event.preventDefault();
    if (!accessKey.trim() || busy) return;
    const ok = await onBootstrap(accessKey.trim());
    if (ok) setAccessKey('');
  };

  return (
    <div className="login-screen">
      <div className="login-backdrop" aria-hidden="true" />
      <div className="login-card glass">
        <div className="login-brand">
          <BrandMark size={46} />
          <div>
            <div className="login-eyebrow">Founder OS · Release Control</div>
            <h1 className="login-title">Deployment Manager</h1>
          </div>
        </div>
        <p className="login-lede">
          Mission control for <span className="mono">{repoLabel}</span> — promote commits from Staging to
          Production with migration guardrails, CI checks and live deployment telemetry.
        </p>

        {busy === 'exchange' ? (
          <div className="login-status" role="status">
            <Spinner size={18} />
            <span>Completing GitHub sign-in…</span>
          </div>
        ) : null}

        {loginError ? (
          <div className="alert alert-danger" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <div>
              <strong>Sign-in failed</strong>
              <p>{loginError}</p>
            </div>
          </div>
        ) : null}

        {configError ? (
          <div className="alert alert-warn" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <div>
              <strong>Could not load API configuration</strong>
              <p>{configError}</p>
              <button type="button" className="btn btn-sm btn-secondary" onClick={onRetryConfig}>
                <RefreshCw size={13} /> Retry
              </button>
            </div>
          </div>
        ) : null}

        {configLoading && !config ? (
          <div className="login-skeleton" aria-label="Loading sign-in options">
            <div className="skeleton skeleton-line" style={{ width: '55%', height: 40 }} />
            <div className="skeleton skeleton-line" style={{ width: '100%', height: 42 }} />
          </div>
        ) : null}

        {!configLoading && config ? (
          <div className="login-options">
            {oauthEnabled ? (
              <>
                <a
                  className="btn btn-github btn-lg btn-block"
                  href={resolveLoginUrl(config)}
                  aria-label="Continue with GitHub"
                >
                  <Github size={18} aria-hidden="true" />
                  <span>Continue with GitHub</span>
                  <ArrowRight size={16} className="btn-trailing" aria-hidden="true" />
                </a>
                <p className="login-hint">
                  Owner-only access for <span className="mono">@{config.auth.owner}</span>. You will be
                  redirected to GitHub and back.
                </p>
              </>
            ) : null}

            {oauthEnabled && bootstrapEnabled ? (
              <div className="login-divider">
                <span>or</span>
              </div>
            ) : null}

            {bootstrapEnabled ? (
              <form className="login-bootstrap" onSubmit={handleBootstrap}>
                <div className="login-bootstrap-head">
                  <KeyRound size={15} aria-hidden="true" />
                  <div>
                    <div className="login-bootstrap-title">Owner access key</div>
                    <div className="login-bootstrap-sub">
                      {oauthEnabled
                        ? 'Bootstrap key fallback for the repository owner.'
                        : 'Temporary bootstrap access — GitHub OAuth is not configured yet.'}
                    </div>
                  </div>
                </div>
                <label className="label" htmlFor="bootstrap-key">
                  {oauthEnabled ? 'Owner access key' : 'Temporary bootstrap access key'}
                </label>
                <div className="input-group">
                  <input
                    id="bootstrap-key"
                    className="input"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Enter BOOTSTRAP_ACCESS_KEY"
                    value={accessKey}
                    onChange={(event) => setAccessKey(event.target.value)}
                    disabled={busy === 'bootstrap'}
                  />
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!accessKey.trim() || busy === 'bootstrap'}
                  >
                    {busy === 'bootstrap' ? <Spinner size={15} /> : <ShieldCheck size={15} />}
                    <span>{busy === 'bootstrap' ? 'Unlocking…' : 'Unlock'}</span>
                  </button>
                </div>
                {!oauthEnabled ? (
                  <p className="login-hint login-hint-warn">
                    Configure GitHub OAuth to replace this temporary access key with owner-only GitHub login.
                  </p>
                ) : null}
              </form>
            ) : null}

            {!oauthEnabled && !bootstrapEnabled ? (
              <div className="login-setup">
                <div className="login-setup-head">
                  <Terminal size={16} aria-hidden="true" />
                  <strong>Finish Worker setup to enable sign-in</strong>
                </div>
                <p>
                  Neither GitHub OAuth nor bootstrap access is enabled on the Deployment Manager Worker. Set
                  one of the following on the Worker and redeploy:
                </p>
                <ul className="login-setup-list">
                  <li>
                    <span className="mono">GITHUB_OAUTH_CLIENT_ID</span> +{' '}
                    <span className="mono">GITHUB_OAUTH_CLIENT_SECRET</span> — recommended owner GitHub login
                  </li>
                  <li>
                    <span className="mono">BOOTSTRAP_ACCESS_KEY</span> — temporary owner access key fallback
                  </li>
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="login-footer">
          <span className="login-footer-dot" aria-hidden="true" />
          <span>
            API <span className="mono">{API_BASE.replace(/^https?:\/\//, '')}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
