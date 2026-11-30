import { describe, expect, it } from "vitest";
import { agentFloorCells, agentFloorGrid, agentFloorState, layoutAgentFloor, projectAgentFloorPoint, agentFloorChanges, agentFloorPose } from "./agent-floor";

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
