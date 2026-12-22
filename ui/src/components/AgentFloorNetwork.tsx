import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AGENT_ROLE_LABELS, type Agent, type Project } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { agentsApi } from "../api/agents";
import { describeError } from "../api/errors";
import { useToastActions } from "../context/ToastContext";
import { blockedWithBlockersQuery } from "../hooks/useUnblockCascade";
import { useUpdateIssueMutation } from "../hooks/useUpdateIssueMutation";
import {
  buildNetworkData,
  networkAssignment,
  networkCanAssign,
  networkFreeAgents,
  networkOpenTasks,
  networkSpan,
  type NetworkCause,
  type NetworkData,
  type NetworkProject,
  type NetworkTask,
} from "../lib/agent-floor-network";
import { createNetworkRenderer } from "../lib/agent-floor-network-gl";
import {
  clamp,
  createNetworkScene,
  dot,
  mix,
  networkSignature,
  networkTone,
  tasksOf,
  unit,
  type NetworkScene,
  type NetworkTarget,
  type Vec,
} from "../lib/agent-floor-network-scene";
import { createNetworkView, networkDialAt, projectNetworkPoint } from "../lib/agent-floor-network-view";
import { queryKeys } from "../lib/queryKeys";
import { agentUrl, issueUrl, projectUrl } from "../lib/utils";
import type { FloorIssue, FloorRun } from "./AgentFloor";

export interface AgentFloorNetworkProps {
  companyId: string;
  agents: readonly Agent[];
  issues: readonly FloorIssue[];
  projects: readonly Project[];
  liveRuns: readonly FloorRun[];
  /** Opens an agent's live transcript; nothing for an agent with no run to show. */
  peekOf: (agentId: string) => (() => void) | undefined;
  /** The browser cannot draw the scene. */
  onUnavailable: () => void;
}

/** From here on the lists stand beside the picture; below, under it. */
const WIDE = 860;
/** From here on there is room for the lists and the card at their full width. */
const ROOMY = 1040;
/** How wide the lists and the card are, in a roomy place and in a tighter one. */
const sidesOf = (width: number) => (width >= ROOMY ? { panel: 328, card: 320 } : { panel: 280, card: 280 });
const CHIPS = 6;
const SHOWN_CAUSES = 5;
/** How long an action of the card can be taken back: the board is told only then. */
const GRACE_MS = 5_000;
/** How long a cause counts as taken while the board has not yet shown a run for it. */
const TAKEN_MS = 60_000;
const DOUBLE_CLICK_MS = 600;
/** Where a project's name may stand: up to eight steps to either side, at three distances (in hundreds). */
const PLACES = [0, 100, 200].flatMap((far) => Array.from({ length: 17 }, (_, i) => far + (i % 2 ? (i + 1) / 2 : -i / 2)));
/** The hours that wait run on while nothing else changes. */
const CLOCK_MS = 20_000;
// The ground, and the air round the sphere: cool when nothing waits, warm when much does. Light, not page colours.
const INK: Vec = [0.002, 0.0024, 0.004];
const LIFT: Vec = [0.0075, 0.0095, 0.017];
const COOL: Vec = [0.012, 0.026, 0.06];
const WARM: Vec = [0.08, 0.033, 0.005];

const STATE_LABEL: Record<string, string> = { done: "Done", in_review: "In review", in_progress: "In progress", blocked: "Blocked", todo: "To do", backlog: "Backlog" };
const roleLabel = (role: string) => (AGENT_ROLE_LABELS as Record<string, string>)[role] ?? role;
const tasksWait = (count: number) => `${count} task${count === 1 ? " waits" : "s wait"}`;
/** Why nobody moves a cause that is open. */
const idleWords = (task: NetworkTask | null) => (task?.state === "in_review" ? "waits for a review" : task?.withPerson ? "with a person" : "nobody on it");
const same = (a: NetworkTarget | null, b: NetworkTarget | null) => a?.kind === b?.kind && a?.id === b?.id;
const toneOf = (project: NetworkProject) => networkTone(project.color).css;

type GlyphKind = "running" | "idle" | "paused" | "error" | "blocked";
function Glyph({ kind, tone }: { kind: GlyphKind; tone?: string }) {
  return (
    <svg className="agent-floor-network-glyph" data-kind={kind} viewBox="0 0 12 12" aria-hidden="true">
      {kind === "running" ? (
        <>
          <rect x=".6" y=".6" width="10.8" height="10.8" rx="3" fill="none" stroke="currentColor" />
          <rect x="3.2" y="3.2" width="5.6" height="5.6" rx="1.4" fill={tone ?? "currentColor"} />
        </>
      ) : kind === "idle" ? <rect x="2" y="2" width="8" height="8" rx="2" fill="currentColor" />
        : kind === "paused" ? <rect x="2.6" y="2.6" width="6.8" height="6.8" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
        : kind === "error" ? <path d="M2.5 2.5 9.5 9.5M9.5 2.5 2.5 9.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        : <path d="M6 .8 11.2 6 6 11.2.8 6Z" fill="currentColor" />}
    </svg>
  );
}
const Dot = ({ color }: { color: string | undefined }) => <i className="agent-floor-network-dot" style={{ background: color }} aria-hidden="true" />;

/** A task as it is named everywhere: its number first, quietly, then its title. */
const Named = ({ task }: { task: NetworkTask }) => <>{task.key ? <span className="agent-floor-network-num">{task.key} </span> : null}{task.title}</>;

/** How long a run has lasted, counting on. */
function RunClock({ since }: { since: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (since === null) return null;
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  const two = (value: number) => String(value).padStart(2, "0");
  return <span className="tabular-nums">{hours ? `${hours}:` : ""}{two(minutes)}:{two(seconds % 60)}</span>;
}

/** What each mark of the picture means. */
function NetworkKey({ keyRef, open, onToggle }: { keyRef: React.Ref<HTMLDivElement>; open: boolean; onToggle: () => void }) {
  const mark = (label: string, shape: ReactNode, tone?: "amber" | "red" | "text", width = 12) => (
    <span><svg width={width} height="12" data-tone={tone} aria-hidden="true">{shape}</svg>{label}</span>
  );
  return (
    <div ref={keyRef} className="agent-floor-network-key" aria-label="Key">
      <div>
        <span data-wrap="true">
          <svg width="16" height="14" data-tone="amber" aria-hidden="true"><path d="M1 13Q7 12 8 1Q9 12 15 13" fill="currentColor" fillOpacity=".2" stroke="currentColor" strokeWidth="1.3" /></svg>
          work waits and nobody is on the cause: the higher, the more hours lost, one line for every 6 hours
        </span>
        <button type="button" className="agent-floor-network-act" aria-expanded={open} onClick={onToggle}>{open ? "Fewer marks" : "All marks"}</button>
      </div>
      {open ? (
        <>
          <div>
            <b>Tasks</b>
            {mark("done", <circle cx="6" cy="6" r="4.4" fill="currentColor" fillOpacity=".5" />)}
            {mark("in review", <circle cx="6" cy="6" r="4.3" fill="currentColor" stroke="white" />)}
            {mark("in progress", <><circle cx="6" cy="6" r="4.3" fill="none" stroke="currentColor" strokeWidth="1.5" /><circle cx="6" cy="6" r="1.8" fill="currentColor" /></>)}
            {mark("to do", <circle cx="6" cy="6" r="3.6" fill="none" stroke="currentColor" strokeOpacity=".75" strokeWidth="1.2" />)}
            {mark("backlog", <circle cx="6" cy="6" r="1.5" fill="currentColor" fillOpacity=".75" />)}
            {mark("running", <><circle cx="6" cy="6" r="6" fill="currentColor" fillOpacity=".16" /><circle cx="6" cy="6" r="3.4" fill="currentColor" /></>, "text")}
            {mark("blocked", <path d="M6 .8 11.2 6 6 11.2.8 6Z" fill="currentColor" />, "amber")}
            {mark("waits for the ringed task", <><path d="M2 10Q11-4 20 10" fill="none" stroke="currentColor" strokeWidth="1.5" /><circle cx="19" cy="9" r="2.3" fill="none" stroke="currentColor" strokeWidth="1.2" /></>, "amber", 22)}
          </div>
          <div>
            <b>Agents</b>
            <span><Glyph kind="idle" />idle</span>
            <span><Glyph kind="paused" />paused</span>
            <span><Glyph kind="running" />running, in its project's colour</span>
            <span><Glyph kind="error" />error</span>
            {mark("working on", <path d="M1 9Q11 1 21 5" fill="none" stroke="currentColor" strokeWidth="1.6" />, "text", 22)}
            {mark("has in progress", <path d="M1 9Q11 1 21 5" fill="none" stroke="currentColor" strokeOpacity=".6" />, undefined, 22)}
            {mark("share of a project done", <><circle cx="6" cy="6" r="5" fill="none" stroke="currentColor" strokeOpacity=".4" /><path d="M6 1A5 5 0 1 1 1 6" fill="none" stroke="currentColor" strokeWidth="2" /></>)}
          </div>
        </>
      ) : null}
      <p>Drag to turn · Ctrl + scroll to zoom · click a peak to go there · click a dial to come close · double-click to reset</p>
    </div>
  );
}

/** The walk through what needs a person: which causes, and which one now. */
interface Tour { ids: string[]; at: number; over: boolean; other: number }
/** What the viewer did about a cause: `agentId` is taken by it, `sent` says the board has been told. */
interface Deal { words: string; agentId: string | null; sent: boolean }

/**
 * The agent floor as a network: a sphere with a dial of dots for each project,
 * one dot per task, and the agents in the middle. An agent that runs steps out
 * onto a ring toward its task, joined to it by a line of light. Where work
 * waits and nobody is on the cause, a peak stands on the sphere, as high as
 * the hours that work has waited; the walk flies from peak to peak and offers
 * the one thing that would set the work moving. The lists beside the picture
 * hold the same data, and each lights its part of the picture, so nothing is
 * in the picture alone. It is a dark picture in every theme: it is drawn with
 * light.
 */
export default function AgentFloorNetwork({ companyId, agents, issues, projects, liveRuns, peekOf, onUnavailable }: AgentFloorNetworkProps) {
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const blockedTasks = useQuery(blockedWithBlockersQuery(companyId));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => window.clearInterval(timer);
  }, []);
  const [deals, setDeals] = useState<ReadonlyMap<string, Deal>>(() => new Map());
  const [taken, setTaken] = useState<ReadonlySet<string>>(() => new Set());
  const data = useMemo(
    () => buildNetworkData({ agents, issues, projects, liveRuns, blocked: blockedTasks.data ?? [], dealt: taken, now: Math.max(now, Date.now()) }),
    [agents, issues, projects, liveRuns, blockedTasks.data, taken, now],
  );
  const causeById = useMemo(() => new Map(data.causes.map((cause) => [cause.id, cause])), [data]);
  const taskById = useMemo(() => new Map(data.projects.flatMap((project) => project.tasks.map((task) => [task.id, { task, project }] as const))), [data]);
  const projectById = useMemo(() => new Map(data.projects.map((project) => [project.id, project])), [data]);
  const agentById = useMemo(() => new Map(data.agents.map((agent) => [agent.id, agent])), [data]);
  const runByTask = useMemo(() => new Map(data.runs.flatMap((run) => (run.taskId ? [[run.taskId, run] as const] : []))), [data]);
  const openTasks = useMemo(() => networkOpenTasks(data), [data]);
  const boardAgentById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents]);

  // ── What is lit: a row first, then what the pointer is on, then what a press holds ──
  const [rowFocus, setRowFocus] = useState<NetworkTarget | null>(null);
  const [hover, setHover] = useState<NetworkTarget | null>(null);
  const [heldTarget, setHeld] = useState<NetworkTarget | null>(null);
  const [tour, setTour] = useState<Tour | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  const [allCauses, setAllCauses] = useState(false);
  const there = (target: NetworkTarget | null) => (target
    && (target.kind === "project" ? projectById : target.kind === "agent" ? agentById : target.kind === "cause" ? causeById : taskById).has(target.id) ? target : null);
  const held = there(heldTarget);

  const rootRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const keyRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLButtonElement & HTMLAnchorElement>(null);
  const cameFrom = useRef<Element | null>(null);
  const slots = useRef(new Map<string, HTMLElement>());
  const slot = (key: string) => (element: HTMLElement | null) => {
    if (element) slots.current.set(key, element);
    else slots.current.delete(key);
  };
  const still = useMemo(() => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches, []);
  const [view] = useState(() => createNetworkView(still));
  const sceneRef = useRef<NetworkScene | null>(null);
  const [software, setSoftware] = useState(false);

  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(root.clientWidth));
    observer.observe(root);
    setWidth(root.clientWidth);
    return () => observer.disconnect();
  }, []);
  const wide = (width ?? WIDE) >= WIDE;
  const sides = sidesOf(width ?? ROOMY);
  const height = Math.round(wide ? clamp((width ?? WIDE) * 0.6, 580, 740) : clamp((width ?? WIDE) * 0.95, 320, 560));

  // ── The walk ──
  const cause = tour && !tour.over ? causeById.get(tour.ids[tour.at]!) ?? null : null;
  // A cause as it was when the viewer came to it, for when it settles itself under the card.
  const seen = useRef(new Map<string, NetworkCause>());
  if (cause && (cause.open || !seen.current.has(cause.id))) seen.current.set(cause.id, cause);
  const told = tour && !tour.over ? cause?.open ? cause : seen.current.get(tour.ids[tour.at]!) ?? cause : null;
  const deal = told ? deals.get(told.id) : undefined;
  const free = cause?.open && cause.task && networkCanAssign(cause.task)
    ? networkFreeAgents(data, cause.task, new Set([...deals.values()].flatMap((entry) => (entry.agentId ? [entry.agentId] : []))))
    : [];
  const proposed = !deal && free.length ? free[tour!.other % free.length]! : null;

  const updateIssue = useUpdateIssueMutation({ companyId, action: "hand over the task" });
  const refreshAgents = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.agents.list(companyId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.liveRuns(companyId) });
  };
  const wake = async (agentId: string, taskId: string, reason: string) => {
    const result = await agentsApi.wakeup(agentId, { source: "assignment", reason, payload: { issueId: taskId } }, companyId);
    if (!("id" in result)) throw new Error(("message" in result && result.message) || "The agent could not be started now.");
  };
  const assign = useMutation({
    mutationFn: async ({ task, agentId }: { task: NetworkTask; agentId: string }) => {
      // The task may have moved on while the action could still be taken back: then it is left alone.
      const current = latest.current.causes.find((entry) => entry.id === task.id);
      if (!current?.task || current.run || current.task.state !== task.state || current.task.assignee !== task.assignee || current.task.withPerson !== task.withPerson) return movedOn(task.key ?? task.title);
      const { update, wake: call } = networkAssignment(task, agentId);
      // A refused update says so itself.
      if (update) await updateIssue.mutateAsync({ id: task.id, data: update });
      if (call) await wake(agentId, task.id, "Put on the task from the agent floor").catch(report("start the agent"));
    },
    onSettled: refreshAgents,
  });
  const restart = useMutation({
    mutationFn: async ({ agentId, taskId }: { agentId: string; taskId: string | null }) => {
      const current = latest.current.agents.find((entry) => entry.id === agentId);
      if (current?.status !== "error") return movedOn(current?.name ?? "The agent");
      await agentsApi.clearError(agentId, companyId).catch(report("restart the agent"));
      if (taskId) await wake(agentId, taskId, "Restarted from the agent floor").catch(report("start the agent"));
    },
    onSettled: refreshAgents,
  });
  function movedOn(name: string) {
    pushToast({ title: `${name} has moved on by itself`, body: "Nothing was changed.", tone: "info" });
  }
  /** Says that something failed, and passes the failure on. */
  function report(action: string) {
    return (error: unknown): never => {
      const { title, body } = describeError(error, { action });
      pushToast({ title, body, tone: "error" });
      throw error;
    };
  }

  // An action of the card waits a few seconds before the board is told, so that it can be taken back without a
  // trace: once an agent is woken there is no way back that would not wake someone again.
  const latest = useRef(data);
  latest.current = data;
  const actedAt = useRef(0);
  const pending = useRef<{ id: string; timer: number; send: () => Promise<unknown> } | null>(null);
  const timers = useRef(new Set<number>());
  const release = useCallback((id: string) => setTaken((current) => new Set([...current].filter((entry) => entry !== id))), []);
  const forget = useCallback((id: string) => {
    setDeals((current) => new Map([...current].filter(([entry]) => entry !== id)));
    release(id);
  }, [release]);
  const flush = useCallback(() => {
    const entry = pending.current;
    if (!entry) return;
    pending.current = null;
    window.clearTimeout(entry.timer);
    setDeals((current) => (current.has(entry.id) ? new Map(current).set(entry.id, { ...current.get(entry.id)!, sent: true }) : current));
    entry.send().then(() => {
      const timer = window.setTimeout(() => { timers.current.delete(timer); release(entry.id); }, TAKEN_MS);
      timers.current.add(timer);
    }, () => forget(entry.id));
  }, [forget, release]);
  useEffect(() => {
    const waiting = timers.current;
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
      for (const timer of waiting) window.clearTimeout(timer);
    };
  }, [flush]);
  const act = (id: string, words: string, agentId: string | null, send: () => Promise<unknown>) => {
    flush();
    setDeals((current) => new Map(current).set(id, { words, agentId, sent: false }));
    setTaken((current) => new Set(current).add(id));
    actedAt.current = Date.now();
    pending.current = { id, send, timer: window.setTimeout(flush, GRACE_MS) };
  };
  const undo = () => {
    const entry = pending.current;
    if (!entry) return;
    window.clearTimeout(entry.timer);
    pending.current = null;
    forget(entry.id);
    setHeld({ kind: "cause", id: entry.id });
    mainRef.current?.focus({ preventScroll: true });
  };

  /** To the cause: it is held, and the eye goes to its peak. A cause outside the picture has the card alone. */
  const arriveAt = (id: string) => {
    const scene = sceneRef.current;
    setHeld({ kind: "cause", id });
    setRowFocus(null);
    const foot = scene?.agentById.get(id)?.pos ?? scene?.dotById.get(id)?.dotOf.dir.map((v) => v * scene.R) as Vec | undefined;
    if (foot) view.flyTo(foot, scene?.peaks.get(id)?.want ?? 0);
    else { view.land(); view.go({}); }
  };
  const visit = (id: string) => {
    const known = tour && !tour.over ? tour.ids.indexOf(id) : -1;
    if (tour && known >= 0) {
      flush();
      setTour({ ...tour, at: known, other: 0 });
    } else {
      const ids = data.causes.filter((entry) => entry.open).map((entry) => entry.id);
      if (!ids.includes(id)) ids.unshift(id);
      if (!tour) cameFrom.current = document.activeElement;
      seen.current.clear();
      setDeals(new Map());
      setTour({ ids, at: ids.indexOf(id), over: false, other: 0 });
    }
    arriveAt(id);
  };
  const nextAt = tour ? tour.ids.findIndex((id, index) => index > tour.at && causeById.get(id)?.open) : -1;
  const onward = () => {
    // The second half of a double click on an action lands on "Next", which has taken its place.
    if (!tour || Date.now() - actedAt.current < DOUBLE_CLICK_MS) return;
    flush();
    if (nextAt >= 0) {
      setTour({ ...tour, at: nextAt, other: 0 });
      arriveAt(tour.ids[nextAt]!);
      return;
    }
    setTour({ ...tour, over: true });
    setHeld(null);
    view.land();
  };
  const leave = (back = true) => {
    flush();
    setTour(null);
    setHeld(null);
    view.land();
    const from = cameFrom.current;
    if (back && from instanceof HTMLElement && from.isConnected && from !== document.body) from.focus({ preventScroll: true });
  };
  const tourStop = tour ? `${tour.at}:${tour.over}` : null;
  useEffect(() => {
    if (tourStop === null) return;
    mainRef.current?.focus({ preventScroll: true });
    // Under the picture the card can be out of sight: it comes to the window's lower edge, with the picture over it.
    if (!live.current.wide) cardRef.current?.scrollIntoView?.({ block: "end", behavior: still ? "auto" : "smooth" });
  }, [tourStop, still]);

  const reset = () => {
    if (tour) leave();
    view.go({});
    setHeld(null);
  };
  /** A press holds what it is on, or lets go of it; what has a dial brings that up close. */
  const hold = (target: NetworkTarget | null, close: boolean) => {
    const next = target && !same(held, target) ? target : null;
    setHeld(next);
    if (!close) return;
    const scene = sceneRef.current;
    const cap = !next || !scene ? undefined
      : next.kind === "project" ? scene.capById.get(next.id)
      : next.kind === "task" ? scene.dotById.get(next.id)?.cap
      : scene.agentById.get(next.id)?.job?.cap;
    if (cap) view.nearTo(cap);
    else view.go({});
  };

  // ── The frame loop reads what the page last drew ──
  const live = useRef({ data, held, rowFocus: there(rowFocus), touring: false, wide, sides, suggested: null as string | null });
  live.current = { data, held, rowFocus: there(rowFocus), touring: tour !== null, wide, sides, suggested: proposed?.id ?? null };
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const redraw = useRef(() => {});
  useEffect(() => { redraw.current(); });
  const unavailable = useRef(onUnavailable);
  unavailable.current = onUnavailable;

  useEffect(() => {
    const canvas = canvasRef.current;
    const frame = viewRef.current;
    if (!canvas || !frame) return;
    let renderer: ReturnType<typeof createNetworkRenderer> = null;
    try {
      renderer = createNetworkRenderer(canvas);
    } catch (error) {
      console.error(error);
    }
    if (!renderer) {
      unavailable.current();
      return;
    }
    // A browser that draws without a graphics card: half the sharpness, and no glow.
    const slow = /swiftshader|llvmpipe|software|basic render/i.test(renderer.chip);
    setSoftware(slow);
    const quality = { sharp: slow ? 0.5 : 1, glow: slow ? 0 : 0.55, fixed: false, tried: null as { pace: number; sharp: number } | null, ups: 0 };
    let drawn: NetworkData | null = null;
    let visible = true;
    let lost = false;
    let request = 0;
    let last = performance.now();
    let judged = last + 2000;
    let [pace, frames, count, warmth] = [0.016, 0, 0, 0];
    let lit: NetworkTarget | null = null;
    /** With less motion asked for, pictures are drawn only after something has changed. */
    let wanted = 3;
    const sizes = new Map<string, { w: number; h: number }>();
    const steps = new Map<string, number>();
    const gone = new Set<string>();
    redraw.current = () => { sizes.clear(); wanted = 3; };
    const sizeOf = (key: string, element: HTMLElement) => {
      let size = sizes.get(key);
      if (!size) { size = { w: element.offsetWidth, h: element.offsetHeight }; sizes.set(key, size); }
      return size;
    };
    const put = (element: HTMLElement, x: number, y: number, opacity: string) => {
      element.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      element.style.opacity = opacity;
    };
    const adopt = (next: NetworkData, first: boolean) => {
      const scene = createNetworkScene(next, first && !still);
      const skin = scene.skin();
      renderer!.setFixed(skin.data, skin.count);
      sceneRef.current = scene;
      return scene;
    };
    const viewWatch = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => { visible = entries.some((entry) => entry.isIntersecting); });
    viewWatch?.observe(frame);
    const onLost = (event: Event) => { event.preventDefault(); lost = true; };
    const onRestored = () => {
      renderer = createNetworkRenderer(canvas);
      const skin = sceneRef.current?.skin();
      if (skin) renderer?.setFixed(skin.data, skin.count);
      lost = !renderer;
      wanted = 3;
    };
    // The page scrolls under a plain wheel; with Ctrl or Cmd, which is also what a trackpad's pinch sends, it zooms.
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const box = canvas.getBoundingClientRect();
      view.zoomBy(Math.exp(-event.deltaY * 0.0012), event.clientX - box.left, event.clientY - box.top);
      wanted = 3;
    };
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    canvas.addEventListener("wheel", onWheel, { passive: false });

    const tick = (at: number) => {
      request = requestAnimationFrame(tick);
      const gap = (at - last) / 1000;
      // At most about sixty pictures a second, and half of that in a window that is not the one in use.
      const watched = document.hasFocus();
      if (gap < 0.012) return;
      count += 1;
      if (!watched && count % 2) return;
      last = at;
      const [w, h] = [frame.clientWidth, frame.clientHeight];
      if (!renderer || lost || !visible || w < 2 || h < 2) return;
      if (still && wanted <= 0) return;
      wanted -= 1;
      const dt = clamp(gap, 0, 0.25);
      // Where pictures come slowly, fewer pixels are drawn, never slower motion; where they come easily again, more.
      if (watched && gap < 0.25) { pace += (gap - pace) * 0.1; frames += 1; }
      if (!still && at - judged > 1500 && frames >= 20) {
        if (!quality.fixed) {
          if (quality.tried) {
            // The last step down bought nothing: the screen is slow, not the drawing. Back, for good.
            if (pace > quality.tried.pace * 0.9) { quality.sharp = quality.tried.sharp; quality.fixed = true; }
            quality.tried = null;
          } else if (pace > 0.027 && quality.sharp > 0.5) {
            quality.tried = { pace, sharp: quality.sharp };
            quality.sharp = Math.max(0.5, quality.sharp * 0.75);
          } else if (pace < 0.0185 && quality.sharp < 1 && quality.ups < 2) {
            quality.sharp = Math.min(1, quality.sharp / 0.75);
            quality.ups += 1;
          }
        }
        judged = at;
        frames = 0;
      }
      const ratio = Math.min(window.devicePixelRatio || 1, 2) * quality.sharp;
      const [pw, ph] = [Math.round(w * ratio), Math.round(h * ratio)];
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }

      const page = live.current;
      let scene = sceneRef.current;
      if (!scene || networkSignature(page.data) !== scene.signature) scene = adopt(page.data, !drawn);
      else if (drawn !== page.data) { scene.sync(page.data, false); scene.weigh(page.data.causes); }
      drawn = page.data;
      scene.suggested = page.suggested;

      const keyed = keyRef.current && page.wide ? sizeOf("key", keyRef.current).h + 12 : 0;
      const target = page.rowFocus ?? lit ?? page.held;
      const cam = view.frame(scene.R, w, h, [w - (page.wide ? page.sides.panel : 0), h - keyed], dt, !target, page.touring && page.wide ? page.sides.card + 24 : 0);
      const project = (p: Vec) => projectNetworkPoint(cam, p);
      const spot = pointer.current;
      const under = spot && !view.view.dragging ? scene.pick(project, spot.x, spot.y, cam.eye) : null;
      if (!same(under, lit)) { lit = under; setHover(under); wanted = 3; }
      scene.focus = target;
      for (let left = dt; left > 1e-4; left -= 0.05) scene.step(Math.min(0.05, left), still);
      const built = scene.build(cam);
      const warm = scene.time < 2.6 && !still ? 0 : clamp(scene.waiting / 100, 0, 1);
      warmth += (warm - warmth) * (still ? 1 : Math.min(1, dt * 1.6));
      renderer.render({
        ...built, width: pw, height: ph, density: ratio, time: scene.time, still, viewProj: cam.viewProj, eye: cam.eye, perUnit: (cam.focal * ph) / 2,
        air: mix(COOL, WARM, Math.sqrt(warmth)), centre: cam.centre, ink: INK, lift: LIFT, glow: quality.glow, threshold: renderer.float ? 1 : 0.8,
      });

      // ── The words over the picture ──
      const beside = view.flight.amount;
      const sight = unit(cam.eye);
      const heldNow = page.held;
      // The hours at the tip of each peak.
      const occupied: [number, number, number, number][] = [];
      for (const peak of [...scene.peaks.values()].sort((a, b) => b.want - a.want || a.id.localeCompare(b.id))) {
        const tag = slots.current.get(`tag:${peak.id}`);
        if (!tag || !peak.foot) continue;
        const size = sizeOf(`tag:${peak.id}`, tag);
        const [foot, tip] = [project(peak.foot), project(peak.foot.map((v, i) => v + peak.axis[i]! * peak.h) as Vec)];
        const [dx, dy] = [tip.x - foot.x, tip.y - foot.y];
        const l = Math.hypot(dx, dy) || 1;
        const off = 6 + tip.scale * 0.1 * scene.unit + (Math.abs(dx / l) * size.w + Math.abs(dy / l) * size.h) / 2;
        // Two tips side by side: the lower one's hours stand a step further out.
        let [left, top] = [0, 0];
        for (const step of [0, 12, 24, 36]) {
          [left, top] = [tip.x + (dx / l) * (off + step) - size.w / 2, tip.y + (dy / l) * (off + step) - size.h / 2];
          if (!occupied.some((box) => left < box[2] && left + size.w > box[0] && top < box[3] && top + size.h > box[1])) break;
        }
        const own = heldNow?.kind === "cause" && heldNow.id === peak.id;
        const shown = peak.want > 0 && peak.h > 0.6 * peak.want && dot(peak.axis, sight) > 0.1 && (beside < 0.15 || (own && beside > 0.8)) && left > 4 && top > 4 && left + size.w < cam.room[0] - 4 && top + size.h < cam.room[1];
        put(tag, left, top, shown ? "1" : "0");
        tag.style.pointerEvents = shown ? "auto" : "none";
        if (shown) occupied.push([left, top, left + size.w, top + size.h]);
      }
      // The names beside the dials: outside the sphere's outline, on each dial's own side, moved round it clear of the hours.
      const middle = project([0, 0, 0]);
      for (const cap of scene.caps) {
        const label = slots.current.get(`cap:${cap.id}`);
        if (!label) continue;
        const size = sizeOf(`cap:${cap.id}`, label);
        const centre = project(cap.centre.map((v) => v * scene!.R) as Vec);
        const length = Math.hypot(centre.x - middle.x, centre.y - middle.y);
        const away = length > 8 ? [(centre.x - middle.x) / length, (centre.y - middle.y) / length] : [0, -1];
        let reach = 0;
        const [c, s] = [Math.cos(cap.reach + 0.05), Math.sin(cap.reach + 0.05)];
        for (let k = 0; k < 12; k += 1) {
          const [ca, sa] = [Math.cos((k * Math.PI) / 6), Math.sin((k * Math.PI) / 6)];
          const rim = project([0, 1, 2].map((i) => scene!.R * (cap.centre[i]! * c + (cap.side[i]! * ca + cap.up[i]! * sa) * s)) as Vec);
          reach = Math.max(reach, (rim.x - centre.x) * away[0]! + (rim.y - centre.y) * away[1]!);
        }
        const out = Math.max(reach + 12 + 28 * Math.abs(away[0]! * away[1]!), cam.radius + 16 - length);
        let [wantLeft, wantTop, left, top] = [0, 0, 0, 0];
        let covered = true;
        // Round the outline first, then further out. The place it has is tried before any other.
        for (const place of [steps.get(cap.id) ?? 0, ...PLACES]) {
          const step = ((place + 50) % 100) - 50;
          const reachOut = length + out + ((place - step) / 100) * 26;
          const [c1, s1] = [Math.cos(step * 0.09), Math.sin(step * 0.09)];
          const to = [away[0]! * c1 - away[1]! * s1, away[0]! * s1 + away[1]! * c1];
          wantLeft = middle.x + to[0]! * reachOut + ((to[0]! - 1) * size.w) / 2;
          wantTop = middle.y + to[1]! * reachOut + ((to[1]! - 1) * size.h) / 2;
          left = clamp(wantLeft, 10, Math.max(10, cam.room[0] - size.w - 10));
          top = clamp(wantTop, 10, Math.max(10, cam.room[1] - size.h - 10));
          steps.set(cap.id, place);
          covered = occupied.some((box) => left - 8 < box[2] && left + size.w + 8 > box[0] && top - 4 < box[3] && top + size.h + 4 > box[1]);
          if (!covered) break;
        }
        // A name with no room beside its dial is left out: it is never set over the dial.
        const squeezed = Math.abs(left - wantLeft) + Math.abs(top - wantTop) > (view.view.zoom > 1.05 ? 6 : 24);
        const close = heldNow?.kind === "project" && heldNow.id === cap.id && view.view.zoom > 1.2;
        const other = scene.shown?.kind === "project" && scene.shown.id !== cap.id;
        // A side once taken is kept a little longer, so that the words do not jump as the sphere sways.
        const side = label.style.textAlign;
        label.style.textAlign = away[0]! < (side === "right" ? -0.22 : -0.38) ? "right" : away[0]! > (side === "left" ? 0.22 : 0.38) ? "left" : "center";
        put(label, left, top, beside > 0.12 || close || squeezed || covered || dot(cap.centre, sight) < 0.25 || scene.time < 1.6 + cap.row * 0.14 ? "0" : other ? "0.55" : "1");
      }
      // The names of the agents on the ring, toward the middle. Of two that would run into each other one is left out:
      // what is lit stays first, then what is in error.
      const first = (agent: NetworkScene["agents"][number]) => (scene!.focus?.kind === "agent" && scene!.focus.id === agent.id ? 0 : agent.source.status === "error" ? 1 : 2);
      const boxes: [number, number, number, number][] = [];
      const small = cam.radius < 150;
      for (const agent of [...scene.agents].sort((a, b) => first(a) - first(b) || a.id.localeCompare(b.id))) {
        const name = slots.current.get(`agent:${agent.id}`);
        if (!name) continue;
        const size = sizeOf(`agent:${agent.id}`, name);
        const on = project(agent.pos);
        const [ix, iy] = [-Math.cos(agent.bearing), Math.sin(agent.bearing)];
        const off = on.scale * 0.34 * scene.unit + 4 + (Math.abs(ix) * size.w + Math.abs(iy) * size.h) / 2;
        const [left, top] = [on.x + ix * off - size.w / 2, on.y + iy * off - size.h / 2];
        // Once left out, a name comes back only when there is clearly room.
        const room = gone.has(agent.id) ? 6 : 2;
        const mine = !scene.shown || scene.memberAgent(agent.id);
        const lone = !!scene.shown && mine;
        const cut = left < 4 || top < 4 || left + size.w > cam.room[0] - 4 || top + size.h > cam.room[1] - 4;
        const hide = !agent.out || cut || ((beside > 0.12 || small) && !lone)
          || boxes.some((box) => left - room < box[2] && left + size.w + room > box[0] && top - room < box[3] && top + size.h + room > box[1]);
        if (hide) gone.add(agent.id);
        else { gone.delete(agent.id); boxes.push([left, top, left + size.w, top + size.h]); }
        put(name, left, top, hide || scene.time < 2.2 ? "0" : mine || first(agent) === 1 ? "1" : "0.55");
      }
      // Up close on a held project, its tasks that matter now are named; beside a peak, the task it stands on and those behind it.
      const here = page.touring && heldNow?.kind === "cause" && beside > 0.9 && view.flight.t > 0.9 ? scene.causeById.get(heldNow.id) : undefined;
      const lens = heldNow?.kind === "project" && view.view.zoom > 1.2 ? scene.capById.get(heldNow.id) : undefined;
      const rank = (state: string, id: string) => (scene!.runningTask.has(id) ? 0 : state === "blocked" ? 1 : state === "in_review" ? 2 : 9);
      const chosen = here
        ? [here.id, ...here.behind.map((entry) => entry.task.id)].flatMap((id) => scene!.dotById.get(id)?.dotOf ?? []).filter((entry) => dot(entry.dir, cam.eye) > scene!.R * 1.04)
        : lens ? [...lens.dots.values()].filter((entry) => rank(entry.state, entry.task.id) < 9).sort((a, b) => rank(a.state, a.task.id) - rank(b.state, b.task.id) || a.place - b.place) : [];
      const set: [number, number, number][] = [];
      for (let i = 0; i < CHIPS; i += 1) {
        const chip = slots.current.get(`chip:${i}`);
        if (!chip) continue;
        const entry = chosen[i];
        if (!entry) { chip.style.opacity = "0"; continue; }
        const words = [entry.task.key, entry.task.title].filter(Boolean).join(" ");
        if (chip.textContent !== words) { chip.textContent = words; sizes.delete(`chip:${i}`); }
        const size = sizeOf(`chip:${i}`, chip);
        const on = project(entry.dir.map((v) => v * scene!.R) as Vec);
        const reach = on.scale * 0.2 + 7;
        const fits = (left: number) => left > 6 && left + size.w < cam.room[0] - 6 && on.y > 12 && on.y < cam.room[1] - 12 && !set.some((box) => left - 4 < box[1] && left + size.w + 4 > box[0] && Math.abs(on.y - box[2]) < 19);
        const left = fits(on.x + reach) ? on.x + reach : fits(on.x - reach - size.w) ? on.x - reach - size.w : null;
        if (left === null) { chip.style.opacity = "0"; continue; }
        set.push([left, left + size.w, on.y]);
        put(chip, left, on.y - size.h / 2, view.view.goal ? "0" : "1");
      }
      // What is under the pointer, said beside it, on the side away from the sphere's middle.
      const tip = tipRef.current;
      if (tip && lit) {
        const body = scene.agentById.get(lit.id);
        const peak = lit.kind === "cause" ? scene.peaks.get(lit.id) : undefined;
        const p = peak?.foot ? peak.foot.map((v, i) => v + peak.axis[i]! * peak.h * 0.6) as Vec : body ? body.pos : scene.dotById.get(lit.id)?.dotOf.dir.map((v) => v * scene!.R) as Vec | undefined;
        if (p) {
          const on = project(p);
          const off = on.scale * 0.4 * (lit.kind === "agent" ? scene.unit : 1) + 10;
          const [tw, th] = [tip.offsetWidth, tip.offsetHeight];
          const x = (on.x >= middle.x && on.x + off + tw < cam.room[0] - 8) || on.x - off - tw < 8 ? on.x + off : on.x - off - tw;
          const y = (on.y < middle.y && on.y - off - th > 8) || on.y + off + th > h - 8 ? on.y - off - th : on.y + off;
          put(tip, Math.max(8, x), clamp(y, 8, Math.max(8, h - th - 8)), "1");
        }
      }
      canvas.dataset.pointing = String(!!lit || (!!spot && !view.view.dragging && !!networkDialAt(cam, scene, spot.x, spot.y)));
      if (keyRef.current) keyRef.current.dataset.grounded = String(view.view.zoom > 1.05);
      frame.dataset.ready = "true";
    };
    request = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(request);
      redraw.current = () => {};
      viewWatch?.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      canvas.removeEventListener("wheel", onWheel);
      renderer?.dispose();
      sceneRef.current = null;
    };
  }, [still, view]);

  // ── Pointer and keys on the picture ──
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ id: number; x: number; y: number; far: number } | null>(null);
  const pinch = useRef(0);
  const spread = () => {
    const [a, b] = [...fingers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
    return { far: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  const placeOf = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const at = placeOf(event);
    fingers.current.set(event.pointerId, at);
    if (fingers.current.size === 2) { drag.current = null; pinch.current = spread().far; return; }
    drag.current = { id: event.pointerId, ...at, far: 0 };
    view.view.dragging = true;
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const at = placeOf(event);
    pointer.current = at;
    redraw.current();
    if (fingers.current.has(event.pointerId)) fingers.current.set(event.pointerId, at);
    if (fingers.current.size === 2) {
      const next = spread();
      view.zoomBy(next.far / pinch.current, next.x, next.y);
      pinch.current = next.far;
      return;
    }
    const held = drag.current;
    if (!held || held.id !== event.pointerId) return;
    const [dx, dy] = [at.x - held.x, at.y - held.y];
    drag.current = { id: held.id, ...at, far: held.far + Math.abs(dx) + Math.abs(dy) };
    if (dx || dy) view.drag(dx, dy);
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    fingers.current.delete(event.pointerId);
    const held = drag.current;
    if (!fingers.current.size) view.view.dragging = false;
    if (!held || held.id !== event.pointerId) return;
    drag.current = null;
    const [scene, cam] = [sceneRef.current, view.camera];
    // A press that did not move is a click.
    if (event.type !== "pointerup" || held.far >= 4 || !scene || !cam) return;
    const mark = scene.pick((p) => projectNetworkPoint(cam, p), held.x, held.y, cam.eye);
    if (mark?.kind === "cause") { visit(mark.id); return; }
    if (tour) return;      // beside a peak, a click on nothing keeps the place
    const cap = mark ? null : networkDialAt(cam, scene, held.x, held.y);
    hold(mark ?? (cap ? { kind: "project", id: cap.id } : null), !!cap);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const turn = ({ ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, [number, number]>)[event.key];
    if (turn) view.nudge(...turn);
    else if (event.key === "+" || event.key === "=") view.zoomBy(1.2);
    else if (event.key === "-") view.zoomBy(1 / 1.2);
    else if (event.key === "Home") reset();
    else return;
    event.preventDefault();
    event.stopPropagation();
    redraw.current();
  };

  /** Escape takes one step back: an action that can still be taken back, then the walk, then what is held. */
  const onEscape = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (pending.current) undo();
    else if (tour || heldTarget || view.view.zoom !== 1) reset();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  // ── The lists ──
  const lit = there(hover) ?? held;
  const litTask = lit?.kind === "task" ? taskById.get(lit.id) : undefined;
  const litRun = lit?.kind === "agent" ? data.runs.find((run) => run.agentId === lit.id && run.taskId && taskById.has(run.taskId)) : undefined;
  const litProject = litTask?.project.id ?? (litRun?.taskId ? taskById.get(litRun.taskId)?.project.id : undefined);
  const row = (target: NetworkTarget, press: () => void, children: ReactNode, eased = false) => (
    <li key={`${target.kind}:${target.id}`}>
      <button
        type="button"
        className="agent-floor-network-row"
        data-lit={same(lit, target) || (target.kind === "project" && target.id === litProject) || (target.kind === "cause" && target.id === lit?.id) ? "true" : undefined}
        data-eased={eased ? "true" : undefined}
        aria-pressed={same(held, target)}
        onClick={press}
        onMouseEnter={() => setRowFocus(target)}
        onMouseLeave={() => setRowFocus(null)}
        onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setRowFocus(target); }}
        onBlur={() => setRowFocus(null)}
      >
        {children}
      </button>
    </li>
  );
  const pressRow = (target: NetworkTarget) => () => {
    if (tour) leave(false);
    hold(target, true);
  };
  const count = (status: string) => data.agents.filter((agent) => agent.status === status).length;
  const open = data.causes.filter((entry) => entry.open);
  const waits = new Set(open.flatMap((entry) => entry.behind.map((wait) => wait.task.id))).size;
  const shownCauses = allCauses ? data.causes : data.causes.slice(0, SHOWN_CAUSES);
  const nameOf = (agentId: string | null | undefined) => (agentId ? agentById.get(agentId)?.name : undefined);

  const aside = (
    <div className="agent-floor-network-lists">
      <section className="agent-floor-network-counts" aria-label="Agents by state">
        {["running", "idle", "paused", "error"].map((status) => (
          <div key={status} data-alert={status === "error" && count(status) > 0 ? "true" : undefined}><b>{count(status)}</b><span>{status}</span></div>
        ))}
      </section>
      <section>
        <h4>Standing still</h4>
        <p className="agent-floor-network-sum">
          {blockedTasks.isError ? "The blocked tasks could not be read."
            : blockedTasks.isPending ? "Reading what is blocked…"
            : open.length ? <><b>{open.length}</b> {open.length === 1 ? "thing stands" : "things stand"} still{waits ? <>, <b>{waits}</b> {waits === 1 ? "task waits" : "tasks wait"}</> : null}</>
            : "Nothing stands still."}
        </p>
        {open.length ? <button type="button" className="agent-floor-network-go" onClick={() => visit(open[0]!.id)}>{open.length === 1 ? "Take me to it" : `Take me through all ${open.length}`}</button> : null}
        <ul>
          {shownCauses.map((entry) => {
            const on = nameOf(entry.run?.agentId);
            return row({ kind: "cause", id: entry.id }, () => visit(entry.id), (
              <>
                <span className="agent-floor-network-line">
                  <Glyph kind={entry.kind === "agent" ? "error" : "blocked"} />
                  <span className="agent-floor-network-title">{entry.task ? <Named task={entry.task} /> : entry.agent?.name}</span>
                  {entry.behind.length ? <b>{networkSpan(entry.hours)}</b> : null}
                </span>
                <span className="agent-floor-network-sub">
                  {entry.kind === "agent"
                    ? <>stopped with an error{entry.behind.length ? ` · ${tasksWait(entry.behind.length)}` : ""}</>
                    : <>{tasksWait(entry.behind.length)} · {on ? <>{on} on it <RunClock since={entry.run!.startedAt} /></> : entry.open ? <em>{idleWords(entry.task)}</em> : "being taken care of"}</>}
                </span>
              </>
            ), !entry.open);
          })}
          {data.causes.length > SHOWN_CAUSES ? <li><button type="button" className="agent-floor-network-more" onClick={() => setAllCauses(!allCauses)}>{allCauses ? "Show fewer" : `Show ${data.causes.length - SHOWN_CAUSES} more`}</button></li> : null}
        </ul>
      </section>
      <section>
        <h4>Projects</h4>
        <ul>
          {data.projects.map((project) => {
            const tasks = tasksOf(project);
            const of = (state: string) => tasks.filter((task) => task.state === state).length;
            const [done, blocked] = [of("done"), of("blocked")];
            const tone = toneOf(project);
            const parts: [string, number, string, number][] = [["done", done, tone, 1], ["in_review", of("in_review"), tone, 0.55], ["in_progress", of("in_progress"), tone, 0.3], ["blocked", blocked, "var(--network-amber)", 1]];
            const rest = tasks.length - parts.reduce((sum, part) => sum + part[1], 0);
            return row({ kind: "project", id: project.id }, pressRow({ kind: "project", id: project.id }), (
              <>
                <span className="agent-floor-network-line">
                  <Dot color={tone} />
                  <span className="agent-floor-network-title">{project.name}</span>
                  <span className="tabular-nums"><b>{done}</b> of {tasks.length}{blocked ? <> · <em>{blocked} blocked</em></> : null}</span>
                </span>
                <span className="agent-floor-network-bar" aria-hidden="true">
                  {parts.map(([state, size, color, opacity]) => (size ? <i key={state} style={{ flex: size, background: color, opacity }} /> : null))}
                  {rest ? <i style={{ flex: rest }} /> : null}
                </span>
              </>
            ));
          })}
          {data.projects.length ? null : <li className="agent-floor-network-nothing">No project has a task yet.</li>}
          {data.unshown ? <li className="agent-floor-network-nothing">{data.unshown} more project{data.unshown === 1 ? " is" : "s are"} not in the picture.</li> : null}
        </ul>
      </section>
      <section>
        <h4>Running now</h4>
        <ul>
          {data.runs.map((run, index) => {
            const found = run.taskId ? taskById.get(run.taskId) : undefined;
            if (data.runs.findIndex((entry) => entry.agentId === run.agentId) !== index) return null;
            return row({ kind: "agent", id: run.agentId }, pressRow({ kind: "agent", id: run.agentId }), (
              <>
                <span className="agent-floor-network-line">
                  <Glyph kind="running" tone={found ? toneOf(found.project) : undefined} />
                  <span className="agent-floor-network-title">{nameOf(run.agentId) ?? "An agent"}</span>
                  <RunClock since={run.startedAt} />
                </span>
                <span className="agent-floor-network-sub">
                  {found ? <><span style={{ color: toneOf(found.project) }}>{found.project.name}</span> · <Named task={found.task} /></> : "a task outside the picture"}
                </span>
              </>
            ));
          })}
          {data.runs.length ? null : <li className="agent-floor-network-nothing">Nobody is running.</li>}
        </ul>
      </section>
      {software ? <p className="agent-floor-network-nothing">No graphics card in use: the glow is off. Hardware acceleration in the browser's settings brings it back.</p> : null}
    </div>
  );

  // ── The card beside a peak: what is held up, and the one thing that sets it moving ──
  const agentPage = (id: string) => { const agent = boardAgentById.get(id); return agent ? agentUrl(agent) : "/agents/all"; };
  const taskPage = (task: NetworkTask) => issueUrl({ id: task.id, identifier: task.key });
  const nextWords = nextAt >= 0 ? "Next" : "Finish";
  const skipWords = nextAt >= 0 ? "Skip" : "Leave it";
  const cardAction = (() => {
    const go = (words: string, press: () => void) => <button ref={mainRef} type="button" className="agent-floor-network-go" onClick={press}>{words}</button>;
    const quiet = (words: string, press: () => void) => <button type="button" className="agent-floor-network-act" onClick={press}>{words}</button>;
    if (!told) return null;
    if (deal) return { words: deal.words, acts: <>{go(nextWords, onward)}{deal.sent ? null : quiet("Undo", undo)}</> };
    if (!cause?.open) {
      const on = nameOf(cause?.run?.agentId);
      return { words: on ? `${on} is already on it.` : cause ? "Something is already moving it." : "This has settled itself.", acts: go(nextWords, onward) };
    }
    if (cause.agent) {
      const { agent, behind } = cause;
      const first = behind[0]?.task;
      return {
        words: first ? "Its work stands still until it is restarted." : "Nothing it had in hand is waiting.",
        acts: (
          <>
            {go(`Restart ${agent.name}`, () => act(cause.id, first ? `${agent.name} goes back to ${first.key ?? "its task"}.` : `${agent.name} is ready for work again.`, agent.id, () => restart.mutateAsync({ agentId: agent.id, taskId: first?.id ?? null })))}
            {quiet(skipWords, onward)}
          </>
        ),
      };
    }
    const task = cause.task!;
    if (!networkCanAssign(task)) {
      return {
        words: task.state === "in_review" ? "It waits for a review." : "It is with a person.",
        acts: <><Link ref={mainRef} disableIssueQuicklook to={taskPage(task)} className="agent-floor-network-go">Open the task</Link>{quiet(skipWords, onward)}</>,
      };
    }
    if (!proposed) return { words: "Nobody is free just now.", acts: go(nextWords, onward) };
    const load = openTasks.get(proposed.id) ?? 0;
    return {
      words: `${proposed.name}, ${roleLabel(proposed.role)}, is free${proposed.id === task.assignee ? " and owns it" : ` with ${load || "no"} open task${load === 1 ? "" : "s"}`}.`,
      acts: (
        <>
          {go(`Put ${proposed.name} on it`, () => act(cause.id, `${proposed.name} takes it.`, proposed.id, () => assign.mutateAsync({ task, agentId: proposed.id })))}
          {free.length > 1 ? quiet("Someone else", () => setTour({ ...tour!, other: tour!.other + 1 })) : null}
          {quiet(skipWords, onward)}
        </>
      ),
    };
  })();
  const itself = told?.kind === "task" && told.behind.length === 1 && told.behind[0]!.task.id === told.id;
  const card = tour ? (
    <section
      ref={cardRef}
      tabIndex={-1}
      className="agent-floor-network-card"
      role="dialog"
      aria-label="What stands still"
    >
      <div className="agent-floor-network-line">
        <span className="agent-floor-network-title">{tour.over ? null : `${tour.at + 1} of ${tour.ids.length}`}</span>
        <button type="button" className="agent-floor-network-more" aria-label="Close and go back" onClick={() => leave()}>Close</button>
      </div>
      {told && cardAction ? (
        <>
          <h4>{told.task ? <Link to={taskPage(told.task)} disableIssueQuicklook><Named task={told.task} /></Link> : <Link to={agentPage(told.id)}>{told.agent?.name}</Link>}</h4>
          <p className="agent-floor-network-line">
            <Glyph kind={told.agent ? "error" : "blocked"} />
            {told.agent ? <span>Stopped with an error · {roleLabel(told.agent.role)}</span> : (
              <span>
                {told.project ? <><span style={{ color: projectById.has(told.project.id) ? toneOf(projectById.get(told.project.id)!) : undefined }}>{told.project.name}</span> · </> : null}
                {itself ? "blocked, with no open task in its way" : "holds up other work"}
              </span>
            )}
          </p>
          {told.agent?.errorReason ? <p className="agent-floor-network-reason">{told.agent.errorReason}</p> : null}
          {told.behind.length ? <p className="agent-floor-network-big"><b>{networkSpan(told.hours)}</b><span>{told.agent ? "of work standing still" : itself ? "of waiting" : "of waiting behind it"}</span></p> : null}
          {told.behind.length && !itself ? (
            <ul>
              {told.behind.slice(0, 4).map((entry) => (
                <li key={entry.task.id} className="agent-floor-network-line">
                  <Dot color={entry.project && projectById.has(entry.project.id) ? toneOf(projectById.get(entry.project.id)!) : undefined} />
                  <span className="agent-floor-network-title"><Named task={entry.task} /></span>
                  <span>{networkSpan(entry.hours)}</span>
                </li>
              ))}
              {told.behind.length > 4 ? <li>and {told.behind.length - 4} more</li> : null}
            </ul>
          ) : null}
          <p aria-live="polite">{cardAction.words}</p>
          <div className="agent-floor-network-acts">{cardAction.acts}</div>
        </>
      ) : (
        <>
          <h4>{open.length ? `${open.length} more ${open.length === 1 ? "stands" : "stand"} still` : "Nothing stands still"}</h4>
          <p aria-live="polite">{deals.size ? `You dealt with ${deals.size}. A peak comes back only where work waits and nobody is on the cause.` : "You left everything as it was."}</p>
          <div className="agent-floor-network-acts"><button ref={mainRef} type="button" className="agent-floor-network-go" onClick={() => leave()}>Done</button></div>
        </>
      )}
    </section>
  ) : null;

  // ── What is held, with the ways on from it ──
  const heldBar = held && held.kind !== "cause" && !tour ? (() => {
    const [name, to, words] = held.kind === "project" ? [projectById.get(held.id)!.name, projectUrl(projects.find((project) => project.id === held.id)!), "Open the project"]
      : held.kind === "agent" ? [agentById.get(held.id)!.name, agentPage(held.id), "Open the agent"]
      : [taskById.get(held.id)!.task.key ?? "This task", taskPage(taskById.get(held.id)!.task), "Open the task"];
    const peek = held.kind === "agent" ? peekOf(held.id) : undefined;
    return (
      <div className="agent-floor-network-held">
        <b>{name}</b>
        {peek ? <button type="button" className="agent-floor-network-act" onClick={peek}>Live transcript</button> : null}
        <Link to={to} disableIssueQuicklook className="agent-floor-network-act">{words}</Link>
        <button type="button" className="agent-floor-network-more" onClick={reset}>Let go</button>
      </div>
    );
  })() : null;

  const tip = there(hover);
  const key = <NetworkKey keyRef={keyRef} open={keyOpen} onToggle={() => setKeyOpen(!keyOpen)} />;
  return (
    <div ref={rootRef} className="agent-floor-network" data-layout={wide ? "wide" : "narrow"} data-touring={tour ? "true" : undefined} style={{ "--network-height": `${height}px`, "--network-panel": `${sides.panel}px`, "--network-card": `${sides.card}px` } as CSSProperties}
      onKeyDown={onEscape}>
      <div ref={viewRef} className="agent-floor-network-view">
        <canvas
          ref={canvasRef}
          tabIndex={0}
          role="img"
          aria-label="A sphere. Each project is a dial of dots on it, one dot per task. The agents sit in the middle; one that is running stands on a ring toward its task, joined to it by a line of light. A peak stands where work waits and nobody is on the cause, as high as the hours waited. Arrow keys turn it, plus and minus zoom, Home resets. The same information is in the lists beside it."
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => { pointer.current = null; redraw.current(); }}
          onDoubleClick={() => { if (!tour) reset(); }}
          onKeyDown={onKeyDown}
        />
        <div className="agent-floor-network-labels" aria-hidden="true">
          {data.projects.map((project) => {
            const tasks = tasksOf(project);
            const blocked = tasks.filter((task) => task.state === "blocked").length;
            return (
              <div key={project.id} ref={slot(`cap:${project.id}`)} className="agent-floor-network-name">
                <span style={{ color: toneOf(project) }}>{project.name}</span>
                <b>{Math.round((tasks.filter((task) => task.state === "done").length / Math.max(1, tasks.length)) * 100)}<small>%</small></b>
                {blocked ? <em>{blocked} blocked</em> : null}
              </div>
            );
          })}
          {data.agents.map((agent) => <span key={agent.id} ref={slot(`agent:${agent.id}`)} className="agent-floor-network-who" data-state={agent.status}>{agent.name}</span>)}
          {open.map((entry) => (
            <button key={entry.id} ref={slot(`tag:${entry.id}`)} type="button" tabIndex={-1} className="agent-floor-network-tag" data-kind={entry.kind} onClick={() => visit(entry.id)}>
              {entry.behind.length ? networkSpan(entry.hours) : "error"}
            </button>
          ))}
          {Array.from({ length: CHIPS }, (_, index) => <span key={index} ref={slot(`chip:${index}`)} className="agent-floor-network-chip" />)}
        </div>
        {tip ? (
          <div ref={tipRef} className="agent-floor-network-tip" aria-hidden="true">
            <NetworkTip target={tip} data={data} taskById={taskById} runningAgent={(taskId) => nameOf(runByTask.get(taskId)?.agentId)} openTasks={openTasks} />
          </div>
        ) : null}
        {heldBar}
        {wide ? key : null}
        {wide ? card : null}
      </div>
      {wide ? null : card}
      <aside>{aside}</aside>
      {wide ? null : key}
    </div>
  );
}

/** What the picture says of the mark under the pointer. */
function NetworkTip({ target, data, taskById, runningAgent, openTasks }: {
  target: NetworkTarget;
  data: NetworkData;
  taskById: ReadonlyMap<string, { task: NetworkTask; project: NetworkProject }>;
  runningAgent: (taskId: string) => string | undefined;
  openTasks: ReadonlyMap<string, number>;
}) {
  if (target.kind === "cause") {
    const cause = data.causes.find((entry) => entry.id === target.id);
    if (!cause) return null;
    return (
      <>
        <div className="agent-floor-network-state"><Glyph kind={cause.agent ? "error" : "blocked"} />{cause.agent ? "Error" : [idleWords(cause.task), cause.project?.name].filter(Boolean).join(" · ")}</div>
        <b>{cause.task ? <Named task={cause.task} /> : cause.agent?.name}</b>
        <div>{cause.behind.length ? `${tasksWait(cause.behind.length)}, ${networkSpan(cause.hours)} in all` : "Nothing waits for it"}</div>
      </>
    );
  }
  if (target.kind === "agent") {
    const agent = data.agents.find((entry) => entry.id === target.id);
    if (!agent) return null;
    const run = data.runs.find((entry) => entry.agentId === agent.id && entry.taskId && taskById.has(entry.taskId));
    const found = run?.taskId ? taskById.get(run.taskId) : undefined;
    const count = openTasks.get(agent.id) ?? 0;
    return (
      <>
        <div className="agent-floor-network-state"><Glyph kind={agent.status} tone={found ? toneOf(found.project) : undefined} />{agent.status} · {roleLabel(agent.role)}</div>
        <b>{agent.name}</b>
        <div>{found ? <>{found.project.name} · <Named task={found.task} /></> : `${count} open task${count === 1 ? "" : "s"}`}</div>
      </>
    );
  }
  const found = taskById.get(target.id);
  if (!found) return null;
  const { task, project } = found;
  const runner = runningAgent(task.id);
  const owner = runner ?? data.agents.find((agent) => agent.id === task.assignee)?.name;
  const blockers = task.blockedBy.flatMap((id) => taskById.get(id) ?? []);
  return (
    <>
      <div className="agent-floor-network-state">{task.state === "blocked" ? <Glyph kind="blocked" /> : <Dot color={toneOf(project)} />}{runner ? "Running" : STATE_LABEL[task.state] ?? task.state} · {project.name}</div>
      <b><Named task={task} /></b>
      {blockers.map((blocker) => <div key={blocker.task.id}>Waits for <Named task={blocker.task} />{blocker.project.id !== project.id ? ` in ${blocker.project.name}` : ""}</div>)}
      {owner && task.state !== "done" ? <div>{runner ? "With" : "Owned by"} {owner}</div> : null}
    </>
  );
}
