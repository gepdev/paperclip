/** Local midnight of the day `now` falls on. */
export function startOfLocalDay(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Milliseconds from `now` to the next local midnight. */
export function msUntilNextLocalDay(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();
}

/** How many tasks were finished at or after `since`. A cancelled task does not count. */
export function countTasksDoneSince(
  issues: readonly { status: string; completedAt?: Date | string | null }[],
  since: Date,
): number {
  const sinceMs = since.getTime();
  return issues.filter((issue) =>
    issue.status === "done" && !!issue.completedAt && new Date(issue.completedAt).getTime() >= sinceMs,
  ).length;
}
