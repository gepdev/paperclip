import type { Agent, CharacterState } from "@paperclipai/shared";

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

type FloorAgent = Pick<Agent, "id" | "name" | "status" | "spentMonthlyCents">;

export function agentFloorState(agent: Pick<Agent, "status">, live: boolean): AgentFloorState {
  if (live || agent.status === "running") return "running";
  if (agent.status === "error") return "error";
  if (agent.status === "paused" || agent.status === "pending_approval") return "paused";
  return "idle";
}

/**
 * What the character does: it gets ready while its run is queued, works while
 * it runs, and shows its result for a moment after a run that did not fail.
 */
export function agentFloorPose(pad: Pick<AgentFloorPad, "state" | "liveRunQueued">, justFinished: boolean): CharacterState {
  if (pad.state === "running") return pad.liveRunQueued ? "thinking" : "working";
  if (pad.state === "error") return "confused";
  if (pad.state === "paused") return "sleepy";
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
 * then errors, paused and idle, each group by spend. Cells fill from the
 * corner nearest the viewer, so the agents that matter now are never hidden
 * behind others.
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
