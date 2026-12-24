import type { Action, EnvName, PreviewResult } from '../types';
import { isPreview } from '../types';

export function shortSha(sha: string | null | undefined, length = 7): string {
  if (!sha) return '—';
  return sha.slice(0, length);
}

export function initials(name: string | null | undefined): string {
  if (!name) return '?';
  const clean = name.replace(/[^a-zA-Z0-9 ]/g, ' ').trim();
  if (!clean) return name.slice(0, 2).toUpperCase();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function parseTime(iso: string | null | undefined): number {
  if (!iso) return NaN;
  return Date.parse(iso);
}

export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const diff = now - t;
  const future = diff < 0;
  const abs = Math.abs(diff);
  const sec = Math.round(abs / 1000);
  if (sec < 5) return future ? 'in a moment' : 'just now';
  if (sec < 60) return future ? `in ${sec}s` : `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return future ? `in ${min}m` : `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return future ? `in ${hr}h` : `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return future ? `in ${day}d` : `${day}d ago`;
  const month = Math.floor(day / 30);
  if (month < 12) return future ? `in ${month}mo` : `${month}mo ago`;
  const year = Math.floor(day / 365);
  return future ? `in ${year}y` : `${year}y ago`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 1) return '<1s';
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return sec ? `${min}m ${sec}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  if (hr < 24) return remMin ? `${hr}h ${remMin}m` : `${hr}h`;
  const day = Math.floor(hr / 24);
  const remHr = hr % 24;
  return remHr ? `${day}d ${remHr}h` : `${day}d`;
}

export function actionElapsed(action: Action, now: number): number | null {
  if (action.status === 'queued') return null;
  const start = Date.parse(action.startedAt || action.createdAt);
  if (!Number.isFinite(start)) return null;
  const end = action.completedAt ? Date.parse(action.completedAt) : now;
  if (!Number.isFinite(end)) return null;
  return Math.max(0, end - start);
}

export function actionDuration(action: Action, now: number): string {
  if (action.status === 'queued') {
    return `queued ${relativeTime(action.createdAt, now)}`;
  }
  const ms = actionElapsed(action, now);
  if (ms === null) return '—';
  const label = formatDuration(ms);
  if (action.status === 'running' || action.status === 'finalizing') return `${label} elapsed`;
  return label;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(t));
  } catch {
    return new Date(t).toISOString();
  }
}

export function formatDateTimeCompact(iso: string | null | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(t));
  } catch {
    return new Date(t).toISOString();
  }
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat().format(n);
}

export function envLabel(env: EnvName | string): string {
  return env === 'production' ? 'Production' : 'Staging';
}

export function previewError(result: PreviewResult | null | undefined): string | null {
  if (!result) return null;
  if (isPreview(result)) return result.blockReason;
  return result.error || 'Preview unavailable';
}

/** Returns how many commits the branch head is ahead of the live commit, or null when unknown/diverged. */
export function branchAheadCount(history: string[] | undefined, liveCommit: string | null | undefined): number | null {
  if (!history || !liveCommit) return null;
  const idx = history.indexOf(liveCommit);
  if (idx > 0) return idx;
  return null;
}

export function describeErrorFromUnknown(err: unknown): string {
  if (err instanceof Error) return err.message;
  return 'Unexpected error';
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.style.pointerEvents = 'none';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function extractAppliedMigrations(migrations: unknown): string[] {
  if (!migrations) return [];
  if (Array.isArray(migrations)) return migrations.filter((m): m is string => typeof m === 'string');
  if (typeof migrations === 'object') {
    const obj = migrations as { applied?: unknown; pending?: unknown };
    if (Array.isArray(obj.applied)) return obj.applied.filter((m): m is string => typeof m === 'string');
  }
  return [];
}
