import { describe, expect, it } from "vitest";
import {
  ORBIT,
  assignOrbitPlaces,
  frameOrbit,
  layoutOrbitCores,
  layoutOrbitHomes,
  orbitAngle,
  orbitCamera,
  orbitCellCentre,
  orbitDeckCells,
  orbitDeckRadius,
  orbitDeckRings,
  orbitFitPoints,
  orbitPoint,
  orbitRadius,
  orbitTrailSweep,
  projectOrbitPoint,
} from "./agent-floor-orbit";

const pad = (id: string, name: string, role: string | null, state = "idle") => ({ agent: { id, name, role }, state });
const tower = (id: string, side: "corner" | "left" | "right", index: number, size: number) => ({ row: { project: { id } }, slot: { side, index }, size });

describe("orbitDeckCells", () => {
  it("fills the deck from its centre outward, ring by ring, without using a cell twice", () => {
    const cells = orbitDeckCells(19);
    expect(cells[0]).toEqual({ q: 0, r: 0 });
    expect(new Set(cells.map((cell) => `${cell.q}:${cell.r}`)).size).toBe(19);
    const ring = (cell: { q: number; r: number }) => Math.max(Math.abs(cell.q), Math.abs(cell.r), Math.abs(cell.q + cell.r));
    expect(cells.slice(1, 7).map(ring)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(cells.slice(7).map(ring)).toEqual(Array(12).fill(2));
    expect(orbitDeckCells(0)).toEqual([]);
  });

  it("starts every ring at the front, so a ring that is not full stands toward the viewer", () => {
    const [, first, second] = orbitDeckCells(3);
    expect(orbitCellCentre(first!).z).toBeGreaterThan(0);
    expect(orbitCellCentre(second!).z).toBeGreaterThan(0);
  });

  it("keeps neighbouring cells one pitch apart", () => {
    const [centre, ...ring] = orbitDeckCells(7).map(orbitCellCentre);
    for (const cell of ring) expect(Math.hypot(cell.x - centre!.x, cell.z - centre!.z)).toBeCloseTo(ORBIT.pitch, 6);
  });

  it("gives the deck as many rings as the agents need, and at least one", () => {
    expect([1, 7, 8, 19, 20, 37, 38].map(orbitDeckRings)).toEqual([1, 1, 2, 2, 3, 3, 4]);
    expect(orbitDeckRadius(20)).toBeGreaterThan(3 * ORBIT.pitch);
  });
});

describe("layoutOrbitHomes", () => {
  it("places an agent by its role and name alone: the first role in the middle, one role side by side", () => {
    const pads = [pad("e2", "Zed", "engineer", "running"), pad("c", "Boss", "ceo"), pad("e1", "Amy", "engineer"), pad("x", "Odd", null)];
    const homes = layoutOrbitHomes(pads);
    expect(homes.get("c")).toEqual({ x: 0, z: 0 });
    const cells = orbitDeckCells(4).map(orbitCellCentre);
    expect([homes.get("e1"), homes.get("e2"), homes.get("x")]).toEqual(cells.slice(1));
    // The same agents in another order and other states stand in the same cells.
    const later = layoutOrbitHomes([...pads].reverse().map((entry) => ({ ...entry, state: "error" })));
    expect([...later].sort()).toEqual([...homes].sort());
  });
});

describe("layoutOrbitCores", () => {
  it("stands the projects on an arc over the back of the deck, the floor's corner project in the middle and highest", () => {
    const cores = layoutOrbitCores([tower("big", "corner", 0, 1), tower("l1", "left", 0, 0.6), tower("r1", "right", 0, 0.5), tower("l2", "left", 1, 0.3)], 4);
    expect(cores.map((core) => core.projectId)).toEqual(["l2", "l1", "big", "r1"]);
    const xs = cores.map((core) => core.position[0]);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    const middle = cores[2]!;
    for (const core of cores) {
      expect(core.position[2]).toBeLessThanOrEqual(0);
      expect(core.position[1]).toBeLessThanOrEqual(middle.position[1] + 1e-9);
      expect(Math.hypot(...core.u)).toBeCloseTo(1, 6);
      expect(Math.hypot(...core.v)).toBeCloseTo(1, 6);
      expect(core.u[0] * core.v[0] + core.u[1] * core.v[1] + core.u[2] * core.v[2]).toBeCloseTo(0, 6);
    }
    expect(middle.radius).toBeGreaterThan(cores[0]!.radius);
  });

  it("puts a single project straight behind the deck", () => {
    const [core] = layoutOrbitCores([tower("only", "corner", 0, 1)], 3);
    expect(core!.position[0]).toBeCloseTo(0, 9);
    expect(layoutOrbitCores([], 3)).toEqual([]);
  });
});

describe("assignOrbitPlaces", () => {
  const cores = [{ projectId: "p1" }, { projectId: "p2" }];
  it("sends a running agent around its project, lets one without a project on the scene hover, and leaves the rest at home", () => {
    const pads = [pad("b", "Bea", null, "running"), pad("a", "Al", null, "running"), pad("c", "Cy", null, "running"), pad("d", "Di", null, "running"), pad("e", "Ed", null, "idle"), pad("f", "Flo", null, "error")];
    const projects: Record<string, string> = { a: "p1", b: "p1", c: "p2", d: "elsewhere" };
    const places = assignOrbitPlaces(pads, (agentId) => projects[agentId], cores);
    expect(places.get("a")).toEqual({ kind: "orbit", core: 0, slot: 0, of: 2 });
    expect(places.get("b")).toEqual({ kind: "orbit", core: 0, slot: 1, of: 2 });
    expect(places.get("c")).toEqual({ kind: "orbit", core: 1, slot: 0, of: 1 });
    expect(places.get("d")).toEqual({ kind: "hover" });
    expect(places.get("e")).toEqual({ kind: "home" });
    expect(places.get("f")).toEqual({ kind: "home" });
  });
});

describe("orbits", () => {
  const [core] = layoutOrbitCores([tower("p", "corner", 0, 1)], 4);
  it("spreads the agents of one orbit evenly and keeps them on it", () => {
    const radius = orbitRadius(core!, 3);
    const angles = [0, 1, 2].map((slot) => orbitAngle(core!, 0, slot, 3, 12));
    expect(angles[1]! - angles[0]!).toBeCloseTo((2 * Math.PI) / 3, 9);
    for (const angle of angles) {
      const point = orbitPoint(core!, radius, angle);
      expect(Math.hypot(point[0] - core!.position[0], point[1] - core!.position[1], point[2] - core!.position[2])).toBeCloseTo(radius, 6);
    }
    // One turn takes the period.
    expect(Math.abs(orbitAngle(core!, 0, 0, 1, ORBIT.period) - orbitAngle(core!, 0, 0, 1, 0))).toBeCloseTo(2 * Math.PI, 9);
  });

  it("widens an orbit that many agents share", () => {
    expect(orbitRadius(core!, 1)).toBe(orbitRadius(core!, 3));
    expect(orbitRadius(core!, 14)).toBeGreaterThan(orbitRadius(core!, 3));
  });

  it("lengthens a trail with the age of the run, up to a full turn", () => {
    expect(orbitTrailSweep(null)).toBeCloseTo(0.35, 9);
    expect(orbitTrailSweep(0)).toBeCloseTo(0.35, 9);
    expect(orbitTrailSweep(ORBIT.trailFullMs / 2)).toBeGreaterThan(orbitTrailSweep(60_000));
    expect(orbitTrailSweep(ORBIT.trailFullMs * 3)).toBeCloseTo(2 * Math.PI - 0.35, 9);
  });
});

describe("the camera", () => {
  const pads = Array.from({ length: 12 }, (_, index) => pad(`a${index}`, `Agent ${index}`, null));
  const radius = orbitDeckRadius(pads.length);
  const cores = layoutOrbitCores([tower("p1", "corner", 0, 1), tower("p2", "left", 0, 0.5), tower("p3", "right", 0, 0.4)], radius);
  const points = orbitFitPoints(radius, layoutOrbitHomes(pads).values(), cores);

  it.each([[0, 0.6, 1.67], [1.2, 0.3, 1.67], [-2.4, 1.0, 0.9], [0.4, 0.6, 2.6]])("keeps the whole scene in the picture at yaw %f, pitch %f and aspect %f", (yaw, pitch, aspect) => {
    const [width, height] = [aspect * 400, 400];
    const camera = orbitCamera(frameOrbit(points, yaw, pitch, aspect), yaw, pitch, aspect);
    let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let index = 0; index < points.length; index += 3) {
      const seen = projectOrbitPoint(camera, points[index]!, points[index + 1]!, points[index + 2]!, width, height);
      expect(seen.depth).toBeGreaterThan(0);
      [left, right, top, bottom] = [Math.min(left, seen.x), Math.max(right, seen.x), Math.min(top, seen.y), Math.max(bottom, seen.y)];
    }
    expect(left).toBeGreaterThanOrEqual(-0.5);
    expect(right).toBeLessThanOrEqual(width + 0.5);
    expect(top).toBeGreaterThanOrEqual(-0.5);
    expect(bottom).toBeLessThanOrEqual(height + 0.5);
    // As large as the picture allows: one of the two directions is used up to the margin.
    expect(Math.max((right - left) / width, (bottom - top) / height)).toBeGreaterThan(0.88);
  });

  it("projects the point it looks at to the middle of the picture, and nearer things larger", () => {
    const framing = frameOrbit(points, 0, 0.6, 1.5);
    const camera = orbitCamera(framing, 0, 0.6, 1.5);
    const centre = projectOrbitPoint(camera, ...framing.target, 600, 400);
    expect(centre.x).toBeCloseTo(300, 3);
    expect(centre.y).toBeCloseTo(200, 3);
    expect(centre.depth).toBeCloseTo(framing.distance, 4);
    const nearer = projectOrbitPoint(camera, framing.target[0], framing.target[1], framing.target[2] + 2, 600, 400);
    expect(nearer.scale).toBeGreaterThan(centre.scale);
    // A point to the right of the target lands right of the middle; one above it, above.
    expect(projectOrbitPoint(camera, framing.target[0] + 1, framing.target[1], framing.target[2], 600, 400).x).toBeGreaterThan(300);
    expect(projectOrbitPoint(camera, framing.target[0], framing.target[1] + 1, framing.target[2], 600, 400).y).toBeLessThan(200);
  });
});
