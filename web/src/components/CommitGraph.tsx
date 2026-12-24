import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertTriangle,
  GitCommitHorizontal,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Scan,
} from 'lucide-react';
import type { Action, Overview } from '../types';
import {
  computeGraphLayout,
  GRAPH_PAD_LEFT,
  GRAPH_PAD_RIGHT,
  GRAPH_X_GAP,
  graphCanvasSize,
  nodeX,
  nodeY,
  type GraphLane,
  type LaneKind,
} from '../lib/graph';
import { formatDateTime, prefersReducedMotion, relativeTime } from '../lib/format';
import { Avatar, Spinner } from './ui';

const MIN_ZOOM = 0.4;
const MAX_ZOOM = 1.8;
const ZOOM_STEP = 0.15;
const INITIAL_ZOOM = 1;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

interface CommitGraphProps {
  overview: Overview;
  selectedSha: string | null;
  onSelectCommit: (sha: string) => void;
  now: number;
  staleError: string | null;
  onRefresh: () => void;
}

interface HeadChip {
  name: string;
  kind: LaneKind;
  color: string;
  protected: boolean;
}

export function CommitGraph({
  overview,
  selectedSha,
  onSelectCommit,
  now,
  staleError,
  onRefresh,
}: CommitGraphProps) {
  const layout = useMemo(
    () =>
      computeGraphLayout({
        commits: overview.commits,
        histories: overview.histories,
        branches: overview.branches,
        branchHeads: overview.branchHeads,
      }),
    [overview.commits, overview.histories, overview.branches, overview.branchHeads],
  );

  const liveProd = overview.environments.production.commit;
  const liveStaging = overview.environments.staging.commit;

  const activeBySha = useMemo(() => {
    const map = new Map<string, Action[]>();
    for (const action of overview.activeActions) {
      if (action.kind !== 'deploy' || !action.targetSha) continue;
      const existing = map.get(action.targetSha);
      if (existing) existing.push(action);
      else map.set(action.targetSha, [action]);
    }
    return map;
  }, [overview.activeActions]);

  const headChipsBySha = useMemo(() => {
    const map = new Map<string, HeadChip[]>();
    for (const lane of layout.lanes) {
      if (!lane.headSha) continue;
      const chip: HeadChip = {
        name: lane.kind === 'feature' ? lane.name : lane.name,
        kind: lane.kind,
        color: lane.color,
        protected: lane.protected,
      };
      const existing = map.get(lane.headSha);
      if (existing) existing.push(chip);
      else map.set(lane.headSha, [chip]);
    }
    return map;
  }, [layout]);

  const [zoom, setZoom] = useState(INITIAL_ZOOM);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const pendingCenterRef = useRef<number | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const gutterInnerRef = useRef<HTMLDivElement>(null);
  const minimapViewportRef = useRef<HTMLDivElement>(null);
  const minimapRef = useRef<HTMLDivElement>(null);
  const minimapDraggingRef = useRef(false);
  const didInitScrollRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    left: number;
    top: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);

  const { width: canvasWidth, height: canvasHeight } = useMemo(
    () => graphCanvasSize(layout, zoom),
    [layout, zoom],
  );

  const positions = useMemo(
    () =>
      layout.nodes.map((node) => ({
        ...node,
        x: nodeX(node.order, zoom),
        y: nodeY(node.lane),
      })),
    [layout, zoom],
  );
  const posMap = useMemo(() => new Map(positions.map((p) => [p.sha, p])), [positions]);
  const posMapRef = useRef(posMap);
  posMapRef.current = posMap;

  const detailLevel = zoom >= 0.82 ? 'full' : zoom >= 0.6 ? 'compact' : 'minimal';

  const syncViewport = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (gutterInnerRef.current) {
      gutterInnerRef.current.style.transform = `translateY(${-el.scrollTop}px)`;
    }
    const viewport = minimapViewportRef.current;
    if (viewport) {
      const scrollWidth = Math.max(1, el.scrollWidth);
      const leftPct = (el.scrollLeft / scrollWidth) * 100;
      const widthPct = Math.max(2, (el.clientWidth / scrollWidth) * 100);
      viewport.style.left = `${leftPct}%`;
      viewport.style.width = `${Math.min(100, widthPct)}%`;
    }
  }, []);

  const setZoomPreservingCenter = useCallback((next: number) => {
    const el = scrollRef.current;
    const clamped = clampZoom(next);
    if (el) {
      const logical = (el.scrollLeft + el.clientWidth / 2 - GRAPH_PAD_LEFT) / zoomRef.current;
      pendingCenterRef.current = logical;
    }
    setZoom(clamped);
  }, []);

  const zoomByFactor = useCallback(
    (factor: number) => {
      setZoomPreservingCenter(zoomRef.current * factor);
    },
    [setZoomPreservingCenter],
  );

  const zoomByStep = (delta: number) => {
    setZoomPreservingCenter(zoomRef.current + delta);
  };

  const fitToScreen = useCallback(() => {
    const el = scrollRef.current;
    const count = layout.nodes.length;
    if (!el || count <= 1) {
      setZoomPreservingCenter(1);
      return;
    }
    const available = Math.max(200, el.clientWidth - GRAPH_PAD_LEFT - GRAPH_PAD_RIGHT);
    const needed = (count - 1) * GRAPH_X_GAP;
    setZoomPreservingCenter(available / needed);
  }, [layout.nodes.length, setZoomPreservingCenter]);

  // Keep scroll position sane across zoom / layout changes; jump to newest on first load.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (pendingCenterRef.current !== null) {
      const logical = pendingCenterRef.current;
      pendingCenterRef.current = null;
      el.scrollLeft = Math.max(0, GRAPH_PAD_LEFT + logical * zoom - el.clientWidth / 2);
    } else if (!didInitScrollRef.current && layout.nodes.length > 0) {
      el.scrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
      didInitScrollRef.current = true;
    }
    syncViewport();
  }, [zoom, layout, canvasWidth, syncViewport]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => syncViewport());
    ro.observe(el);
    window.addEventListener('resize', syncViewport);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncViewport);
    };
  }, [syncViewport]);

  // Wheel: vertical wheel pans horizontally; ctrl/meta + wheel zooms.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        zoomByFactor(event.deltaY < 0 ? 1.12 : 1 / 1.12);
      } else if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
        event.preventDefault();
        el.scrollLeft += event.deltaY;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomByFactor]);

  // Reveal a newly selected commit.
  useEffect(() => {
    if (!selectedSha) return;
    const el = scrollRef.current;
    const pos = posMapRef.current.get(selectedSha);
    if (!el || !pos) return;
    const marginX = Math.min(220, el.clientWidth * 0.32);
    if (pos.x < el.scrollLeft + marginX || pos.x > el.scrollLeft + el.clientWidth - marginX) {
      const targetLeft = Math.max(0, Math.min(el.scrollWidth - el.clientWidth, pos.x - el.clientWidth / 2));
      el.scrollTo({ left: targetLeft, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
    const marginY = 90;
    if (pos.y < el.scrollTop + marginY || pos.y > el.scrollTop + el.clientHeight - marginY) {
      const targetTop = Math.max(0, pos.y - el.clientHeight / 2);
      el.scrollTo({ top: targetTop, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  }, [selectedSha]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch' || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select')) return;
    const el = scrollRef.current;
    if (!el) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: el.scrollLeft,
      top: el.scrollTop,
    };
    setDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = scrollRef.current;
    if (!drag || !el || drag.pointerId !== event.pointerId) return;
    el.scrollLeft = drag.left - (event.clientX - drag.startX);
    el.scrollTop = drag.top - (event.clientY - drag.startY);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  };

  const jumpFromMinimap = useCallback((clientX: number) => {
    const el = scrollRef.current;
    const mini = minimapRef.current;
    if (!el || !mini) return;
    const rect = mini.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    el.scrollLeft = Math.min(maxScroll, Math.max(0, ratio * el.scrollWidth - el.clientWidth / 2));
  }, []);

  const handleMinimapDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    minimapDraggingRef.current = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    jumpFromMinimap(event.clientX);
  };
  const handleMinimapMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (minimapDraggingRef.current) jumpFromMinimap(event.clientX);
  };
  const handleMinimapUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    minimapDraggingRef.current = false;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  };

  const edgePaths = useMemo(() => {
    return layout.edges
      .map((edge) => {
        const from = posMap.get(edge.from);
        const to = posMap.get(edge.to);
        if (!from || !to) return null;
        let d: string;
        if (Math.abs(from.y - to.y) < 0.5) {
          d = `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
        } else {
          const dx = Math.max(28, Math.abs(from.x - to.x) * 0.48);
          d = `M ${from.x} ${from.y} C ${from.x - dx} ${from.y}, ${to.x + dx} ${to.y}, ${to.x} ${to.y}`;
        }
        return { edge, d };
      })
      .filter((item): item is { edge: (typeof layout.edges)[number]; d: string } => item !== null);
  }, [layout.edges, posMap]);

  const laneGuide = layout.lanes.map((lane) => {
    const y = nodeY(lane.lane);
    const isEnv = lane.kind !== 'feature';
    return (
      <g key={`rail-${lane.name}`}>
        <line
          x1={0}
          x2={canvasWidth}
          y1={y}
          y2={y}
          style={{ stroke: lane.color }}
          strokeWidth={isEnv ? 5 : 1}
          strokeOpacity={isEnv ? 0.06 : 0.08}
        />
        <line
          x1={0}
          x2={canvasWidth}
          y1={y}
          y2={y}
          style={{ stroke: lane.color }}
          strokeWidth={isEnv ? 1.5 : 1}
          strokeOpacity={isEnv ? 0.22 : 0.13}
          strokeDasharray={lane.kind === 'feature' ? '3 7' : undefined}
        />
      </g>
    );
  });

  const minimapDots = positions.map((pos) => {
    const lane = layout.lanes[pos.lane];
    const left = (pos.x / canvasWidth) * 100;
    const top = (pos.y / canvasHeight) * 100;
    const live = pos.sha === liveProd || pos.sha === liveStaging;
    const cls = [
      'minimap-dot',
      pos.sha === selectedSha ? 'is-selected' : '',
      live ? 'is-live' : '',
      lane && lane.kind === 'feature' ? 'is-feature' : '',
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <span
        key={`mini-${pos.sha}`}
        className={cls}
        style={{ left: `${left}%`, top: `${top}%`, background: lane?.color || 'var(--muted)' }}
      />
    );
  });

  return (
    <section className="graph-panel glass" aria-label="Commit timeline">
      <div className="graph-header">
        <div className="graph-heading">
          <span className="graph-heading-icon" aria-hidden="true">
            <GitCommitHorizontal size={17} />
          </span>
          <div className="graph-heading-text">
            <h2 className="graph-title">Commit timeline</h2>
            <p className="graph-sub">
              <span className="hide-sm">Older</span>
              <span className="hide-sm" aria-hidden="true">←</span>
              <span className="hide-sm">timeline</span>
              <span className="hide-sm" aria-hidden="true">→</span>
              <span className="hide-sm">Newer</span>
              <span className="hide-sm" aria-hidden="true">·</span>
              <span>{layout.nodes.length} commits</span>
              <span aria-hidden="true">·</span>
              <span>{layout.lanes.length} branches</span>
            </p>
          </div>
        </div>
        <div className="graph-legend" aria-label="Legend">
          <span className="legend-item">
            <span className="legend-dot" style={{ background: 'var(--prod)' }} /> Production
          </span>
          <span className="legend-item">
            <span className="legend-dot" style={{ background: 'var(--staging)' }} /> Staging
          </span>
          <span className="legend-item">
            <span className="legend-dot legend-dot-feature" /> Feature branches
          </span>
        </div>
      </div>

      {staleError ? (
        <div className="graph-stale" role="status">
          <AlertTriangle size={13} aria-hidden="true" />
          <span>Refresh failed — showing last known state. {staleError}</span>
          <button type="button" className="btn btn-xs btn-ghost" onClick={onRefresh}>
            <RefreshCw size={12} /> Retry
          </button>
        </div>
      ) : null}

      <div className="graph-body">
        {layout.nodes.length === 0 ? (
          <div className="graph-empty">
            <GitCommitHorizontal size={26} aria-hidden="true" />
            <h3>No commits in the repository graph yet</h3>
            <p>Push a commit to main, staging or a feature branch to see the timeline.</p>
          </div>
        ) : (
          <>
            <div
              ref={scrollRef}
              className={`graph-scroll${dragging ? ' is-dragging' : ''}`}
              tabIndex={0}
              role="region"
              aria-label="Commit timeline — scroll, drag or use zoom controls"
              onScroll={syncViewport}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <div
                className="graph-canvas"
                data-detail={detailLevel}
                style={{ width: canvasWidth, height: canvasHeight }}
              >
                <svg
                  className="graph-edges"
                  width={canvasWidth}
                  height={canvasHeight}
                  viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
                  aria-hidden="true"
                >
                  <g>{laneGuide}</g>
                  <g>
                    {edgePaths.map(({ edge, d }, index) => {
                      const laneFrom = layout.lanes[edge.fromLane];
                      const isEnv = laneFrom && laneFrom.kind !== 'feature';
                      const touchingSelected =
                        !!selectedSha && (edge.from === selectedSha || edge.to === selectedSha);
                      return (
                        <path
                          key={`${edge.from}-${edge.to}-${index}`}
                          d={d}
                          fill="none"
                          style={{ stroke: edge.color }}
                          strokeWidth={touchingSelected ? 2.8 : isEnv ? 2.2 : 1.6}
                          strokeOpacity={touchingSelected ? 0.95 : isEnv ? 0.58 : 0.46}
                          strokeLinecap="round"
                        />
                      );
                    })}
                  </g>
                </svg>

                {positions.map((pos) => {
                  const lane = layout.lanes[pos.lane];
                  const commit = pos.commit;
                  const color = lane?.color || 'var(--muted)';
                  const isProdLive = pos.sha === liveProd;
                  const isStagingLive = pos.sha === liveStaging;
                  const isLive = isProdLive || isStagingLive;
                  const activeActions = activeBySha.get(pos.sha) || [];
                  const heads = headChipsBySha.get(pos.sha) || [];
                  const isSelected = pos.sha === selectedSha;
                  const isFeature = lane?.kind === 'feature';
                  const nodeCls = [
                    'graph-node',
                    isSelected ? 'is-selected' : '',
                    isProdLive ? 'is-live-prod' : '',
                    isStagingLive ? 'is-live-staging' : '',
                    isLive ? 'is-live' : '',
                    activeActions.length ? 'is-deploying' : '',
                    isFeature ? 'is-feature' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  const titleParts = [
                    `${commit.short} — ${commit.subject}`,
                    `${commit.authorName} · ${formatDateTime(commit.date)}`,
                  ];
                  const hasTags = isLive || activeActions.length > 0 || heads.length > 0;
                  return (
                    <div
                      key={pos.sha}
                      className="graph-node-wrap"
                      style={{ left: pos.x, top: pos.y }}
                    >
                      {hasTags ? (
                        <span className="node-tags">
                          {isProdLive ? (
                            <span className="node-tag node-tag-live node-tag-prod" title="Currently live in Production">
                              <span className="tag-dot" aria-hidden="true" /> LIVE
                            </span>
                          ) : null}
                          {isStagingLive ? (
                            <span className="node-tag node-tag-live node-tag-staging" title="Currently live on Staging">
                              <span className="tag-dot" aria-hidden="true" /> LIVE staging
                            </span>
                          ) : null}
                          {activeActions.map((action) => (
                            <span
                              key={action.id}
                              className={`node-tag node-tag-deploy node-tag-${action.env}`}
                              title={`${action.status} ${action.env} deploy`}
                            >
                              <Spinner size={9} />
                              {action.env === 'production' ? 'PROD' : 'STAGING'}
                              {action.status === 'queued' ? ' queued' : ' deploying'}
                            </span>
                          ))}
                          {heads.map((chip) => (
                            <span
                              key={`head-${chip.name}`}
                              className={`node-tag node-tag-head${chip.kind === 'production' ? ' is-prod' : chip.kind === 'staging' ? ' is-staging' : ''}`}
                              style={{ '--tag-color': chip.color } as CSSProperties}
                              title={`${chip.kind === 'feature' ? 'Feature' : 'Environment'} branch head: ${chip.name}`}
                            >
                              {chip.protected ? <Lock size={8} aria-hidden="true" /> : null}
                              {chip.name}
                            </span>
                          ))}
                        </span>
                      ) : null}

                      <button
                        type="button"
                        className={nodeCls}
                        style={{ '--lane-color': color } as CSSProperties}
                        onClick={() => onSelectCommit(pos.sha)}
                        aria-label={`Commit ${commit.short}: ${commit.subject}`}
                        aria-pressed={isSelected}
                        title={titleParts.join('\n')}
                      >
                        <Avatar url={commit.avatarUrl} name={commit.authorName} size={22} />
                      </button>

                      <span className="node-label" aria-hidden="true">
                        <span className="node-subject">{commit.subject || commit.short}</span>
                        <span className="node-meta">
                          <span className="mono">{commit.short}</span>
                          <span className="node-meta-sep node-meta-author">·</span>
                          <span className="node-meta-author">{commit.authorName}</span>
                          <span className="node-meta-sep node-meta-author">·</span>
                          <span>{relativeTime(commit.date, now)}</span>
                        </span>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lane-gutter" aria-hidden="true">
              <div ref={gutterInnerRef} className="lane-gutter-inner">
                {layout.lanes.map((lane) => (
                  <LaneLabel key={`lane-${lane.name}`} lane={lane} />
                ))}
              </div>
            </div>

            <div className="graph-zoom" role="group" aria-label="Timeline zoom controls">
              <button
                type="button"
                className="zoom-btn"
                onClick={() => zoomByStep(-ZOOM_STEP)}
                aria-label="Zoom out"
                title="Zoom out"
                disabled={zoom <= MIN_ZOOM + 0.001}
              >
                <Minus size={14} />
              </button>
              <button
                type="button"
                className="zoom-value"
                onClick={() => setZoomPreservingCenter(1)}
                aria-label={`Zoom ${Math.round(zoom * 100)} percent — reset to 100%`}
                title="Reset zoom to 100%"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                className="zoom-btn"
                onClick={() => zoomByStep(ZOOM_STEP)}
                aria-label="Zoom in"
                title="Zoom in"
                disabled={zoom >= MAX_ZOOM - 0.001}
              >
                <Plus size={14} />
              </button>
              <span className="zoom-sep" aria-hidden="true" />
              <button
                type="button"
                className="zoom-btn"
                onClick={fitToScreen}
                aria-label="Fit timeline to width"
                title="Fit timeline to width"
              >
                <Scan size={14} />
              </button>
              <button
                type="button"
                className="zoom-btn"
                onClick={() => {
                  setZoomPreservingCenter(1);
                  const el = scrollRef.current;
                  if (el) {
                    requestAnimationFrame(() => {
                      el.scrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
                    });
                  }
                }}
                aria-label="Reset view to newest commits"
                title="Reset view to newest"
              >
                <RotateCcw size={13} />
              </button>
            </div>
          </>
        )}
      </div>

      {layout.nodes.length > 0 ? (
        <footer className="graph-footer">
          <div
            ref={minimapRef}
            className="minimap"
            aria-hidden="true"
            onPointerDown={handleMinimapDown}
            onPointerMove={handleMinimapMove}
            onPointerUp={handleMinimapUp}
            onPointerCancel={handleMinimapUp}
          >
            <div className="minimap-track">
              {minimapDots}
              <div ref={minimapViewportRef} className="minimap-viewport" />
            </div>
          </div>
          <div className="graph-hint hide-md">
            <span>Drag to pan</span>
            <span aria-hidden="true">·</span>
            <span>Scroll to move</span>
            <span aria-hidden="true">·</span>
            <span>Ctrl/⌘ + scroll to zoom</span>
            <span aria-hidden="true">·</span>
            <span>Click a commit to inspect</span>
          </div>
        </footer>
      ) : null}
    </section>
  );
}

function LaneLabel({ lane }: { lane: GraphLane }) {
  const top = nodeY(lane.lane) - 21;
  const isEnv = lane.kind !== 'feature';
  return (
    <div
      className={`lane-label${isEnv ? ' is-env' : ' is-feature'} lane-${lane.kind}`}
      style={{ top, '--lane-color': lane.color } as CSSProperties}
    >
      <span className="lane-label-dot" aria-hidden="true" />
      <span className="lane-label-text">
        <span className="lane-label-name">
          {lane.kind === 'production' ? 'Production' : lane.kind === 'staging' ? 'Staging' : lane.name}
        </span>
        <span className="lane-label-branch mono">
          {isEnv ? lane.name : 'feature'}
        </span>
      </span>
    </div>
  );
}

export function GraphSkeleton() {
  return (
    <section className="graph-panel glass graph-skeleton" aria-label="Loading commit timeline" aria-busy="true">
      <div className="graph-header">
        <div className="graph-heading">
          <span className="graph-heading-icon" aria-hidden="true">
            <GitCommitHorizontal size={17} />
          </span>
          <div className="graph-heading-text">
            <h2 className="graph-title">Commit timeline</h2>
            <p className="graph-sub">Loading repository graph…</p>
          </div>
        </div>
        <Spinner size={16} />
      </div>
      <div className="graph-skeleton-body">
        <div className="skeleton-lane" style={{ top: '18%' }} />
        <div className="skeleton-lane" style={{ top: '48%' }} />
        <div className="skeleton-lane" style={{ top: '78%' }} />
        {[8, 17, 26, 35, 44, 53, 62, 71, 80, 89].map((left, index) => (
          <div key={left} className="skeleton-node-row" style={{ left: `${left}%` }}>
            <span className={`skeleton skeleton-node${index % 3 === 0 ? ' wide' : ''}`} />
          </div>
        ))}
      </div>
    </section>
  );
}

export function GraphErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <section className="graph-panel glass graph-error" role="alert">
      <div className="graph-error-inner">
        <span className="graph-error-icon" aria-hidden="true">
          <AlertTriangle size={22} />
        </span>
        <h2>Could not load the deployment overview</h2>
        <p className="mono">{message}</p>
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          <RefreshCw size={15} /> Retry
        </button>
      </div>
    </section>
  );
}
