import { useEffect, useState, type ReactNode } from 'react';
import {
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { ActionStatus, EnvName } from '../types';
import { copyToClipboard, initials } from '../lib/format';

export function BrandMark({ size = 34 }: { size?: number }) {
  return (
    <span className="brand-mark" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 40 40" width={size} height={size} fill="none">
        <defs>
          <linearGradient id="dm-mark-grad" x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
            <stop stopColor="var(--prod)" />
            <stop offset="1" stopColor="var(--staging)" />
          </linearGradient>
        </defs>
        <rect x="1" y="1" width="38" height="38" rx="11" fill="var(--brand-bg)" stroke="url(#dm-mark-grad)" strokeWidth="1.6" />
        <path d="M12 27V14.5L20 10l8 4.5V27l-8 4-8-4z" stroke="url(#dm-mark-grad)" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="20" cy="21" r="3.2" fill="var(--prod)" />
        <path d="M20 11.5v6.3M12.5 15.5l5.3 2.9M27.5 15.5l-5.3 2.9" stroke="var(--staging)" strokeWidth="1.4" strokeLinecap="round" opacity="0.8" />
      </svg>
    </span>
  );
}

export function EnvChip({ env, small = false }: { env: EnvName; small?: boolean }) {
  return (
    <span className={`env-chip env-${env}${small ? ' env-chip-sm' : ''}`}>
      <span className="env-chip-dot" aria-hidden="true" />
      {env === 'production' ? 'Production' : 'Staging'}
    </span>
  );
}

export function Avatar({
  url,
  name,
  size = 24,
  className = '',
}: {
  url?: string | null;
  name?: string | null;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [url]);
  const dimensions = { width: size, height: size };
  if (url && !failed) {
    return (
      <img
        src={url}
        alt=""
        aria-hidden="true"
        className={`avatar ${className}`}
        style={dimensions}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      className={`avatar avatar-fallback ${className}`}
      style={{ ...dimensions, fontSize: Math.max(9, Math.round(size * 0.38)) }}
      aria-hidden="true"
    >
      {initials(name || '?')}
    </span>
  );
}

export function CopyButton({
  text,
  label = 'Copy',
  className = '',
  onResult,
}: {
  text: string;
  label?: string;
  className?: string;
  onResult?: (ok: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(id);
  }, [copied]);
  return (
    <button
      type="button"
      className={`btn btn-icon btn-ghost btn-copy ${className}`}
      aria-label={copied ? 'Copied' : label}
      title={copied ? 'Copied!' : label}
      onClick={async (event) => {
        event.stopPropagation();
        const ok = await copyToClipboard(text);
        if (ok) setCopied(true);
        onResult?.(ok);
      }}
    >
      {copied ? <Check size={14} className="icon-ok" /> : <Copy size={14} />}
    </button>
  );
}

export function Spinner({ size = 16, className = '' }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={`spin ${className}`} aria-hidden="true" />;
}

const ACTION_STATUS_META: Record<
  ActionStatus,
  { label: string; icon: LucideIcon; className: string }
> = {
  queued: { label: 'Queued', icon: Clock, className: 'status-queued' },
  running: { label: 'Running', icon: Loader2, className: 'status-running' },
  finalizing: { label: 'Finalizing', icon: Loader2, className: 'status-finalizing' },
  success: { label: 'Success', icon: CheckCircle2, className: 'status-success' },
  failed: { label: 'Failed', icon: XCircle, className: 'status-failed' },
  cancelled: { label: 'Cancelled', icon: Ban, className: 'status-cancelled' },
};

export function isSpinningStatus(status: ActionStatus): boolean {
  return status === 'running' || status === 'finalizing';
}

export function ActionStatusBadge({
  status,
  compact = false,
}: {
  status: ActionStatus;
  compact?: boolean;
}) {
  const meta = ACTION_STATUS_META[status] || ACTION_STATUS_META.queued;
  const Icon = meta.icon;
  const spinning = isSpinningStatus(status);
  return (
    <span className={`status-badge ${meta.className}${compact ? ' status-badge-sm' : ''}`}>
      <Icon size={compact ? 12 : 13} className={spinning ? 'spin' : undefined} aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

export function actionStatusLabel(status: ActionStatus): string {
  return ACTION_STATUS_META[status]?.label || status;
}

export function Section({
  title,
  icon,
  action,
  children,
  className = '',
}: {
  title: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`section ${className}`}>
      <div className="section-head">
        <h3 className="section-title">
          {icon}
          <span>{title}</span>
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export function IconWell({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'prod' | 'staging' | 'warn' | 'danger' | 'info';
  children: ReactNode;
}) {
  return <span className={`icon-well tone-${tone}`}>{children}</span>;
}
