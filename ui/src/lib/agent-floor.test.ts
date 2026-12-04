import { describe, expect, it } from "vitest";
import {
  agentFloorCells, agentFloorGrid, agentFloorRoles, agentFloorState, layoutAgentFloor, projectAgentFloorPoint, agentFloorChanges, agentFloorPose,
  agentFloorCellCentre, agentFloorConduit, agentFloorProjectTeams, agentFloorTowerCentre, layoutAgentFloorTowers,
} from "./agent-floor";

const agent = (id: string, status: string, spentMonthlyCents = 0) =>
  ({ id, name: id, status, spentMonthlyCents }) as Parameters<typeof layoutAgentFloor>[0][number];

describe("agent floor", () => {
  it("reads a live run as running even before the agent status catches up", () => {
    expect(agentFloorState({ status: "idle" }, true)).toBe("running");
    expect(agentFloorState({ status: "running" }, false)).toBe("running");
    expect(agentFloorState({ status: "error" }, false)).toBe("error");
    expect(agentFloorState({ status: "pending_approval" }, false)).toBe("paused");
    expect(agentFloorState({ status: "active" }, false)).toBe("idle");
  });

  it("sizes the squarest grid that holds every agent", () => {
    expect(agentFloorGrid(0)).toEqual({ cols: 0, rows: 0 });
    expect(agentFloorGrid(1)).toEqual({ cols: 1, rows: 1 });
    expect(agentFloorGrid(3)).toEqual({ cols: 2, rows: 2 });
    expect(agentFloorGrid(24)).toEqual({ cols: 5, rows: 5 });
    for (let count = 1; count <= 200; count += 1) {
      const { cols, rows } = agentFloorGrid(count);
      expect(cols * rows).toBeGreaterThanOrEqual(count);
      expect(cols * (rows - 1)).toBeLessThan(count);
      expect(cols - rows).toBeLessThanOrEqual(1);
    }
  });

  it("orders cells from the corner nearest the viewer outward, each once", () => {
    expect(agentFloorCells(2, 2)).toEqual([{ col: 0, row: 1 }, { col: 0, row: 0 }, { col: 1, row: 1 }, { col: 1, row: 0 }]);
    const cells = agentFloorCells(5, 4);
    expect(cells[0]).toEqual({ col: 0, row: 3 });
    expect(cells.at(-1)).toEqual({ col: 4, row: 0 });
    expect(new Set(cells.map((cell) => `${cell.col}:${cell.row}`)).size).toBe(20);
  });

  it("fills from the front corner with running, then error, paused and idle agents by spend", () => {
    const { pads, cols, rows } = layoutAgentFloor(
      [agent("idle-low", "idle", 100), agent("paused", "paused", 5), agent("idle-high", "idle", 900),
        agent("live", "idle", 400), agent("gone", "terminated", 9999), agent("broken", "error", 1),
        agent("f1", "idle"), agent("f2", "idle"), agent("f3", "idle")],
      [{ agentId: "live", issueId: "issue-1" }],
    );
    expect(pads.map((pad) => pad.agent.id)).toEqual(["live", "broken", "paused", "idle-high", "idle-low", "f1", "f2", "f3"]);
    expect({ cols, rows }).toEqual({ cols: 3, rows: 3 });
    expect(pads[0]).toMatchObject({ state: "running", col: 0, row: 2, liveIssueId: "issue-1" });
    expect(pads[1]).toMatchObject({ col: 0, row: 1 });
    expect(pads[2]).toMatchObject({ col: 1, row: 2, liveIssueId: null });
    expect(new Set(pads.map((pad) => `${pad.col}:${pad.row}`)).size).toBe(8);
  });

  it("stands the agents of one role together within a state, by spend, in the order of the role list", () => {
    const withRole = (id: string, status: string, role: string | null, spentMonthlyCents: number) => ({ ...agent(id, status, spentMonthlyCents), role });
    const { pads } = layoutAgentFloor(
      [withRole("qa-low", "idle", "qa", 10), withRole("eng-low", "idle", "engineer", 5), withRole("qa-high", "idle", "qa", 900),
        withRole("custom", "idle", "wizard", 9999), withRole("none", "idle", null, 9999), withRole("eng-high", "idle", "engineer", 50),
        withRole("ceo", "idle", "ceo", 1), withRole("qa-live", "idle", "qa", 1), withRole("eng-paused", "paused", "engineer", 1)],
      [{ agentId: "qa-live", issueId: "issue-1" }],
    );
    // The state still comes first: a running QA agent stands in front of every idle engineer.
    expect(pads.map((pad) => pad.agent.id)).toEqual(["qa-live", "eng-paused", "ceo", "eng-high", "eng-low", "qa-high", "qa-low", "none", "custom"]);
    expect(agentFloorRoles(pads)).toEqual([
      { role: "ceo", count: 1 }, { role: "engineer", count: 3 }, { role: "qa", count: 3 }, { role: "wizard", count: 1 },
    ]);
    expect(agentFloorRoles([])).toEqual([]);
  });

  it("scales pad height by the square root of spend against the largest spender", () => {
    const { pads } = layoutAgentFloor([agent("a", "idle", 400), agent("b", "idle", 100), agent("c", "idle", 0)], []);
    expect(pads.map((pad) => pad.rise)).toEqual([1, 0.5, 0]);
    expect(layoutAgentFloor([agent("a", "idle", 0)], []).pads[0]!.rise).toBe(0);
  });

  it("projects floor points the way the 3D styles do", () => {
    const close = (point: { x: number; y: number }, x: number, y: number) => {
      expect(point.x).toBeCloseTo(x, 6);
      expect(point.y).toBeCloseTo(y, 6);
    };
    close(projectAgentFloorPoint(0, 0, 0, 58), 0, 0);
    // The front corner (left edge, bottom edge) is straight below the centre; the back corner straight above.
    close(projectAgentFloorPoint(-100, 100, 0, 60), 0, 100 * Math.SQRT2 * 0.5);
    close(projectAgentFloorPoint(100, -100, 0, 60), 0, -100 * Math.SQRT2 * 0.5);
    // The other two corners are level with the centre, left and right.
    close(projectAgentFloorPoint(-100, -100, 0, 60), -100 * Math.SQRT2, 0);
    close(projectAgentFloorPoint(100, 100, 0, 60), 100 * Math.SQRT2, 0);
    // Height lifts a point straight up on screen.
    close(projectAgentFloorPoint(0, 0, 40, 90), 0, -40);
    close(projectAgentFloorPoint(0, 0, 40, 0), 0, 0);
  });
});

describe("what the floor shows changing", () => {
  it("poses a character by what its agent is doing", () => {
    expect(agentFloorPose({ state: "running", liveRunQueued: true }, false)).toBe("thinking");
    expect(agentFloorPose({ state: "running", liveRunQueued: false }, false)).toBe("working");
    expect(agentFloorPose({ state: "error", liveRunQueued: false }, true)).toBe("confused");
    expect(agentFloorPose({ state: "paused", liveRunQueued: false }, false)).toBe("sleepy");
    expect(agentFloorPose({ state: "idle", liveRunQueued: false }, true)).toBe("success");
    expect(agentFloorPose({ state: "idle", liveRunQueued: false }, false)).toBe("rest");
    // A blocked task of the agent was just freed: it looks up, unless it already runs or cannot.
    expect(agentFloorPose({ state: "idle", liveRunQueued: false }, true, true)).toBe("listening");
    expect(agentFloorPose({ state: "running", liveRunQueued: false }, false, true)).toBe("working");
    expect(agentFloorPose({ state: "paused", liveRunQueued: false }, false, true)).toBe("sleepy");
  });

  it("prefers an agent's running run over one queued behind it", () => {
    const layout = layoutAgentFloor(
      [{ id: "a", name: "A", status: "running", spentMonthlyCents: 0 }],
      [{ agentId: "a", id: "queued-run", status: "queued" }, { agentId: "a", id: "live-run", status: "running" }],
    );
    expect(layout.pads[0]).toMatchObject({ liveRunId: "live-run", liveRunQueued: false });
  });

  it("finds the agents whose run ended and the tasks that changed hands", () => {
    const before = [{ agentId: "a", issueId: "task-1" }, { agentId: "b", issueId: "task-2" }, { agentId: "c", issueId: null }];
    const after = [{ agentId: "b", issueId: "task-1" }, { agentId: "d", issueId: "task-3" }];
    expect(agentFloorChanges(before, after)).toEqual({
      finishedAgentIds: ["a", "c"],
      handoffs: [{ issueId: "task-1", fromAgentId: "a", toAgentId: "b" }],
    });
    expect(agentFloorChanges(before, before)).toEqual({ finishedAgentIds: [], handoffs: [] });
    // A second agent joining a task is not a handoff while the first still has it.
    expect(agentFloorChanges([{ agentId: "a", issueId: "task-1" }], [{ agentId: "a", issueId: "task-1" }, { agentId: "b", issueId: "task-1" }]).handoffs).toEqual([]);
  });
});

describe("the projects behind the agents", () => {
  const row = (id: string, total: number, done = 0, liveCount = 0) => ({ project: { id, name: id }, counts: { done }, total, liveCount });
  const plane = { pitch: 100, lane: 60, cols: 3, rows: 2 };

  it("stands the largest project in the far corner and the others outward on alternating sides", () => {
    const towers = layoutAgentFloorTowers([row("small", 4, 1), row("large", 100, 25), row("mid", 25, 25), row("tiny", 1)], 3, 3);
    expect(towers.map((tower) => [tower.row.project.id, tower.slot.side, tower.slot.index])).toEqual([
      ["large", "corner", 0], ["mid", "left", 0], ["small", "right", 0], ["tiny", "left", 1],
    ]);
    expect(towers.map((tower) => tower.size)).toEqual([1, 0.5, 0.2, 0.1]);
    expect(towers.map((tower) => tower.doneShare)).toEqual([0.25, 1, 0.25, 0]);
  });

  it("keeps the most active projects when the back edges are short, and none without agents", () => {
    const rows = [row("a", 1), row("b", 9), row("c", 4), row("d", 2), row("e", 3), row("f", 50), row("g", 60)];
    // One agent: the corner and one place on each side.
    expect(layoutAgentFloorTowers(rows, 1, 1).map((tower) => `${tower.row.project.id}:${tower.slot.side}${tower.slot.index}`))
      .toEqual(["b:corner0", "c:left0", "a:right0"]);
    expect(layoutAgentFloorTowers(rows, 3, 3).map((tower) => tower.row.project.id)).toEqual(["b", "c", "e", "d", "a"]);
    // A side that is full hands its turn to the other.
    expect(layoutAgentFloorTowers(rows, 3, 1).map((tower) => `${tower.slot.side}${tower.slot.index}`))
      .toEqual(["corner0", "left0", "right0", "left1", "left2"]);
    expect(layoutAgentFloorTowers(rows, 0, 0)).toEqual([]);
    expect(layoutAgentFloorTowers([row("empty", 0)], 2, 2)[0]).toMatchObject({ size: 0, doneShare: 0 });
  });

  it("places cells below the lane and towers inside it", () => {
    expect(agentFloorCellCentre(plane, 0, 0)).toEqual({ x: 50, y: 110 });
    expect(agentFloorCellCentre({ ...plane, lane: 0 }, 2, 1)).toEqual({ x: 250, y: 150 });
    expect(agentFloorTowerCentre(plane, { side: "corner", index: 0 })).toEqual({ x: 330, y: 30 });
    expect(agentFloorTowerCentre(plane, { side: "left", index: 0 })).toEqual({ x: 250, y: 30 });
    expect(agentFloorTowerCentre(plane, { side: "left", index: 2 })).toEqual({ x: 50, y: 30 });
    expect(agentFloorTowerCentre(plane, { side: "right", index: 1 })).toEqual({ x: 330, y: 210 });
  });

  it("routes a conduit along the lines between cells, never through one", () => {
    // To the back-left edge: out to the side nearer the tower, back to the lane, along it, in.
    expect(agentFloorConduit(plane, { col: 0, row: 1 }, { side: "left", index: 0 })).toEqual([
      { x: 50, y: 210 }, { x: 100, y: 210 }, { x: 100, y: 60 }, { x: 250, y: 60 }, { x: 250, y: 30 },
    ]);
    expect(agentFloorConduit(plane, { col: 2, row: 0 }, { side: "left", index: 2 })[1]).toEqual({ x: 200, y: 110 });
    // To the back-right edge: out to the line nearer the tower, across to the edge, along it, in.
    expect(agentFloorConduit(plane, { col: 0, row: 1 }, { side: "right", index: 0 })).toEqual([
      { x: 50, y: 210 }, { x: 50, y: 160 }, { x: 300, y: 160 }, { x: 300, y: 110 }, { x: 330, y: 110 },
    ]);
    // The corner is reached like the back-left edge; a shift moves only the shared stretches.
    expect(agentFloorConduit(plane, { col: 1, row: 0 }, { side: "corner", index: 0 }, -4)).toEqual([
      { x: 150, y: 110 }, { x: 196, y: 110 }, { x: 196, y: 56 }, { x: 330, y: 56 }, { x: 330, y: 30 },
    ]);
    for (const slot of [{ side: "left", index: 1 }, { side: "right", index: 1 }, { side: "corner", index: 0 }] as const) {
      const points = agentFloorConduit(plane, { col: 1, row: 1 }, slot);
      // Every stretch runs along one axis.
      for (let index = 1; index < points.length; index += 1) {
        expect(points[index]!.x === points[index - 1]!.x || points[index]!.y === points[index - 1]!.y).toBe(true);
      }
    }
  });

  it("counts an agent on a project when it runs one of its tasks or holds an open one", () => {
    const teams = agentFloorProjectTeams(
      [
        { id: "t1", projectId: "p1", status: "in_progress", assigneeAgentId: "a" },
        { id: "t2", projectId: "p1", status: "done", assigneeAgentId: "b" },
        { id: "t3", projectId: "p1", status: "backlog", assigneeAgentId: "c" },
        { id: "t4", projectId: "p2", status: "blocked", assigneeAgentId: "a" },
        { id: "t5", projectId: null, status: "todo", assigneeAgentId: "d" },
        { id: "t6", projectId: "p2", status: "done" },
      ],
      [{ agentId: "e", issueId: "t6" }, { agentId: "f", issueId: "t5" }, { agentId: "g" }],
    );
    expect([...teams].map(([projectId, team]) => [projectId, [...team]])).toEqual([["p1", ["a"]], ["p2", ["a", "e"]]]);
  });
});
