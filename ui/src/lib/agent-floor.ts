import { AGENT_ROLES, type Agent, type CharacterState } from "@paperclipai/shared";

/** What a pad on the agent floor shows, most urgent first. */
export const AGENT_FLOOR_STATES = ["running", "error", "paused", "idle"] as const;
export type AgentFloorState = (typeof AGENT_FLOOR_STATES)[number];

export interface AgentFloorPad {
  agent: Agent;
  state: AgentFloorState;
  /** Grid cell. The floor is seen corner-on: column 0 of the last row is the corner nearest the viewer. */
  col: number;
  row: number;
  /** 0..1 share of the tallest pad: the square root of the agent's spend this month over the largest spend. */
  rise: number;
  /** The task the agent is running now, when it has one. */
  liveIssueId: string | null;
  /** The agent's live run and whether it is still queued, when the caller knows them. */
  liveRunId: string | null;
  liveRunQueued: boolean;
}

/** A live run as the floor reads it. */
export interface AgentFloorRun {
  agentId: string;
  issueId?: string | null;
  id?: string;
  status?: string;
}

export interface AgentFloorLayout {
  pads: AgentFloorPad[];
  cols: number;
  rows: number;
}

type FloorAgent = Pick<Agent, "id" | "name" | "status" | "spentMonthlyCents"> & { role?: string | null };

/** A role's place among the roles: the order of the role list, a role outside it last. */
export function agentFloorRoleRank(role: string | null | undefined): number {
  const rank = (AGENT_ROLES as readonly string[]).indexOf(role ?? "");
  return rank < 0 ? AGENT_ROLES.length : rank;
}

/** The roles of the agents on the floor with how many agents each has, in the order of the role list. */
export function agentFloorRoles(pads: readonly { agent: { role?: string | null } }[]): { role: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const pad of pads) {
    if (pad.agent.role) counts.set(pad.agent.role, (counts.get(pad.agent.role) ?? 0) + 1);
  }
  return [...counts]
    .map(([role, count]) => ({ role, count }))
    .sort((a, b) => agentFloorRoleRank(a.role) - agentFloorRoleRank(b.role) || a.role.localeCompare(b.role));
}

export function agentFloorState(agent: Pick<Agent, "status">, live: boolean): AgentFloorState {
  if (live || agent.status === "running") return "running";
  if (agent.status === "error") return "error";
  if (agent.status === "paused" || agent.status === "pending_approval") return "paused";
  return "idle";
}

/**
 * What the character does: it gets ready while its run is queued, works while
 * it runs, looks up when a task of it was just freed, and shows its result for
 * a moment after a run that did not fail.
 */
export function agentFloorPose(pad: Pick<AgentFloorPad, "state" | "liveRunQueued">, justFinished: boolean, waking = false): CharacterState {
  if (pad.state === "running") return pad.liveRunQueued ? "thinking" : "working";
  if (pad.state === "error") return "confused";
  if (pad.state === "paused") return "sleepy";
  if (waking) return "listening";
  return justFinished ? "success" : "rest";
}

/**
 * What changed between two reads of the live runs: the agents whose run
 * ended, and the tasks that passed from one agent to another.
 */
export function agentFloorChanges(previous: readonly AgentFloorRun[], next: readonly AgentFloorRun[]): {
  finishedAgentIds: string[];
  handoffs: { issueId: string; fromAgentId: string; toAgentId: string }[];
} {
  const nextAgents = new Set(next.map((run) => run.agentId));
  const previousAgentByIssue = new Map<string, string>();
  for (const run of previous) if (run.issueId && !previousAgentByIssue.has(run.issueId)) previousAgentByIssue.set(run.issueId, run.agentId);
  const handoffs: { issueId: string; fromAgentId: string; toAgentId: string }[] = [];
  const seen = new Set<string>();
  for (const run of next) {
    if (!run.issueId || seen.has(run.issueId)) continue;
    seen.add(run.issueId);
    const from = previousAgentByIssue.get(run.issueId);
    // Only a real change of hands: the task is no longer with the agent that had it.
    if (from && from !== run.agentId && !next.some((other) => other.issueId === run.issueId && other.agentId === from)) {
      handoffs.push({ issueId: run.issueId, fromAgentId: from, toAgentId: run.agentId });
    }
  }
  return {
    finishedAgentIds: [...new Set(previous.map((run) => run.agentId))].filter((agentId) => !nextAgents.has(agentId)),
    handoffs,
  };
}

/** As square as the count allows: seen corner-on, a square floor is a balanced diamond. */
export function agentFloorGrid(count: number): { cols: number; rows: number } {
  if (count <= 0) return { cols: 0, rows: 0 };
  const cols = Math.ceil(Math.sqrt(count));
  return { cols, rows: Math.ceil(count / cols) };
}

/** The cells of a grid from the corner nearest the viewer outward, one diagonal after the other. */
export function agentFloorCells(cols: number, rows: number): { col: number; row: number }[] {
  const cells: { col: number; row: number; distance: number }[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) cells.push({ col, row, distance: col + (rows - 1 - row) });
  }
  return cells
    .sort((a, b) => a.distance - b.distance || a.col - b.col)
    .map(({ col, row }) => ({ col, row }));
}

/**
 * Places every agent that can still work on the floor: running agents first,
 * then errors, paused and idle. Within each of these the agents of one role
 * stand next to each other, by spend. Cells fill from the corner nearest the
 * viewer, so the agents that matter now are never hidden behind others.
 */
export function layoutAgentFloor<A extends FloorAgent>(
  agents: readonly A[],
  liveRuns: readonly AgentFloorRun[],
): { pads: (Omit<AgentFloorPad, "agent"> & { agent: A })[]; cols: number; rows: number } {
  const liveIssueByAgent = new Map<string, string | null>();
  const liveRunByAgent = new Map<string, AgentFloorRun>();
  for (const run of liveRuns) {
    if (!liveIssueByAgent.get(run.agentId)) liveIssueByAgent.set(run.agentId, run.issueId ?? null);
    // A running run tells more about the agent than one still queued behind it.
    const known = liveRunByAgent.get(run.agentId);
    if (!known || (known.status === "queued" && run.status !== "queued")) liveRunByAgent.set(run.agentId, run);
  }
  const present = agents.filter((agent) => agent.status !== "terminated");
  const maxSpend = Math.max(0, ...present.map((agent) => agent.spentMonthlyCents ?? 0));
  const ordered = present
    .map((agent) => ({ agent, state: agentFloorState(agent, liveIssueByAgent.has(agent.id)) }))
    .sort((a, b) =>
      AGENT_FLOOR_STATES.indexOf(a.state) - AGENT_FLOOR_STATES.indexOf(b.state)
      || agentFloorRoleRank(a.agent.role) - agentFloorRoleRank(b.agent.role)
      || (a.agent.role ?? "").localeCompare(b.agent.role ?? "")
      || (b.agent.spentMonthlyCents ?? 0) - (a.agent.spentMonthlyCents ?? 0)
      || a.agent.name.localeCompare(b.agent.name));
  const { cols, rows } = agentFloorGrid(ordered.length);
  const cells = agentFloorCells(cols, rows);
  return {
    cols,
    rows,
    pads: ordered.map(({ agent, state }, index) => ({
      agent,
      state,
      col: cells[index]!.col,
      row: cells[index]!.row,
      rise: maxSpend > 0 ? Math.sqrt(Math.max(0, agent.spentMonthlyCents ?? 0) / maxSpend) : 0,
      liveIssueId: liveIssueByAgent.get(agent.id) ?? null,
      liveRunId: liveRunByAgent.get(agent.id)?.id ?? null,
      liveRunQueued: liveRunByAgent.get(agent.id)?.status === "queued",
    })),
  };
}

/**
 * Where a point of the floor lands on screen, relative to the floor's centre.
 * `x` and `y` are measured from the centre of the floor plane, `z` is the
 * height above it; the floor is turned 45° and tilted back by `tiltDegrees`,
 * with no perspective. Mirrors `rotateX(tilt) rotateZ(-45deg)` in the styles,
 * so flat overlays (the name labels) can sit exactly over the 3D scene.
 */
export function projectAgentFloorPoint(x: number, y: number, z: number, tiltDegrees: number): { x: number; y: number } {
  const tilt = (tiltDegrees * Math.PI) / 180;
  const turnedX = (x + y) / Math.SQRT2;
  const turnedY = (y - x) / Math.SQRT2;
  return { x: turnedX, y: turnedY * Math.cos(tilt) - z * Math.sin(tilt) };
}

/**
 * Where a project's tower stands in the lane behind the agents: the corner
 * farthest from the viewer, or a place along one of the two back edges,
 * counted from that corner.
 */
export interface AgentFloorTowerSlot {
  side: "corner" | "left" | "right";
  index: number;
}

/** A project as the floor reads it: a row of `rankActiveProjects`. */
export interface AgentFloorProjectRow {
  project: { id: string; name: string };
  counts: { done: number };
  total: number;
  liveCount: number;
}

export interface AgentFloorTower<R extends AgentFloorProjectRow = AgentFloorProjectRow> {
  row: R;
  slot: AgentFloorTowerSlot;
  /** 0..1 share of the tallest tower: the square root of the project's task count over the largest. */
  size: number;
  /** 0..1 share of the project's tasks that are done: the solid part of the tower. */
  doneShare: number;
}

export const AGENT_FLOOR_MAX_TOWERS = 5;

/**
 * Stands the projects in progress behind the agents, the largest in the far
 * corner and the others outward on alternating sides. Size, not activity,
 * decides the place: a tower then stays put while work moves, and no tower
 * hides a taller one's name. Takes the rows in order of activity and keeps as
 * many as the two back edges hold.
 */
export function layoutAgentFloorTowers<R extends AgentFloorProjectRow>(
  rows: readonly R[],
  cols: number,
  gridRows: number,
): AgentFloorTower<R>[] {
  if (cols <= 0 || gridRows <= 0) return [];
  const kept = rows
    .slice(0, Math.min(AGENT_FLOOR_MAX_TOWERS, cols + gridRows + 1))
    .sort((a, b) => b.total - a.total || a.project.name.localeCompare(b.project.name));
  const maxTotal = Math.max(1, ...kept.map((row) => row.total));
  const next = { left: 0, right: 0 };
  return kept.map((row, index) => {
    let slot: AgentFloorTowerSlot = { side: "corner", index: 0 };
    if (index > 0) {
      const preferred = index % 2 === 1 ? "left" : "right";
      const other = preferred === "left" ? "right" : "left";
      const room = { left: cols, right: gridRows };
      const side = next[preferred] < room[preferred] ? preferred : other;
      slot = { side, index: next[side] };
      next[side] += 1;
    }
    return {
      row,
      slot,
      size: Math.sqrt(Math.max(0, row.total) / maxTotal),
      doneShare: row.total > 0 ? Math.min(1, Math.max(0, row.counts.done / row.total)) : 0,
    };
  });
}

/** The floor plane in pixels: agent cells of `pitch`, behind them a lane of `lane` for the towers. */
export interface AgentFloorPlane {
  pitch: number;
  lane: number;
  cols: number;
  rows: number;
}

/** The centre of an agent's cell, from the plane's top-left corner. */
export function agentFloorCellCentre(plane: AgentFloorPlane, col: number, row: number): { x: number; y: number } {
  return { x: (col + 0.5) * plane.pitch, y: plane.lane + (row + 0.5) * plane.pitch };
}

/** The centre of a tower's place in the lane, from the plane's top-left corner. */
export function agentFloorTowerCentre(plane: AgentFloorPlane, slot: AgentFloorTowerSlot): { x: number; y: number } {
  const edge = plane.cols * plane.pitch;
  if (slot.side === "left") return { x: edge - (slot.index + 0.5) * plane.pitch, y: plane.lane / 2 };
  if (slot.side === "right") return { x: edge + plane.lane / 2, y: plane.lane + (slot.index + 0.5) * plane.pitch };
  return { x: edge + plane.lane / 2, y: plane.lane / 2 };
}

/**
 * The line from an agent's pad to its project's tower. It leaves the pad for
 * the nearest line between cells and follows those lines to the lane, so it
 * never runs under another agent. `shift` moves the shared stretches aside:
 * lines to different towers then lie next to each other, not on top.
 */
export function agentFloorConduit(
  plane: AgentFloorPlane,
  cell: { col: number; row: number },
  slot: AgentFloorTowerSlot,
  shift = 0,
): { x: number; y: number }[] {
  const from = agentFloorCellCentre(plane, cell.col, cell.row);
  const to = agentFloorTowerCentre(plane, slot);
  const points = [from];
  if (slot.side === "right") {
    const between = plane.lane + (to.y > from.y ? cell.row + 1 : cell.row) * plane.pitch + shift;
    const edge = plane.cols * plane.pitch + shift;
    points.push({ x: from.x, y: between }, { x: edge, y: between }, { x: edge, y: to.y });
  } else {
    const between = (to.x > from.x ? cell.col + 1 : cell.col) * plane.pitch + shift;
    const edge = plane.lane + shift;
    points.push({ x: between, y: from.y }, { x: between, y: edge }, { x: to.x, y: edge });
  }
  points.push(to);
  return points.filter((point, index) => index === 0 || point.x !== points[index - 1]!.x || point.y !== points[index - 1]!.y);
}

const TEAM_STATUSES = new Set(["in_progress", "in_review", "blocked", "todo"]);

/**
 * The agents on each project: those running one of its tasks now and those an
 * open task of it is assigned to.
 */
export function agentFloorProjectTeams(
  issues: readonly { id: string; projectId: string | null; status: string; assigneeAgentId?: string | null }[],
  liveRuns: readonly AgentFloorRun[],
): Map<string, Set<string>> {
  const teams = new Map<string, Set<string>>();
  const projectByIssue = new Map<string, string>();
  const join = (projectId: string, agentId: string) => {
    const team = teams.get(projectId);
    if (team) team.add(agentId);
    else teams.set(projectId, new Set([agentId]));
  };
  for (const issue of issues) {
    if (!issue.projectId) continue;
    projectByIssue.set(issue.id, issue.projectId);
    if (issue.assigneeAgentId && TEAM_STATUSES.has(issue.status)) join(issue.projectId, issue.assigneeAgentId);
  }
  for (const run of liveRuns) {
    const projectId = run.issueId ? projectByIssue.get(run.issueId) : undefined;
    if (projectId) join(projectId, run.agentId);
  }
  return teams;
}
