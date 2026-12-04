import { Bell, Bot, CircleCheck, CircleSlash, Eye, Loader, type LucideIcon } from "lucide-react";
import { Link } from "@/lib/router";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusIcon } from "@/components/StatusIcon";
import { cn } from "@/lib/utils";
import { taskStatusIconProps } from "@/lib/task-status-presentation";
import { DASHBOARD_STATE_ROW_LIMIT, visibleDashboardStateRows, type DashboardStateGroup, type DashboardStateKey } from "@/lib/dashboard-states";

const STATE_ICONS: Record<DashboardStateKey, LucideIcon> = {
  needs_you: Bell,
  working: Loader,
  in_review: Eye,
  blocked: CircleSlash,
  done_today: CircleCheck,
};

/**
 * The top of the dashboard: the company's work by state, the one that waits
 * for the person first. Each group names its state, counts it and shows the
 * few items a glance can take, and its heading leads to the full list. Every
 * group keeps the height of its rows whether it is full, empty or still
 * loading, so nothing below it moves when the data arrives.
 */
export function DashboardStateBoard({ groups, loading = false }: { groups: DashboardStateGroup[]; loading?: boolean }) {
  return (
    <section aria-label="Work by state" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {groups.map((group) => {
        const Icon = STATE_ICONS[group.key];
        const { rows, more } = visibleDashboardStateRows(group);
        const waiting = group.key === "needs_you" && group.count > 0;
        return (
          <Card key={group.key} className="block min-w-0 gap-0 p-2" data-dashboard-state={group.key}>
            <Link
              to={group.href}
              aria-label={`${group.label}: ${group.count}`}
              className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-inherit no-underline hover:bg-accent/50"
            >
              <h3 className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{group.label}</span>
              </h3>
              <span
                className={cn(
                  "shrink-0 text-lg font-semibold tabular-nums leading-7",
                  waiting ? "rounded-full bg-primary px-2.5 text-primary-foreground" : group.count === 0 && "text-muted-foreground",
                )}
              >
                {loading ? "–" : group.count}
              </span>
            </Link>
            <div className="min-h-44">
              {loading ? (
                Array.from({ length: DASHBOARD_STATE_ROW_LIMIT - 1 }, (_, index) => (
                  <div key={index} className="space-y-1.5 px-2 py-1.5" aria-hidden>
                    <Skeleton className="h-4 w-4/5" />
                    <Skeleton className="h-3 w-2/5" />
                  </div>
                ))
              ) : rows.length === 0 && more === 0 ? (
                <p className="px-2 py-1.5 text-sm text-muted-foreground">{group.empty}</p>
              ) : (
                <>
                  {rows.map((row) => (
                    <Link
                      key={row.key}
                      to={row.href}
                      className="flex items-start gap-2 rounded-md px-2 py-1.5 text-sm text-inherit no-underline hover:bg-accent/50"
                    >
                      {group.key === "needs_you" ? null : (
                        <span className="flex size-5 shrink-0 items-center justify-center">
                          {row.issue ? <StatusIcon {...taskStatusIconProps(row.issue)} /> : <Bot aria-hidden className="size-4 text-muted-foreground" />}
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate leading-5" title={row.title}>{row.title}</span>
                        {row.detail ? <span className="block truncate text-xs leading-4 text-muted-foreground">{row.detail}</span> : null}
                      </span>
                    </Link>
                  ))}
                  {more > 0 ? (
                    <Link to={group.href} className="block rounded-md px-2 py-1.5 text-xs text-muted-foreground no-underline hover:bg-accent/50 hover:text-foreground">
                      +{more} more
                    </Link>
                  ) : null}
                </>
              )}
            </div>
          </Card>
        );
      })}
    </section>
  );
}
