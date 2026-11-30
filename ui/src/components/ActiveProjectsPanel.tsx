import type { Issue, Project } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Card } from "@/components/ui/card";
import {
  ACTIVE_PROJECT_SEGMENTS,
  rankActiveProjects,
  type ActiveProjectRow,
  type ActiveProjectSegment,
} from "../lib/dashboard-active-projects";
import { timeAgo } from "../lib/timeAgo";
import { projectUrl } from "../lib/utils";
import { taskStatusChartColors, taskStatusChartLabels } from "./ActivityCharts";
import { ProjectTile } from "./ProjectTile";

const segmentNoun: Record<ActiveProjectSegment, string> = {
  in_progress: "in progress",
  in_review: "in review",
  blocked: "blocked",
  todo: "to do",
  backlog: "in backlog",
  done: "done",
};

/** "1 in progress · 2 in review · 28 blocked · 237 of 278 done": open states first, progress last. */
export function describeProjectWork(row: ActiveProjectRow): string {
  const open = ACTIVE_PROJECT_SEGMENTS
    .filter((segment) => segment !== "done" && row.counts[segment] > 0)
    .map((segment) => `${row.counts[segment]} ${segmentNoun[segment]}`);
  return [...open, `${row.counts.done} of ${row.total} done`].join(" · ");
}

function ProjectRow({ row }: { row: ActiveProjectRow }) {
  const { project } = row;
  const present = ACTIVE_PROJECT_SEGMENTS.filter((segment) => row.counts[segment] > 0);
  const summary = describeProjectWork(row);
  return (
    <Link
      to={projectUrl(project)}
      className="block px-4 py-3 text-sm text-inherit no-underline transition-colors hover:bg-accent/50"
    >
      <div className="flex items-center gap-2">
        <ProjectTile color={project.color ?? null} icon={project.icon ?? null} size="sm" />
        <span className="min-w-0 flex-1 truncate font-medium" title={project.name}>{project.name}</span>
        {row.liveCount > 0 ? (
          <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full rounded-full bg-blue-500 opacity-60 motion-safe:animate-ping" />
              <span className="relative inline-flex size-2 rounded-full bg-blue-500" />
            </span>
            {row.liveCount} live
          </span>
        ) : null}
        {row.lastActivityAt > 0 ? (
          <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">{timeAgo(new Date(row.lastActivityAt))}</span>
        ) : null}
      </div>
      <div className="mt-2 flex h-2 gap-0.5" role="img" aria-label={`Tasks: ${summary}`}>
        {present.map((segment) => (
          <span
            key={segment}
            className="h-full min-w-1 rounded-full"
            style={{ flex: row.counts[segment], backgroundColor: taskStatusChartColors[segment] }}
          />
        ))}
      </div>
      <p className="mt-1.5 truncate text-xs text-muted-foreground" title={summary}>{summary}</p>
    </Link>
  );
}

/**
 * The projects being worked on now. It derives everything from data the
 * dashboard already holds (projects, tasks, live runs): no request of its own.
 */
export function ActiveProjectsPanel({ projects, issues, liveIssueIds, limit = 5 }: {
  projects: readonly Project[] | undefined;
  issues: readonly Pick<Issue, "id" | "projectId" | "status" | "updatedAt">[] | undefined;
  liveIssueIds: ReadonlySet<string>;
  limit?: number;
}) {
  const ready = projects !== undefined && issues !== undefined;
  const rows = ready ? rankActiveProjects(projects, issues, liveIssueIds, limit) : [];
  const legend = ACTIVE_PROJECT_SEGMENTS.filter((segment) => rows.some((row) => row.counts[segment] > 0));
  return (
    <div className="min-w-0">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Projects in progress</h3>
        <Link to="/projects" className="text-xs text-muted-foreground underline-offset-2 hover:underline">All projects</Link>
      </div>
      <Card className="block divide-y divide-border overflow-hidden py-0">
        {!ready ? (
          <p className="p-4 text-sm text-muted-foreground" role="status">Loading projects…</p>
        ) : rows.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No project has open work.</p>
        ) : (
          <>
            {rows.map((row) => <ProjectRow key={row.project.id} row={row} />)}
            <div className="flex flex-wrap gap-x-3 gap-y-1 px-4 py-2">
              {legend.map((segment) => (
                <span key={segment} className="flex items-center gap-1 text-(length:--text-nano) text-muted-foreground">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: taskStatusChartColors[segment] }} />
                  {taskStatusChartLabels[segment]}
                </span>
              ))}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
