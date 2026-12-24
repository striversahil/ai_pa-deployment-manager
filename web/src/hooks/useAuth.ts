import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errMessage, isUnauthorized } from '../api';
import type { Config, SessionResponse, SessionUser } from '../types';

const TOKEN_KEY = 'dm.token';
const USER_KEY = 'dm.user';

export type AuthStatus = 'loading' | 'anon' | 'authed';

function readStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function readStoredUser(): SessionUser | null {
  try {
    const raw = window.localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { login?: unknown; id?: unknown };
    if (typeof parsed.login !== 'string') return null;
    return { login: parsed.login, id: typeof parsed.id === 'number' ? parsed.id : null };
  } catch {
    return null;
  }
}

function persistSession(sess: SessionResponse): void {
  try {
    window.localStorage.setItem(TOKEN_KEY, sess.token);
    window.localStorage.setItem(
      USER_KEY,
      JSON.stringify({ login: sess.user.login, id: sess.user.id ?? null }),
    );
  } catch {
    /* storage unavailable — session lives in memory for this tab */
  }
}

function clearStoredSession(): void {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(USER_KEY);
  } catch {
    /* ignore */
  }
}

function cleanAuthQuery(): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('code');
    url.searchParams.delete('auth_error');
    const next = `${url.pathname}${url.search ? url.search : ''}${url.hash}`;
    window.history.replaceState({}, '', next);
  } catch {
    /* ignore */
  }
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  not_owner: 'This GitHub account is not the repository owner allowed to use the Deployment Manager.',
  invalid_state: 'The GitHub login session expired or was invalid. Please try signing in again.',
  missing_code: 'GitHub did not return an authorization code. Please try again.',
  token_exchange_failed: 'GitHub rejected the authorization code exchange. Please try again.',
  user_fetch_failed: 'Could not load your GitHub profile during sign-in. Please try again.',
  no_token: 'GitHub did not issue an access token. Please try again.',
};

export function describeAuthError(code: string): string {
  return AUTH_ERROR_MESSAGES[code] || `Sign-in failed (${code}). Please try again.`;
}

export interface AuthController {
  status: AuthStatus;
  token: string | null;
  user: SessionUser | null;
  config: Config | null;
  configLoading: boolean;
  configError: string | null;
  loginError: string | null;
  busy: 'exchange' | 'bootstrap' | null;
  retryConfig: () => void;
  bootstrap: (key: string) => Promise<boolean>;
  logout: () => Promise<void>;
  sessionLost: (message?: string) => void;
}

export function useAuth(): AuthController {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState<string | null>(null);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'exchange' | 'bootstrap' | null>(null);
  const tokenRef = useRef<string | null>(null);
  tokenRef.current = token;
  const initialised = useRef(false);

  const loadConfig = useCallback(async () => {
    setConfigLoading(true);
    setConfigError(null);
    try {
      const cfg = await api.get<Config>('/api/config', undefined, { auth: false, timeoutMs: 20000 });
      setConfig(cfg);
    } catch (err) {
      setConfigError(errMessage(err));
    } finally {
      setConfigLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    if (initialised.current) return;
    initialised.current = true;

    const run = async () => {
      const params = new URLSearchParams(window.location.search);
      const errParam = params.get('auth_error');
      const code = params.get('code');
      if (errParam) setLoginError(describeAuthError(errParam));

      if (code) {
        setBusy('exchange');
        try {
          const sess = await api.post<SessionResponse>(
            '/api/auth/exchange',
            { code },
            undefined,
            { auth: false, timeoutMs: 20000 },
          );
          persistSession(sess);
          const nextUser: SessionUser = { login: sess.user.login, id: sess.user.id ?? null };
          setToken(sess.token);
          setUser(nextUser);
          setLoginError(null);
          setStatus('authed');
        } catch (err) {
          clearStoredSession();
          setLoginError(errMessage(err));
          setStatus('anon');
        } finally {
          setBusy(null);
          cleanAuthQuery();
        }
        return;
      }

      const stored = readStoredToken();
      if (stored) {
        try {
          const me = await api.get<{ user: SessionUser; owner: string }>('/api/me', stored, {
            auth: false,
            timeoutMs: 15000,
          });
          const storedUser = readStoredUser();
          setToken(stored);
          setUser({ login: me.user.login, id: me.user.id ?? storedUser?.id ?? null });
          setStatus('authed');
          if (errParam) cleanAuthQuery();
          return;
        } catch (err) {
          if (isUnauthorized(err)) {
            clearStoredSession();
            setStatus('anon');
            if (errParam) cleanAuthQuery();
            return;
          }
          // Network/offline while validating token: keep the token in storage and ask the user to retry.
          setLoginError(`Could not verify your saved session: ${errMessage(err)}`);
          setStatus('anon');
          if (errParam) cleanAuthQuery();
          return;
        }
      }

      setStatus('anon');
      if (errParam) cleanAuthQuery();
    };

    void run();
  }, []);

  const bootstrap = useCallback(async (key: string): Promise<boolean> => {
    setBusy('bootstrap');
    setLoginError(null);
    try {
      const sess = await api.post<SessionResponse>(
        '/api/auth/bootstrap',
        { key },
        undefined,
        { auth: false, timeoutMs: 20000 },
      );
      persistSession(sess);
      setToken(sess.token);
      setUser({ login: sess.user.login, id: sess.user.id ?? null });
      setStatus('authed');
      return true;
    } catch (err) {
      setLoginError(errMessage(err));
      return false;
    } finally {
      setBusy(null);
    }
  }, []);

  const logout = useCallback(async () => {
    const current = tokenRef.current;
    try {
      if (current) {
        await api.post('/api/auth/logout', {}, current, { auth: false, timeoutMs: 8000 });
      }
    } catch {
      /* clearing local session is what matters */
    }
    clearStoredSession();
    setToken(null);
    setUser(null);
    setStatus('anon');
    setLoginError(null);
  }, []);

  const sessionLost = useCallback((message = 'Your session expired. Sign in again to continue.') => {
    clearStoredSession();
    setToken(null);
    setUser(null);
    setStatus('anon');
    setLoginError(message);
  }, []);

  return {
    status,
    token,
    user,
    config,
    configLoading,
    configError,
    loginError,
    busy,
    retryConfig: () => {
      void loadConfig();
    },
    bootstrap,
    logout,
    sessionLost,
  };
}
