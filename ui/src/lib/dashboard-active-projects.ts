import type { Issue, Project } from "@paperclipai/shared";

/** The task states a project row shows, in the order its bar is drawn. */
export const ACTIVE_PROJECT_SEGMENTS = ["in_progress", "in_review", "blocked", "todo", "backlog", "done"] as const;
export type ActiveProjectSegment = (typeof ACTIVE_PROJECT_SEGMENTS)[number];

export interface ActiveProjectRow {
  project: Project;
  counts: Record<ActiveProjectSegment, number>;
  /** Every task of the project except cancelled ones. */
  total: number;
  /** Tasks of this project that an agent is running right now. */
  liveCount: number;
  /** Latest task change, in epoch milliseconds; 0 when the project has no task. */
  lastActivityAt: number;
}

type ProjectIssue = Pick<Issue, "id" | "projectId" | "status" | "updatedAt">;

/**
 * The projects being worked on now, most active first: tasks an agent is
 * running, then tasks in progress or in review, then the latest task change.
 * A project whose tasks are all done or cancelled is not "being worked on" and
 * is left out, as are archived projects.
 */
export function rankActiveProjects(
  projects: readonly Project[],
  issues: readonly ProjectIssue[],
  liveIssueIds: ReadonlySet<string>,
  limit = 5,
): ActiveProjectRow[] {
  const rows = new Map<string, ActiveProjectRow>();
  for (const project of projects) {
    if (project.archivedAt) continue;
    rows.set(project.id, {
      project,
      counts: { in_progress: 0, in_review: 0, blocked: 0, todo: 0, backlog: 0, done: 0 },
      total: 0,
      liveCount: 0,
      lastActivityAt: 0,
    });
  }
  for (const issue of issues) {
    const row = issue.projectId ? rows.get(issue.projectId) : undefined;
    if (!row || issue.status === "cancelled") continue;
    if (issue.status in row.counts) row.counts[issue.status as ActiveProjectSegment] += 1;
    row.total += 1;
    if (liveIssueIds.has(issue.id)) row.liveCount += 1;
    const updatedAt = new Date(issue.updatedAt).getTime();
    if (Number.isFinite(updatedAt) && updatedAt > row.lastActivityAt) row.lastActivityAt = updatedAt;
  }
  const working = (row: ActiveProjectRow) => row.counts.in_progress + row.counts.in_review;
  return [...rows.values()]
    .filter((row) => row.liveCount > 0 || row.total > row.counts.done)
    .sort((a, b) =>
      b.liveCount - a.liveCount
      || working(b) - working(a)
      || b.lastActivityAt - a.lastActivityAt
      || a.project.name.localeCompare(b.project.name))
    .slice(0, limit);
}
