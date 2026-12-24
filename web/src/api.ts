const RAW_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.trim();

export const API_BASE = (RAW_BASE || 'https://deployment-manager-api.connect-bui2.workers.dev').replace(/\/+$/, '');
export const WS_BASE = API_BASE.replace(/^http/i, 'ws');

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isUnauthorized(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401;
}

export function errMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message || err.code;
  if (err instanceof Error) return err.message;
  return 'Something went wrong';
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  token?: string | null;
  timeoutMs?: number;
  /** Set false for public/auth endpoints so a 401 is not treated as an expired session. */
  auth?: boolean;
}

function friendlyHttpMessage(status: number): string {
  if (status === 401) return 'Your session is not authorized. Sign in again.';
  if (status === 403) return 'You do not have access to perform this action.';
  if (status === 404) return 'The requested resource was not found.';
  if (status === 409) return 'The request conflicts with the current repository state.';
  if (status === 429) return 'GitHub rate limit reached. Try again shortly.';
  if (status >= 500) return `The Deployment Manager API returned an error (HTTP ${status}).`;
  return `Request failed (HTTP ${status}).`;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, token, timeoutMs = 30000, auth = true } = options;
  const url = path.startsWith('http') ? path : `${API_BASE}${path}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    });
  } catch (err) {
    window.clearTimeout(timer);
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError(0, 'timeout', 'The request timed out. Check your connection and try again.');
    }
    throw new ApiError(0, 'network_error', 'Could not reach the Deployment Manager API. Check your connection.');
  }
  window.clearTimeout(timer);

  const text = await res.text().catch(() => '');
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  const record = (data && typeof data === 'object' ? data : {}) as {
    error?: unknown;
    message?: unknown;
    details?: unknown;
  };

  if (!res.ok) {
    const code = typeof record.error === 'string' ? record.error : `http_${res.status}`;
    const message =
      typeof record.message === 'string' && record.message.trim()
        ? record.message
        : friendlyHttpMessage(res.status);
    if (res.status === 401 && auth) unauthorizedHandler?.();
    throw new ApiError(res.status, code, message, record.details);
  }

  if (text && data === null) {
    throw new ApiError(res.status, 'invalid_response', 'Unexpected response from the Deployment Manager API.');
  }
  return data as T;
}

export const api = {
  get<T>(path: string, token?: string | null, options: Omit<RequestOptions, 'method' | 'token' | 'body'> = {}) {
    return apiFetch<T>(path, { ...options, method: 'GET', token });
  },
  post<T>(path: string, body: unknown, token?: string | null, options: Omit<RequestOptions, 'method' | 'token' | 'body'> = {}) {
    return apiFetch<T>(path, { ...options, method: 'POST', token, body: body ?? {} });
  },
};
