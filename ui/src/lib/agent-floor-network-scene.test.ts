import { describe, expect, it } from "vitest";
import { buildNetworkData, type NetworkBlockedTask } from "./agent-floor-network";
import { createNetworkScene, dot, networkSignature } from "./agent-floor-network-scene";
import { createNetworkView } from "./agent-floor-network-view";

const NOW = 1_800_000_000_000;
const make = (projects: number, tasks: number, running = false, held = true) => {
  const list = Array.from({ length: projects }, (_, p) => ({ id: `p${p}`, name: `P${p}`, color: "#22c55e", archivedAt: null }) as never);
  const issues = Array.from({ length: projects }, (_, p) => Array.from({ length: tasks }, (_, t) => ({ id: `p${p}t${t}`, projectId: `p${p}`, status: t % 2 ? "done" : "todo", updatedAt: new Date(NOW), assigneeAgentId: "a" }))).flat() as never[];
  const blocked = projects && held ? [{ id: "p0t2", identifier: null, title: "x", status: "blocked", projectId: "p0", assigneeAgentId: null, updatedAt: new Date(NOW), blockedTransitionAt: new Date(NOW - 9 * 3_600_000), blockedBy: [{ id: "p0t0", status: "todo", title: "y", identifier: null, assigneeAgentId: "a" }] } as unknown as NetworkBlockedTask] : [];
  return buildNetworkData({
    agents: [{ id: "a", name: "A", status: "idle", role: "engineer" }, { id: "b", name: "B", status: "idle", role: "qa" }] as never,
    projects: list, issues, blocked, liveRuns: running ? [{ agentId: "a", issueId: "p0t0" }] : [], now: NOW,
  });
};
const settle = (scene: ReturnType<typeof createNetworkScene>) => { for (let i = 0; i < 80; i += 1) scene.step(0.05, false); };

describe("createNetworkScene", () => {
  it("gives every task a dot on the sphere and keeps the dials apart", () => {
    const scene = createNetworkScene(make(6, 300), false);
    expect(scene.dotById.size).toBe(1800);
    for (const { dotOf } of scene.dotById.values()) expect(Math.hypot(...dotOf.dir)).toBeCloseTo(1, 4);
    scene.caps.forEach((a, i) => scene.caps.slice(i + 1).forEach((b) => {
      expect(Math.acos(dot(a.centre, b.centre))).toBeGreaterThan(a.reach + b.reach);
    }));
  });

  it("raises a peak where nobody is on the cause and lets it down once a run is", () => {
    const scene = createNetworkScene(make(2, 10), false);
    settle(scene);
    expect(scene.peaks.get("p0t0")!.h).toBeGreaterThan(0.1);
    const next = make(2, 10, true);
    expect(networkSignature(next)).toBe(scene.signature);
    scene.sync(next, false);
    scene.weigh(next.causes);
    settle(scene);
    expect(scene.peaks.get("p0t0")?.h ?? 0).toBeLessThan(0.05);
    expect(scene.agentById.get("a")!.out).toBe(true);
    expect(scene.agentById.get("b")!.out).toBe(false);
  });

  it.each([[0, 0], [1, 1], [6, 40]])("builds %i projects of %i tasks without a number that is none", (projects, tasks) => {
    const scene = createNetworkScene(make(projects, tasks), true);
    settle(scene);
    const view = createNetworkView(false);
    const cam = view.frame(scene.R, 900, 600, [600, 540], 0.05, true, 0);
    for (const part of Object.values(scene.build(cam))) if (ArrayBuffer.isView(part)) expect([...(part as Float32Array)].every(Number.isFinite)).toBe(true);
    expect([...cam.viewProj].every(Number.isFinite)).toBe(true);
  });
});
