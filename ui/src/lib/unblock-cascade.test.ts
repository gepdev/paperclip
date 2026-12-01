import { describe, expect, it } from "vitest";
import {
  blockerMapDownstream, blockerMapRoots, blockerMapTopDecision, buildBlockerMap, layoutBlockerMap, unblockCascadeSteps,
  type BlockedTask,
} from "./unblock-cascade";

type Blocker = NonNullable<BlockedTask["blockedBy"]>[number];
const ref = (id: string, status = "blocked", assigneeAgentId: string | null = null) =>
  ({ id, identifier: id.toUpperCase(), title: `Task ${id}`, status, priority: "medium", assigneeAgentId, assigneeUserId: null }) as Blocker;
const blocked = (id: string, blockedBy: Blocker[] = [], extra: Partial<BlockedTask> = {}) =>
  ({ id, identifier: id.toUpperCase(), title: `Task ${id}`, status: "blocked", assigneeAgentId: `agent-${id}`, blockedBy, ...extra }) as BlockedTask;
const attention = (state: string, terminal?: { id: string; identifier: string; title: string }) =>
  ({ state, terminalBlockerIssueId: terminal?.id ?? null, terminalBlocker: terminal ?? null }) as BlockedTask["blockerAttention"];

/** `gate` needs a person and holds a, b and c; `work` is in progress and holds d. */
const tasks = [
  blocked("gate", [], { blockerAttention: attention("needs_attention", { id: "gate", identifier: "GATE", title: "Task gate" }) }),
  blocked("a", [ref("gate"), ref("old", "done")]),
  blocked("b", [ref("gate")]),
  blocked("c", [ref("a"), ref("b")]),
  blocked("d", [ref("work", "in_progress", "agent-w")]),
];

describe("unblock cascade", () => {
  it("keeps only the blockers that still hold a task", () => {
    const map = buildBlockerMap(tasks);
    expect([...map.nodes.keys()].sort()).toEqual(["a", "b", "c", "d", "gate", "work"]);
    expect(map.blockers.get("a")).toEqual(["gate"]);
    expect(map.waiters.get("gate")).toEqual(["a", "b"]);
    expect(map.nodes.get("work")).toMatchObject({ waiting: false, status: { status: "in_progress" }, assigneeAgentId: "agent-w" });
    expect(map.nodes.get("d")).toMatchObject({ waiting: true, needsYou: false });
  });

  it("walks what waits behind a blocker, nearest first, each task once", () => {
    const map = buildBlockerMap(tasks);
    expect(blockerMapDownstream(map, "gate")).toEqual([{ id: "a", depth: 1 }, { id: "b", depth: 1 }, { id: "c", depth: 2 }]);
    expect(blockerMapDownstream(map, "c")).toEqual([]);
  });

  it("ranks what holds work up by how much waits behind it and names the person's best move", () => {
    const map = buildBlockerMap(tasks);
    expect(blockerMapRoots(map).map((root) => [root.node.id, root.frees])).toEqual([["gate", 3], ["work", 1]]);
    expect(blockerMapTopDecision(map)).toMatchObject({ node: { id: "gate" }, frees: 3 });
  });

  it("names no move when nothing waits on a person", () => {
    expect(blockerMapTopDecision(buildBlockerMap([blocked("d", [ref("work", "in_progress")])]))).toBeNull();
    // A task that needs a person with nothing behind it frees no other task.
    expect(blockerMapTopDecision(buildBlockerMap([blocked("lone", [], { blockerAttention: attention("needs_attention") })]))).toBeNull();
  });

  it("adds the stalled end of a chain that is reached through sub-tasks", () => {
    const map = buildBlockerMap([
      blocked("parent", [], { blockerAttention: attention("stalled", { id: "deep", identifier: "DEEP", title: "Deep blocker" }) }),
      blocked("after", [ref("parent")]),
    ]);
    expect(map.nodes.get("deep")).toMatchObject({ needsYou: true, waiting: false, status: null, title: "Deep blocker" });
    expect(map.blockers.get("parent")).toEqual(["deep"]);
    expect(blockerMapTopDecision(map)).toMatchObject({ node: { id: "deep" }, frees: 2 });
  });

  it("places a task one column after its last blocker, level with its blockers", () => {
    const layout = layoutBlockerMap(buildBlockerMap(tasks));
    const at = new Map(layout.nodes.map((node) => [node.id, node]));
    expect(layout.cols).toBe(3);
    expect(at.get("gate")).toMatchObject({ col: 0, y: 0 });
    expect(at.get("work")).toMatchObject({ col: 0, y: 1 });
    expect(at.get("a")).toMatchObject({ col: 1, y: 0 });
    expect(at.get("b")).toMatchObject({ col: 1, y: 1 });
    expect(at.get("d")).toMatchObject({ col: 1, y: 2 });
    expect(at.get("c")).toMatchObject({ col: 2, y: 0.5 });
    expect(layout.rows).toBe(3);
    expect(layout.edges).toHaveLength(5);
    // No two tasks of a column overlap.
    for (const node of layout.nodes) {
      for (const other of layout.nodes) if (other !== node && other.col === node.col) expect(Math.abs(other.y - node.y)).toBeGreaterThanOrEqual(1);
    }
  });

  it("places only one blocker and what waits behind it when asked", () => {
    const layout = layoutBlockerMap(buildBlockerMap(tasks), "a");
    expect(layout.nodes.map((node) => [node.id, node.col])).toEqual([["a", 0], ["c", 1]]);
    expect(layout.edges).toEqual([{ from: "a", to: "c" }]);
    expect(layoutBlockerMap(buildBlockerMap(tasks), "unknown").nodes).toEqual([]);
  });

  it("gives every task a column when relations loop", () => {
    const layout = layoutBlockerMap(buildBlockerMap([blocked("x", [ref("y")]), blocked("y", [ref("x")])]));
    expect(layout.nodes).toHaveLength(2);
    expect(blockerMapDownstream(buildBlockerMap([blocked("x", [ref("y")]), blocked("y", [ref("x")])]), "x")).toEqual([{ id: "y", depth: 1 }]);
  });

  it("lists the freed tasks in the order the release travels", () => {
    const before = buildBlockerMap(tasks);
    // The person answered `gate`: it works again, a and b are free, c still waits on both.
    const after = buildBlockerMap([blocked("c", [ref("a", "todo"), ref("b", "todo")]), blocked("d", [ref("work", "in_progress")])]);
    expect(unblockCascadeSteps(before, after)).toEqual([
      { id: "gate", step: 0, assigneeAgentId: "agent-gate" },
      { id: "a", step: 1, assigneeAgentId: "agent-a" },
      { id: "b", step: 2, assigneeAgentId: "agent-b" },
    ]);
    // The whole chain at once.
    expect(unblockCascadeSteps(before, buildBlockerMap([blocked("d", [ref("work", "in_progress")])])).map((step) => step.id)).toEqual(["gate", "a", "b", "c"]);
  });

  it("frees what waited on work that finished", () => {
    const before = buildBlockerMap(tasks);
    const after = buildBlockerMap(tasks.filter((task) => task.id !== "d"));
    expect(unblockCascadeSteps(before, after)).toEqual([{ id: "d", step: 0, assigneeAgentId: "agent-d" }]);
  });

  it("does not count a task that left while its blocker still holds", () => {
    const before = buildBlockerMap(tasks);
    // b was cancelled: gate still holds a, and c still waits on a.
    const after = buildBlockerMap([tasks[0]!, tasks[1]!, blocked("c", [ref("a")]), tasks[4]!]);
    expect(unblockCascadeSteps(before, after)).toEqual([]);
    expect(unblockCascadeSteps(before, before)).toEqual([]);
  });
});
