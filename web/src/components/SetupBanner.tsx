import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Settings2, X } from 'lucide-react';
import type { SetupIssue } from './SetupTab';

const DISMISS_KEY = 'dm.setup-banner-dismissed';

interface SetupBannerProps {
  issues: SetupIssue[];
  onOpenSetup: () => void;
}

export function SetupBanner({ issues, onOpenSetup }: SetupBannerProps) {
  const [dismissed, setDismissed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [initialDismissed] = useState(() => {
    try {
      return window.sessionStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (issues.length === 0 || dismissed || initialDismissed) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* ignore */
    }
  };

  const summary =
    issues.length === 1
      ? issues[0].label
      : `${issues.length} setup items need attention: ${issues.map((i) => i.label).join(' · ')}`;

  return (
    <div className={`setup-banner${expanded ? ' is-expanded' : ''}`} role="status">
      <div className="setup-banner-row">
        <AlertTriangle size={14} className="setup-banner-icon" aria-hidden="true" />
        <span className="setup-banner-text">
          <strong>Setup incomplete</strong>
          <span className="setup-banner-summary">{summary}</span>
        </span>
        <div className="setup-banner-actions">
          <button type="button" className="btn btn-xs btn-ghost" onClick={onOpenSetup}>
            <Settings2 size={12} /> Setup details
          </button>
          <button
            type="button"
            className="btn btn-icon btn-ghost btn-xs"
            onClick={() => setExpanded((prev) => !prev)}
            aria-label={expanded ? 'Collapse setup warnings' : 'Expand setup warnings'}
            aria-expanded={expanded}
          >
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          <button
            type="button"
            className="btn btn-icon btn-ghost btn-xs"
            onClick={dismiss}
            aria-label="Dismiss setup warning"
            title="Dismiss for this session"
          >
            <X size={14} />
          </button>
        </div>
      </div>
      {expanded ? (
        <ul className="setup-banner-list">
          {issues.map((issue) => (
            <li key={issue.key}>
              <span className="setup-banner-dot" aria-hidden="true" />
              <div>
                <strong>{issue.label}</strong>
                <span>{issue.detail}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
