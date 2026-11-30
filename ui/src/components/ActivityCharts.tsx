import type { ReactNode } from "react";
import type { DashboardRunActivityDay, HeartbeatRun } from "@paperclipai/shared";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

/* ---- Utilities ---- */

export function getLast14Days(): string[] {
  return Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (13 - i));
    return d.toISOString().slice(0, 10);
  });
}

function formatDayLabel(dateStr: string): string {
  const d = new Date(dateStr + "T12:00:00");
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function emptyRunDay(date: string): DashboardRunActivityDay {
  return { date, succeeded: 0, failed: 0, recovered: 0, other: 0, total: 0, failedByErrorCode: {} };
}

const runSegmentColors = {
  succeeded: "var(--status-task-icon-done)",
  recovered: "var(--status-task-todo)",
  failed: "var(--status-task-icon-blocked)",
  other: "var(--hex-737373)",
} as const;

// Compact per-day tooltip that also attributes failures to their error class.
function runDayTooltip(entry: DashboardRunActivityDay): string {
  const lines = [`${entry.date}: ${entry.total} run${entry.total === 1 ? "" : "s"}`];
  if (entry.succeeded > 0) lines.push(`  succeeded: ${entry.succeeded}`);
  if (entry.recovered > 0) lines.push(`  recovered: ${entry.recovered} (retry succeeded)`);
  if (entry.failed > 0) {
    lines.push(`  failed: ${entry.failed}`);
    const codes = Object.entries(entry.failedByErrorCode ?? {}).sort((a, b) => b[1] - a[1]);
    for (const [code, count] of codes) lines.push(`    ${code}: ${count}`);
  }
  if (entry.other > 0) lines.push(`  other: ${entry.other}`);
  return lines.join("\n");
}

/* ---- Sub-components ---- */

function formatDayLong(dateStr: string): string {
  return new Date(dateStr + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function DateLabels({ days }: { days: string[] }) {
  return (
    <div className="ml-7 flex gap-0.5 mt-1.5" aria-hidden="true">
      {days.map((day, i) => (
        <div key={day} className="flex-1 text-center">
          {(i === 0 || i === Math.floor((days.length - 1) / 2) || i === days.length - 1) ? (
            <span className="text-(length:--text-nano) text-muted-foreground tabular-nums">{formatDayLabel(day)}</span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function ChartLegend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 mt-2">
      {items.map(item => (
        <span key={item.label} className="flex items-center gap-1 text-(length:--text-nano) text-muted-foreground">
          <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

export function ChartCard({ title, subtitle, value, children }: {
  title: string;
  subtitle?: string;
  /** The window's headline figure, e.g. "214 runs". */
  value?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="border border-border rounded-lg p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
          {subtitle && <span className="text-(length:--text-nano) text-muted-foreground/60">{subtitle}</span>}
        </div>
        {value != null && <span className="shrink-0 text-lg font-semibold leading-none text-foreground">{value}</span>}
      </div>
      {children}
    </div>
  );
}

/** One row of a day's readout: the value leads, the series name follows. */
interface ReadoutRow {
  label: string;
  value: string;
  color?: string;
  /** Indented detail under the row above it (e.g. a failure's error code). */
  detail?: boolean;
}

function DayReadout({ day, headline, rows }: { day: string; headline: string; rows: ReadoutRow[] }) {
  return (
    <div className="space-y-1 text-left">
      <div className="flex items-baseline justify-between gap-4">
        <span className="font-semibold">{headline}</span>
        <span className="opacity-70">{formatDayLong(day)}</span>
      </div>
      {rows.map((row, index) => (
        <div key={index} className={row.detail ? "flex items-center gap-1.5 pl-4 opacity-70" : "flex items-center gap-1.5"}>
          {row.color ? <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ backgroundColor: row.color }} /> : null}
          <span className="font-semibold tabular-nums">{row.value}</span>
          <span>{row.label}</span>
        </div>
      ))}
    </div>
  );
}

/** Hover and keyboard focus show the same readout; the label carries it for assistive tech. */
function DayColumn({ label, readout, children }: { label: string; readout: ReactNode; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          role="img"
          aria-label={label}
          tabIndex={0}
          className="group/day relative flex h-full flex-1 flex-col justify-end rounded-sm outline-none hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:ring-1 focus-visible:ring-ring"
        >
          {children}
        </div>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>{readout}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Solid hairlines one step off the surface. Each value sits in the gutter left
 * of the plot (the plot is inset by `ml-7`), so a mark never covers it.
 */
function PlotGrid({ ticks }: { ticks: { at: number; label: string }[] }) {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {ticks.map((tick) => (
        <div key={tick.at} className="absolute inset-x-0 border-t border-border/60" style={{ bottom: `${tick.at * 100}%` }}>
          {tick.label ? (
            <span className="absolute -left-7 top-0 w-6 -translate-y-1/2 text-right text-(length:--text-nano) leading-none text-muted-foreground/70 tabular-nums">{tick.label}</span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

interface StackSeries {
  key: string;
  label: string;
  color: string;
}

interface StackDay {
  date: string;
  values: Record<string, number>;
  label: string;
  readoutRows?: ReadoutRow[];
}

/**
 * A clean, even axis top at or above the largest stack, close enough to it
 * that the tallest bar uses most of the plot. Even, so the midline is a whole
 * number too (2 is the smallest top: midline 1).
 */
export function niceCeiling(value: number): number {
  if (value <= 2) return 2;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const steps = magnitude === 1 ? [2, 4, 6, 8, 10] : [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10];
  const step = steps.find((candidate) => candidate * magnitude >= value)!;
  return Math.round(step * magnitude);
}

function StackedDayChart({ days, series, unit, caption }: {
  days: StackDay[];
  series: StackSeries[];
  /** Singular noun for the day total, e.g. "run". */
  unit: string;
  caption: string;
}) {
  const totals = days.map((day) => series.reduce((sum, item) => sum + (day.values[item.key] ?? 0), 0));
  const top = niceCeiling(Math.max(...totals, 1));
  return (
    <TooltipProvider>
      <div>
        <div className="relative ml-7 mt-3 h-24">
          <PlotGrid ticks={[{ at: 1, label: String(top) }, { at: 0.5, label: String(top / 2) }, { at: 0, label: "0" }]} />
          <div className="absolute inset-0 flex items-end gap-0.5 border-b border-border">
            {days.map((day, index) => {
              const total = totals[index]!;
              const present = series.filter((item) => (day.values[item.key] ?? 0) > 0);
              return (
                <DayColumn
                  key={day.date}
                  label={day.label}
                  readout={
                    <DayReadout
                      day={day.date}
                      headline={`${total} ${unit}${total === 1 ? "" : "s"}`}
                      rows={day.readoutRows ?? present.map((item) => ({ label: item.label, value: String(day.values[item.key]), color: item.color }))}
                    />
                  }
                >
                  {total > 0 ? (
                    <div
                      className="mx-auto flex w-full max-w-6 flex-col-reverse gap-0.5 overflow-hidden rounded-t"
                      style={{ height: `${(total / top) * 100}%`, minHeight: 2 }}
                    >
                      {present.map((item) => (
                        <div key={item.key} style={{ flex: day.values[item.key], backgroundColor: item.color }} />
                      ))}
                    </div>
                  ) : null}
                </DayColumn>
              );
            })}
          </div>
        </div>
        <DateLabels days={days.map((day) => day.date)} />
        {series.length > 1 ? <ChartLegend items={series} /> : null}
        <div className="sr-only"><table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th scope="col">Day</th>
              {series.map((item) => <th key={item.key} scope="col">{item.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.date}>
                <th scope="row">{day.date}</th>
                {series.map((item) => <td key={item.key}>{day.values[item.key] ?? 0}</td>)}
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>
    </TooltipProvider>
  );
}

/* ---- Chart Components ---- */

type RunChartProps =
  | { activity?: DashboardRunActivityDay[] | null; runs?: never }
  | { runs?: HeartbeatRun[] | null; activity?: never };

function aggregateRuns(runs: readonly HeartbeatRun[] = []): DashboardRunActivityDay[] {
  const days = getLast14Days();
  const grouped = new Map<string, DashboardRunActivityDay>();
  for (const day of days) grouped.set(day, emptyRunDay(day));
  for (const run of runs) {
    const day = new Date(run.createdAt).toISOString().slice(0, 10);
    const entry = grouped.get(day);
    if (!entry) continue;
    if (run.status === "succeeded") {
      entry.succeeded++;
    } else if (run.status === "failed" || run.status === "timed_out") {
      // A flat run list has no retry-chain linkage, so recovery can't be derived
      // here (the company dashboard computes it server-side). Attribute the
      // failure to its error class so the breakdown still renders.
      entry.failed++;
      const code = run.errorCode && run.errorCode.length > 0 ? run.errorCode : "unknown";
      entry.failedByErrorCode[code] = (entry.failedByErrorCode[code] ?? 0) + 1;
    } else {
      entry.other++;
    }
    entry.total++;
  }
  return Array.from(grouped.values());
}

function resolveRunActivity(props: RunChartProps): DashboardRunActivityDay[] {
  if (Array.isArray(props.activity)) return props.activity;
  if (Array.isArray(props.runs)) return aggregateRuns(props.runs);
  return [];
}

/** Totals of a run window, for the card's headline figure. Recovered runs count as successes. */
export function summarizeRunActivity(activity: readonly DashboardRunActivityDay[] | null | undefined) {
  const total = (activity ?? []).reduce((sum, day) => sum + day.total, 0);
  const succeeded = (activity ?? []).reduce((sum, day) => sum + day.succeeded + day.recovered, 0);
  return { total, successRate: total > 0 ? succeeded / total : null };
}

const runSeries: StackSeries[] = [
  { key: "succeeded", label: "Succeeded", color: runSegmentColors.succeeded },
  { key: "recovered", label: "Recovered", color: runSegmentColors.recovered },
  { key: "failed", label: "Failed", color: runSegmentColors.failed },
  { key: "other", label: "Other", color: runSegmentColors.other },
];

function runReadoutRows(entry: DashboardRunActivityDay): ReadoutRow[] {
  const rows: ReadoutRow[] = [];
  if (entry.succeeded > 0) rows.push({ label: "Succeeded", value: String(entry.succeeded), color: runSegmentColors.succeeded });
  if (entry.recovered > 0) rows.push({ label: "Recovered (retry succeeded)", value: String(entry.recovered), color: runSegmentColors.recovered });
  if (entry.failed > 0) {
    rows.push({ label: "Failed", value: String(entry.failed), color: runSegmentColors.failed });
    for (const [code, count] of Object.entries(entry.failedByErrorCode ?? {}).sort((a, b) => b[1] - a[1])) {
      rows.push({ label: code, value: String(count), detail: true });
    }
  }
  if (entry.other > 0) rows.push({ label: "Other", value: String(entry.other), color: runSegmentColors.other });
  return rows;
}

export function RunActivityChart(props: RunChartProps) {
  const activity = resolveRunActivity(props);
  const days = activity.length > 0 ? activity.map((day) => day.date) : getLast14Days();
  const grouped = new Map(activity.map((day) => [day.date, day]));

  const hasData = activity.some(v => v.total > 0);
  const hasRecovered = activity.some(v => v.recovered > 0);

  if (!hasData) return <p className="text-xs text-muted-foreground">No runs yet</p>;

  return (
    <StackedDayChart
      unit="run"
      caption="Runs per day by outcome"
      series={runSeries.filter((item) => item.key !== "recovered" || hasRecovered)}
      days={days.map((day) => {
        const entry = grouped.get(day) ?? emptyRunDay(day);
        return {
          date: day,
          values: { succeeded: entry.succeeded, recovered: entry.recovered, failed: entry.failed, other: entry.other },
          label: runDayTooltip(entry),
          readoutRows: runReadoutRows(entry),
        };
      })}
    />
  );
}

const priorityColors: Record<string, string> = {
  critical: "var(--status-task-icon-blocked)",
  high: "var(--hex-f97316)",
  medium: "var(--hex-eab308)",
  low: "var(--hex-6b7280)",
};

const priorityOrder = ["critical", "high", "medium", "low"] as const;

function countByDay<T extends { createdAt: Date }>(issues: readonly T[], keyOf: (issue: T) => string) {
  const days = getLast14Days();
  const grouped = new Map<string, Record<string, number>>(days.map((day) => [day, {}]));
  for (const issue of issues) {
    const entry = grouped.get(new Date(issue.createdAt).toISOString().slice(0, 10));
    if (!entry) continue;
    const key = keyOf(issue);
    entry[key] = (entry[key] ?? 0) + 1;
  }
  return { days, grouped };
}

function taskDayLabel(day: string, values: Record<string, number>): string {
  const total = Object.values(values).reduce((a, b) => a + b, 0);
  return `${day}: ${total} task${total === 1 ? "" : "s"}`;
}

export function PriorityChart({ issues }: { issues: { priority: string; createdAt: Date }[] }) {
  const { days, grouped } = countByDay(issues, (issue) => issue.priority);
  const series = priorityOrder.map((p) => ({ key: p, label: p.charAt(0).toUpperCase() + p.slice(1), color: priorityColors[p]! }));
  const hasData = days.some((day) => series.some((item) => (grouped.get(day)![item.key] ?? 0) > 0));

  if (!hasData) return <p className="text-xs text-muted-foreground">No tasks</p>;

  return (
    <StackedDayChart
      unit="task"
      caption="Tasks created per day by priority"
      series={series}
      days={days.map((day) => ({ date: day, values: grouped.get(day)!, label: taskDayLabel(day, grouped.get(day)!) }))}
    />
  );
}

// DECISION-SHEET.md B5: chart status colors re-pointed at the canonical
// --status-task-* system (DESIGN.md principle 5 — an operator learns one
// status vocabulary; badge, row, chart, and log agree). Previously an
// independent palette (todo blue, in_progress violet, etc.). `backlog`
// deliberately keeps --project-none (pre-B5, per user ruling); the
// non-red priority series and warning success-rate tints retain their own hues.
// Progress, done, and blocked use the icon hues so bars and legends match
// the task icons in each theme.
export const taskStatusChartColors: Record<string, string> = {
  todo: "var(--status-task-todo)",
  in_progress: "var(--status-task-icon-in_progress)",
  in_review: "var(--status-task-in_review)",
  done: "var(--status-task-icon-done)",
  blocked: "var(--status-task-icon-blocked)",
  cancelled: "var(--status-task-cancelled)",
  backlog: "var(--project-none)",
};

export const taskStatusChartLabels: Record<string, string> = {
  todo: "To Do",
  in_progress: "In Progress",
  in_review: "In Review",
  done: "Done",
  blocked: "Blocked",
  cancelled: "Cancelled",
  backlog: "Backlog",
};

const statusChartOrder = ["todo", "in_progress", "in_review", "done", "blocked", "cancelled", "backlog"];

export function IssueStatusChart({ issues }: { issues: { status: string; createdAt: Date }[] }) {
  const { days, grouped } = countByDay(issues, (issue) => issue.status);
  const seen = new Set(days.flatMap((day) => Object.keys(grouped.get(day)!)));
  // Known statuses keep their place; an unknown one still gets a segment, in the fallback gray.
  const series = [...statusChartOrder.filter((s) => seen.has(s)), ...[...seen].filter((s) => !statusChartOrder.includes(s))]
    .map((s) => ({ key: s, label: taskStatusChartLabels[s] ?? s, color: taskStatusChartColors[s] ?? "var(--hex-6b7280)" }));

  if (series.length === 0) return <p className="text-xs text-muted-foreground">No tasks</p>;

  return (
    <StackedDayChart
      unit="task"
      caption="Tasks created per day by current status"
      series={series}
      days={days.map((day) => ({ date: day, values: grouped.get(day)!, label: taskDayLabel(day, grouped.get(day)!) }))}
    />
  );
}

function successRateColor(rate: number): string {
  return rate >= 0.8 ? "var(--status-task-icon-done)" : rate >= 0.5 ? "var(--hex-eab308)" : "var(--status-task-icon-blocked)";
}

export function SuccessRateChart(props: RunChartProps) {
  const activity = resolveRunActivity(props);
  const days = activity.length > 0 ? activity.map((day) => day.date) : getLast14Days();
  const grouped = new Map(activity.map((day) => [day.date, day]));

  const hasData = activity.some(v => v.total > 0);
  if (!hasData) return <p className="text-xs text-muted-foreground">No runs yet</p>;

  // Recovered runs ultimately succeeded, so they count toward the rate
  // rather than dragging it down as failures.
  const points = days.map((day, index) => {
    const entry = grouped.get(day) ?? emptyRunDay(day);
    const succeeded = entry.succeeded + entry.recovered;
    return { day, index, total: entry.total, succeeded, rate: entry.total > 0 ? succeeded / entry.total : null };
  });
  // A day without runs has no rate: the line breaks there instead of dropping to zero.
  const runsOfDays: string[] = [];
  let current: string[] = [];
  for (const point of points) {
    if (point.rate === null) {
      if (current.length > 1) runsOfDays.push(current.join(" "));
      current = [];
    } else {
      current.push(`${point.index + 0.5},${100 - point.rate * 100}`);
    }
  }
  if (current.length > 1) runsOfDays.push(current.join(" "));

  return (
    <TooltipProvider>
      <div>
        <div className="relative ml-7 mt-3 h-24">
          <PlotGrid ticks={[{ at: 1, label: "100%" }, { at: 0.5, label: "50%" }, { at: 0, label: "0%" }]} />
          <svg
            className="pointer-events-none absolute inset-0 size-full overflow-visible text-muted-foreground"
            viewBox={`0 0 ${days.length} 100`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {runsOfDays.map((line) => (
              <polyline key={line} points={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            ))}
          </svg>
          <div className="absolute inset-0 flex gap-0.5 border-b border-border">
            {points.map((point) => {
              const percent = point.rate === null ? null : Math.round(point.rate * 100);
              return (
                <DayColumn
                  key={point.day}
                  label={`${point.day}: ${percent ?? 0}% (${point.succeeded}/${point.total})`}
                  readout={
                    <DayReadout
                      day={point.day}
                      headline={percent === null ? "No runs" : `${percent}%`}
                      rows={percent === null ? [] : [{ label: `of ${point.total} run${point.total === 1 ? "" : "s"} succeeded`, value: String(point.succeeded) }]}
                    />
                  }
                >
                  {point.rate !== null ? (
                    <span
                      className="absolute left-1/2 size-2 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-background"
                      style={{ bottom: `${point.rate * 100}%`, backgroundColor: successRateColor(point.rate) }}
                    />
                  ) : null}
                </DayColumn>
              );
            })}
          </div>
        </div>
        <DateLabels days={days} />
        <div className="sr-only"><table>
          <caption>Run success rate per day</caption>
          <thead>
            <tr><th scope="col">Day</th><th scope="col">Succeeded</th><th scope="col">Runs</th><th scope="col">Success rate</th></tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.day}>
                <th scope="row">{point.day}</th>
                <td>{point.succeeded}</td>
                <td>{point.total}</td>
                <td>{point.rate === null ? "No runs" : `${Math.round(point.rate * 100)}%`}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>
    </TooltipProvider>
  );
}
