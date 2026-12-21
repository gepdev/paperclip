import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { resolveAgentAppearance, type AgentAppearance, type CharacterState, type Project } from "@paperclipai/shared";
import { agentAvatarUrl } from "@/lib/agent-avatar-url";
import { Link } from "@/lib/router";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { AgentFloorPad, AgentFloorTower } from "../lib/agent-floor";
import {
  ORBIT,
  assignOrbitPlaces,
  frameOrbit,
  layoutOrbitCores,
  layoutOrbitHomes,
  orbitAngle,
  orbitCamera,
  orbitDeckRadius,
  orbitFitPoints,
  orbitPodRise,
  orbitPoint,
  orbitRadius,
  orbitTrailSweep,
  projectOrbitPoint,
  type OrbitCore,
  type OrbitFraming,
  type OrbitPlace,
} from "../lib/agent-floor-orbit";
import {
  CORE_FLOATS,
  GLOW_BEAM,
  GLOW_FLOATS,
  GLOW_FLOOR_RING,
  GLOW_RING,
  GLOW_SOFT,
  LINE_ARC,
  LINE_FLOATS,
  LINE_PATH,
  OrbitBatch,
  POD_FLOATS,
  createOrbitColors,
  createOrbitRenderer,
  orbitInitialsPainter,
  type OrbitAvatar,
  type OrbitRgb,
} from "../lib/agent-floor-orbit-gl";
import { UNBLOCK_STEP_MS } from "../hooks/useUnblockCascade";
import type { ActiveProjectRow } from "../lib/dashboard-active-projects";
import { getAgentIcon } from "../lib/agent-icons";
import { agentStatusVar } from "../lib/status-colors";
import { agentUrl, projectUrl } from "../lib/utils";
import { AgentFloorPadTip, AgentFloorTowerTip, agentFloorPadLabel, agentFloorTowerLabel, type FloorRun, type FloorToken } from "./AgentFloor";
import { deriveInitials } from "./Identity";
import { ProjectTile } from "./ProjectTile";

type FloorTower = AgentFloorTower<ActiveProjectRow>;
type Focus = { projectId: string; team: boolean } | null;

export interface AgentFloorOrbitProps {
  pads: readonly AgentFloorPad[];
  towers: readonly FloorTower[];
  /** The agents on each project: those running one of its tasks and those holding an open one. */
  teams: ReadonlyMap<string, ReadonlySet<string>>;
  liveRuns: readonly FloorRun[];
  issueTitles: ReadonlyMap<string, string>;
  /** Tasks on their way from one agent to another or to their project. */
  tokens: readonly FloorToken[];
  wakingAgents?: ReadonlyMap<string, number>;
  projectOf: (pad: AgentFloorPad) => Project | undefined;
  poseOf: (pad: AgentFloorPad) => CharacterState;
  /** Stepped back while the floor shows another project's team or another role. */
  dimmed: (pad: AgentFloorPad) => boolean;
  focus: Focus;
  onFocus: (focus: Focus) => void;
  /** Opens an agent's live transcript; nothing for an agent with no run to show. */
  peekOf: (pad: AgentFloorPad) => (() => void) | undefined;
  /** The browser cannot draw the scene. */
  onUnavailable: () => void;
}

const DEFAULT_PITCH = 0.6;
const MIN_PITCH = 0.14;
const MAX_PITCH = 1.15;
/** How long a pod takes to fly to its new place, a task to change hands, and a project to light up when a task arrives, in seconds. */
const FLIGHT = 1.7;
const HANDOFF = 1.2;
const ARRIVAL = 0.7;

const projectColor = (project: Pick<Project, "color">) => project.color ?? "var(--muted-foreground)";
const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/** Where a pod is, in the scene's own units, and what the last frames left it with. */
interface Body {
  x: number;
  y: number;
  z: number;
  /** The place it is in or flying to, and where and when that flight began. */
  place: string;
  from: [number, number, number];
  since: number;
  /** When it appeared on the deck. */
  born: number;
  dim: number;
  texture: WebGLTexture | null;
}

interface LabelBox { left: number; right: number; top: number; bottom: number }

/** What the frame loop reads: the props and what follows from them. */
interface Scene extends AgentFloorOrbitProps {
  deckRadius: number;
  homes: Map<string, { x: number; z: number }>;
  cores: OrbitCore[];
  towerByProject: Map<string, FloorTower>;
  places: Map<string, OrbitPlace>;
  /** What each agent's character looks like. */
  looks: Map<string, AgentAppearance>;
  fitPoints: number[];
  hovered: string | null;
}

/**
 * The agent floor as a scene in space, drawn with WebGL. The agents that do
 * not run stand on a round deck, each in its own cell: where an agent stands
 * depends on its role and name alone, so it is found in the same place every
 * time. A running agent lifts off and flies around the project it works on:
 * what is in the air is what is being worked on, and around what. Its trail
 * grows with the age of its run. A project is a sphere of light with a ring
 * that fills with the share of its tasks done. A task that changes hands
 * crosses the scene as a comet, and one that is finished falls into its
 * project. An agent in error stands under a beam.
 *
 * Colour, pod height, poses, tooltips, the team of a project and the live
 * transcript are those of the isometric floor. The scene itself is a picture;
 * over it lies one control per agent and per project, moved with the scene,
 * so the keyboard and a screen reader reach everything. The scene is turned by
 * dragging; motion slows under the pointer and stops on a control.
 */
export default function AgentFloorOrbit(props: AgentFloorOrbitProps) {
  const { pads, towers, teams, issueTitles, projectOf, poseOf, dimmed, focus, onFocus, peekOf } = props;
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  /** The controls the pointer or the keyboard is on: the scene holds still while there is one. */
  const holders = useRef(new Set<string>());
  const slots = useRef(new Map<string, HTMLElement>());
  const slot = (key: string) => (element: HTMLElement | null) => {
    if (element) slots.current.set(key, element);
    else slots.current.delete(key);
  };

  const deckRadius = orbitDeckRadius(pads.length);
  const homes = useMemo(() => layoutOrbitHomes(pads), [pads]);
  const cores = useMemo(() => layoutOrbitCores(towers, deckRadius), [towers, deckRadius]);
  const fitPoints = useMemo(() => orbitFitPoints(deckRadius, homes.values(), cores), [deckRadius, homes, cores]);
  const looks = useMemo(() => new Map(pads.map((pad) => [pad.agent.id, resolveAgentAppearance(pad.agent.appearance, pad.agent.id)])), [pads]);
  const padById = new Map(pads.map((pad) => [pad.agent.id, pad]));
  const places = assignOrbitPlaces(pads, (agentId) => { const pad = padById.get(agentId); return pad ? projectOf(pad)?.id : undefined; }, cores);
  const towerByProject = new Map(towers.map((tower) => [tower.row.project.id, tower]));

  const scene = useRef<Scene>(null as unknown as Scene);
  scene.current = { ...props, deckRadius, homes, cores, towerByProject, places, looks, fitPoints, hovered };
  const redraw = useRef(() => {});
  useEffect(() => { redraw.current(); });

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(frame.clientWidth));
    observer.observe(frame);
    setWidth(frame.clientWidth);
    return () => observer.disconnect();
  }, []);
  const height = Math.round(Math.min(560, Math.max(300, (width ?? 640) * 0.66)));

  const camera = useRef({ yaw: 0, pitch: DEFAULT_PITCH, spin: 0, resetting: false, drag: null as { pointer: number; x: number; y: number } | null, inside: false });

  useEffect(() => {
    const canvas = canvasRef.current;
    const frame = frameRef.current;
    const overlay = overlayRef.current;
    if (!canvas || !frame || !overlay) return;
    let dirty = true;
    let renderer = createOrbitRenderer(canvas, () => { dirty = true; });
    if (!renderer) {
      scene.current.onUnavailable();
      return;
    }
    const colors = createOrbitColors(frame);
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const bodies = new Map<string, Body>();
    const comets = new Map<string, { token: FloorToken; start: number }>();
    const wakes = new Map<string, number>();
    const batches = { pods: new OrbitBatch(POD_FLOATS), cores: new OrbitBatch(CORE_FLOATS), lines: new OrbitBatch(LINE_FLOATS), glows: new OrbitBatch(GLOW_FLOATS) };
    let framing: { key: string; value: OrbitFraming } | null = null;
    let visible = true;
    let lost = false;
    let last = performance.now();
    /** Seconds for what moves by itself, and seconds for what the pointer can stop. */
    let time = 0;
    let flight = 0;
    let speed = 1;
    let request = 0;
    // Where pictures come slowly for seconds on end (a browser that draws WebGL without a graphics card),
    // the scene first gives up the fine pixels of a dense screen, then draws twenty pictures a second.
    // The first seconds do not count: the page around the scene is still loading then.
    let quality = 0;
    let pace = 0.016;
    let slowSince = 0;
    let firstFrame = 0;

    const themeWatch = new MutationObserver(() => { colors.clear(); dirty = true; });
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    const viewWatch = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => { visible = entries.some((entry) => entry.isIntersecting); });
    viewWatch?.observe(frame);
    const onLost = (event: Event) => { event.preventDefault(); lost = true; };
    const onRestored = () => {
      renderer = createOrbitRenderer(canvas, () => { dirty = true; });
      for (const body of bodies.values()) body.texture = null;
      lost = !renderer;
      dirty = true;
    };
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);

    // How large a name or a project's chip is: read once, and again after the page drew them anew.
    const sizes = new Map<string, { width: number; height: number }>();
    const lifts = new Map<string, number>();
    redraw.current = () => {
      dirty = true;
      sizes.clear();
    };
    /** The box of a label that stands centred on `x` with its lower edge at `y`. */
    const labelBox = (element: HTMLElement, key: string, x: number, y: number): LabelBox => {
      let size = sizes.get(key);
      if (!size) {
        size = { width: element.offsetWidth, height: element.offsetHeight };
        sizes.set(key, size);
      }
      return { left: x - size.width / 2, right: x + size.width / 2, top: y - size.height, bottom: y };
    };
    const place = (key: string, x: number, y: number, depth?: number) => {
      const element = slots.current.get(key);
      if (!element) return null;
      element.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      if (depth !== undefined) element.style.zIndex = String(depth);
      return element;
    };

    const tick = (now: number) => {
      request = requestAnimationFrame(tick);
      const elapsed = (now - last) / 1000;
      // At most about sixty pictures a second, whatever the screen can do.
      if (elapsed < (quality > 1 ? 0.045 : 0.012)) return;
      last = now;
      if (!renderer || lost || !visible) return;
      firstFrame ||= now;
      pace += (Math.min(0.1, elapsed) - pace) * 0.05;
      if (pace <= 0.04 || quality > 1 || now - firstFrame < 6000) slowSince = 0;
      else if (!slowSince) slowSince = now;
      else if (now - slowSince > 4000) {
        quality += 1;
        slowSince = 0;
        pace = 0.016;
      }
      const view = camera.current;
      const s = scene.current;
      const width = frame.clientWidth;
      const height = frame.clientHeight;
      if (width < 2 || height < 2) return;
      const moving = !still || view.drag !== null || view.resetting || Math.abs(view.spin) > 1e-3;
      if (!moving && !dirty) return;
      dirty = false;
      const dt = Math.min(0.1, elapsed);
      const dpr = Math.min(window.devicePixelRatio || 1, quality > 0 ? 1 : 2);
      const [pixelWidth, pixelHeight] = [Math.round(width * dpr), Math.round(height * dpr)];
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }

      // Motion slows under the pointer and stops while a control has the pointer or the keyboard.
      const holding = holders.current.size > 0 || view.drag !== null;
      const wanted = still || holding ? 0 : view.inside ? 0.3 : 1;
      speed += (wanted - speed) * (1 - Math.exp(-dt * 7));
      if (!still) {
        time += dt;
        flight += dt * speed;
      }

      // The camera: where the person turned it, a slow sway on top, and far enough to hold the whole scene.
      if (view.drag === null) {
        view.yaw += view.spin * dt;
        view.spin *= Math.exp(-dt * 3.5);
        if (view.resetting) {
          const ease = 1 - Math.exp(-dt * 6);
          view.yaw += (0 - view.yaw) * ease;
          view.pitch += (DEFAULT_PITCH - view.pitch) * ease;
          if (Math.abs(view.yaw) < 1e-3 && Math.abs(view.pitch - DEFAULT_PITCH) < 1e-3) {
            view.yaw = 0;
            view.pitch = DEFAULT_PITCH;
            view.resetting = false;
          }
        }
      }
      const aspect = width / height;
      const framingKey = `${view.yaw.toFixed(3)}:${view.pitch.toFixed(3)}:${aspect.toFixed(3)}:${s.fitPoints.length}:${s.deckRadius}`;
      if (!framing || framing.key !== framingKey) framing = { key: framingKey, value: frameOrbit(s.fitPoints, view.yaw, view.pitch, aspect) };
      const eye = orbitCamera(framing.value, view.yaw + Math.sin(flight * 0.21) * 0.05, view.pitch, aspect);
      const project = (x: number, y: number, z: number) => projectOrbitPoint(eye, x, y, z, width, height);

      const background = colors.read("var(--card)");
      const additive = background[0] * 0.299 + background[1] * 0.587 + background[2] * 0.114 < 0.5;
      const grid = colors.read("var(--agent-floor-grid)");
      const running = colors.read(`var(${agentStatusVar.running})`);
      const light = additive ? 1 : 0.55;

      // Projects.
      batches.cores.reset();
      batches.lines.reset();
      batches.glows.reset();
      const arrivals = new Map<string, number>();
      for (const [key, comet] of comets) {
        const age = time - comet.start;
        if (age > HANDOFF + ARRIVAL) comets.delete(key);
        else if (comet.token.toProjectId && age > HANDOFF) arrivals.set(comet.token.toProjectId, Math.max(arrivals.get(comet.token.toProjectId) ?? 0, 1 - (age - HANDOFF) / ARRIVAL));
      }
      for (const token of s.tokens) if (!comets.has(token.key)) comets.set(token.key, { token, start: time });
      const crews = s.cores.map(() => 0);
      for (const spot of s.places.values()) if (spot.kind === "orbit") crews[spot.core] = spot.of;
      const coreColors = s.cores.map((core) => colors.read(projectColor(s.towerByProject.get(core.projectId)!.row.project)));
      const coreShade = s.cores.map((core) => (s.focus && s.focus.projectId !== core.projectId ? 0.3 : 1));
      s.cores.forEach((core, index) => {
        const tower = s.towerByProject.get(core.projectId)!;
        const color = coreColors[index]!;
        const shade = coreShade[index]!;
        const live = tower.row.liveCount > 0 ? 1 : 0;
        const arrival = arrivals.get(core.projectId) ?? 0;
        const [x, y, z] = core.position;
        batches.cores.push(x, y, z, core.radius, ...color, live, 1 - shade, index * 0.37, arrival);
        batches.glows.push(
          x - eye.back[0] * core.radius * 0.6, y - eye.back[1] * core.radius * 0.6, z - eye.back[2] * core.radius * 0.6,
          core.radius * (3.1 + 0.2 * Math.sin(time * 1.3 + index) + arrival), ...color, (0.42 + 0.22 * live + 0.4 * arrival) * shade * light, GLOW_SOFT, 0,
        );
        if (arrival > 0) batches.glows.push(x, y, z, core.radius * (1.5 + 2.4 * (1 - arrival)), ...color, arrival * shade, GLOW_RING, 0);
        // The share of its tasks that are done, as a ring that faces the viewer and fills clockwise from the top.
        const ring = core.radius + 0.26;
        const done = tower.doneShare * 2 * Math.PI;
        const up = eye.up.map((value) => value * ring);
        const right = eye.right.map((value) => value * ring);
        batches.lines.push(x, y, z, ...up, ...right, 0, done, ...color, 0.95 * shade, LINE_ARC, 3, 0, 0);
        batches.lines.push(x, y, z, ...up, ...right, done, 2 * Math.PI - done, ...color, 0.28 * shade, LINE_ARC, 1.5, 0, 0);
        // The path its agents fly on.
        if (crews[index]! > 0) {
          const radius = orbitRadius(core, crews[index]!);
          batches.lines.push(x, y, z, ...core.u.map((value) => value * radius), ...core.v.map((value) => value * radius), 0, 2 * Math.PI, ...color, 0.2 * shade, LINE_ARC, 1.2, 0, 0);
        }
      });

      // Agents.
      batches.pods.reset();
      const avatars: (OrbitAvatar & { depth: number })[] = [];
      const order: { id: string; depth: number }[] = [];
      for (const id of bodies.keys()) if (!s.homes.has(id)) bodies.delete(id);
      for (const id of wakes.keys()) if (!s.wakingAgents?.has(id)) wakes.delete(id);
      const tops = new Map<string, [number, number, number]>();
      s.pads.forEach((pad, index) => {
        const id = pad.agent.id;
        const home = s.homes.get(id)!;
        const spot = s.places.get(id) ?? { kind: "home" as const };
        const rise = orbitPodRise(pad.rise);
        const core = spot.kind === "orbit" ? s.cores[spot.core]! : null;
        const angle = core && spot.kind === "orbit" ? orbitAngle(core, spot.core, spot.slot, spot.of, flight) : 0;
        const radius = core && spot.kind === "orbit" ? orbitRadius(core, spot.of) : 0;
        let target: [number, number, number] = [home.x, 0, home.z];
        if (core) {
          // The character's feet ride on the orbit.
          target = orbitPoint(core, radius, angle);
          target[1] -= rise;
        } else if (spot.kind === "hover") {
          target = [home.x, ORBIT.hover + 0.05 * Math.sin(time * 1.6 + index), home.z];
        }
        const placeKey = core ? `orbit:${core.projectId}` : spot.kind;
        let body = bodies.get(id);
        if (!body) {
          // Pods appear from the middle of the deck outward; one that runs then takes off.
          const born = still ? -10 : time + Math.hypot(home.x, home.z) * 0.07;
          body = { x: home.x, y: 0, z: home.z, place: still ? placeKey : "home", from: [home.x, 0, home.z], since: born + 0.5, born, dim: 0, texture: null };
          bodies.set(id, body);
        }
        if (body.place !== placeKey) {
          body.place = placeKey;
          body.from = [body.x, body.y, body.z];
          body.since = Math.max(time, body.since);
        }
        const arrived = still ? 1 : smooth(clamp01((time - body.since) / FLIGHT));
        body.x = body.from[0] + (target[0] - body.from[0]) * arrived;
        body.y = body.from[1] + (target[1] - body.from[1]) * arrived + Math.sin(arrived * Math.PI) * 0.5;
        body.z = body.from[2] + (target[2] - body.from[2]) * arrived;
        const grown = still ? 1 : smooth(clamp01((time - body.born) / 0.5));
        const isDim = s.dimmed(pad);
        body.dim += ((isDim ? 1 : 0) - body.dim) * (still ? 1 : 1 - Math.exp(-dt * 12));
        const shade = 1 - body.dim * 0.7;
        const color = colors.read(`var(${agentStatusVar[pad.state]})`);
        const lifted = clamp01(body.y / 0.3);
        const over = s.hovered === id ? 1 : 0;
        const top: [number, number, number] = [body.x, body.y + rise * grown, body.z];
        tops.set(id, top);
        batches.pods.push(body.x, body.y, body.z, ORBIT.podRadius, rise, ...color, (pad.state === "running" ? 1 : 0) + over * 0.6, body.dim, lifted, grown);

        const pose = s.poseOf(pad);
        // The picture the isometric floor shows, at the same size: the browser already holds it. The server draws
        // each one in most of a second, so a picture asked for at another size would arrive long after the scene.
        const texture = renderer!.texture(
          agentAvatarUrl(s.looks.get(id)!, 48, window.devicePixelRatio > 1 ? 2 : 1, pose, pad.state === "paused", "transparent", "front"),
          (pen, size) => orbitInitialsPainter(deriveInitials(pad.agent.name), colors.css("var(--muted)"), colors.css("var(--muted-foreground)"))(pen, size),
        );
        // A character keeps its last pose until the picture of the new one has arrived.
        if (texture.ready || !body.texture) body.texture = texture.texture;
        const seen = project(top[0], top[1], top[2]);
        avatars.push({ texture: body.texture, position: top, size: ORBIT.avatar, alpha: grown * shade, glow: grid, glowStrength: pose === "working" ? 0.9 * shade : 0, depth: seen.depth });
        order.push({ id, depth: seen.depth });

        // Where it belongs while it is away.
        if (lifted > 0.01) {
          batches.glows.push(home.x, 0.02, home.z, ORBIT.podRadius * 0.86, ...color, 0.3 * lifted * shade, GLOW_FLOOR_RING, 0);
          batches.glows.push(body.x, body.y - 0.1, body.z, 0.8, ...color, 0.5 * lifted * shade * light, GLOW_SOFT, 0);
        }
        if (spot.kind === "hover" && lifted > 0.01) batches.glows.push(home.x, 0, home.z, 0.16, ...color, 0.5 * lifted * shade, GLOW_BEAM, body.y);
        if (core && spot.kind === "orbit") {
          const tower = s.towerByProject.get(core.projectId)!;
          const tint = coreColors[spot.core]!;
          const strength = arrived * shade * coreShade[spot.core]!;
          const run = s.liveRuns.find((entry) => entry.id === pad.liveRunId);
          const startedAt = run && "startedAt" in run ? new Date(run.startedAt ?? run.createdAt).getTime() : NaN;
          const sweep = -core.direction * orbitTrailSweep(Number.isFinite(startedAt) ? Date.now() - startedAt : null);
          const [u, v] = [core.u.map((value) => value * radius), core.v.map((value) => value * radius)];
          batches.lines.push(...core.position, ...u, ...v, angle, sweep, ...tint, 0.22 * strength, LINE_ARC, 9, 1.1, 0);
          batches.lines.push(...core.position, ...u, ...v, angle, sweep, ...tint, 0.95 * strength, LINE_ARC, 2.6, 1.5, 0);
          // The line to its project, with marks that run toward it: dashes while the run is still queued.
          batches.lines.push(
            ...top, core.position[0] - top[0], core.position[1] - top[1], core.position[2] - top[2], 0, 0, 0,
            0, 1, ...tint, (tower.row.liveCount > 0 ? 0.6 : 0.4) * strength, LINE_PATH, 1.6, 0, pad.liveRunQueued ? 14 : 5,
          );
        }
        if (pose === "working" && body.dim < 0.5) {
          for (const offset of still ? [0] : [0, 0.5]) {
            const phase = still ? 0.2 : (time / 2.4 + index * 0.37 + offset) % 1;
            batches.glows.push(top[0], top[1] + 0.03 + phase * 0.6, top[2], ORBIT.podRadius * (0.86 - 0.26 * phase), ...grid, (1 - phase) * 0.85 * grown, GLOW_FLOOR_RING, 0);
          }
        }
        if (pad.state === "error") {
          const beat = still ? 0.7 : 0.6 + 0.3 * Math.sin(time * 3.2 + index);
          batches.glows.push(top[0], top[1], top[2], 0.3, ...color, beat * shade * grown, GLOW_BEAM, 2.6);
          batches.glows.push(top[0], top[1] + 0.1, top[2], 1.1, ...color, 0.35 * beat * shade * grown * light, GLOW_SOFT, 0);
        }
        // A blocked task of it was just freed: rings spread from it three times, when the release reaches it.
        const step = s.wakingAgents?.get(id);
        if (step !== undefined && pad.state !== "running" && !still) {
          if (!wakes.has(id)) wakes.set(id, time + (step * UNBLOCK_STEP_MS) / 1000);
          const beats = (time - wakes.get(id)!) / 1.2;
          if (beats >= 0 && beats < 3) batches.glows.push(top[0], top[1] + 0.03, top[2], ORBIT.podRadius * (0.5 + 1.1 * (beats % 1)), ...running, 1 - (beats % 1), GLOW_FLOOR_RING, 0);
        }
      });

      // A project in focus shows its whole team: a line to every agent of it that is not on its orbit.
      if (s.focus?.team) {
        const index = s.cores.findIndex((core) => core.projectId === s.focus!.projectId);
        const core = s.cores[index];
        for (const agentId of (core && s.teams.get(core.projectId)) || []) {
          const top = tops.get(agentId);
          const spot = s.places.get(agentId);
          if (!top || (spot?.kind === "orbit" && spot.core === index)) continue;
          batches.lines.push(...core!.position, top[0] - core!.position[0], top[1] - core!.position[1], top[2] - core!.position[2], 0, 0.5, 0, 0, 1, ...coreColors[index]!, 0.55, LINE_PATH, 1.4, 0, 12);
        }
      }

      // Tasks on their way.
      for (const { token, start } of comets.values()) {
        const age = time - start;
        const from = tops.get(token.fromAgentId);
        const toAgent = token.toAgentId ? tops.get(token.toAgentId) : undefined;
        const coreIndex = s.cores.findIndex((core) => core.projectId === token.toProjectId);
        const to = toAgent ? [toAgent[0], toAgent[1] + 0.5, toAgent[2]] : s.cores[coreIndex]?.position;
        if (!from || !to || age > HANDOFF) continue;
        const color = toAgent || coreIndex < 0 ? running : coreColors[coreIndex]!;
        const start3 = [from[0], from[1] + 0.5, from[2]];
        const span = [to[0]! - start3[0]!, to[1]! - start3[1]!, to[2]! - start3[2]!];
        const arch = 0.7 + 0.12 * Math.hypot(...span);
        const at = smooth(clamp01(age / HANDOFF));
        const fade = Math.min(1, age / 0.15, (HANDOFF - age) / 0.15);
        batches.lines.push(...start3, ...span, 0, arch, 0, at, -Math.min(at, 0.4), ...color, fade, LINE_PATH, 3.6, 1.3, 0);
        const head = [start3[0]! + span[0]! * at, start3[1]! + span[1]! * at + arch * 4 * at * (1 - at), start3[2]! + span[2]! * at];
        batches.glows.push(...head, 0.5, ...color, fade * light, GLOW_SOFT, 0);
        batches.glows.push(...head, 0.2, 1, 1, 1, fade * (additive ? 1 : 0), GLOW_SOFT, 0);
      }

      renderer.begin({
        camera: eye,
        width: pixelWidth,
        height: pixelHeight,
        dpr,
        time,
        additive,
        deckRadius: s.deckRadius,
        pitch: ORBIT.pitch,
        background,
        deck: colors.read("var(--agent-floor-orbit-deck)"),
        grid,
        border: colors.read("var(--border)"),
        lights: s.cores.map((core, index) => ({
          position: core.position,
          color: coreColors[index]!,
          strength: (additive ? 0.8 : 0.4) * coreShade[index]! * (s.towerByProject.get(core.projectId)!.row.liveCount > 0 ? 1.3 : 1),
        })),
      });
      renderer.pods(batches.pods);
      renderer.cores(batches.cores);
      renderer.avatars(avatars.sort((a, b) => b.depth - a.depth));
      renderer.lines(batches.lines);
      renderer.glows(batches.glows);

      // The controls, badges and names follow what was drawn; a nearer agent's control lies over a farther one's.
      const names: { key: string; x: number; y: number }[] = [];
      order.sort((a, b) => b.depth - a.depth).forEach(({ id }, rank) => {
        const top = tops.get(id)!;
        const foot = project(top[0], top[1], top[2]);
        const tall = ORBIT.avatar * foot.scale;
        const control = place(`pod:${id}`, foot.x - tall * 0.4, foot.y - tall, rank + 1);
        if (control) {
          control.style.width = `${(tall * 0.8).toFixed(1)}px`;
          control.style.height = `${(tall * 1.25).toFixed(1)}px`;
        }
        // The badge shrinks with a character that stands far away.
        const badge = place(`badge:${id}`, foot.x + tall * 0.34, foot.y - tall * 0.76, rank + 1);
        if (badge) badge.style.transform += ` scale(${Math.min(1, tall / 48).toFixed(2)})`;
        if (slots.current.has(`name:${id}`)) names.push({ key: `name:${id}`, x: foot.x, y: foot.y - tall - 4 });
      });
      const taken: LabelBox[] = [];
      s.cores.forEach((core) => {
        const [x, y, z] = core.position;
        const centre = project(x, y, z);
        const reach = (core.radius + 0.3) * centre.scale;
        const control = place(`core:${core.projectId}`, centre.x - reach, centre.y - reach);
        if (control) control.style.width = control.style.height = `${(reach * 2).toFixed(1)}px`;
        const chip = place(`chip:${core.projectId}`, centre.x, centre.y - reach - 4);
        if (chip) taken.push(labelBox(chip, `chip:${core.projectId}`, centre.x, centre.y - reach - 4));
      });
      // A name that would lie over a project's name or over another name moves up until it is free, and glides there.
      for (const name of names.sort((a, b) => a.y - b.y)) {
        const element = slots.current.get(name.key)!;
        let box = labelBox(element, name.key, name.x, name.y);
        for (let attempt = 0; attempt < 6; attempt += 1) {
          const hit = taken.find((other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top);
          if (!hit) break;
          box = { ...box, top: hit.top - 2 - (box.bottom - box.top), bottom: hit.top - 2 };
        }
        taken.push(box);
        const wanted = box.bottom - name.y;
        const lift = (lifts.get(name.key) ?? wanted) + (wanted - (lifts.get(name.key) ?? wanted)) * (still ? 1 : 1 - Math.exp(-dt * 10));
        lifts.set(name.key, lift);
        place(name.key, name.x, name.y + lift);
      }
      for (const key of lifts.keys()) if (!slots.current.has(key)) lifts.delete(key);
      overlay.dataset.ready = "true";
    };
    request = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(request);
      redraw.current = () => {};
      themeWatch.disconnect();
      viewWatch?.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      colors.dispose();
      renderer?.dispose();
    };
  }, []);

  /** The handlers that tell the scene a control has the pointer or the keyboard. */
  const attention = (key: string, agentId: string | null, target: Focus) => {
    const set = (on: boolean) => {
      if (on) holders.current.add(key);
      else holders.current.delete(key);
      if (agentId) setHovered((current) => (on ? agentId : current === agentId ? null : current));
      if (target) onFocus(on ? target : null);
    };
    return {
      onMouseEnter: () => set(true),
      onMouseLeave: () => set(false),
      onFocus: () => set(true),
      onBlur: () => set(false),
    };
  };

  const view = camera.current;
  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    view.drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
    view.spin = 0;
    view.resetting = false;
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (view.drag?.pointer !== event.pointerId) return;
    const [dx, dy] = [event.clientX - view.drag.x, event.clientY - view.drag.y];
    view.drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
    view.yaw -= dx * 0.008;
    view.pitch = Math.min(MAX_PITCH, Math.max(MIN_PITCH, view.pitch + dy * 0.005));
    view.spin = -dx * 0.25;
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (view.drag?.pointer === event.pointerId) view.drag = null;
  };

  return (
    <div
      ref={frameRef}
      className="agent-floor-orbit"
      style={{ height }}
      onPointerEnter={() => { view.inside = true; }}
      onPointerLeave={() => { view.inside = false; }}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => {
          // Back by the short way round, however often the scene was turned.
          view.yaw = Math.atan2(Math.sin(view.yaw), Math.cos(view.yaw));
          view.resetting = true;
          view.spin = 0;
        }}
      />
      <TooltipProvider>
        <div ref={overlayRef} className="agent-floor-orbit-overlay">
          {cores.map((core) => {
            const tower = towerByProject.get(core.projectId)!;
            const { project } = tower.row;
            const teamSize = teams.get(project.id)?.size ?? 0;
            return (
              <span key={project.id} ref={slot(`core:${project.id}`)} className="agent-floor-orbit-slot">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Link
                      to={projectUrl(project)}
                      className="agent-floor-orbit-core"
                      data-live={tower.row.liveCount > 0 ? "true" : undefined}
                      aria-label={agentFloorTowerLabel(tower.row)}
                      {...attention(`core:${project.id}`, null, { projectId: project.id, team: true })}
                    />
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={22}>
                    <AgentFloorTowerTip row={tower.row} teamSize={teamSize} />
                  </TooltipContent>
                </Tooltip>
              </span>
            );
          })}
          {pads.map((pad) => {
            const project = projectOf(pad);
            const issueTitle = pad.liveIssueId ? issueTitles.get(pad.liveIssueId) : undefined;
            const waking = props.wakingAgents?.has(pad.agent.id) ?? false;
            const onPeek = peekOf(pad);
            const shared = {
              className: "agent-floor-orbit-pod",
              "data-state": pad.state,
              "data-pose": poseOf(pad),
              "data-place": places.get(pad.agent.id)?.kind,
              "data-dim": dimmed(pad) ? "true" : undefined,
              ...attention(`pod:${pad.agent.id}`, pad.agent.id, project ? { projectId: project.id, team: false } : null),
            };
            const label = agentFloorPadLabel(pad, issueTitle, project, waking);
            return (
              <span key={pad.agent.id} ref={slot(`pod:${pad.agent.id}`)} className="agent-floor-orbit-slot">
                <Tooltip>
                  <TooltipTrigger asChild>
                    {onPeek ? (
                      <button type="button" {...shared} aria-label={`${label}. Show the live transcript`} onClick={onPeek} />
                    ) : (
                      <Link to={agentUrl(pad.agent)} {...shared} aria-label={label} />
                    )}
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={6}>
                    <AgentFloorPadTip pad={pad} issueTitle={issueTitle} project={project} />
                  </TooltipContent>
                </Tooltip>
              </span>
            );
          })}
          {/* Each agent's own icon at its character's shoulder. */}
          {pads.map((pad) => {
            const Icon = getAgentIcon(pad.agent.icon);
            return (
              <span key={pad.agent.id} ref={slot(`badge:${pad.agent.id}`)} className="agent-floor-badge agent-floor-orbit-mark" data-dim={dimmed(pad) ? "true" : undefined} aria-hidden="true">
                <Icon />
              </span>
            );
          })}
          {cores.map((core) => {
            const tower = towerByProject.get(core.projectId)!;
            const { project } = tower.row;
            return (
              <span
                key={project.id}
                ref={slot(`chip:${project.id}`)}
                className="agent-floor-chip agent-floor-orbit-mark"
                data-anchor="above"
                data-focus={focus ? (focus.projectId === project.id ? "on" : "off") : undefined}
                style={{ "--chip-color": projectColor(project) } as CSSProperties}
                aria-hidden="true"
              >
                <ProjectTile color={project.color ?? null} icon={project.icon ?? null} size="xs" className="rounded-none" />
                <span className="min-w-0 truncate">{project.name}</span>
                <span className="tabular-nums text-muted-foreground">{Math.round(tower.doneShare * 100)}%</span>
              </span>
            );
          })}
          {/* Names of the running agents. */}
          {pads.filter((pad) => pad.state === "running").map((pad) => {
            // An agent on an orbit is with its project; one that hovers over its cell carries the project's tile.
            const project = places.get(pad.agent.id)?.kind === "hover" ? projectOf(pad) : undefined;
            return (
              <span key={pad.agent.id} ref={slot(`name:${pad.agent.id}`)} className="agent-floor-label agent-floor-orbit-mark" aria-hidden="true">
                {project ? <ProjectTile color={project.color ?? null} icon={project.icon ?? null} size="xs" className="-ml-1.5 rounded-none" /> : null}
                <span className="min-w-0 truncate">{pad.agent.name}</span>
              </span>
            );
          })}
        </div>
      </TooltipProvider>
    </div>
  );
}
