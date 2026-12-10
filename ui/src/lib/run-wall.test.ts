import { describe, expect, it } from "vitest";
import { ENDED_TILE_HOLD_MS, isLiveRun, nextWallSlots, type WallSlot } from "./run-wall";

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
