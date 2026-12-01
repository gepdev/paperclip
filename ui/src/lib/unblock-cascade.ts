import type { Issue } from "@paperclipai/shared";
import type { TaskStatusPresentationInput } from "./task-status-presentation";

/** A blocked task as the task list returns it with `includeBlockedBy`. */
export type BlockedTask = Pick<Issue, "id" | "identifier" | "title" | "status" | "assigneeAgentId" | "blockedBy" | "blockerAttention">
  & { displayStatus?: string | null };

export interface BlockerMapNode {
  id: string;
  identifier: string | null;
  title: string;
  /** What the status icon needs. Absent for a blocker the list names without its status. */
  status: TaskStatusPresentationInput | null;
  assigneeAgentId: string | null;
  /** A blocked task: it waits. Otherwise open work that others wait on. */
  waiting: boolean;
  /** The end of a chain nobody is working on: it moves only when a person acts. */
  needsYou: boolean;
}

/** The blocked tasks and what holds them up. */
export interface BlockerMap {
  nodes: Map<string, BlockerMapNode>;
  /** Blocker → the tasks that wait on it directly. */
  waiters: Map<string, string[]>;
  /** Task → the open blockers it waits on. */
  blockers: Map<string, string[]>;
}

const CLOSED = new Set(["done", "cancelled"]);
const HUMAN_STATES = new Set(["stalled", "needs_attention"]);

/** Everything that waits behind `id`, nearest first, with its distance. */
export function blockerMapDownstream(map: BlockerMap, id: string): { id: string; depth: number }[] {
  const seen = new Set([id]);
  const found: { id: string; depth: number }[] = [];
  let frontier = [id];
  for (let depth = 1; frontier.length; depth += 1) {
    const next: string[] = [];
    for (const from of frontier) {
      for (const waiter of map.waiters.get(from) ?? []) {
        if (seen.has(waiter)) continue;
        seen.add(waiter);
        found.push({ id: waiter, depth });
        next.push(waiter);
      }
    }
    frontier = next;
  }
  return found;
}

/**
 * Builds the map from the blocked tasks. A blocker that is done or cancelled
 * no longer holds anything, so its relation is left out. A chain that the
 * server reports as stalled or in need of attention marks its last blocker as
 * the person's move; that blocker joins the map even when it is reached
 * through sub-tasks and not through a dependency.
 */
export function buildBlockerMap(tasks: readonly BlockedTask[]): BlockerMap {
  const map: BlockerMap = { nodes: new Map(), waiters: new Map(), blockers: new Map() };
  const link = (blockerId: string, taskId: string) => {
    if (blockerId === taskId || map.blockers.get(taskId)?.includes(blockerId)) return;
    map.blockers.set(taskId, [...(map.blockers.get(taskId) ?? []), blockerId]);
    map.waiters.set(blockerId, [...(map.waiters.get(blockerId) ?? []), taskId]);
  };
  for (const task of tasks) {
    map.nodes.set(task.id, {
      id: task.id,
      identifier: task.identifier ?? null,
      title: task.title,
      status: { status: task.status, displayStatus: task.displayStatus ?? null, blockerAttention: task.blockerAttention ?? null },
      assigneeAgentId: task.assigneeAgentId ?? null,
      waiting: true,
      needsYou: false,
    });
  }
  for (const task of tasks) {
    for (const blocker of task.blockedBy ?? []) {
      if (CLOSED.has(blocker.status)) continue;
      if (!map.nodes.has(blocker.id)) {
        map.nodes.set(blocker.id, {
          id: blocker.id,
          identifier: blocker.identifier,
          title: blocker.title,
          status: { status: blocker.status, displayStatus: blocker.displayStatus ?? null },
          assigneeAgentId: blocker.assigneeAgentId,
          waiting: false,
          needsYou: false,
        });
      }
      link(blocker.id, task.id);
    }
  }
  for (const task of tasks) {
    const attention = task.blockerAttention;
    if (!attention || !HUMAN_STATES.has(attention.state)) continue;
    const terminalId = attention.terminalBlockerIssueId ?? task.id;
    if (!map.nodes.has(terminalId)) {
      if (!attention.terminalBlocker) continue;
      map.nodes.set(terminalId, {
        id: terminalId,
        identifier: attention.terminalBlocker.identifier,
        title: attention.terminalBlocker.title,
        status: null,
        assigneeAgentId: null,
        waiting: false,
        needsYou: false,
      });
    }
    map.nodes.get(terminalId)!.needsYou = true;
    if (terminalId !== task.id && !blockerMapDownstream(map, terminalId).some((entry) => entry.id === task.id)) link(terminalId, task.id);
  }
  return map;
}

export interface BlockerMapRoot {
  node: BlockerMapNode;
  /** How many blocked tasks wait behind it, directly or through others. */
  frees: number;
}

const byIdentifier = (a: BlockerMapNode, b: BlockerMapNode) =>
  (a.identifier ?? a.id).localeCompare(b.identifier ?? b.id, undefined, { numeric: true });

/** What holds work up with nothing holding it: the most work first. */
export function blockerMapRoots(map: BlockerMap): BlockerMapRoot[] {
  return [...map.nodes.values()]
    .filter((node) => !map.blockers.get(node.id)?.length)
    .map((node) => ({ node, frees: blockerMapDownstream(map, node.id).length }))
    .sort((a, b) => b.frees - a.frees || Number(b.node.needsYou) - Number(a.node.needsYou) || byIdentifier(a.node, b.node));
}

/** The one move by a person that frees the most blocked tasks, when a move frees any. */
export function blockerMapTopDecision(map: BlockerMap): BlockerMapRoot | null {
  let top: BlockerMapRoot | null = null;
  for (const node of map.nodes.values()) {
    if (!node.needsYou) continue;
    const frees = blockerMapDownstream(map, node.id).length;
    if (frees > 0 && (!top || frees > top.frees || (frees === top.frees && byIdentifier(node, top.node) < 0))) top = { node, frees };
  }
  return top;
}

export interface BlockerMapLayout {
  /** Column 0 holds what waits on nothing; `y` is in rows and may fall between two. */
  nodes: { id: string; col: number; y: number }[];
  edges: { from: string; to: string }[];
  cols: number;
  rows: number;
}

/**
 * Places the map in columns from left to right: a task stands one column after
 * the last of its blockers, level with them where there is room. With `focusId`
 * only that blocker and what waits behind it are placed.
 */
export function layoutBlockerMap(map: BlockerMap, focusId?: string): BlockerMapLayout {
  const kept = focusId
    ? new Set(map.nodes.has(focusId) ? [focusId, ...blockerMapDownstream(map, focusId).map((entry) => entry.id)] : [])
    : new Set(map.nodes.keys());
  const blockersOf = (id: string) => (id === focusId ? [] : (map.blockers.get(id) ?? []).filter((blocker) => kept.has(blocker)));
  const cols = new Map<string, number>();
  const open = new Set<string>();
  const colOf = (id: string): number => {
    const known = cols.get(id);
    if (known !== undefined) return known;
    // A relation that loops back counts as no blocker: every task still gets a column.
    if (open.has(id)) return -1;
    open.add(id);
    const col = Math.max(-1, ...blockersOf(id).map(colOf)) + 1;
    open.delete(id);
    cols.set(id, col);
    return col;
  };
  for (const id of kept) colOf(id);
  const frees = new Map([...kept].map((id) => [id, blockerMapDownstream(map, id).length]));
  const y = new Map<string, number>();
  const colCount = Math.max(-1, ...cols.values()) + 1;
  let rows = 0;
  for (let col = 0; col < colCount; col += 1) {
    const column = [...kept].filter((id) => cols.get(id) === col).map((id) => {
      const placed = blockersOf(id).map((blocker) => y.get(blocker)).filter((value): value is number => value !== undefined);
      return { id, wish: placed.length ? placed.reduce((sum, value) => sum + value, 0) / placed.length : 0 };
    });
    column.sort((a, b) =>
      (col === 0 ? frees.get(b.id)! - frees.get(a.id)! : a.wish - b.wish)
      || byIdentifier(map.nodes.get(a.id)!, map.nodes.get(b.id)!));
    let next = 0;
    for (const entry of column) {
      const at = col === 0 ? next : Math.max(entry.wish, next);
      y.set(entry.id, at);
      next = at + 1;
    }
    rows = Math.max(rows, next);
  }
  return {
    nodes: [...kept].map((id) => ({ id, col: cols.get(id)!, y: y.get(id)! })),
    edges: [...kept].flatMap((to) => blockersOf(to).map((from) => ({ from, to }))),
    cols: colCount,
    rows,
  };
}

export interface UnblockCascadeStep {
  id: string;
  /** Its place in the sequence, from 0: tasks nearer the cleared blocker come first. */
  step: number;
  assigneeAgentId: string | null;
}

/**
 * The blocked tasks that were freed between two reads: those that no longer
 * wait and whose blocker cleared, or that held a chain by themselves. A task
 * that left the list while its blockers still hold (cancelled, say) is not
 * counted. They come in the order the release travels along the chain.
 */
export function unblockCascadeSteps(previous: BlockerMap, next: BlockerMap): UnblockCascadeStep[] {
  const stillWaits = (id: string) => next.nodes.get(id)?.waiting === true;
  const left = new Set([...previous.nodes.values()].filter((node) => node.waiting && !stillWaits(node.id)).map((node) => node.id));
  if (left.size === 0) return [];
  const depth = new Map<string, number>();
  // Where the release starts: a blocker outside the list that is gone, and a blocked task that waited on nothing.
  let frontier: string[] = [];
  for (const node of previous.nodes.values()) {
    if (previous.blockers.get(node.id)?.length) continue;
    if (node.waiting ? left.has(node.id) : !next.nodes.has(node.id)) {
      frontier.push(node.id);
      if (node.waiting) depth.set(node.id, 0);
    }
  }
  const seen = new Set(frontier);
  for (let at = 1; frontier.length; at += 1) {
    const reached: string[] = [];
    for (const from of frontier) {
      for (const waiter of previous.waiters.get(from) ?? []) {
        if (seen.has(waiter) || !left.has(waiter)) continue;
        seen.add(waiter);
        depth.set(waiter, at);
        reached.push(waiter);
      }
    }
    frontier = reached;
  }
  return [...depth]
    .map(([id, at]) => ({ node: previous.nodes.get(id)!, at }))
    .sort((a, b) => a.at - b.at || byIdentifier(a.node, b.node))
    .map(({ node }, step) => ({ id: node.id, step, assigneeAgentId: node.assigneeAgentId }));
}
