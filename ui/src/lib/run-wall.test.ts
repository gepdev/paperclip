import { describe, expect, it } from "vitest";
import { ENDED_TILE_HOLD_MS, canRetryRun, isLiveRun, nextWallSlots, type WallSlot } from "./run-wall";

const T0 = 1_000_000;
const slot = (runId: string, endedAt: number | null = null): WallSlot => ({ runId, endedAt });

describe("nextWallSlots", () => {
  it("places the first live runs in the order the list gives them", () => {
    expect(nextWallSlots([], ["a", "b", "c"], T0)).toEqual([slot("a"), slot("b"), slot("c")]);
  });

  it("keeps a run that ended in its place and notes when", () => {
    const before = [slot("a"), slot("b"), slot("c")];
    expect(nextWallSlots(before, ["a", "c"], T0)).toEqual([slot("a"), slot("b", T0), slot("c")]);
  });

  it("does not move the time a run ended on a later pass", () => {
    const before = [slot("a"), slot("b", T0)];
    expect(nextWallSlots(before, ["a"], T0 + 5_000)).toBe(before);
  });

  it("puts a new run at the end while the ended tile is still held", () => {
    const before = [slot("a"), slot("b", T0), slot("c")];
    expect(nextWallSlots(before, ["a", "c", "d"], T0 + ENDED_TILE_HOLD_MS - 1)).toEqual([slot("a"), slot("b", T0), slot("c"), slot("d")]);
  });

  it("gives a new run the first place whose run ended long enough ago", () => {
    const before = [slot("a", T0 + 10_000), slot("b", T0), slot("c")];
    const now = T0 + ENDED_TILE_HOLD_MS;
    // "a" ended later and is still held; "b" is free.
    expect(nextWallSlots(before, ["c", "d"], now)).toEqual([slot("a", T0 + 10_000), slot("d"), slot("c")]);
  });

  it("gives each new run a place of its own", () => {
    const before = [slot("a", T0), slot("b", T0)];
    const now = T0 + ENDED_TILE_HOLD_MS;
    expect(nextWallSlots(before, ["d", "e", "f"], now)).toEqual([slot("d"), slot("e"), slot("f")]);
  });

  it("never hands over a tile the person points at or works in", () => {
    const before = [slot("a", T0), slot("b")];
    const now = T0 + ENDED_TILE_HOLD_MS;
    expect(nextWallSlots(before, ["b", "d"], now, new Set(["a"]))).toEqual([slot("a", T0), slot("b"), slot("d")]);
  });

  it("returns the same array when nothing changed, so the wall does not render again", () => {
    const before = [slot("a"), slot("b")];
    expect(nextWallSlots(before, ["b", "a"], T0)).toBe(before);
  });
});

describe("isLiveRun", () => {
  it("counts running and queued runs", () => {
    expect(["running", "queued", "succeeded", "failed", "cancelled", "timed_out", "interrupted"].filter((status) => isLiveRun({ status })))
      .toEqual(["running", "queued"]);
  });
});

describe("canRetryRun", () => {
  const run = (id: string, status: string, createdAt: string, extra: Record<string, unknown> = {}) =>
    ({ id, status, createdAt, agentId: "agent-1", issueId: "issue-1", ...extra }) as Parameters<typeof canRetryRun>[0];

  it("offers retry on a failed or timed-out run and on no other end", () => {
    for (const status of ["failed", "timed_out"]) {
      const failed = run("a", status, "2026-12-10T10:00:00.000Z");
      expect(canRetryRun(failed, [failed])).toBe(true);
    }
    for (const status of ["succeeded", "cancelled", "interrupted", "running", "queued"]) {
      const other = run("a", status, "2026-12-10T10:00:00.000Z");
      expect(canRetryRun(other, [other])).toBe(false);
    }
  });

  it("leaves out a run the server already retried and one this person cannot reach", () => {
    const retried = run("a", "failed", "2026-12-10T10:00:00.000Z", { execution: { successorRunId: "b" } });
    const redacted = run("c", "failed", "2026-12-10T10:00:00.000Z", { redacted: true });
    expect(canRetryRun(retried, [retried])).toBe(false);
    expect(canRetryRun(redacted, [redacted])).toBe(false);
  });

  it("offers retry on the last run of a task only", () => {
    const first = run("a", "failed", "2026-12-10T10:00:00.000Z");
    const second = run("b", "failed", "2026-12-10T10:05:00.000Z");
    const otherTask = run("c", "running", "2026-12-10T10:06:00.000Z", { issueId: "issue-2" });
    const runs = [otherTask, second, first];
    expect(canRetryRun(first, runs)).toBe(false);
    expect(canRetryRun(second, runs)).toBe(true);
  });

  it("compares a run without a task with the later runs of its agent that have none either", () => {
    const failed = run("a", "failed", "2026-12-10T10:00:00.000Z", { issueId: null });
    const laterOnTask = run("b", "running", "2026-12-10T10:05:00.000Z");
    const laterOtherAgent = run("c", "running", "2026-12-10T10:05:00.000Z", { issueId: null, agentId: "agent-2" });
    expect(canRetryRun(failed, [laterOtherAgent, laterOnTask, failed])).toBe(true);
    const laterSameAgent = run("d", "succeeded", "2026-12-10T10:07:00.000Z", { issueId: null });
    expect(canRetryRun(failed, [laterSameAgent, failed])).toBe(false);
  });
});
