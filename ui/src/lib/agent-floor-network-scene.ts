// The scene: a sphere, seen from one side.
//   - On the half that faces the viewer, a dial of dots per project, the dials in a ring: one dot
//     per task. Within a dial the dots stand by state from the centre outward, done first, so the
//     quiet heart of a dial is what is done and its lit edge is what is still open.
//   - Inside the ring, the agents. Those at rest sit together in the middle, the agents of one role
//     next to each other. An agent that starts to run steps out onto a ring round them, to the side
//     its task is on, and a line with light travelling along it joins it to that task; an agent in
//     error steps out too. So who is at work, and on what, is read from where the agents stand.
//   - The lines to the other tasks an agent owns appear when it, its task or its project is in focus.
//   - An amber arc from a blocked task to the task that blocks it, which wears an amber ring.
//   - A peak stands where work waits and nobody is on the cause. It stands on the cause, not on the tasks
//     that suffer from it, and its height is the hours all of those have waited, added up. Put somebody on
//     the cause and the peak falls. So a smooth sphere means: nothing here needs a person.
// Colour means one thing each: a project's own colour on its dial, white for what is running,
// amber for what is blocked, red for an agent in error. Everything else is one quiet grey-blue.
// This file is geometry and state. Drawing is the renderer's; words are the page's.
import { CURVE, KIND, MARK, PEAK, SHAPE } from "./agent-floor-network-gl";
import type { NetworkAgent, NetworkCause, NetworkData, NetworkProject, NetworkTask } from "./agent-floor-network";

export type Vec = [number, number, number];
/** What the pointer, a row or a press can be on. */
export interface NetworkTarget { kind: "project" | "agent" | "task" | "cause"; id: string }
/** Where a point of the scene lands in the picture, and how many pixels one world unit measures there. */
export interface NetworkSpot { x: number; y: number; scale: number }
export interface NetworkEye { eye: Vec; right: Vec; up: Vec }

/** A task's dot: the direction it lies in, and the one it glides to. */
export interface NetworkDot { task: NetworkTask; place: number; dir: Vec; want: Vec; state: string; changed: number }
/** A project's dial. */
export interface NetworkCap {
id: string; project: NetworkProject; row: number;
centre: Vec; side: Vec; up: Vec; top: Vec; clockwise: Vec;
/** How far it reaches from its centre, in radians. */
reach: number;
color: Vec; css: string; rimColor: Vec;
dots: Map<string, NetworkDot>;
count: number; done: number; running: number; blocked: number;
complete: boolean; flash: number; share?: number;
}
export interface NetworkBody {
id: string; source: NetworkAgent; home: Vec; pos: Vec; want: Vec;
/** On the ring: at work, or in error. */
out: boolean;
fired: number; job: { cap: NetworkCap; taskId: string } | null; running: boolean; bearing: number;
}
export interface NetworkPeak {
id: string; kind: "task" | "agent";
/** Its height now, how fast that changes, and the height it goes to. */
h: number; v: number; want: number;
hours: number; phase: number; foot: Vec | null; axis: Vec;
}

export interface NetworkScene {
caps: NetworkCap[]; agents: NetworkBody[];
ripples: { dir: Vec; born: number; size: number }[];
waves: { axis: Vec; born: number; reach: number; color: Vec }[];
peaks: Map<string, NetworkPeak>;
causes: readonly NetworkCause[]; causeById: Map<string, NetworkCause>;
/** The hours that all open causes have cost, each waiting task counted once. */
waiting: number;
/** The agent the card proposes: lit with the cause. */
suggested: string | null;
time: number; focusAmount: number; focus: NetworkTarget | null; shown: NetworkTarget | null;
signature: string;
R: number; workR: number; unit: number;
capById: Map<string, NetworkCap>; agentById: Map<string, NetworkBody>;
dotById: Map<string, { dotOf: NetworkDot; cap: NetworkCap }>;
runningTask: Map<string, string>; blocking: Set<string>;
skin(): { data: Float32Array; count: number };
sync(next: NetworkData, quiet: boolean): void;
weigh(causes: readonly NetworkCause[]): void;
step(dt: number, still: boolean): void;
holder(task: NetworkTask): string | null;
memberAgent(id: string): boolean;
build(cam: NetworkEye): { marks: Float32Array; markCount: number; curves: Float32Array; curveCount: number; peaks: Float32Array; peakCount: number };
pick(project: (p: Vec) => NetworkSpot, px: number, py: number, eye: Vec): NetworkTarget | null;
}

/** As many dials as stand side by side without the sphere growing out of the picture. */
export const NETWORK_MAX_PROJECTS = 6;

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const SPACING = 0.9;                       // from one task's dot to the next, in world units
const RING = 0.86;                         // how far off the middle of the view the dials stand, in radians
const EDGE = 1.2;                          // no dial reaches further off the middle of the view than this
const WORK_R = 0.42, WORK_AT = 1.02;       // the ring the working agents step out to: its distance from the middle as a share of the sphere's, and how far off the middle of the view
const RANK: Record<string, number> = { done: 0, in_review: 1, in_progress: 2, blocked: 3, todo: 4, backlog: 5 };
const rankOf = (state: string) => RANK[state] ?? RANK.todo;     // a state this page does not know reads as to do
const NEUTRAL: Vec = [0.50, 0.58, 0.76];        // the structure's own light
const PALE: Vec = [0.74, 0.77, 0.87];           // an agent at rest
const WHITE: Vec = [1.0, 0.97, 0.93];           // running
const AMBER: Vec = [1.0, 0.60, 0.08];           // blocked
const RED: Vec = [1.0, 0.22, 0.16];             // error

// ── Small maths ──
export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: Vec): Vec => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const mix = (a: Vec, b: Vec, t: number): Vec => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const ease = (t: number) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };
const hashOf = (text: string) => { let h = 2166136261; for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296; };

/**
 * A project's colour, made to sit with the others: one lightness, a held-back saturation, and
 * kept clear of the two hues that mean something here (amber for blocked, red for error).
 * Returns it as light (linear) and as a CSS colour for the text.
 */
export function networkTone(hex: string): { light: Vec; css: string } {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0;
  if (max > min) h = max === r ? ((g - b) / (max - min)) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
  h = ((h * 60) + 360) % 360;
  // The reds are pressed into the magentas and the oranges and yellows into the limes, each keeping its order,
  // so two such projects still differ from each other.
  if (h >= 330 || h < 18) h = 295 + (((h + 30) % 360) / 48) * 30;
  else if (h < 68) h = 70 + ((h - 18) / 50) * 25;
  const s = Math.min(0.72, max === 0 ? 0 : (max - min) / max + 0.1);
  const l = 0.64;
  const f = (k: number) => { const m = (k + h / 30) % 12; const a = s * Math.min(l, 1 - l); return l - a * Math.max(-1, Math.min(m - 3, 9 - m, 1)); };
  const rgb = [f(0), f(8), f(4)];
  return { light: rgb.map((v) => Math.pow(v, 2.2)) as Vec, css: `rgb(${rgb.map((v) => Math.round(v * 255)).join(' ')})` };
}

/** The tasks of a project that have a dot. */
export const tasksOf = (project: NetworkProject) => project.tasks.filter((task) => task.state !== 'cancelled');
/**
 * What a scene was built for: when the agents or the projects are no longer the same, it takes a new one.
 * A project that has grown or shrunk enough to need a dial of another size counts as changed too.
 */
export const networkSignature = (data: NetworkData) => `${data.agents.map((agent) => agent.id).join(',')}|${data.projects.map((project) => `${project.id}:${Math.round(Math.sqrt(tasksOf(project).length))}`).join(',')}`;

const HOURS_PER_LINE = 6;                    // one contour line on a peak
const HOURS_FULL = 60;                     // from here on a peak grows no taller, only its lines draw closer

/** `arrive` lets the picture assemble itself once: the dots travel out from the middle to their dials. */
export function createNetworkScene(initial: NetworkData, arrive: boolean): NetworkScene {
  let data = initial;
  // Filled in below, before anyone else sees it.
  const scene = { caps: [], agents: [], ripples: [], waves: [], peaks: new Map(), causes: [], causeById: new Map(), waiting: 0, suggested: null, time: arrive ? 0 : 10, focusAmount: 0, focus: null, shown: null, signature: networkSignature(data) } as unknown as NetworkScene;

  // ── The dials: sized by their tasks, set in a ring that faces the viewer ──
  const all = [...data.projects].sort((a, b) => tasksOf(b).length - tasksOf(a).length || a.name.localeCompare(b.name));
  const projects = all.slice(0, NETWORK_MAX_PROJECTS);
  const widthOf = (count: number) => SPACING * Math.sqrt((Math.max(1, count) * 0.95) / Math.PI);   // a dial's radius, laid flat
  const radii = projects.map((project) => widthOf(tasksOf(project).length));
  // The sphere is as small as lets the dials stand side by side round the ring, clear of the agents inside it.
  const sum = radii.reduce((total, r) => total + 2 * r + 1.1, 0);
  const widest = radii.length ? Math.max(...radii) : 0;
  let R = Math.max(sum / (2 * Math.PI * Math.sin(RING) * 0.84), Math.sqrt(data.agents.length) * 1.8, 4);
  // A dial stands no further out than keeps its far edge well short of the sphere's edge, where dots would be squashed.
  const tiltOf = (width: number) => Math.min(RING, EDGE - width / R);
  while (R * Math.sin(Math.max(0.05, tiltOf(widest) - widest / R)) - R * WORK_R * Math.sin(WORK_AT) < 0.55 && R < 400) R *= 1.03;
  scene.R = R;
  scene.workR = R * WORK_R;
  // The agents' marks grow with the sphere, as the room between them does, so they stay readable in a large company.
  scene.unit = Math.max(1, R / 8.5);
  const U = scene.unit;
  let at = Math.PI * 0.86;                             // the largest starts at the upper left; the rest follow clockwise
  projects.forEach((project, row) => {
    const share = ((2 * radii[row] + 1.1) / sum) * 2 * Math.PI;
    at -= share / 2;
    const tilt = tiltOf(radii[row]);
    const centre: Vec = [Math.sin(tilt) * Math.cos(at), Math.sin(tilt) * Math.sin(at), Math.cos(tilt)];
    at -= share / 2;
    const side = unit(cross([0, 0, 1], centre));
    const tone = networkTone(project.color);
    // Where the ring that shows a project's progress starts (the top of its dial) and which way it runs (clockwise).
    const top = unit(add([0, 1, 0], scale(centre, -centre[1])));
    scene.caps.push({
      id: project.id, project, row, centre, side, up: cross(centre, side), top, clockwise: cross(top, centre), reach: 0, color: tone.light, css: tone.css,
      rimColor: mix(tone.light, WHITE, 0.6), dots: new Map(), count: 0, done: 0, running: 0, blocked: 0, complete: false, flash: 0,
    });
  });
  scene.capById = new Map(scene.caps.map((cap) => [cap.id, cap]));
  /** Where the i-th of a dial's n places is: a sunflower's pattern, even over the dial. */
  const placeOf = (cap: NetworkCap, i: number, n: number) => {
    const polar = Math.acos(1 - ((i + 0.5) / n) * (1 - Math.cos(cap.reach)));
    const off = add(scale(cap.side, Math.cos(i * GOLDEN)), scale(cap.up, Math.sin(i * GOLDEN)));
    return unit(add(scale(cap.centre, Math.cos(polar)), scale(off, Math.sin(polar))));
  };

  // ── The skin: fine points over the sphere, left out where a dial stands. It never changes. ──
  scene.skin = function () {
    const count = Math.round(R * R * 40);
    const out = new Float32Array(count * MARK);
    let n = 0;
    for (let i = 0; i < count; i += 1) {
      const y = 1 - (2 * (i + 0.5)) / count;
      const ring = Math.sqrt(1 - y * y);
      const d: Vec = [Math.cos(i * GOLDEN) * ring, y, Math.sin(i * GOLDEN) * ring];
      if (scene.caps.some((cap) => Math.acos(clamp(dot(d, cap.centre), -1, 1)) < cap.reach + 0.1)) continue;
      out.set([d[0] * R, d[1] * R, d[2] * R, 0.06, NEUTRAL[0], NEUTRAL[1], NEUTRAL[2], 0.22, 0, 0, 0, SHAPE.skin, d[0], d[1], d[2], 0], n * MARK);
      n += 1;
    }
    return { data: out, count: n };
  };

  // ── The agents: each has a seat in the middle, on a lattice, those of one role side by side in a wedge of it ──
  const ordered = [...data.agents].sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  const pitch = 0.56 * U;
  const reachOut = Math.ceil(Math.sqrt(ordered.length / 3)) + 1;
  const cells: { x: number; y: number; far: number; turn: number }[] = [];
  for (let q = -reachOut; q <= reachOut; q += 1) for (let r = -reachOut; r <= reachOut; r += 1) {
    if (Math.abs(q + r) > reachOut) continue;
    const [x, y] = [pitch * (q + r / 2), pitch * r * 0.8660254];
    cells.push({ x, y, far: Math.hypot(x, y), turn: Math.atan2(y, x) });
  }
  cells.sort((a, b) => a.far - b.far || a.turn - b.turn);
  const seats = cells.slice(0, ordered.length).sort((a, b) => a.turn - b.turn || a.far - b.far);
  const dome = Math.max(1.7 * Math.max(pitch, ...seats.map((seat) => seat.far)), R * 0.2);     // the lattice lies on a shallow dome, toward the viewer
  ordered.forEach((source, i) => {
    const home: Vec = [seats[i].x, seats[i].y, Math.sqrt(dome * dome - seats[i].far * seats[i].far)];
    scene.agents.push({ id: source.id, source, home, pos: home, want: home, out: false, fired: -9, job: null, running: false, bearing: 0 });
  });
  scene.agentById = new Map(scene.agents.map((agent) => [agent.id, agent]));

  // ── Reading the data ──
  scene.sync = function (next: NetworkData, quiet: boolean) {
    data = next;
    scene.runningTask = new Map(data.runs.flatMap((run) => (run.taskId ? [[run.taskId, run.agentId] as const] : [])));
    scene.dotById = new Map();
    for (const cap of scene.caps) {
      const project = data.projects.find((entry) => entry.id === cap.id) || cap.project;
      const tasks = tasksOf(project);
      cap.project = project;
      cap.count = tasks.length;
      // The dial is as wide as its tasks need: it grows and shrinks with them.
      cap.reach = Math.acos(clamp(1 - (Math.max(1, tasks.length) * 0.95 * SPACING * SPACING) / (2 * Math.PI * R * R), -1, 1));
      const wasComplete = cap.complete;
      cap.done = tasks.filter((task) => task.state === 'done').length;
      cap.blocked = tasks.filter((task) => task.state === 'blocked').length;
      cap.running = tasks.filter((task) => scene.runningTask.has(task.id)).length;
      cap.complete = tasks.length > 0 && cap.done === tasks.length;
      if (cap.share === undefined) cap.share = arrive ? 0 : cap.done / Math.max(1, tasks.length);

      // Each state has a run of places, from the centre outward. A task that is already inside its
      // state's run keeps its place; only those that are not move, to the places that are free.
      // One finished task therefore moves a handful of dots, not the whole dial.
      const counts = [0, 0, 0, 0, 0, 0];
      for (const task of tasks) counts[rankOf(task.state)] += 1;
      const starts = counts.map((_, r) => counts.slice(0, r).reduce((total, c) => total + c, 0));
      const taken = new Array(tasks.length).fill(false);
      const homeless: NetworkTask[] = [];
      for (const task of tasks) {
        const known = cap.dots.get(task.id);
        const r = rankOf(task.state);
        if (known && known.place >= starts[r] && known.place < starts[r] + counts[r] && !taken[known.place]) taken[known.place] = true;
        else homeless.push(task);
      }
      homeless.sort((p, q) => p.id.localeCompare(q.id));
      for (const task of homeless) {
        const r = rankOf(task.state);
        let place = starts[r];
        while (taken[place]) place += 1;
        taken[place] = true;
        const known = cap.dots.get(task.id);
        if (known) known.place = place;
        else cap.dots.set(task.id, { task, place, dir: placeOf(cap, place, tasks.length), state: task.state, changed: -9, want: placeOf(cap, place, tasks.length) });
      }
      const present = new Set(tasks.map((task) => task.id));
      for (const id of [...cap.dots.keys()]) if (!present.has(id)) cap.dots.delete(id);
      for (const task of tasks) {
        const dotOf = cap.dots.get(task.id)!;
        // A task that was just finished: one ring opens from its dot.
        if (!quiet && dotOf.state !== 'done' && task.state === 'done' && !(cap.complete && !wasComplete)) scene.ripples.push({ dir: dotOf.dir, born: scene.time, size: 1.5 });
        if (dotOf.state !== task.state) dotOf.changed = scene.time;
        dotOf.task = task; dotOf.state = task.state; dotOf.want = placeOf(cap, dotOf.place, tasks.length);
        scene.dotById.set(task.id, { dotOf, cap });
      }
      // A project that was just finished: its rim lights, and one ring crosses its dial.
      if (!quiet && cap.complete && !wasComplete) {
        cap.flash = 1;
        scene.ripples.push({ dir: cap.centre, born: scene.time, size: 2.3 * Math.sin(cap.reach) * R });
      }
    }
    // Which tasks stand in another's way.
    scene.blocking = new Set();
    for (const { dotOf } of scene.dotById.values()) if (dotOf.state === 'blocked') for (const id of dotOf.task.blockedBy) scene.blocking.add(id);
    for (const agent of scene.agents) {
      agent.source = data.agents.find((entry) => entry.id === agent.id) || agent.source;
      const own = data.runs.filter((entry) => entry.agentId === agent.id);
      const run = own.find((entry) => entry.taskId && scene.dotById.has(entry.taskId)) ?? own[0];
      const found = run?.taskId ? scene.dotById.get(run.taskId) : undefined;
      const had = agent.running;
      agent.job = found ? { cap: found.cap, taskId: found.dotOf.task.id } : null;
      agent.running = !!run || agent.source.status === 'running';
      if (!quiet && !had && agent.running) agent.fired = scene.time;
      agent.out = agent.running || agent.source.status === 'error';
      // Where it would like to stand on the ring: on the side its task is on, or on its own side.
      const toward = found ? found.dotOf.want : agent.home;
      agent.bearing = Math.atan2(toward[1], toward[0]);
      agent.want = agent.home;
    }
    // Those on the ring keep clear of each other: neighbours closer than a name's width are pushed apart.
    const out = scene.agents.filter((agent) => agent.out).sort((a, b) => a.bearing - b.bearing || a.id.localeCompare(b.id));
    const apart = Math.min(0.56, (2 * Math.PI) / Math.max(1, out.length));
    for (let pass = 0; pass < 24 && out.length > 1; pass += 1) {
      for (let i = 0; i < out.length; i += 1) {
        const a = out[i], b = out[(i + 1) % out.length];
        const gap = b.bearing - a.bearing + (i === out.length - 1 ? 2 * Math.PI : 0);
        if (gap < apart) { a.bearing -= (apart - gap) / 2; b.bearing += (apart - gap) / 2; }
      }
    }
    // Where the ring is full, every second one stands a step further in.
    out.forEach((agent, i) => {
      agent.want = scale([Math.sin(WORK_AT) * Math.cos(agent.bearing), Math.sin(WORK_AT) * Math.sin(agent.bearing), Math.cos(WORK_AT)], scene.workR * (out.length > 14 && i % 2 ? 0.84 : 1));
    });
    if (quiet) for (const agent of scene.agents) agent.pos = agent.want;
  };

  /** The peaks follow what holds work up. Called whenever the data changes, and now and then as the hours run on. */
  scene.weigh = function (causes: readonly NetworkCause[]) {
    scene.causes = causes;
    scene.causeById = new Map(scene.causes.map((cause) => [cause.id, cause]));
    // A task that waits for two things is counted once.
    const waits = new Map(causes.flatMap((cause) => (cause.open ? cause.behind.map((entry) => [entry.task.id, entry.hours] as const) : [])));
    scene.waiting = [...waits.values()].reduce((sum, hours) => sum + hours, 0);
    const standing = new Set<string>();
    for (const cause of scene.causes) {
      if (!cause.open || !(cause.kind === 'agent' ? scene.agentById : scene.dotById).has(cause.id)) continue;
      standing.add(cause.id);
      if (!scene.peaks.has(cause.id)) scene.peaks.set(cause.id, { id: cause.id, kind: cause.kind, h: 0, v: 0, want: 0, hours: 0, phase: hashOf(cause.id), foot: null, axis: [0, 0, 1] });
      const peak = scene.peaks.get(cause.id)!;
      peak.hours = cause.hours;
      peak.want = R * (0.05 + 0.46 * Math.min(1, cause.hours / HOURS_FULL));
    }
    // Somebody is on it, or it is no longer in the way: the peak falls, and a wave runs out over the sphere.
    for (const peak of scene.peaks.values()) if (!standing.has(peak.id) && peak.want > 0) {
      peak.want = 0;
      if (peak.h > 0.02 * R) scene.waves.push({ axis: peak.axis, born: scene.time, reach: 0.45 + 0.5 * Math.min(1, peak.hours / HOURS_FULL), color: peak.kind === 'agent' ? RED : AMBER });
    }
  };
  /** Where a peak's foot is now. */
  const footOf = (peak: NetworkPeak) => {
    if (peak.kind === 'agent') { const agent = scene.agentById.get(peak.id); return agent ? agent.pos : peak.foot; }
    const found = scene.dotById.get(peak.id);
    return found ? scale(found.dotOf.dir, R) : peak.foot;
  };

  /** `still` is for a viewer who has asked for less motion: things are where they belong at once. */
  scene.step = function (dt: number, still: boolean) {
    scene.time += dt;
    scene.focusAmount += ((scene.focus ? 1 : 0) - scene.focusAmount) * (still ? 1 : Math.min(1, dt * 9));
    if (scene.focus) scene.shown = scene.focus;
    else if (scene.focusAmount < 0.01) scene.shown = null;
    for (const cap of scene.caps) {
      cap.flash = Math.max(0, cap.flash - dt * 0.9);
      // The ring of progress on the dial's rim runs on to where the project now stands.
      const share = cap.done / Math.max(1, cap.count);
      if (scene.time > 1.5 + cap.row * 0.14) cap.share = still ? share : (cap.share ?? 0) + (share - (cap.share ?? 0)) * Math.min(1, dt * 3);
      // A dot whose place has changed glides to it over the sphere.
      for (const dotOf of cap.dots.values()) dotOf.dir = still ? dotOf.want : unit(mix(dotOf.dir, dotOf.want, Math.min(1, dt * 5)));
    }
    // An agent on its way out to the ring, or back to its seat.
    for (const agent of scene.agents) agent.pos = still ? agent.want : mix(agent.pos, agent.want, Math.min(1, dt * 4));
    for (const peak of scene.peaks.values()) {
      peak.foot = footOf(peak);
      peak.axis = unit(peak.foot || [0, 0, 1]);
      const want = arrive && scene.time < 2.6 ? 0 : peak.want;
      if (still) { peak.h = want; peak.v = 0; }
      else {
        // It rises with a little spring in it, and falls without.
        peak.v += ((want - peak.h) * 46 - peak.v * (want > peak.h ? 8 : 13)) * dt;
        peak.h = Math.max(0, peak.h + peak.v * dt);
      }
      if (peak.want === 0 && peak.h < 0.004 * R) scene.peaks.delete(peak.id);
    }
    scene.waves = still ? [] : scene.waves.filter((wave) => scene.time - wave.born < 1.9);
    scene.ripples = still ? [] : scene.ripples.filter((ripple) => scene.time - ripple.born < 0.9);
  };

  // ── What is in focus: a project, an agent or a task, with what belongs to it ──
  const holder = (task: NetworkTask) => scene.runningTask.get(task.id) || task.assignee;
  scene.holder = holder;
  /** Whether an agent belongs to what is in focus. */
  function memberAgent(id: string): boolean {
    const focus = scene.shown;
    if (!focus) return true;
    if (focus.kind === 'project') {
      const own = scene.capById.get(focus.id);
      return !own || [...own.dots.values()].some((d) => d.state !== 'done' && holder(d.task) === id);
    }
    if (focus.kind === 'cause') {
      const cause = scene.causeById.get(focus.id);
      return !cause || id === cause.id || id === scene.suggested || cause.run?.agentId === id;
    }
    if (focus.kind === 'agent') return id === focus.id;
    const task = scene.dotById.get(focus.id);
    return !task || holder(task.dotOf.task) === id;
  }
  /** Whether a task of a dial belongs to what is in focus. */
  function memberTask(thing: NetworkTask, cap: NetworkCap): boolean {
    const focus = scene.shown;
    if (!focus) return true;
    if (focus.kind === 'project') return !scene.capById.has(focus.id) || cap.id === focus.id;
    if (focus.kind === 'cause') {
      const cause = scene.causeById.get(focus.id);
      return !cause || thing.id === cause.id || cause.behind.some((entry) => entry.task.id === thing.id);
    }
    if (focus.kind === 'agent') return thing.state !== 'done' && holder(thing) === focus.id;
    const task = scene.dotById.get(focus.id);
    return !task || thing.id === focus.id || thing.blockedBy.includes(focus.id) || task.dotOf.task.blockedBy.includes(thing.id);
  }
  scene.memberAgent = memberAgent;
  const weight = (isMember: boolean) => 1 - (isMember ? 0 : 0.8) * scene.focusAmount;

  // ── One frame: everything to draw, written as numbers ──
  let marks = new Float32Array(MARK * 1024);
  let curves = new Float32Array(CURVE * 256);
  let peaks = new Float32Array(PEAK * 16);
  let markCount = 0, curveCount = 0, peakCount = 0;
  function mark(p: Vec, size: number, color: Vec, power: number, shape: number, second?: Vec | null, facing?: Vec | null, param?: number) {
    if ((markCount + 1) * MARK > marks.length) { const grown = new Float32Array(marks.length * 2); grown.set(marks); marks = grown; }
    const o = markCount * MARK;
    marks[o] = p[0]; marks[o + 1] = p[1]; marks[o + 2] = p[2]; marks[o + 3] = size;
    marks[o + 4] = color[0]; marks[o + 5] = color[1]; marks[o + 6] = color[2]; marks[o + 7] = power;
    marks[o + 8] = second ? second[0] : 0; marks[o + 9] = second ? second[1] : 0; marks[o + 10] = second ? second[2] : 0; marks[o + 11] = shape;
    marks[o + 12] = facing ? facing[0] : 0; marks[o + 13] = facing ? facing[1] : 0; marks[o + 14] = facing ? facing[2] : 0; marks[o + 15] = param || 0;
    markCount += 1;
  }
  function curve(a: Vec, b: Vec, c: Vec, kind: number, width: number, color: Vec, power: number, visible: number, lightSpeed?: number, lightPlace?: number, dashes?: number, taper?: number) {
    if ((curveCount + 1) * CURVE > curves.length) { const grown = new Float32Array(curves.length * 2); grown.set(curves); curves = grown; }
    const o = curveCount * CURVE;
    curves[o] = a[0]; curves[o + 1] = a[1]; curves[o + 2] = a[2]; curves[o + 3] = width;
    curves[o + 4] = b[0]; curves[o + 5] = b[1]; curves[o + 6] = b[2]; curves[o + 7] = kind;
    curves[o + 8] = c[0]; curves[o + 9] = c[1]; curves[o + 10] = c[2]; curves[o + 11] = visible;
    curves[o + 12] = color[0]; curves[o + 13] = color[1]; curves[o + 14] = color[2]; curves[o + 15] = power;
    curves[o + 16] = lightSpeed || 0; curves[o + 17] = lightPlace || 0; curves[o + 18] = dashes || 0; curves[o + 19] = taper || 0;
    curveCount += 1;
  }

  /** `cam` gives the eye and the two directions that span the picture. */
  scene.build = function (cam: NetworkEye) {
    const t = scene.time;
    const S = SHAPE, K = KIND;
    const sight = unit(cam.eye);
    const facing = (dir: Vec) => ease((dot(dir, sight) + 0.18) / 0.5);
    markCount = 0; curveCount = 0; peakCount = 0;

    // The sphere's outline, as the viewer sees it.
    // Seen from near by, that is not the sphere's widest circle but one that lies nearer the eye.
    const far = Math.hypot(cam.eye[0], cam.eye[1], cam.eye[2]);
    const limb = R * Math.sqrt(Math.max(0, 1 - (R / far) * (R / far)));
    curve(scale(sight, (R * R) / far), scale(cam.right, limb), scale(cam.up, limb), K.circle, 1, NEUTRAL, 0.2, 1);

    // The dials. At first each assembles itself, one after the other: its dots travel out from the middle.
    const middle: Vec = [0, 0, scene.workR * 0.5];
    for (const cap of scene.caps) {
      const come = t > 4 ? 1 : ease((t - 0.2 - cap.row * 0.14) / 1.2);
      // Lines and arcs wait until the dial's dots have landed.
      const landed = t > 4 ? 1 : ease((t - 1.5 - cap.row * 0.14) / 0.3);
      const inFocus = !scene.shown || (scene.shown.kind === 'project' ? !scene.capById.has(scene.shown.id) || cap.id === scene.shown.id : [...cap.dots.values()].some((d) => memberTask(d.task, cap)));
      const rim = cap.reach + 0.05;
      // The dial: a plate of glass set into the sphere, a hairline round it, and on that hairline a heavier
      // ring that runs clockwise from the top as far as the project is done.
      const [rimAt, rimR] = [scale(cap.centre, R * Math.cos(rim)), R * Math.sin(rim)];
      const glow = come * come * weight(inFocus);
      mark(rimAt, 2 * rimR, cap.color, 0.05 * glow, S.plate, null, cap.centre);
      curve(rimAt, scale(cap.side, rimR), scale(cap.up, rimR), K.shellCircle, 1, cap.color, glow * (0.45 + 0.9 * cap.flash), 1);
      // A tick where the ring starts.
      const tick = (off: number) => unit(add(scale(cap.centre, Math.cos(rim + off)), scale(cap.top, Math.sin(rim + off))));
      curve(scale(tick(-0.014), R), scale(tick(0), R), scale(tick(0.014), R), K.bend, 1.5, cap.color, glow * 0.9, facing(cap.top));
      const progress = cap.share ?? 0;
      if (progress > 0.004) curve(rimAt, scale(cap.top, rimR), scale(cap.clockwise, rimR), K.shellCircle, 2.4, cap.color, glow * (0.95 + 0.9 * cap.flash), 1, 0, 0, -Math.min(1, progress), 0);
      for (const dotOf of cap.dots.values()) {
        const { task, dir } = dotOf;
        // Those nearest the dial's centre arrive first.
        const k = come >= 1 ? 1 : ease(come * 1.6 - 0.6 * (dotOf.place / Math.max(1, cap.count)));
        const p: Vec = k >= 1 ? [dir[0] * R, dir[1] * R, dir[2] * R] : mix(middle, scale(dir, R), k);
        const running = scene.runningTask.has(task.id);
        const mine = memberTask(task, cap);
        const w = weight(mine) * k;
        const fresh = 1 + 0.7 * Math.exp(-(t - dotOf.changed) * 4);       // it swells once when its state changes
        if (running) {
          mark(p, 0.8, cap.color, 0.2 * w, S.halo, null, dir);
          mark(p, 0.36 * fresh, WHITE, 1.3 * w, S.disc, null, dir);
        } else if (task.state === 'done') mark(p, 0.32 * fresh, cap.color, 0.3 * w, S.disc, null, dir);
        else if (task.state === 'in_review') mark(p, 0.36 * fresh, cap.color, 0.9 * w, S.rimmed, cap.rimColor, dir, 0.2);
        else if (task.state === 'in_progress') mark(p, 0.36 * fresh, cap.color, 1.0 * w, S.target, null, dir, 0.24);
        else if (task.state === 'blocked') mark(p, 0.42 * fresh, AMBER, 1.0 * w, S.diamond, null, dir);
        else if (rankOf(task.state) === RANK.todo) mark(p, 0.27, mix(cap.color, NEUTRAL, 0.35), 0.52 * w, S.ring, null, dir, 0.22);
        else mark(p, 0.14, cap.color, 0.7 * w, S.disc, null, dir);
        // What stands in another task's way wears an amber ring.
        if (scene.blocking.has(task.id)) mark(p, 0.6, AMBER, 0.9 * w, S.ring, null, dir, 0.14);

        // A blocked task and what blocks it: an arc just off the sphere, thinning toward the blocker.
        for (const id of task.state === 'blocked' ? task.blockedBy : []) {
          const blocker = scene.dotById.get(id);
          if (!blocker) continue;
          const to = blocker.dotOf.dir;
          const lift = blocker.cap === cap ? 1.06 : 1.14;
          // While what it belongs to is in focus, light runs along it to the cause.
          const traced = scene.shown && scene.shown.kind === 'cause' && mine;
          curve(p, scale(unit(add(dir, to)), R * (traced ? lift + 0.05 : lift)), scale(to, R), K.bend, traced ? 2 : 1.5, AMBER, (traced ? 0.7 : 0.6) * w * landed, traced ? 0.25 + 0.75 * Math.min(facing(dir), facing(to)) : Math.min(facing(dir), facing(to)), traced ? 0.45 : 0, hashOf(task.id), 0, traced ? 0 : -1);
        }
        if (task.state === 'done') continue;
        // The line from the agent that has it. While it is being worked on, light travels along it;
        // the lines to an agent's other tasks show only when it, its task or its project is in focus.
        const holding = holder(task);
        const agent = holding ? scene.agentById.get(holding) : undefined;
        if (!agent) continue;
        const bend: Vec = [agent.pos[0] * 0.56 + p[0] * 0.5, agent.pos[1] * 0.56 + p[1] * 0.5, agent.pos[2] * 0.56 + p[2] * 0.5];
        if (running) curve(agent.pos, bend, p, K.bend, 1.8, mix(cap.color, WHITE, 0.35), 0.8 * w * landed, 0.3 + 0.7 * facing(dir), 0.25, hashOf(task.id), 0, 0.03);
        else {
          // At rest, a faint line to each task that is in progress: the web of who has what in hand.
          // In focus, a clearer one to every open task of what is lit.
          // With a whole project lit, only to what is in progress, or the lines would be a fan.
          const lit = !(scene.shown && mine) ? 0 : (scene.shown.kind !== 'project' ? 0.34 : task.state === 'in_progress' ? 0.24 : 0) * scene.focusAmount;
          const rest = task.state === 'in_progress' ? 0.16 * (1 - scene.focusAmount) * landed : 0;
          if (lit + rest > 0.004) curve(agent.pos, bend, p, K.bend, 1, cap.color, lit + rest, 0.3 + 0.7 * facing(dir), 0, 0, 0, 0.05);
        }
      }
    }
    for (const ripple of scene.ripples) mark(scale(ripple.dir, R), ripple.size, WHITE, 0.9, S.ripple, null, ripple.dir, ease((t - ripple.born) / 0.9));

    // The ring the working agents stand on: a hairline, so the middle reads as one instrument.
    const ringR = scene.workR * Math.sin(WORK_AT);
    curve([0, 0, scene.workR * Math.cos(WORK_AT)], [ringR, 0, 0], [0, ringR, 0], K.circle, 1, NEUTRAL, 0.13 * (1 - 0.5 * scene.focusAmount), 1);

    // The seat of an agent that has stepped out stays marked, so the lattice keeps its shape.
    for (const agent of scene.agents) if (agent.out) mark(agent.home, 0.1 * U, PALE, 0.3 * (1 - 0.6 * scene.focusAmount), S.disc);

    // The agents. Those at rest are one pale square each; what is running takes its project's colour
    // and a white frame; what is in error is a red cross, drawn last and never dimmed.
    for (const agent of scene.agents) {
      const status = agent.source.status;
      if (status === 'error' && !agent.running) continue;
      const w = weight(memberAgent(agent.id));
      if (agent.running) {
        const grow = 1 + 0.35 * Math.exp(-(t - agent.fired) * 3);
        mark(agent.pos, 0.42 * U * grow, agent.job ? agent.job.cap.color : WHITE, 1.15 * w, S.square);
        mark(agent.pos, 0.66 * U * grow, WHITE, 0.8 * w, S.squareRing, null, null, 0.12);
      } else if (status === 'paused') mark(agent.pos, 0.32 * U, PALE, 0.42 * w, S.squareRing, null, null, 0.26);
      else mark(agent.pos, 0.32 * U, PALE, 0.5 * w, S.square);
    }
    for (const agent of scene.agents) {
      if (agent.source.status !== 'error' || agent.running) continue;
      mark(agent.pos, 0.5 * U, RED, 1.25, S.cross);
      mark(agent.pos, 0.74 * U, RED, 0.8, S.squareRing, null, null, 0.1);
    }

    // The peaks, each with a hot point at its tip.
    if (scene.peaks.size * PEAK > peaks.length) peaks = new Float32Array(scene.peaks.size * 2 * PEAK);
    for (const peak of scene.peaks.values()) {
      if (!peak.foot || peak.h < 0.004 * R) continue;
      const color = peak.kind === 'agent' ? RED : AMBER;
      const at = scene.dotById.get(peak.id);
      const mine = !scene.shown || (scene.shown.kind === 'cause' && scene.shown.id === peak.id) || (scene.shown.kind !== 'cause' && (peak.kind === 'agent' ? memberAgent(peak.id) : !!at && memberTask(at.dotOf.task, at.cap)));
      const w = weight(mine);
      const wide = (peak.kind === 'agent' ? 0.75 * U : 0.8) + 1.0 * U * Math.min(1, peak.h / (0.5 * R));
      peaks.set([...peak.foot, peak.h, ...color, w, wide, peak.phase, peak.hours / HOURS_PER_LINE, 0], peakCount * PEAK);
      peakCount += 1;
      const tip = add(peak.foot, scale(peak.axis, peak.h));
      const seen = facing(peak.axis);
      curve(peak.foot, scale(add(peak.foot, tip), 0.5), tip, K.bend, 1.4, color, 0.75 * w, seen, 0.5, peak.phase, 0, 0);
      mark(tip, 1.3 * U, color, 0.22 * w * seen, S.halo);
      mark(tip, 0.12 * U, WHITE, 1.6 * w * seen, S.disc);
    }
    // A wave where one has just fallen: circles that widen over the sphere.
    for (const wave of scene.waves) for (let i = 0; i < 3; i += 1) {
      const k = clamp((t - wave.born - i * 0.16) / 1.5, 0, 1);
      if (k <= 0 || k >= 1) continue;
      const a = wave.reach * (1 - (1 - k) * (1 - k));
      const one = unit(cross(wave.axis, Math.abs(wave.axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
      curve(scale(wave.axis, R * Math.cos(a)), scale(one, R * Math.sin(a)), scale(cross(wave.axis, one), R * Math.sin(a)), K.shellCircle, 2.4 - i * 0.6, mix(wave.color, WHITE, 0.5), (1 - k) * (1 - k) * (1.1 - 0.3 * i), 1);
    }
    return { marks, markCount, curves, curveCount, peaks, peakCount };
  };

  /** The agent or the task nearest a point of the picture, if one lies under it. `project` puts a point of the scene on the page. */
  scene.pick = function (project: (p: Vec) => NetworkSpot, px: number, py: number, eye: Vec) {
    let best = null as { d: number; kind: NetworkTarget['kind']; id: string } | null;
    const consider = (p: Vec, reach: number, found: NetworkTarget) => {
      const seen = project(p);
      const d = Math.hypot(seen.x - px, seen.y - py);
      if (d < Math.max(11, seen.scale * reach) && (!best || d < best.d)) best = { d, ...found };
    };
    for (const agent of scene.agents) consider(agent.pos, 0.36 * U, { kind: 'agent', id: agent.id });
    for (const peak of scene.peaks.values()) if (peak.foot && peak.h > 0.03 * R) for (const up of [0.45, 0.7, 0.98]) consider(add(peak.foot, scale(peak.axis, peak.h * up)), 0.3, { kind: 'cause', id: peak.id });
    if (scene.time < 2.5) return best && { kind: best.kind, id: best.id };        // the dots are still on their way
    const sight = unit(eye);
    for (const cap of scene.caps) for (const dotOf of cap.dots.values()) if (dot(dotOf.dir, sight) > 0.05) consider(scale(dotOf.dir, R), 0.26, { kind: 'task', id: dotOf.task.id });
    return best && { kind: best.kind, id: best.id };
  };

  scene.sync(data, true);
  scene.weigh(data.causes);
  return scene;
}
