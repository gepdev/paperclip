import { agentFloorRoleRank, type AgentFloorTowerSlot } from "./agent-floor";

/**
 * The agent floor as an orbit: the agents that do not run stand on a round
 * deck of hexagonal cells, one cell each and always the same one, and the
 * agents that run fly around the project they work on. Everything here is
 * measured in world units: one cell of the deck is `ORBIT.pitch` across.
 * `y` is up and the default camera looks from +z.
 */
export const ORBIT = {
  /** From the centre of one cell to the centre of the next. */
  pitch: 1.15,
  /** A pod's corner radius: it leaves a gap to its neighbours. */
  podRadius: 0.54,
  minRise: 0.07,
  maxRise: 0.55,
  /** How tall a character stands. */
  avatar: 0.92,
  /** How high a running agent with no project on the scene hovers over its cell. */
  hover: 0.7,
  /** Seconds for one turn around a project. */
  period: 50,
  /** How far an orbit leans out of the horizontal, in radians. */
  tilt: 0.32,
  /** A run this old drags a trail all the way around. */
  trailFullMs: 20 * 60_000,
} as const;

export type OrbitVec = readonly [number, number, number];

/** The cells of the deck from its centre outward, ring by ring, each ring from its front-left corner. */
export function orbitDeckCells(count: number): { q: number; r: number }[] {
  if (count <= 0) return [];
  const steps = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]] as const;
  const cells = [{ q: 0, r: 0 }];
  for (let ring = 1; cells.length < count; ring += 1) {
    let q = -ring;
    let r = ring;
    for (const [dq, dr] of steps) {
      for (let step = 0; step < ring; step += 1) {
        cells.push({ q, r });
        q += dq;
        r += dr;
      }
    }
  }
  return cells.slice(0, count);
}

/** How many rings of cells around the centre one the deck needs: at least one, so a small team still stands on a deck. */
export function orbitDeckRings(count: number): number {
  let rings = 1;
  while (1 + 3 * rings * (rings + 1) < count) rings += 1;
  return rings;
}

export const orbitDeckRadius = (count: number) => (orbitDeckRings(count) + 0.72) * ORBIT.pitch;

/** The centre of a cell on the deck. Rows run along x; every other row is shifted by half a cell. */
export function orbitCellCentre(cell: { q: number; r: number }): { x: number; z: number } {
  return { x: ORBIT.pitch * (cell.q + cell.r / 2), z: ORBIT.pitch * (Math.sqrt(3) / 2) * cell.r };
}

/**
 * Every agent's own cell. It depends on the agent's role and name alone, so an
 * agent stays where it is while states and spend change: the agents of one
 * role stand together, the first role of the role list in the middle.
 */
export function layoutOrbitHomes(pads: readonly { agent: { id: string; name: string; role?: string | null } }[]): Map<string, { x: number; z: number }> {
  const ordered = [...pads].sort((a, b) =>
    agentFloorRoleRank(a.agent.role) - agentFloorRoleRank(b.agent.role)
    || (a.agent.role ?? "").localeCompare(b.agent.role ?? "")
    || a.agent.name.localeCompare(b.agent.name)
    || a.agent.id.localeCompare(b.agent.id));
  const cells = orbitDeckCells(ordered.length);
  return new Map(ordered.map((pad, index) => [pad.agent.id, orbitCellCentre(cells[index]!)]));
}

export const orbitPodRise = (rise: number) => ORBIT.minRise + Math.min(1, Math.max(0, rise)) * (ORBIT.maxRise - ORBIT.minRise);

/** A project in progress: a sphere over the back of the deck with the plane its agents fly in. */
export interface OrbitCore {
  projectId: string;
  position: OrbitVec;
  radius: number;
  /** Two unit vectors that span the plane of its orbit. */
  u: OrbitVec;
  v: OrbitVec;
  /** Which way its agents turn. */
  direction: 1 | -1;
}

const slotOrder = (slot: AgentFloorTowerSlot) => (slot.side === "corner" ? 0 : slot.side === "left" ? -(slot.index + 1) : slot.index + 1);

/**
 * Stands the projects over the back half of the deck, on an arc: the one the
 * floor puts in its far corner in the middle and highest, the others to its
 * left and right in the floor's order. The front stays free, so no project
 * hides an agent.
 */
export function layoutOrbitCores(
  towers: readonly { row: { project: { id: string } }; slot: AgentFloorTowerSlot; size: number }[],
  deckRadius: number,
): OrbitCore[] {
  const ordered = [...towers].sort((a, b) => slotOrder(a.slot) - slotOrder(b.slot));
  const step = ordered.length > 1 ? Math.min(0.78, 3 / (ordered.length - 1)) : 0;
  return ordered.map((tower, index) => {
    const angle = (index - (ordered.length - 1) / 2) * step;
    const radius = 0.4 + 0.36 * Math.min(1, Math.max(0, tower.size));
    const lean = 0.6 + index * 2.1;
    const tilt = ORBIT.tilt;
    return {
      projectId: tower.row.project.id,
      position: [
        Math.sin(angle) * (deckRadius * 0.62 + 3.7),
        1.7 + 0.95 * Math.cos(angle),
        -Math.cos(angle) * (deckRadius * 0.55 + 0.7),
      ],
      radius,
      u: [Math.cos(lean), 0, Math.sin(lean)],
      v: [-Math.sin(lean) * Math.cos(tilt), Math.sin(tilt), Math.cos(lean) * Math.cos(tilt)],
      direction: index % 2 === 0 ? 1 : -1,
    };
  });
}

/** How far from a project's centre its agents fly: wider when many share the orbit. */
export const orbitRadius = (core: Pick<OrbitCore, "radius">, agents: number) => Math.max(core.radius + 0.85, (agents * 1.05) / (2 * Math.PI));

/** Where an agent is: in its cell, hovering over it, or on a project's orbit as one of `of` agents. */
export type OrbitPlace = { kind: "home" } | { kind: "hover" } | { kind: "orbit"; core: number; slot: number; of: number };

/**
 * Where every agent belongs now. A running agent flies around the project of
 * its task; one whose task has no project on the scene hovers over its own
 * cell. The agents of one orbit share it evenly, in the order of their names.
 */
export function assignOrbitPlaces(
  pads: readonly { agent: { id: string; name: string }; state: string }[],
  projectIdOf: (agentId: string) => string | undefined,
  cores: readonly Pick<OrbitCore, "projectId">[],
): Map<string, OrbitPlace> {
  const coreIndex = new Map(cores.map((core, index) => [core.projectId, index]));
  const crews = new Map<number, string[]>();
  const places = new Map<string, OrbitPlace>();
  for (const pad of [...pads].sort((a, b) => a.agent.name.localeCompare(b.agent.name) || a.agent.id.localeCompare(b.agent.id))) {
    if (pad.state !== "running") {
      places.set(pad.agent.id, { kind: "home" });
      continue;
    }
    const projectId = projectIdOf(pad.agent.id);
    const core = projectId ? coreIndex.get(projectId) : undefined;
    if (core === undefined) places.set(pad.agent.id, { kind: "hover" });
    else crews.set(core, [...(crews.get(core) ?? []), pad.agent.id]);
  }
  for (const [core, crew] of crews) crew.forEach((agentId, slot) => places.set(agentId, { kind: "orbit", core, slot, of: crew.length }));
  return places;
}

/** The angle of an agent on its orbit at `seconds`. */
export function orbitAngle(core: Pick<OrbitCore, "direction">, coreIndex: number, slot: number, of: number, seconds: number): number {
  return coreIndex * 0.9 + (slot / of) * 2 * Math.PI + core.direction * ((2 * Math.PI) / ORBIT.period) * seconds;
}

export function orbitPoint(core: OrbitCore, radius: number, angle: number): [number, number, number] {
  const cos = Math.cos(angle) * radius;
  const sin = Math.sin(angle) * radius;
  return [
    core.position[0] + core.u[0] * cos + core.v[0] * sin,
    core.position[1] + core.u[1] * cos + core.v[1] * sin,
    core.position[2] + core.u[2] * cos + core.v[2] * sin,
  ];
}

/** How much of its orbit a running agent's trail covers, in radians: longer the longer its run has lasted. */
export function orbitTrailSweep(ageMs: number | null): number {
  const share = ageMs === null ? 0 : Math.min(1, Math.max(0, ageMs / ORBIT.trailFullMs));
  return 0.35 + share * (2 * Math.PI - 0.7);
}

/** The points the camera keeps in view: the deck, every cell with its tallest character, the projects with their orbits and names. */
export function orbitFitPoints(deckRadius: number, homes: Iterable<{ x: number; z: number }>, cores: readonly OrbitCore[]): number[] {
  const points: number[] = [];
  for (let step = 0; step < 24; step += 1) {
    const angle = (step / 24) * 2 * Math.PI;
    points.push(Math.cos(angle) * deckRadius, -0.3, Math.sin(angle) * deckRadius);
  }
  for (const home of homes) points.push(home.x, ORBIT.maxRise + ORBIT.avatar + 0.3, home.z);
  for (const core of cores) {
    const radius = orbitRadius(core, 1);
    for (let step = 0; step < 12; step += 1) {
      const [x, y, z] = orbitPoint(core, radius, (step / 12) * 2 * Math.PI);
      points.push(x, y, z, x, y + ORBIT.maxRise + ORBIT.avatar + 0.3, z);
    }
    points.push(core.position[0], core.position[1] + core.radius + 0.85, core.position[2]);
  }
  return points;
}

export interface OrbitCamera {
  /** World to clip space, column-major. */
  viewProj: Float32Array;
  position: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  /** From the scene toward the camera. */
  back: [number, number, number];
  aspect: number;
  /** 1 / tan(half the vertical field of view). */
  focal: number;
}

export interface OrbitFraming {
  /** The point the camera looks at. */
  target: [number, number, number];
  distance: number;
}

const FIELD_OF_VIEW = (30 * Math.PI) / 180;

function orbitBasis(yaw: number, pitch: number) {
  const back: [number, number, number] = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const right: [number, number, number] = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const up: [number, number, number] = [
    back[1] * right[2] - back[2] * right[1],
    back[2] * right[0] - back[0] * right[2],
    back[0] * right[1] - back[1] * right[0],
  ];
  return { back, right, up };
}

/** The smallest distance at which `across` fits a view `reach` wide per unit of distance, and where to centre it. */
function fitAxis(across: readonly number[], toward: readonly number[], reach: number): { centre: number; distance: number } {
  const need = (centre: number) => {
    let distance = -Infinity;
    for (let index = 0; index < across.length; index += 1) distance = Math.max(distance, toward[index]! + Math.abs(across[index]! - centre) / reach);
    return distance;
  };
  let low = Math.min(...across);
  let high = Math.max(...across);
  for (let round = 0; round < 32; round += 1) {
    const a = low + (high - low) / 3;
    const b = high - (high - low) / 3;
    if (need(a) < need(b)) high = b;
    else low = a;
  }
  const centre = (low + high) / 2;
  return { centre, distance: need(centre) };
}

/**
 * Where the camera looks and from how far, so that every point (x, y, z
 * triples) lies inside the picture with `margin` of it to spare, as large as
 * the picture allows.
 */
export function frameOrbit(points: readonly number[], yaw: number, pitch: number, aspect: number, margin = 0.95): OrbitFraming {
  const { back, right, up } = orbitBasis(yaw, pitch);
  const across: number[] = [];
  const upward: number[] = [];
  const toward: number[] = [];
  for (let index = 0; index + 2 < points.length; index += 3) {
    const [x, y, z] = [points[index]!, points[index + 1]!, points[index + 2]!];
    across.push(x * right[0] + y * right[1] + z * right[2]);
    upward.push(x * up[0] + y * up[1] + z * up[2]);
    toward.push(x * back[0] + y * back[1] + z * back[2]);
  }
  if (across.length === 0) return { target: [0, 0, 0], distance: 10 };
  const half = Math.tan(FIELD_OF_VIEW / 2) * margin;
  const wide = fitAxis(across, toward, half * aspect);
  const tall = fitAxis(upward, toward, half);
  return {
    target: [
      right[0] * wide.centre + up[0] * tall.centre,
      right[1] * wide.centre + up[1] * tall.centre,
      right[2] * wide.centre + up[2] * tall.centre,
    ],
    distance: Math.max(wide.distance, tall.distance),
  };
}

/** The camera that looks at a framing from `yaw` around the scene and `pitch` above it. */
export function orbitCamera(framing: OrbitFraming, yaw: number, pitch: number, aspect: number): OrbitCamera {
  const { back, right, up } = orbitBasis(yaw, pitch);
  const position: [number, number, number] = [
    framing.target[0] + back[0] * framing.distance,
    framing.target[1] + back[1] * framing.distance,
    framing.target[2] + back[2] * framing.distance,
  ];
  const focal = 1 / Math.tan(FIELD_OF_VIEW / 2);
  const near = 0.5;
  const far = 400;
  const dot = (axis: readonly number[]) => axis[0]! * position[0] + axis[1]! * position[1] + axis[2]! * position[2];
  const view = [
    right[0], up[0], back[0], 0,
    right[1], up[1], back[1], 0,
    right[2], up[2], back[2], 0,
    -dot(right), -dot(up), -dot(back), 1,
  ];
  const a = focal / aspect;
  const c = (far + near) / (near - far);
  const d = (2 * far * near) / (near - far);
  // projection × view, with the projection's zeros left out.
  const viewProj = new Float32Array(16);
  for (let column = 0; column < 4; column += 1) {
    const [x, y, z, w] = [view[column * 4]!, view[column * 4 + 1]!, view[column * 4 + 2]!, view[column * 4 + 3]!];
    viewProj[column * 4] = a * x;
    viewProj[column * 4 + 1] = focal * y;
    viewProj[column * 4 + 2] = c * z + d * w;
    viewProj[column * 4 + 3] = -z;
  }
  return { viewProj, position, right, up, back, aspect, focal };
}

/**
 * Where a point of the scene lands on a picture of `width` × `height` pixels:
 * its place, how many pixels one world unit measures there, and how far from
 * the camera it lies. Flat overlays (controls, names) are placed from it.
 */
export function projectOrbitPoint(camera: OrbitCamera, x: number, y: number, z: number, width: number, height: number): { x: number; y: number; scale: number; depth: number } {
  const m = camera.viewProj;
  const clipX = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
  const clipY = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
  const depth = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  return {
    x: (clipX / depth / 2 + 0.5) * width,
    y: (0.5 - clipY / depth / 2) * height,
    scale: ((height / 2) * camera.focal) / depth,
    depth,
  };
}
