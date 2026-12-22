import { describe, expect, it } from "vitest";
import { buildNetworkData } from "./agent-floor-network";
import { createNetworkScene, scale, unit, type Vec } from "./agent-floor-network-scene";
import { createNetworkView, networkDialAt, projectNetworkPoint } from "./agent-floor-network-view";

const project = (id: string) => ({ id, name: id, color: "#3366ff", archivedAt: null }) as never;
const issue = (id: string, projectId: string) => ({ id, projectId, status: "todo", updatedAt: new Date(0), assigneeAgentId: null }) as never;
const data = buildNetworkData({
  agents: [], liveRuns: [], blocked: [], now: 0,
  projects: ["a", "b", "c"].map(project),
  issues: ["a", "b", "c"].flatMap((id) => Array.from({ length: 20 }, (_, index) => issue(`${id}${index}`, id))),
});
const scene = createNetworkScene(data, false);
const run = (view: ReturnType<typeof createNetworkView>, seconds: number, aside = 0) => {
  for (let t = 0; t < seconds; t += 0.05) view.frame(scene.R, 1000, 600, [700, 540], 0.05, false, aside);
  return view.camera!;
};

describe("createNetworkView", () => {
  it("keeps the whole sphere in the part of the picture nothing lies over", () => {
    const cam = run(createNetworkView(true), 1);
    const middle = projectNetworkPoint(cam, [0, 0, 0]);
    expect(middle.x).toBeCloseTo(350, 0);
    expect(middle.y).toBeCloseTo(270, 0);
    expect(middle.x + cam.radius).toBeLessThan(700);
    expect(middle.y - cam.radius).toBeGreaterThan(0);
  });

  it("finds the dial under a point, and none beside the sphere", () => {
    const cam = run(createNetworkView(true), 1);
    for (const cap of scene.caps) {
      const on = projectNetworkPoint(cam, scale(cap.centre, scene.R));
      expect(networkDialAt(cam, scene, on.x, on.y)?.id).toBe(cap.id);
    }
    expect(networkDialAt(cam, scene, 5, 5)).toBeNull();
  });

  it("zooms about the pointer", () => {
    const view = createNetworkView(true);
    const cam = run(view, 0.1);
    const at = projectNetworkPoint(cam, scale(cam.back, scene.R * 0.999));
    view.zoomBy(1.5, 430, 300);
    expect(view.view.zoom).toBeCloseTo(1.5);
    const before = { x: 430 - at.x, y: 300 - at.y };
    const next = projectNetworkPoint(run(view, 0.05), scale(cam.back, scene.R * 0.999));
    expect((430 - next.x) / before.x).toBeCloseTo(1.5, 1);
  });

  it("stands beside a peak, upright and clear of the card, and comes back", () => {
    const view = createNetworkView(false);
    const home = run(view, 1).radius;
    const axis = unit([0.5, 0.7, 0.5] as Vec);
    const foot = scale(axis, scene.R);
    view.flyTo(foot, 2);
    const cam = run(view, 4, 300);
    const [low, tip] = [projectNetworkPoint(cam, foot), projectNetworkPoint(cam, scale(axis, scene.R + 2))];
    expect(tip.y).toBeLessThan(low.y - 40);
    expect(Math.abs(tip.x - low.x)).toBeLessThan(30);
    expect(low.x).toBeLessThan(400);
    view.land();
    expect(run(view, 4).radius).toBeCloseTo(home, 0);
  });
});
