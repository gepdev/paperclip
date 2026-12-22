import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Box, Orbit, Waypoints } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { AGENT_ROLE_LABELS, type Agent, type CharacterState, type Issue, type Project } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { issuesApi } from "../api/issues";
import type { LiveRunForIssue } from "../api/heartbeats";
import {
  AGENT_FLOOR_MAX_TOWERS,
  AGENT_FLOOR_STATES,
  agentFloorChanges,
  agentFloorConduit,
  agentFloorPose,
  agentFloorProjectTeams,
  agentFloorRoles,
  agentFloorTowerCentre,
  layoutAgentFloor,
  layoutAgentFloorTowers,
  projectAgentFloorPoint,
  type AgentFloorPad,
  type AgentFloorRun,
  type AgentFloorState,
  type AgentFloorTower,
} from "../lib/agent-floor";
import { UNBLOCK_STEP_MS } from "../hooks/useUnblockCascade";
import { rankActiveProjects, type ActiveProjectRow } from "../lib/dashboard-active-projects";
import { queryKeys } from "../lib/queryKeys";
import { getAgentIcon } from "../lib/agent-icons";
import { agentStatusVar } from "../lib/status-colors";
import { agentUrl, formatCents, projectUrl } from "../lib/utils";
import { AgentRunCard } from "./ActiveAgentsPanel";
import { describeProjectWork } from "./ActiveProjectsPanel";
import { AgentAvatar } from "./AgentAvatar";
import { ProjectTile } from "./ProjectTile";
import { useLiveRunTranscripts } from "./transcript/useLiveRunTranscripts";

// Scene geometry, in CSS pixels at full size. The floor is tilted and turned
// 45°, so its plane is (width + depth) / √2 wide on screen.
const PITCH = 88;
const PAD = 64;
const TILT_DEGREES = 58;
const MIN_RISE = 4;
const MAX_RISE = 44;
const AVATAR = 48;
const TILT = (TILT_DEGREES * Math.PI) / 180;
// The character stands a little toward the viewer from the pad's centre (see .agent-floor-figure).
const FIGURE_ANCHOR = 0.42;
// An agent's own icon is a badge at its character's shoulder (see .agent-floor-badge): from the foot,
// this far aside and up. At the foot it would lie over the head of the agent that stands in front.
const BADGE_ASIDE = 20;
const BADGE_RISE = 38;
// The projects stand in a lane behind the agents, along the two back edges.
const LANE = 64;
const TOWER = 40;
const MIN_TOWER = 44;
const MAX_TOWER = 120;
/** A tower never looks empty: a project with nothing done still has a base. */
const MIN_TOWER_DONE = 3;
/** Half a tower's top as seen on screen: a diamond this far across and this far up and down. */
const TOWER_HALF_WIDTH = TOWER / Math.SQRT2;
const TOWER_HALF_HEIGHT = TOWER_HALF_WIDTH * Math.cos(TILT);
// A chip names a project beside its tower (see .agent-floor-chip).
const CHIP_HEIGHT = 16;
const CHIP_GAP = 4;
const CHIP_MAX_WIDTH = 144;
/** How far apart the lines to different towers lie where they share a stretch. */
const CONDUIT_GAP = 4;
// The floor is a slab that hovers over a grid (see .agent-floor-grid): how thick it is, how far
// below it the grid lies, and how many cells the grid reaches past each edge of the floor.
const SLAB = 8;
const GRID_DROP = 40;
const GRID_REACH = 6 * PITCH;
/**
 * The lights that run along the grid's lines, each beside one edge of the floor: "x" runs along
 * the rows and "y" along the columns, before or after the floor on the other axis, that many
 * lines out. One that heads "back" runs the other way. Those behind the floor stand further
 * out: the floor hides the grid close to its two back edges.
 */
const GRID_TRACES = [
  { axis: "y", side: "before", lines: 1, seconds: 8, delay: 0, back: false },
  { axis: "x", side: "after", lines: 1, seconds: 9, delay: -5, back: true },
  { axis: "x", side: "before", lines: 3, seconds: 10, delay: -2, back: false },
  { axis: "y", side: "after", lines: 3, seconds: 11, delay: -7, back: true },
] as const;
const GRID_TRACE_LENGTH = 2 * PITCH;
/** How far past the floor a light starts and ends its run. */
const GRID_TRACE_LEAD = 3 * PITCH;

function padRise(pad: AgentFloorPad): number {
  return Math.round(MIN_RISE + pad.rise * (MAX_RISE - MIN_RISE));
}

// How long a character shows a finished run, and how long a task takes to change hands (see .agent-floor-handoff).
const FINISHED_POSE_MS = 6_000;
const HANDOFF_MS = 1_200;
const PEEK_MAX_CHUNKS = 40;

const stateLabel: Record<AgentFloorState, string> = { running: "Running", error: "Error", paused: "Paused", idle: "Idle" };

export type FloorRun = AgentFloorRun | LiveRunForIssue;
const isLiveRun = (run: FloorRun | undefined): run is LiveRunForIssue => !!run && typeof run.id === "string" && "agentName" in run;
export type FloorIssue = Pick<Issue, "id" | "projectId" | "status" | "updatedAt" | "assigneeAgentId"> & Partial<Pick<Issue, "identifier" | "title" | "assigneeUserId">>;
type FloorTower = AgentFloorTower<ActiveProjectRow>;
/** A task on its way: to the agent that takes it over, or to its project when the run that worked on it ends. */
export type FloorToken = { key: string; fromAgentId: string; toAgentId?: string; toProjectId?: string };

// The floor has three views of the same agents: the isometric floor, and two drawn with WebGL, each loaded when it
// is first shown: an orbit (AgentFloorOrbit.tsx) and a network (AgentFloorNetwork.tsx). The choice is the person's and is kept.
const AgentFloorOrbit = lazy(() => import("./AgentFloorOrbit"));
const AgentFloorNetwork = lazy(() => import("./AgentFloorNetwork"));
const VIEW_STORAGE_KEY = "paperclip.agentFloorView";
const FLOOR_VIEWS = [
  { value: "floor", label: "Floor", icon: Box },
  { value: "orbit", label: "Orbit", icon: Orbit },
  { value: "network", label: "Network", icon: Waypoints },
] as const;
type FloorView = (typeof FLOOR_VIEWS)[number]["value"];

function storedFloorView(): FloorView {
  try {
    const stored = window.localStorage.getItem(VIEW_STORAGE_KEY);
    return FLOOR_VIEWS.find((view) => view.value === stored)?.value ?? "floor";
  } catch {
    return "floor";
  }
}

const projectColor = (project: Pick<Project, "color">) => project.color ?? "var(--muted-foreground)";

export function agentFloorPadLabel(pad: AgentFloorPad, issueTitle: string | undefined, project: Project | undefined, waking: boolean): string {
  const parts = [`${pad.agent.name}: ${stateLabel[pad.state].toLowerCase()}`];
  if (waking) parts.push("a blocked task of it was just freed");
  if (pad.state === "running" && issueTitle) parts.push(`working on ${issueTitle}`);
  if (pad.state === "running" && project) parts.push(`project ${project.name}`);
  parts.push(`${formatCents(pad.agent.spentMonthlyCents ?? 0)} spent this month`);
  return parts.join(", ");
}

const roleLabel = (role: string) => (AGENT_ROLE_LABELS as Record<string, string>)[role] ?? role;

/** The model an agent is set to run on, when its adapter names one. */
function agentModel(agent: Pick<Agent, "adapterConfig">): string | null {
  const model = agent.adapterConfig?.model;
  return typeof model === "string" && model.trim() ? model.trim() : null;
}

/** "2 agents": the count with its noun. */
const agentCount = (count: number) => `${count} agent${count === 1 ? "" : "s"}`;

const agentsWorkingNow = (row: ActiveProjectRow) => (row.liveCount > 0 ? `${agentCount(row.liveCount)} working on it now` : null);

/** What a project's tower or sphere is called: its name, its work, and who is on it now. */
export function agentFloorTowerLabel(row: ActiveProjectRow): string {
  return [`${row.project.name}: ${describeProjectWork(row)}`, agentsWorkingNow(row)].filter(Boolean).join(", ");
}

/** What the tooltip of an agent says: who it is, its state and task, and its spend. */
export function AgentFloorPadTip({ pad, issueTitle, project }: { pad: AgentFloorPad; issueTitle: string | undefined; project?: Project }) {
  const { agent, state } = pad;
  // What tells it apart from the others: its role and the model it runs on.
  const identity = [agent.role ? roleLabel(agent.role) : null, agentModel(agent)].filter(Boolean).join(" · ");
  return (
    <div className="space-y-0.5 text-left">
      <div className="font-semibold">{agent.name}</div>
      {agent.title ? <div className="opacity-70">{agent.title}</div> : null}
      {identity ? <div className="opacity-70">{identity}</div> : null}
      <div className="flex items-center gap-1.5">
        <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: `var(${agentStatusVar[state]})` }} />
        {stateLabel[state]}
        {state === "running" && issueTitle ? <span className="max-w-56 truncate opacity-70">· {issueTitle}</span> : null}
      </div>
      {state === "running" && project ? (
        <div className="flex items-center gap-1.5">
          <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: projectColor(project) }} />
          <span className="max-w-56 truncate">{project.name}</span>
        </div>
      ) : null}
      <div>
        <span className="font-semibold tabular-nums">{formatCents(agent.spentMonthlyCents ?? 0)}</span>
        <span className="opacity-70"> spent this month</span>
      </div>
    </div>
  );
}

/** What the tooltip of a project says: its work, and the agents on it. */
export function AgentFloorTowerTip({ row, teamSize }: { row: ActiveProjectRow; teamSize: number }) {
  return (
    <div className="space-y-0.5 text-left">
      <div className="font-semibold">{row.project.name}</div>
      <div className="opacity-70">{describeProjectWork(row)}</div>
      <div>{[agentsWorkingNow(row), teamSize > 0 ? `${agentCount(teamSize)} on open tasks` : null].filter(Boolean).join(" · ") || "No agent on it now"}</div>
    </div>
  );
}

/** The live transcript of one run, in the card the dashboard already uses for runs. */
function AgentFloorPeek({ companyId, run, onClose }: { companyId: string; run: LiveRunForIssue; onClose: () => void }) {
  const runs = useMemo(() => [run], [run]);
  const { transcriptByRun, hasOutputForRun } = useLiveRunTranscripts({ runs, companyId, maxChunksPerRun: PEEK_MAX_CHUNKS });
  const issue = useQuery({
    queryKey: queryKeys.issues.detail(run.issueId ?? "none"),
    queryFn: () => issuesApi.get(run.issueId!),
    enabled: !!run.issueId,
  });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{run.agentName}</DialogTitle>
        <AgentRunCard
          companyId={companyId}
          run={run}
          issue={issue.data}
          transcript={transcriptByRun.get(run.id)}
          hasOutput={hasOutputForRun(run.id)}
          showTranscript
          issueLoadFailed={issue.isError}
        />
      </DialogContent>
    </Dialog>
  );
}

/** The handlers that tell the floor a pad or tower has the pointer or the keyboard. */
function attention(onAttention: ((on: boolean) => void) | undefined) {
  if (!onAttention) return {};
  return {
    onMouseEnter: () => onAttention(true),
    onMouseLeave: () => onAttention(false),
    onFocus: () => onAttention(true),
    onBlur: () => onAttention(false),
  };
}

function FloorPad({ pad, pose, issueTitle, project, dim, wakeDelay, onPeek, onAttention }: {
  pad: AgentFloorPad;
  pose: CharacterState;
  /** A blocked task of the agent was just freed: when the release reaches it, in milliseconds. */
  wakeDelay?: number;
  issueTitle: string | undefined;
  /** The project of the task the agent is running. */
  project?: Project;
  /** Stepped back while the floor shows another project's team or another role. */
  dim?: boolean;
  /** Opens the agent's live transcript; absent when it has no run to show. */
  onPeek?: () => void;
  onAttention?: (on: boolean) => void;
}) {
  const { agent, state } = pad;
  const style = {
    "--pad-col": pad.col,
    "--pad-row": pad.row,
    "--pad-rise": `${padRise(pad)}px`,
    "--pad-color": `var(${agentStatusVar[state]})`,
    ...(wakeDelay !== undefined ? { "--wake-delay": `${wakeDelay}ms` } : {}),
  } as CSSProperties;
  const waking = wakeDelay !== undefined;
  const shared = {
    className: "agent-floor-pad",
    "data-state": state,
    "data-pose": pose,
    "data-dim": dim ? "true" : undefined,
    "data-waking": waking ? "true" : undefined,
    style,
    ...attention(onAttention),
  };
  const faces = (
    <>
      <span className="agent-floor-face agent-floor-left" />
      <span className="agent-floor-face agent-floor-front" />
      <span className="agent-floor-face agent-floor-top" />
      <span className="agent-floor-figure">
        <AgentAvatar agent={agent} size={AVATAR} pose={pose} muted={state === "paused"} loading="eager" />
      </span>
    </>
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {onPeek ? (
          <button type="button" {...shared} aria-label={`${agentFloorPadLabel(pad, issueTitle, project, waking)}. Show the live transcript`} onClick={onPeek}>
            {faces}
          </button>
        ) : (
          <Link to={agentUrl(agent)} {...shared} aria-label={agentFloorPadLabel(pad, issueTitle, project, waking)}>
            {faces}
          </Link>
        )}
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        <AgentFloorPadTip pad={pad} issueTitle={issueTitle} project={project} />
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * A project in progress as a tower: as tall as the project is large, solid up
 * to the share of its tasks that are done and an outline above. It leads to
 * the project.
 */
function FloorProjectTower({ tower, centre, full, done, teamSize, focus, tooltipOffset, onAttention }: {
  tower: FloorTower;
  /** Where it stands on the floor plane, and its heights, in pixels. */
  centre: { x: number; y: number };
  full: number;
  done: number;
  /** The agents running its tasks or holding an open one. */
  teamSize: number;
  /** "on" while the floor shows this project, "off" while it shows another. */
  focus: "on" | "off" | undefined;
  /** From the tower's foot, where the tooltip is anchored, to its top on screen. */
  tooltipOffset: number;
  onAttention: (on: boolean) => void;
}) {
  const { row } = tower;
  const { project } = row;
  const style = {
    "--tower-x": `${centre.x}px`,
    "--tower-y": `${centre.y}px`,
    "--tower-full": `${full}px`,
    "--tower-done": `${done}px`,
    "--tower-color": projectColor(project),
  } as CSSProperties;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to={projectUrl(project)}
          className="agent-floor-tower"
          data-live={row.liveCount > 0 ? "true" : undefined}
          data-focus={focus}
          style={style}
          aria-label={agentFloorTowerLabel(row)}
          {...attention(onAttention)}
        >
          <span className="agent-floor-face agent-floor-tower-left" />
          <span className="agent-floor-face agent-floor-tower-front" />
          <span className="agent-floor-face agent-floor-tower-top" />
          {done < full ? (
            <>
              <span className="agent-floor-face agent-floor-tower-rest-left" />
              <span className="agent-floor-face agent-floor-tower-rest-front" />
              <span className="agent-floor-face agent-floor-tower-cap" />
            </>
          ) : null}
        </Link>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={tooltipOffset}>
        <AgentFloorTowerTip row={row} teamSize={teamSize} />
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The agents as an isometric floor: one pad each, running agents at the front.
 * Colour is the agent's state, the character's pose says what it is doing, and
 * pad height is the month's spend. Behind the agents stand the projects in
 * progress, one tower each, and a lit line runs from every running agent to
 * the project it works on. A task that passes from one agent to another
 * travels between their pads, a finished run sends its task to the project's
 * tower, and a running agent opens its live transcript. An agent whose blocked
 * task was just freed looks up. Every agent carries its own icon as a badge,
 * the agents of one role stand together, and a role in the legend makes the
 * other roles step back. The floor is a slab that hovers over a grid
 * with lights running along its lines: decoration, read by nobody. Built from
 * CSS 3D transforms on plain elements, so every pad and tower stays a control
 * the keyboard can reach. A switch in the header shows the same agents as an
 * orbit or as a network instead (see AgentFloorOrbit.tsx and AgentFloorNetwork.tsx).
 */
export function AgentFloor({ agents, liveRuns, issueTitles, companyId, projects, issues, wakingAgents }: {
  agents: readonly Agent[] | undefined;
  liveRuns: readonly FloorRun[] | undefined;
  issueTitles: ReadonlyMap<string, string>;
  /** With a company, a running agent opens its live transcript instead of its page. */
  companyId?: string | null;
  /** With the projects and the tasks, the floor shows which project each agent works on. */
  projects?: readonly Project[];
  issues?: readonly FloorIssue[];
  /** Agents whose blocked task was just freed → their place in the release (see `useUnblockCascade`). */
  wakingAgents?: ReadonlyMap<string, number>;
}) {
  const layout = useMemo(() => layoutAgentFloor(agents ?? [], liveRuns ?? []), [agents, liveRuns]);
  const projectByIssue = useMemo(() => {
    const byId = new Map((projects ?? []).map((project) => [project.id, project]));
    const byIssue = new Map<string, Project>();
    for (const issue of issues ?? []) {
      const project = issue.projectId ? byId.get(issue.projectId) : undefined;
      if (project) byIssue.set(issue.id, project);
    }
    return byIssue;
  }, [projects, issues]);
  const teams = useMemo(() => agentFloorProjectTeams(issues ?? [], liveRuns ?? []), [issues, liveRuns]);
  const towers = useMemo<FloorTower[]>(() => {
    if (!projects || !issues) return [];
    const liveIssueIds = new Set((liveRuns ?? []).flatMap((run) => (run.issueId ? [run.issueId] : [])));
    return layoutAgentFloorTowers(rankActiveProjects(projects, issues, liveIssueIds, AGENT_FLOOR_MAX_TOWERS), layout.cols, layout.rows);
  }, [projects, issues, liveRuns, layout.cols, layout.rows]);
  const [justFinished, setJustFinished] = useState<ReadonlySet<string>>(() => new Set());
  const [tokens, setTokens] = useState<FloorToken[]>([]);
  const [peekRunId, setPeekRunId] = useState<string | null>(null);
  // The project the pointer or the keyboard is on: a tower shows its whole team, a pad only its own line.
  const [focus, setFocus] = useState<{ projectId: string; team: boolean } | null>(null);
  // The role the pointer or the keyboard is on in the legend.
  const [roleFocus, setRoleFocus] = useState<string | null>(null);
  const [view, setView] = useState<FloorView>(storedFloorView);
  // A browser without WebGL 2 keeps the floor, whatever was chosen.
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  // The network needs the company, its projects and its tasks: a floor without them does not offer it.
  const networkReady = !!companyId && !!projects && !!issues;
  const views = FLOOR_VIEWS.filter((entry) => entry.value !== "network" || networkReady);
  const shownView: FloorView = webglUnavailable || !views.some((entry) => entry.value === view) ? "floor" : view;
  const showOrbit = shownView === "orbit";
  const chooseView = (next: FloorView) => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // The choice then holds for this visit only.
    }
  };
  const previousRuns = useRef<readonly FloorRun[] | null>(null);
  const projectByIssueRef = useRef(projectByIssue);
  projectByIssueRef.current = projectByIssue;
  const timers = useRef(new Set<number>());
  useEffect(() => () => { for (const timer of timers.current) window.clearTimeout(timer); }, []);
  useEffect(() => {
    if (!liveRuns) return;
    const previous = previousRuns.current;
    previousRuns.current = liveRuns;
    // The first read is the state of things, not a change.
    if (!previous) return;
    const later = (run: () => void, ms: number) => {
      const timer = window.setTimeout(() => { timers.current.delete(timer); run(); }, ms);
      timers.current.add(timer);
    };
    const changes = agentFloorChanges(previous, liveRuns);
    if (changes.finishedAgentIds.length) {
      setJustFinished((current) => new Set([...current, ...changes.finishedAgentIds]));
      later(() => setJustFinished((current) => new Set([...current].filter((id) => !changes.finishedAgentIds.includes(id)))), FINISHED_POSE_MS);
    }
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) return;
    // A run that ended with no other agent on its task sends the task to its project.
    const delivered = changes.finishedAgentIds.flatMap((agentId) => {
      const issueId = previous.find((run) => run.agentId === agentId && run.issueId)?.issueId;
      const project = issueId ? projectByIssueRef.current.get(issueId) : undefined;
      if (!issueId || !project || liveRuns.some((run) => run.issueId === issueId)) return [];
      return [{ issueId, fromAgentId: agentId, toProjectId: project.id }];
    });
    const stamp = Date.now();
    const started: FloorToken[] = [...changes.handoffs, ...delivered].map((token) => ({ ...token, key: `${token.issueId}:${token.fromAgentId}:${stamp}` }));
    if (!started.length) return;
    setTokens((current) => [...current, ...started]);
    later(() => setTokens((current) => current.filter((token) => !started.some((entry) => entry.key === token.key))), HANDOFF_MS);
  }, [liveRuns]);
  const peekRun = peekRunId ? liveRuns?.find((run) => run.id === peekRunId) : undefined;
  const frameRef = useRef<HTMLDivElement>(null);
  const [frameWidth, setFrameWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setFrameWidth(frame.clientWidth));
    observer.observe(frame);
    setFrameWidth(frame.clientWidth);
    return () => observer.disconnect();
  }, [shownView]);

  if (layout.pads.length === 0) return null;

  const lane = towers.length ? LANE : 0;
  const plane = { pitch: PITCH, lane, cols: layout.cols, rows: layout.rows };
  const width = layout.cols * PITCH + lane;
  const depth = layout.rows * PITCH + lane;
  const planeWidth = (width + depth) / Math.SQRT2;
  const planeHeight = planeWidth * Math.cos(TILT);
  /** A point of the floor on screen, from the centre of the plane. */
  const fromCentre = (x: number, y: number, z: number) => projectAgentFloorPoint(x - width / 2, y - depth / 2, z, TILT_DEGREES);
  const builtTowers = towers.map((tower) => {
    const centre = agentFloorTowerCentre(plane, tower.slot);
    const full = Math.round(MIN_TOWER + tower.size * (MAX_TOWER - MIN_TOWER));
    const done = Math.max(MIN_TOWER_DONE, Math.round(full * tower.doneShare));
    return { tower, centre, full, done, top: fromCentre(centre.x, centre.y, full) };
  });
  // A chip beside a tower on a back edge reaches outward from it: the scene is wide enough for the outermost.
  const chipReach = Math.max(0, ...builtTowers
    .filter((built) => built.tower.slot.side !== "corner")
    .map((built) => Math.abs(built.top.x) + TOWER_HALF_WIDTH + CHIP_GAP + CHIP_MAX_WIDTH));
  const sceneWidth = Math.max(planeWidth, 2 * chipReach);
  // Room above the back corner for the tallest thing that can stand there with what is written over it:
  // a pad with its character and name, or the tallest tower with its chip. Each already sits below
  // that corner by the screen depth from the corner to its centre.
  const headroom = Math.max(
    MAX_RISE * Math.sin(TILT) + AVATAR + 24 - (PITCH / Math.SQRT2) * Math.cos(TILT),
    lane ? MAX_TOWER * Math.sin(TILT) + TOWER_HALF_HEIGHT + 2 * CHIP_GAP + CHIP_HEIGHT - (LANE / Math.SQRT2) * Math.cos(TILT) : 0,
  );
  const sceneHeight = planeHeight + headroom + 8 + SLAB * Math.sin(TILT);
  const scale = frameWidth ? Math.min(1, frameWidth / sceneWidth) : 1;
  const sceneStyle: CSSProperties = { width: sceneWidth, height: sceneHeight, marginLeft: -sceneWidth / 2, transform: `scale(${scale})` };
  const stageLeft = (sceneWidth - width) / 2;
  const stageTop = headroom + (planeHeight - depth) / 2;
  // The grid under the floor: the floor's own plane, a whole number of cells larger on every side, so its lines continue the floor's.
  const grid = { left: stageLeft - GRID_REACH, top: stageTop - GRID_REACH, width: width + 2 * GRID_REACH, height: depth + 2 * GRID_REACH };
  const gridStyle = {
    "--agent-floor-pitch": `${PITCH}px`,
    "--agent-floor-lane": `${lane}px`,
    "--agent-floor-tilt": `${TILT_DEGREES}deg`,
    "--agent-floor-drop": `${GRID_DROP}px`,
    ...grid,
  } as CSSProperties;
  const traces = GRID_TRACES.map((trace) => {
    // Where its line lies across the floor's plane: the grid's lines continue the floor's, a pitch apart.
    const line = trace.axis === "x"
      ? (trace.side === "before" ? lane - trace.lines * PITCH : depth + trace.lines * PITCH)
      : (trace.side === "before" ? -trace.lines * PITCH : (Math.ceil(width / PITCH) + trace.lines - 1) * PITCH);
    const ends = [-GRID_TRACE_LEAD, (trace.axis === "x" ? width : depth) + GRID_TRACE_LEAD - GRID_TRACE_LENGTH];
    const [from, to] = trace.back ? [ends[1]!, ends[0]!] : ends;
    const at = (run: number) => (trace.axis === "x" ? `${GRID_REACH + run}px ${GRID_REACH + line}px` : `${GRID_REACH + line}px ${GRID_REACH + run}px`);
    return {
      key: `${trace.axis}-${trace.side}`,
      axis: trace.axis,
      back: trace.back,
      style: {
        "--trace-from": at(from),
        "--trace-to": at(to),
        "--trace-length": `${GRID_TRACE_LENGTH}px`,
        animationDuration: `${trace.seconds}s`,
        animationDelay: `${trace.delay}s`,
      } as CSSProperties,
    };
  });
  const counts = AGENT_FLOOR_STATES
    .map((state) => ({ state, count: layout.pads.filter((pad) => pad.state === state).length }))
    .filter((entry) => entry.count > 0);
  /** A point of the floor in scene pixels: flat overlays are placed from it. */
  const onScene = (point: { x: number; y: number }) => ({ left: sceneWidth / 2 + point.x, top: headroom + planeHeight / 2 + point.y });
  /** Where a pad's character stands on screen. */
  const figurePoint = (pad: AgentFloorPad) => {
    const offset = (PITCH - PAD) / 2;
    return onScene(fromCentre(
      pad.col * PITCH + offset + PAD * FIGURE_ANCHOR,
      lane + pad.row * PITCH + offset + PAD * (1 - FIGURE_ANCHOR),
      padRise(pad),
    ));
  };
  const projectOf = (pad: AgentFloorPad) => (pad.state === "running" && pad.liveIssueId ? projectByIssue.get(pad.liveIssueId) : undefined);
  const roles = agentFloorRoles(layout.pads);
  /** Stepped back: outside the team of the tower in focus, or of another role than the one in focus. */
  const dimmed = (pad: AgentFloorPad) =>
    (!!focus?.team && !teams.get(focus.projectId)?.has(pad.agent.id)) || (roleFocus !== null && pad.agent.role !== roleFocus);
  const focusOf = (projectId: string) => (focus ? (focus.projectId === projectId ? "on" : "off") : undefined);
  const poseOf = (pad: AgentFloorPad) => agentFloorPose(pad, justFinished.has(pad.agent.id), wakingAgents?.has(pad.agent.id));
  /** Opens the agent's live transcript, for an agent with a run to show. */
  const peekOf = (pad: AgentFloorPad) =>
    (companyId && pad.liveRunId && isLiveRun(liveRuns?.find((run) => run.id === pad.liveRunId)) ? () => setPeekRunId(pad.liveRunId) : undefined);
  const conduits = layout.pads.flatMap((pad) => {
    const project = projectOf(pad);
    const index = project ? builtTowers.findIndex((built) => built.tower.row.project.id === project.id) : -1;
    if (!project || index < 0) return [];
    const points = agentFloorConduit(plane, pad, builtTowers[index]!.tower.slot, (index - (builtTowers.length - 1) / 2) * CONDUIT_GAP);
    return [{ key: pad.agent.id, project, path: points.map((point, at) => `${at ? "L" : "M"}${point.x} ${point.y}`).join(" ") }];
  });

  return (
    <div className="min-w-0" data-floor-view={shownView}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Agent floor</h3>
          <div role="group" aria-label="View of the agent floor" className="agent-floor-views">
            {views.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={value === shownView}
                disabled={value !== "floor" && webglUnavailable}
                title={value !== "floor" && webglUnavailable ? `This browser cannot draw the ${value}: it has no WebGL 2` : undefined}
                onClick={() => chooseView(value)}
              >
                <Icon aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-baseline gap-3 text-xs text-muted-foreground">
          <Link to="/agents/all" className="underline-offset-2 hover:underline">
            {counts.map((entry) => `${entry.count} ${stateLabel[entry.state].toLowerCase()}`).join(" · ")}
          </Link>
          {/* The dashboard's own way to the runs, since it shows no run cards. */}
          <Link to="/dashboard/live" className="underline-offset-2 hover:underline">All runs</Link>
        </div>
      </div>
      <Card className="relative block p-4">
      {showOrbit ? (
        <Suspense fallback={<div className="agent-floor-orbit agent-floor-orbit-loading" />}>
          <AgentFloorOrbit
            pads={layout.pads}
            towers={towers}
            teams={teams}
            liveRuns={liveRuns ?? []}
            issueTitles={issueTitles}
            tokens={tokens}
            wakingAgents={wakingAgents}
            projectOf={projectOf}
            poseOf={poseOf}
            dimmed={dimmed}
            focus={focus}
            onFocus={setFocus}
            peekOf={peekOf}
            onUnavailable={() => setWebglUnavailable(true)}
          />
        </Suspense>
      ) : shownView === "network" ? (
        <Suspense fallback={<div className="agent-floor-network agent-floor-network-loading" />}>
          <AgentFloorNetwork
            key={companyId}
            companyId={companyId!}
            agents={agents ?? []}
            issues={issues!}
            projects={projects!}
            liveRuns={liveRuns ?? []}
            peekOf={(agentId) => { const pad = layout.pads.find((entry) => entry.agent.id === agentId); return pad && peekOf(pad); }}
            onUnavailable={() => setWebglUnavailable(true)}
          />
        </Suspense>
      ) : (
      <>
      {/* What the floor hovers over: a grid on the floor's own plane, out to the card's edges, with lights running along its lines. */}
      <div className="agent-floor-backdrop" aria-hidden="true" style={{ "--agent-floor-frame": `${sceneHeight * scale}px` } as CSSProperties}>
        <div className="agent-floor-scene" style={sceneStyle}>
          <div className="agent-floor-grid" style={gridStyle} />
          <div className="agent-floor-traces" style={gridStyle}>
            {/* The floor's glow on the grid below it. */}
            <span className="agent-floor-underglow" style={{ left: GRID_REACH, top: GRID_REACH, width, height: depth }} />
            {traces.map((trace) => (
              <span key={trace.key} className="agent-floor-trace" data-axis={trace.axis} data-back={trace.back ? "true" : undefined} style={trace.style} />
            ))}
          </div>
        </div>
      </div>
      <TooltipProvider>
        <div ref={frameRef} className="relative overflow-hidden" style={{ height: sceneHeight * scale }}>
          <div className="agent-floor-scene" style={sceneStyle}>
            <div
              className="agent-floor-stage"
              style={{
                "--agent-floor-pitch": `${PITCH}px`,
                "--agent-floor-pad": `${PAD}px`,
                "--agent-floor-lane": `${lane}px`,
                "--agent-floor-tower": `${TOWER}px`,
                "--agent-floor-tilt": `${TILT_DEGREES}deg`,
                "--agent-floor-slab": `${SLAB}px`,
                width,
                height: depth,
                left: stageLeft,
                top: stageTop,
              } as CSSProperties}
            >
              {/* The two sides of the slab that face the viewer. */}
              <span className="agent-floor-face agent-floor-slab-left" aria-hidden="true" />
              <span className="agent-floor-face agent-floor-slab-front" aria-hidden="true" />
              {/* The lines from the running agents to their projects, drawn on the floor itself. */}
              {conduits.length ? (
                <svg className="agent-floor-conduits" width={width} height={depth} viewBox={`0 0 ${width} ${depth}`} aria-hidden="true">
                  {conduits.map((conduit) => (
                    <g key={conduit.key} data-focus={focusOf(conduit.project.id)} style={{ "--conduit-color": projectColor(conduit.project) } as CSSProperties}>
                      <path className="agent-floor-conduit-glow" d={conduit.path} />
                      <path className="agent-floor-conduit-line" d={conduit.path} />
                      <path className="agent-floor-conduit-flow" d={conduit.path} />
                    </g>
                  ))}
                </svg>
              ) : null}
              {builtTowers.map(({ tower, centre, full, done }) => {
                const projectId = tower.row.project.id;
                return (
                  <FloorProjectTower
                    key={projectId}
                    tower={tower}
                    centre={centre}
                    full={full}
                    done={done}
                    teamSize={teams.get(projectId)?.size ?? 0}
                    focus={focusOf(projectId)}
                    tooltipOffset={6 + full * Math.sin(TILT) * scale}
                    onAttention={(on) => setFocus(on ? { projectId, team: true } : null)}
                  />
                );
              })}
              {layout.pads.map((pad) => {
                const project = projectOf(pad);
                const wakeStep = wakingAgents?.get(pad.agent.id);
                return (
                  <FloorPad
                    key={pad.agent.id}
                    pad={pad}
                    pose={poseOf(pad)}
                    wakeDelay={wakeStep !== undefined ? wakeStep * UNBLOCK_STEP_MS : undefined}
                    issueTitle={pad.liveIssueId ? issueTitles.get(pad.liveIssueId) : undefined}
                    project={project}
                    dim={dimmed(pad)}
                    onPeek={peekOf(pad)}
                    onAttention={project ? (on) => setFocus(on ? { projectId: project.id, team: false } : null) : undefined}
                  />
                );
              })}
            </div>
            {/* Each agent's own icon at its character's shoulder, flat over the scene like the names. */}
            {layout.pads.map((pad) => {
              const point = figurePoint(pad);
              const Icon = getAgentIcon(pad.agent.icon);
              return (
                <span
                  key={pad.agent.id}
                  className="agent-floor-badge"
                  data-dim={dimmed(pad) ? "true" : undefined}
                  style={{ left: point.left + BADGE_ASIDE, top: point.top - BADGE_RISE }}
                  aria-hidden="true"
                >
                  <Icon />
                </span>
              );
            })}
            {/* Each project named beside its tower, flat over the scene like the agents' names. */}
            {builtTowers.map(({ tower, top }) => {
              const { project } = tower.row;
              const { side } = tower.slot;
              const point = onScene(top);
              const reach = TOWER_HALF_WIDTH + CHIP_GAP;
              return (
                <span
                  key={project.id}
                  className="agent-floor-chip"
                  data-anchor={side === "corner" ? "above" : side}
                  data-focus={focusOf(project.id)}
                  style={{
                    "--chip-color": projectColor(project),
                    left: point.left + (side === "left" ? -reach : side === "right" ? reach : 0),
                    top: point.top - (side === "corner" ? TOWER_HALF_HEIGHT + CHIP_GAP : 0),
                  } as CSSProperties}
                  aria-hidden="true"
                >
                  <ProjectTile color={project.color ?? null} icon={project.icon ?? null} size="xs" className="rounded-none" />
                  <span className="min-w-0 truncate">{project.name}</span>
                  <span className="tabular-nums text-muted-foreground">{Math.round(tower.doneShare * 100)}%</span>
                </span>
              );
            })}
            {/* A task on its way, flat over the scene like the labels. */}
            {tokens.map((token) => {
              const from = layout.pads.find((pad) => pad.agent.id === token.fromAgentId);
              const to = layout.pads.find((pad) => pad.agent.id === token.toAgentId);
              const built = builtTowers.find((entry) => entry.tower.row.project.id === token.toProjectId);
              if (!from || (!to && !built)) return null;
              const start = figurePoint(from);
              const end = to ? figurePoint(to) : onScene(built!.top);
              return (
                <span
                  key={token.key}
                  className="agent-floor-handoff"
                  aria-hidden="true"
                  style={{
                    "--handoff-from-x": `${start.left}px`,
                    "--handoff-from-y": `${start.top - AVATAR / 2}px`,
                    "--handoff-to-x": `${end.left}px`,
                    "--handoff-to-y": `${end.top - (to ? AVATAR / 2 : 0)}px`,
                    ...(built ? { "--handoff-color": projectColor(built.tower.row.project) } : {}),
                  } as CSSProperties}
                />
              );
            })}
            {/* Names of the running agents, flat over the scene: text inside the 3D context renders unreliably. */}
            {layout.pads.filter((pad) => pad.state === "running").map((pad) => {
              const point = figurePoint(pad);
              const project = projectOf(pad);
              return (
                <span
                  key={pad.agent.id}
                  className="agent-floor-label"
                  style={{ left: point.left, top: point.top - AVATAR - 4 }}
                  aria-hidden="true"
                >
                  {/* The project it works on, as the tile its tower's name carries. */}
                  {project ? <ProjectTile color={project.color ?? null} icon={project.icon ?? null} size="xs" className="-ml-1.5 rounded-none" /> : null}
                  <span className="min-w-0 truncate">{pad.agent.name}</span>
                </span>
              );
            })}
          </div>
        </div>
      </TooltipProvider>
      </>
      )}
      {companyId && isLiveRun(peekRun) ? <AgentFloorPeek companyId={companyId} run={peekRun} onClose={() => setPeekRunId(null)} /> : null}
      {/* The network explains its own marks. */}
      {shownView === "network" ? null : (
      <>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-(length:--text-nano) text-muted-foreground">
        {counts.map((entry) => (
          <span key={entry.state} className="flex items-center gap-1">
            <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: `var(${agentStatusVar[entry.state]})` }} />
            {stateLabel[entry.state]}
          </span>
        ))}
        {showOrbit ? (
          <>
            <span>On the deck: not running, each agent in its own cell</span>
            <span>In flight: running, around its project; the trail grows with the run, full circle at 20 minutes</span>
            <span>Pod height: spend this month (square-root scale)</span>
            {towers.length ? <span>Ring: share of the project's tasks done</span> : null}
            <span>Drag to turn, double-click to reset</span>
          </>
        ) : (
          <>
            <span>Pad height: spend this month (square-root scale)</span>
            {towers.length ? <span>Towers: projects in progress, solid up to the share of tasks done</span> : null}
          </>
        )}
      </div>
      {/* The roles on the floor: one makes the agents of the others step back. */}
      {roles.length > 1 ? (
        <div role="group" aria-label="Roles on the floor" className="mt-1 flex flex-wrap items-center gap-x-1 gap-y-1 text-(length:--text-nano) text-muted-foreground">
          <span className="mr-1">Badge: the agent's icon. Roles:</span>
          {roles.map(({ role, count }) => (
            <button
              key={role}
              type="button"
              className="agent-floor-role"
              aria-label={`${roleLabel(role)}: ${agentCount(count)}. Shows them on the floor`}
              {...attention((on) => setRoleFocus(on ? role : null))}
            >
              {roleLabel(role)}
              <span className="tabular-nums opacity-70">{count}</span>
            </button>
          ))}
        </div>
      ) : null}
      </>
      )}
      </Card>
    </div>
  );
}
