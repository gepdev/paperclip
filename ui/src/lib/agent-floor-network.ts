import type { Agent, Issue, Project } from "@paperclipai/shared";
import { agentFloorState, type AgentFloorRun, type AgentFloorState } from "./agent-floor";
import { NETWORK_MAX_PROJECTS } from "./agent-floor-network-scene";
import { rankActiveProjects } from "./dashboard-active-projects";
import { blockerMapDownstream, blockerMapRoots, buildBlockerMap, type BlockedTask, type BlockerMapNode } from "./unblock-cascade";

// What the network view of the agent floor shows, read from the board's own data: the agents, up to six
// projects with a dot per task, who runs what, and what holds work up. The scene draws it, the lists say it.

export interface NetworkTask {
  id: string;
  key: string | null;
  title: string;
  state: string;
  /** The agent that owns it. */
  assignee: string | null;
  /** A person owns it. */
  withPerson: boolean;
  /** The open tasks it waits for. */
  blockedBy: string[];
}
export interface NetworkProject { id: string; name: string; color: string; tasks: NetworkTask[] }
export interface NetworkAgent {
  id: string;
  name: string;
  role: string;
  status: AgentFloorState;
  /** Since when an agent in error has stood still: the end of its last run. */
  errorAt: number | null;
  errorReason: string | null;
}
export interface NetworkRun { agentId: string; taskId: string | null; startedAt: number | null }
export interface NetworkWait { task: NetworkTask; project: { id: string; name: string } | null; hours: number }

/** Something that holds work up: a task others wait for, a blocked task with nothing in its way, or an agent in error. */
export interface NetworkCause {
  id: string;
  kind: "task" | "agent";
  task: NetworkTask | null;
  agent: NetworkAgent | null;
  project: { id: string; name: string } | null;
  run: NetworkRun | null;
  /** Nobody is on it: it moves only when a person acts. */
  open: boolean;
  /** What waits for it, the longest first. */
  behind: NetworkWait[];
  /** How long all of that has waited, added up. */
  hours: number;
}

export interface NetworkData {
  agents: NetworkAgent[];
  /** The projects in the picture. */
  projects: NetworkProject[];
  /** How many projects with tasks are not in it. */
  unshown: number;
  runs: NetworkRun[];
  causes: NetworkCause[];
}

type FloorIssue = Pick<Issue, "id" | "projectId" | "status" | "updatedAt" | "assigneeAgentId"> & Partial<Pick<Issue, "identifier" | "title" | "assigneeUserId">>;
/** A blocked task as the task list returns it with `includeBlockedBy`. */
export type NetworkBlockedTask = BlockedTask & Pick<Issue, "projectId" | "updatedAt"> & Partial<Pick<Issue, "assigneeUserId" | "blockedTransitionAt">>;
type FloorAgent = Pick<Agent, "id" | "name" | "status" | "role"> & Partial<Pick<Agent, "lastHeartbeatAt" | "updatedAt" | "errorReason">>;
type FloorRun = AgentFloorRun & { startedAt?: string | null; createdAt?: string };

const NO_COLOR = "#8b93b8";
const HOUR = 3_600_000;
const timeOf = (value: Date | string | null | undefined): number | null => {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? time : null;
};
const hoursSince = (at: number | null, now: number) => (at === null ? 0 : Math.max(0, now - at) / HOUR);

/**
 * `dealt` holds the causes the viewer has just acted on: they count as taken
 * until the board itself says so.
 */
export function buildNetworkData({ agents, issues, projects, liveRuns, blocked, dealt, now }: {
  agents: readonly FloorAgent[];
  issues: readonly FloorIssue[];
  projects: readonly Project[];
  liveRuns: readonly FloorRun[];
  blocked: readonly NetworkBlockedTask[];
  dealt?: ReadonlySet<string>;
  now: number;
}): NetworkData {
  const runs: NetworkRun[] = liveRuns.map((run) => ({ agentId: run.agentId, taskId: run.issueId ?? null, startedAt: timeOf(run.startedAt ?? run.createdAt) }));
  const runByTask = new Map(runs.flatMap((run) => (run.taskId ? [[run.taskId, run] as const] : [])));
  const runningAgents = new Set(runs.map((run) => run.agentId));
  const network: NetworkAgent[] = agents.filter((agent) => agent.status !== "terminated").map((agent) => {
    const status = agentFloorState(agent, runningAgents.has(agent.id));
    return {
      id: agent.id,
      name: agent.name,
      role: agent.role ?? "",
      status,
      errorAt: status === "error" ? timeOf(agent.lastHeartbeatAt) ?? timeOf(agent.updatedAt) : null,
      errorReason: status === "error" ? agent.errorReason?.trim() || null : null,
    };
  });

  // The list of blocked tasks knows what each waits for and since when. A blocked task
  // that the index leaves out joins its project from there.
  const waiting = blocked.filter((task) => task.status === "blocked");
  const map = buildBlockerMap(waiting);
  const waitingById = new Map(waiting.map((task) => [task.id, task]));
  const known = new Set(issues.map((issue) => issue.id));
  const rows: FloorIssue[] = [...issues, ...waiting.filter((task) => !known.has(task.id))];
  const tasks = new Map<string, NetworkTask>();
  const tasksByProject = new Map<string, NetworkTask[]>();
  const projectIdOf = new Map<string, string>();
  for (const issue of rows) {
    const task: NetworkTask = {
      id: issue.id,
      key: issue.identifier ?? null,
      title: issue.title ?? "Untitled task",
      state: issue.status,
      assignee: issue.assigneeAgentId ?? null,
      withPerson: !!issue.assigneeUserId,
      blockedBy: map.blockers.get(issue.id) ?? [],
    };
    tasks.set(task.id, task);
    if (!issue.projectId) continue;
    projectIdOf.set(task.id, issue.projectId);
    const list = tasksByProject.get(issue.projectId);
    if (list) list.push(task);
    else tasksByProject.set(issue.projectId, [task]);
  }
  const projectById = new Map(projects.map((project) => [project.id, project]));
  const projectOf = (taskId: string) => {
    const project = projectById.get(projectIdOf.get(taskId) ?? "");
    return project ? { id: project.id, name: project.name } : null;
  };
  const personHeld = new Set(waiting.flatMap((task) => (task.blockedBy ?? []).filter((entry) => entry.assigneeUserId).map((entry) => entry.id)));
  /** A blocker that no list of this page holds is known by the name its relation carries. */
  const taskOf = (node: BlockerMapNode): NetworkTask => tasks.get(node.id) ?? {
    id: node.id,
    key: node.identifier,
    title: node.title,
    state: node.status?.status ?? "todo",
    assignee: node.assigneeAgentId,
    withPerson: personHeld.has(node.id),
    blockedBy: [],
  };

  // ── What holds work up ──
  const causes: NetworkCause[] = [];
  const reached = new Set<string>();
  const addCause = (node: BlockerMapNode) => {
    const ids = [...(node.waiting ? [node.id] : []), ...blockerMapDownstream(map, node.id).map((entry) => entry.id)].filter((id) => waitingById.has(id));
    for (const id of ids) reached.add(id);
    const behind = ids
      .map((id) => {
        const source = waitingById.get(id)!;
        return { task: tasks.get(id)!, project: projectOf(id), hours: hoursSince(timeOf(source.blockedTransitionAt) ?? timeOf(source.updatedAt), now) };
      })
      .sort((a, b) => b.hours - a.hours);
    if (!behind.length) return;
    const run = runByTask.get(node.id) ?? null;
    // The board says of a blocked task whether something is already moving what it waits for.
    const covered = !node.needsYou && ids.every((id) => waitingById.get(id)!.blockerAttention?.state === "covered");
    causes.push({
      id: node.id,
      kind: "task",
      task: taskOf(node),
      agent: null,
      project: projectOf(node.id),
      run,
      open: !run && !covered && !dealt?.has(node.id),
      behind,
      hours: behind.reduce((sum, entry) => sum + entry.hours, 0),
    });
  };
  for (const { node } of blockerMapRoots(map)) addCause(node);
  // Tasks that wait for each other in a circle have no first one: the one that has waited longest stands for the circle.
  const circled = waiting
    .filter((task) => !reached.has(task.id))
    .sort((a, b) => (timeOf(a.blockedTransitionAt) ?? 0) - (timeOf(b.blockedTransitionAt) ?? 0));
  for (const task of circled) if (!reached.has(task.id)) addCause(map.nodes.get(task.id)!);

  for (const agent of network) {
    if (agent.status !== "error") continue;
    const hours = hoursSince(agent.errorAt, now);
    const behind = [...tasks.values()]
      .filter((task) => task.state === "in_progress" && task.assignee === agent.id && !runByTask.has(task.id))
      .map((task) => ({ task, project: projectOf(task.id), hours }));
    causes.push({ id: agent.id, kind: "agent", task: null, agent, project: null, run: null, open: !dealt?.has(agent.id), behind, hours: hours * behind.length });
  }
  causes.sort((a, b) => Number(b.open) - Number(a.open) || b.hours - a.hours || a.id.localeCompare(b.id));

  // ── The projects in the picture: those where something waits or runs, then those in progress, then the latest finished ──
  const live = projects.filter((project) => !project.archivedAt && tasksByProject.get(project.id)?.some((task) => task.state !== "cancelled"));
  const ranked = rankActiveProjects(live, rows, new Set(runByTask.keys()), live.length).map((row) => row.project.id);
  const stuck = new Set(causes.flatMap((cause) => [cause.project?.id, ...cause.behind.map((entry) => entry.project?.id)]));
  const latest = new Map<string, number>();
  for (const row of rows) if (row.projectId) latest.set(row.projectId, Math.max(latest.get(row.projectId) ?? 0, timeOf(row.updatedAt) ?? 0));
  const place = (project: Project) => {
    const rank = ranked.indexOf(project.id);
    return stuck.has(project.id) ? -1 : rank < 0 ? ranked.length : rank;
  };
  const shown = [...live]
    .sort((a, b) => place(a) - place(b) || (latest.get(b.id) ?? 0) - (latest.get(a.id) ?? 0) || a.name.localeCompare(b.name))
    .slice(0, NETWORK_MAX_PROJECTS);
  return {
    agents: network,
    projects: shown.map((project) => ({
      id: project.id,
      name: project.name,
      color: /^#[0-9a-f]{6}$/i.test(project.color ?? "") ? project.color! : NO_COLOR,
      tasks: tasksByProject.get(project.id) ?? [],
    })),
    unshown: live.length - shown.length,
    runs,
    causes,
  };
}

/** How many tasks each agent has open, in the projects of the picture. */
export function networkOpenTasks(data: NetworkData): Map<string, number> {
  const open = new Map<string, number>();
  for (const project of data.projects) {
    for (const task of project.tasks) {
      if (task.assignee && task.state !== "done" && task.state !== "cancelled") open.set(task.assignee, (open.get(task.assignee) ?? 0) + 1);
    }
  }
  return open;
}

/** Who could take a task: those who are free, its owner first, then those of the owner's role, then whoever has least to do. */
export function networkFreeAgents(data: NetworkData, task: NetworkTask, taken: ReadonlySet<string> = new Set()): NetworkAgent[] {
  const role = data.agents.find((agent) => agent.id === task.assignee)?.role;
  const open = networkOpenTasks(data);
  return data.agents
    .filter((agent) => agent.status === "idle" && !taken.has(agent.id))
    .sort((a, b) =>
      Number(b.id === task.assignee) - Number(a.id === task.assignee)
      || Number(b.role === role) - Number(a.role === role)
      || (open.get(a.id) ?? 0) - (open.get(b.id) ?? 0)
      || a.name.localeCompare(b.name));
}

/**
 * What the board is told when an agent is put on a task. A new owner is woken
 * by the assignment, and an owner whose task leaves the backlog or its blocked
 * state by that change; an owner who already has it as open work is woken by
 * a call of its own (`wake`).
 */
export function networkAssignment(task: NetworkTask, agentId: string): { update: Record<string, unknown> | null; wake: boolean } {
  const opens = task.state === "backlog" || task.state === "blocked";
  const sameOwner = task.assignee === agentId && !task.withPerson;
  const update = {
    ...(sameOwner ? {} : { assigneeAgentId: agentId, assigneeUserId: null }),
    ...(opens ? { status: "todo" } : {}),
  };
  return { update: Object.keys(update).length ? update : null, wake: sameOwner && !opens };
}

/** Whether the card proposes an agent for it. A review, and what a person holds, are that person's to decide. */
export const networkCanAssign = (task: NetworkTask) => task.state !== "in_review" && !task.withPerson;

/** A length of time in words short enough for a label. */
export function networkSpan(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  return hours < 72 ? `${Math.round(hours)} h` : `${Math.round(hours / 24)} days`;
}
