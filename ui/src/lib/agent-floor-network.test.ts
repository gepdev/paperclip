import { describe, expect, it } from "vitest";
import type { Project } from "@paperclipai/shared";
import { buildNetworkData, networkAssignment, networkCanAssign, networkFreeAgents, networkSpan, type NetworkBlockedTask, type NetworkTask } from "./agent-floor-network";

const NOW = Date.parse("2026-12-22T12:00:00Z");
const ago = (hours: number) => new Date(NOW - hours * 3_600_000);
const agent = (id: string, extra: object = {}) => ({ id, name: id, status: "idle" as const, role: "engineer" as const, updatedAt: ago(5), lastHeartbeatAt: null, ...extra });
const project = (id: string, extra: object = {}) => ({ id, name: id, color: "#3366ff", archivedAt: null, ...extra }) as unknown as Project;
const task = (id: string, status: string, extra: object = {}) =>
  ({ id, identifier: id.toUpperCase(), title: `Task ${id}`, status, projectId: "p", assigneeAgentId: null, assigneeUserId: null, updatedAt: ago(1), ...extra }) as unknown as NetworkBlockedTask;
/** A blocked task that waits for `by`. */
const waits = (id: string, by: ReturnType<typeof task>[], hours: number, extra: object = {}) =>
  task(id, "blocked", { blockedTransitionAt: ago(hours), blockedBy: by.map(({ id, identifier, title, status, assigneeAgentId }) => ({ id, identifier, title, status, assigneeAgentId })), ...extra });
const build = (input: Partial<Parameters<typeof buildNetworkData>[0]>) =>
  buildNetworkData({ agents: [], issues: [], projects: [project("p")], liveRuns: [], blocked: [], now: NOW, ...input });

describe("buildNetworkData", () => {
  it("adds up what waits behind the first task of a chain and lists the longest wait first", () => {
    const root = task("root", "todo");
    const middle = waits("middle", [root], 4);
    const last = waits("last", [middle], 10);
    const { causes } = build({ issues: [root, middle, last], blocked: [middle, last] });
    expect(causes).toHaveLength(1);
    expect(causes[0]).toMatchObject({ id: "root", kind: "task", open: true, hours: 14, project: { id: "p" } });
    expect(causes[0]!.behind.map((entry) => entry.task.id)).toEqual(["last", "middle"]);
  });

  it("knows of a blocker outside the lists that a person holds it", () => {
    const far = task("far", "todo", { assigneeUserId: "user" });
    const waiting = waits("w", [far], 4);
    waiting.blockedBy![0]!.assigneeUserId = "user";
    expect(build({ issues: [waiting], blocked: [waiting] }).causes[0]!.task).toMatchObject({ id: "far", withPerson: true });
  });

  it("asks for nobody while a run is on the cause, or the board says it is covered, or it was just dealt with", () => {
    const root = task("root", "in_progress");
    const waiting = waits("w", [root], 4);
    const input = { issues: [root, waiting], blocked: [waiting] };
    expect(build({ ...input, liveRuns: [{ agentId: "a", issueId: "root" }] }).causes[0]).toMatchObject({ open: false, run: { agentId: "a" } });
    expect(build({ ...input, dealt: new Set(["root"]) }).causes[0]!.open).toBe(false);
    const covered = { ...waiting, blockerAttention: { state: "covered" } } as NetworkBlockedTask;
    expect(build({ ...input, blocked: [covered] }).causes[0]!.open).toBe(false);
  });

  it("makes a cause of a blocked task with nothing in its way, and one of a circle", () => {
    const alone = waits("alone", [], 3);
    const a = task("a", "blocked"), b = task("b", "blocked");
    const first = waits("a", [b], 8), second = waits("b", [a], 2);
    const { causes } = build({ issues: [], blocked: [alone, first, second] });
    expect(causes.map((cause) => [cause.id, cause.behind.length])).toEqual([["a", 2], ["alone", 1]]);
  });

  it("puts a blocked task that the task list leaves out into its project", () => {
    const { projects } = build({ issues: [task("t", "done")], blocked: [waits("old", [], 90)] });
    expect(projects[0]!.tasks.map((entry) => entry.id)).toEqual(["t", "old"]);
  });

  it("counts an agent in error with the work it left, since its last sign of life", () => {
    const broken = agent("broken", { status: "error", lastHeartbeatAt: ago(6), errorReason: " Lost connection " });
    const left = task("left", "in_progress", { assigneeAgentId: "broken" });
    const { causes, agents } = build({ agents: [broken], issues: [left, task("other", "todo", { assigneeAgentId: "broken" })] });
    expect(causes[0]).toMatchObject({ id: "broken", kind: "agent", open: true, hours: 6 });
    expect(causes[0]!.behind.map((entry) => entry.task.id)).toEqual(["left"]);
    expect(agents[0]).toMatchObject({ status: "error", errorReason: "Lost connection" });
  });

  it("shows six projects, those with something waiting first, and says how many it leaves out", () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g", "z"];
    const issues = ids.map((id, index) => task(`t-${id}`, "done", { projectId: id, updatedAt: ago(index) }));
    const stuck = waits("stuck", [], 5, { projectId: "z" });
    const data = build({ projects: [...ids.map((id) => project(id)), project("none"), project("gone", { archivedAt: ago(1) })], issues, blocked: [stuck] });
    expect(data.projects.map((entry) => entry.id)).toEqual(["z", "a", "b", "c", "d", "e"]);
    expect(data.unshown).toBe(2);
  });

  it("draws a project without a usable colour in a neutral one", () => {
    expect(build({ projects: [project("p", { color: "red" })], issues: [task("t", "todo")] }).projects[0]!.color).toBe("#8b93b8");
  });
});

describe("putting an agent on a task", () => {
  const row = (extra: Partial<NetworkTask> = {}): NetworkTask => ({ id: "t", key: "T", title: "T", state: "todo", assignee: "owner", withPerson: false, blockedBy: [], ...extra });

  it("offers the owner first, then its role, then who has least open", () => {
    const data = build({
      agents: [agent("busy"), agent("run"), agent("free"), agent("qa", { role: "qa" }), agent("owner"), agent("off", { status: "paused" })],
      issues: [task("x", "todo", { assigneeAgentId: "busy" })],
      liveRuns: [{ agentId: "run", issueId: null }],
    });
    expect(networkFreeAgents(data, row()).map((entry) => entry.id)).toEqual(["owner", "free", "busy", "qa"]);
    expect(networkFreeAgents(data, row(), new Set(["owner"])).map((entry) => entry.id)[0]).toBe("free");
  });

  it("changes only what has to change, and wakes an owner that the change would not wake", () => {
    expect(networkAssignment(row(), "other")).toEqual({ update: { assigneeAgentId: "other", assigneeUserId: null }, wake: false });
    expect(networkAssignment(row({ state: "blocked" }), "other")).toEqual({ update: { assigneeAgentId: "other", assigneeUserId: null, status: "todo" }, wake: false });
    expect(networkAssignment(row({ state: "backlog" }), "owner")).toEqual({ update: { status: "todo" }, wake: false });
    expect(networkAssignment(row(), "owner")).toEqual({ update: null, wake: true });
  });

  it("leaves a review and a person's task to that person", () => {
    expect([networkCanAssign(row()), networkCanAssign(row({ state: "in_review" })), networkCanAssign(row({ withPerson: true }))]).toEqual([true, false, false]);
  });
});

it("says a length of time in few words", () => {
  expect([0, 0.5, 1, 26.4, 71, 73].map(networkSpan)).toEqual(["1 min", "30 min", "1 h", "26 h", "71 h", "3 days"]);
});
