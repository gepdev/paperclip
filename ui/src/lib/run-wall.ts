import type { LiveRunForIssue } from "../api/heartbeats";

/** A tile that ended keeps its place at least this long before a new run may take it. */
export const ENDED_TILE_HOLD_MS = 30_000;

/** One place on the wall. `endedAt` is when the wall saw the run leave the live runs. */
export interface WallSlot {
  runId: string;
  endedAt: number | null;
}

export function isLiveRun(run: Pick<LiveRunForIssue, "status">): boolean {
  return run.status === "running" || run.status === "queued";
}

/**
 * Keeps every tile where it is. A run that ended stays in its place, marked as
 * ended; a new run takes the first place whose run ended long enough ago, or
 * the end of the wall. `pinned` runs (under the pointer or the keyboard) are
 * never replaced. Returns `previous` itself when nothing changed.
 */
export function nextWallSlots(
  previous: readonly WallSlot[],
  liveRunIds: readonly string[],
  now: number,
  pinned: ReadonlySet<string> = new Set(),
): readonly WallSlot[] {
  const live = new Set(liveRunIds);
  let changed = false;
  const next = previous.map((slot) => {
    const endedAt = live.has(slot.runId) ? null : slot.endedAt ?? now;
    if (endedAt === slot.endedAt) return slot;
    changed = true;
    return { ...slot, endedAt };
  });
  const placed = new Set(previous.map((slot) => slot.runId));
  for (const runId of liveRunIds) {
    if (placed.has(runId)) continue;
    placed.add(runId);
    changed = true;
    const free = next.findIndex((slot) =>
      slot.endedAt !== null && now - slot.endedAt >= ENDED_TILE_HOLD_MS && !pinned.has(slot.runId));
    if (free === -1) next.push({ runId, endedAt: null });
    else next[free] = { runId, endedAt: null };
  }
  return changed ? next : previous;
}

type RetryCandidate = Pick<LiveRunForIssue, "id" | "status" | "redacted" | "execution" | "issueId" | "agentId" | "createdAt">;

/**
 * Retry is offered on the last attempt only: a failed or timed-out run that has
 * no successor and no later run for the same task (for the same agent, when
 * the run has no task). The server refuses any other, and a redacted one.
 */
export function canRetryRun(run: RetryCandidate, runs: readonly RetryCandidate[]): boolean {
  if (run.status !== "failed" && run.status !== "timed_out") return false;
  if (run.redacted || run.execution?.successorRunId) return false;
  return !runs.some((other) =>
    other.id !== run.id
    && (run.issueId ? other.issueId === run.issueId : !other.issueId && other.agentId === run.agentId)
    && other.createdAt > run.createdAt);
}
