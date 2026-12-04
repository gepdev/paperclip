import { describe, expect, it } from "vitest";
import type { Issue } from "@paperclipai/shared";
import { buildDashboardStateGroups, visibleDashboardStateRows } from "./dashboard-states";

const now = new Date(2026, 11, 4, 15, 0, 0);
const at = (hour: number, day = 4) => new Date(2026, 11, day, hour, 0, 0);
const task = (id: string, status: string, extra: Partial<Issue> = {}) =>
  ({ id, identifier: `PAP-${id}`, title: `Task ${id}`, status, updatedAt: at(9), completedAt: null, assigneeAgentId: null, ...extra }) as Issue;
const agents = new Map([["a1", { name: "Builder" }], ["a2", { name: "Scout" }]]);
const groupsOf = (input: Partial<Parameters<typeof buildDashboardStateGroups>[0]> = {}) =>
  Object.fromEntries(buildDashboardStateGroups({ issues: [], liveRuns: [], agents, attention: null, now, ...input }).map((group) => [group.key, group]));

describe("buildDashboardStateGroups", () => {
  it("orders the states as a supervisor reads them", () => {
    expect(buildDashboardStateGroups({ issues: [], liveRuns: [], agents, attention: null, now }).map((group) => group.label))
      .toEqual(["Needs you", "Working", "Ready for review", "Blocked", "Done today"]);
  });

  it("says what waits for the person by kind, the largest first, and leads to the Inbox", () => {
    const { needs_you } = groupsOf({ attention: { totalCount: 6, countsBySourceKind: { issue_thread_interaction: 4, approval: 1, failed_run: 1, decision: 0 } as never } });
    expect(needs_you).toMatchObject({ count: 6, href: "/decisions" });
    expect(needs_you!.rows.map((row) => row.title)).toEqual(["4 questions", "1 approval", "1 failed run"]);
    expect(needs_you!.rows.every((row) => row.href === "/decisions")).toBe(true);
    expect(visibleDashboardStateRows(needs_you!).more).toBe(0);
  });

  it("shows a working task once with the agent that runs it, and an agent whose run has no task", () => {
    const { working } = groupsOf({
      issues: [task("1", "in_progress", { assigneeAgentId: "a2" })],
      liveRuns: [
        { id: "r1", agentId: "a1", agentName: "Builder", issueId: "1" },
        { id: "r2", agentId: "a1", agentName: "Builder", issueId: "1" },
        { id: "r3", agentId: "a2", agentName: "Scout", issueId: null },
        { id: "r4", agentId: "a2", agentName: "Scout", issueId: "not-loaded" },
      ],
    });
    expect(working!.count).toBe(3);
    expect(working!.rows.map((row) => [row.title, row.detail, row.href])).toEqual([
      ["Task 1", "PAP-1 · Builder", "/issues/PAP-1"],
      ["Scout", "No task", "/agents/a2"],
      ["Scout", "On a task", "/agents/a2"],
    ]);
  });

  it("lists tasks in review and blocked tasks by their latest change, with the assignee", () => {
    const { in_review, blocked } = groupsOf({
      issues: [
        task("1", "in_review", { updatedAt: at(8) }), task("2", "in_review", { updatedAt: at(11), assigneeAgentId: "a1" }),
        task("3", "blocked"), task("4", "todo"), task("5", "in_progress"),
      ],
    });
    expect(in_review!.rows.map((row) => row.key)).toEqual(["2", "1"]);
    expect(in_review!.rows[0]).toMatchObject({ detail: "PAP-2 · Builder", href: "/issues/PAP-2" });
    expect(blocked!.rows.map((row) => row.key)).toEqual(["3"]);
  });

  it("takes the server's count of blocked tasks when the loaded list holds fewer", () => {
    expect(groupsOf({ issues: [task("1", "blocked")], blockedCount: 29 }).blocked!.count).toBe(29);
    expect(groupsOf({ issues: [task("1", "blocked"), task("2", "blocked")], blockedCount: 1 }).blocked!.count).toBe(2);
  });

  it("counts as done today what was finished since local midnight, the latest first", () => {
    const { done_today } = groupsOf({
      issues: [
        task("1", "done", { completedAt: at(23, 3) }), task("2", "done", { completedAt: at(0) }),
        task("3", "done", { completedAt: at(14) }), task("4", "done"), task("5", "cancelled", { completedAt: at(10) }),
      ],
    });
    expect(done_today!.rows.map((row) => row.key)).toEqual(["3", "2"]);
    expect(done_today!.count).toBe(2);
  });
});

describe("visibleDashboardStateRows", () => {
  const rows = (count: number) => Array.from({ length: count }, (_, index) => ({ key: String(index), title: "", detail: null, href: "" }));

  it("shows a group that fits in full", () => {
    expect(visibleDashboardStateRows({ rows: rows(4), count: 4 })).toMatchObject({ more: 0, rows: { length: 4 } });
  });

  it("gives the last place to the count of what is left out", () => {
    expect(visibleDashboardStateRows({ rows: rows(9), count: 9 })).toMatchObject({ more: 6, rows: { length: 3 } });
    // More in the state than rows were loaded for.
    expect(visibleDashboardStateRows({ rows: rows(2), count: 29 })).toMatchObject({ more: 27, rows: { length: 2 } });
  });

  it("counts a row that stands for several items as that many", () => {
    const kinds = [{ key: "q", title: "7 questions", detail: null, href: "", stands: 7 }, { key: "r", title: "1 stalled review", detail: null, href: "", stands: 1 }];
    expect(visibleDashboardStateRows({ rows: kinds, count: 8 })).toMatchObject({ more: 0, rows: { length: 2 } });
    expect(visibleDashboardStateRows({ rows: kinds, count: 9 })).toMatchObject({ more: 1, rows: { length: 2 } });
  });
});
