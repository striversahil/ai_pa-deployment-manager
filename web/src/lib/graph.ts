import type { BranchInfo, CommitNode } from '../types';

export const GRAPH_PAD_LEFT = 164;
export const GRAPH_PAD_RIGHT = 190;
export const GRAPH_PAD_TOP = 62;
export const GRAPH_PAD_BOTTOM = 26;
export const GRAPH_X_GAP = 156;
export const GRAPH_LANE_H = 116;
export const GRAPH_NODE_OFFSET_Y = 48;
export const GRAPH_NODE_RADIUS = 15;

export type LaneKind = 'production' | 'staging' | 'feature';

export interface GraphLane {
  name: string;
  kind: LaneKind;
  color: string;
  lane: number;
  headSha: string | null;
  protected: boolean;
  branchUrl: string | null;
  isEnv: boolean;
}

export interface LayoutNode {
  sha: string;
  order: number;
  lane: number;
  commit: CommitNode;
}

export interface LayoutEdge {
  from: string;
  to: string;
  fromLane: number;
  toLane: number;
  color: string;
}

export interface GraphLayout {
  lanes: GraphLane[];
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  nodeBySha: Map<string, LayoutNode>;
}

export interface GraphInput {
  commits: Record<string, CommitNode>;
  histories: Record<string, string[]>;
  branches: BranchInfo[];
  branchHeads: Record<string, string>;
}

export function featureColor(index: number): string {
  return `var(--feat-${(index % 8) + 1})`;
}

export function laneColor(kind: LaneKind, featureIndex: number): string {
  if (kind === 'production') return 'var(--prod)';
  if (kind === 'staging') return 'var(--staging)';
  return featureColor(featureIndex);
}

function buildLanes(input: GraphInput): GraphLane[] {
  const { histories, branches, branchHeads } = input;
  const branchMap = new Map(branches.map((b) => [b.name, b]));
  const envNames: Array<'production' | 'staging'> = ['production', 'staging'];
  const envBranches = ['main', 'staging'];
  const names: string[] = [];

  for (const envBranch of envBranches) {
    const hasHistory = (histories[envBranch]?.length ?? 0) > 0;
    const exists = branchMap.has(envBranch) || !!branchHeads[envBranch];
    if (hasHistory || exists) names.push(envBranch);
  }
  const extras = new Set<string>();
  for (const name of Object.keys(histories)) {
    if (envBranches.includes(name)) continue;
    if ((histories[name]?.length ?? 0) > 0) extras.add(name);
  }
  const sortedExtras = [...extras].sort((a, b) => a.localeCompare(b));
  names.push(...sortedExtras);

  let featureIndex = 0;
  return names.map((name, lane) => {
    let kind: LaneKind;
    let color: string;
    if (name === 'main') {
      kind = 'production';
      color = laneColor(kind, 0);
    } else if (name === 'staging') {
      kind = 'staging';
      color = laneColor(kind, 0);
    } else {
      kind = 'feature';
      color = laneColor(kind, featureIndex);
      featureIndex += 1;
    }
    const info = branchMap.get(name);
    const history = histories[name] || [];
    const headSha = history[0] || branchHeads[name] || info?.sha || null;
    return {
      name,
      kind,
      color,
      lane,
      headSha,
      protected: !!info?.protected,
      branchUrl: info?.url || null,
      isEnv: kind !== 'feature',
    };
  });
}

export function computeGraphLayout(input: GraphInput): GraphLayout {
  const { commits, histories } = input;
  const lanes = buildLanes(input);
  const nodeBySha = new Map<string, LayoutNode>();
  const nodes: LayoutNode[] = [];
  const edges: LayoutEdge[] = [];
  if (lanes.length === 0) return { lanes, nodes, edges, nodeBySha };

  // Home lane: the first lane (env lanes first) whose history includes the commit.
  const homeLane = new Map<string, number>();
  lanes.forEach((lane) => {
    for (const sha of histories[lane.name] || []) {
      if (commits[sha] && !homeLane.has(sha)) homeLane.set(sha, lane.lane);
    }
  });
  for (const sha of Object.keys(commits)) {
    if (!homeLane.has(sha)) homeLane.set(sha, 0);
  }

  const allShas = Object.keys(commits).filter((sha) => homeLane.has(sha));
  const shaSet = new Set(allShas);
  const pendingParents = new Map<string, number>();
  const childrenByParent = new Map<string, string[]>();
  for (const sha of allShas) {
    const parents = [...new Set((commits[sha].parents || []).filter((p) => p !== sha && shaSet.has(p)))];
    pendingParents.set(sha, parents.length);
    for (const p of parents) {
      const arr = childrenByParent.get(p);
      if (arr) arr.push(sha);
      else childrenByParent.set(p, [sha]);
    }
  }

  const dateOf = (sha: string): number => {
    const t = Date.parse(commits[sha].date);
    return Number.isFinite(t) ? t : 0;
  };
  const queue = allShas.filter((sha) => pendingParents.get(sha) === 0);

  let order = 0;
  const placed: LayoutNode[] = [];
  while (queue.length > 0) {
    // pick oldest available commit (min-heap behaviour via linear scan; graph sizes are small)
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      const dc = dateOf(queue[i]);
      const db = dateOf(queue[bestIdx]);
      if (dc < db || (dc === db && queue[i] < queue[bestIdx])) bestIdx = i;
    }
    const sha = queue.splice(bestIdx, 1)[0];
    const node: LayoutNode = { sha, order: order++, lane: homeLane.get(sha) ?? 0, commit: commits[sha] };
    placed.push(node);
    for (const child of childrenByParent.get(sha) || []) {
      const left = (pendingParents.get(child) || 0) - 1;
      pendingParents.set(child, left);
      if (left === 0) queue.push(child);
    }
  }
  // Cycle safety net (should never trigger for a DAG).
  if (placed.length < allShas.length) {
    const placedSet = new Set(placed.map((n) => n.sha));
    const leftovers = allShas
      .filter((sha) => !placedSet.has(sha))
      .sort((a, b) => dateOf(a) - dateOf(b) || a.localeCompare(b));
    for (const sha of leftovers) {
      placed.push({ sha, order: order++, lane: homeLane.get(sha) ?? 0, commit: commits[sha] });
    }
  }
  placed.sort((a, b) => a.order - b.order);
  for (const node of placed) {
    nodes.push(node);
    nodeBySha.set(node.sha, node);
  }
  for (const node of nodes) {
    const seen = new Set<string>();
    for (const parentSha of node.commit.parents || []) {
      if (seen.has(parentSha)) continue;
      seen.add(parentSha);
      const parent = nodeBySha.get(parentSha);
      if (!parent) continue;
      edges.push({
        from: node.sha,
        to: parentSha,
        fromLane: node.lane,
        toLane: parent.lane,
        color: lanes[node.lane]?.color || 'var(--border-strong)',
      });
    }
  }

  return { lanes, nodes, edges, nodeBySha };
}

export function graphCanvasSize(layout: GraphLayout, zoom: number): { width: number; height: number } {
  const count = layout.nodes.length;
  const width =
    GRAPH_PAD_LEFT +
    Math.max(0, count - 1) * GRAPH_X_GAP * zoom +
    GRAPH_PAD_RIGHT;
  const height =
    GRAPH_PAD_TOP + Math.max(1, layout.lanes.length) * GRAPH_LANE_H + GRAPH_PAD_BOTTOM;
  return { width: Math.max(width, 640), height };
}

export function nodeX(order: number, zoom: number): number {
  return GRAPH_PAD_LEFT + order * GRAPH_X_GAP * zoom;
}

export function nodeY(lane: number): number {
  return GRAPH_PAD_TOP + lane * GRAPH_LANE_H + GRAPH_NODE_OFFSET_Y;
}
