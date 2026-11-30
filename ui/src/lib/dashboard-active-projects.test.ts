import { describe, expect, it } from "vitest";
import type { Project } from "@paperclipai/shared";
import { rankActiveProjects } from "./dashboard-active-projects";

const project = (id: string, extra: Partial<Project> = {}) => ({ id, name: id, archivedAt: null, ...extra }) as Project;
const task = (id: string, projectId: string | null, status: string, updatedAt = "2026-11-01T00:00:00Z") =>
  ({ id, projectId, status, updatedAt: new Date(updatedAt) }) as Parameters<typeof rankActiveProjects>[1][number];

describe("rankActiveProjects", () => {
  it("puts live work first, then work in progress or review, then the latest change", () => {
    const rows = rankActiveProjects(
      [project("recent"), project("reviewing"), project("live"), project("older")],
      [
        task("t1", "older", "todo", "2026-11-02T00:00:00Z"),
        task("t2", "recent", "blocked", "2026-11-20T00:00:00Z"),
        task("t3", "reviewing", "in_review"),
        task("t4", "reviewing", "in_progress"),
        task("t5", "live", "in_progress"),
      ],
      new Set(["t5"]),
    );
    expect(rows.map((row) => row.project.id)).toEqual(["live", "reviewing", "recent", "older"]);
    expect(rows[0]).toMatchObject({ liveCount: 1, total: 1 });
  });

  it("counts each state, leaves cancelled tasks out and keeps unknown states in the total", () => {
    const [row] = rankActiveProjects(
      [project("p")],
      [
        task("a", "p", "done"), task("b", "p", "done"), task("c", "p", "blocked"), task("d", "p", "cancelled"),
        task("e", "p", "in_progress", "2026-11-30T09:00:00Z"), task("f", "p", "some_future_status"),
      ],
      new Set(),
    );
    expect(row!.counts).toEqual({ in_progress: 1, in_review: 0, blocked: 1, todo: 0, backlog: 0, done: 2 });
    expect(row!.total).toBe(5);
    expect(row!.lastActivityAt).toBe(new Date("2026-11-30T09:00:00Z").getTime());
  });

  it("leaves out finished, empty and archived projects, and tasks without a project", () => {
    const rows = rankActiveProjects(
      [project("finished"), project("empty"), project("archived", { archivedAt: new Date() }), project("open")],
      [task("a", "finished", "done"), task("b", "finished", "cancelled"), task("c", "archived", "in_progress"),
        task("d", "open", "backlog"), task("e", null, "in_progress")],
      new Set(),
    );
    expect(rows.map((row) => row.project.id)).toEqual(["open"]);
  });

  it("keeps a finished project while an agent is still running one of its tasks", () => {
    const rows = rankActiveProjects([project("p")], [task("a", "p", "done")], new Set(["a"]));
    expect(rows).toHaveLength(1);
  });

  it("returns at most the limit", () => {
    const projects = Array.from({ length: 8 }, (_, i) => project(`p${i}`));
    const tasks = projects.map((p, i) => task(`t${i}`, p.id, "todo", `2026-11-${10 + i}T00:00:00Z`));
    expect(rankActiveProjects(projects, tasks, new Set()).map((row) => row.project.id)).toEqual(["p7", "p6", "p5", "p4", "p3"]);
    expect(rankActiveProjects(projects, tasks, new Set(), 2)).toHaveLength(2);
  });
});
