import { describe, expect, it } from "vitest";
import { countTasksDoneSince, msUntilNextLocalDay, startOfLocalDay } from "./mission-control";

describe("mission control day", () => {
  it("starts the day at local midnight", () => {
    const start = startOfLocalDay(new Date(2026, 11, 11, 15, 42, 7));
    expect([start.getFullYear(), start.getMonth(), start.getDate(), start.getHours(), start.getMinutes()])
      .toEqual([2026, 11, 11, 0, 0]);
  });

  it("measures the time left to the next local midnight, across a month's end", () => {
    expect(msUntilNextLocalDay(new Date(2026, 11, 31, 23, 59, 30))).toBe(30_000);
    expect(msUntilNextLocalDay(new Date(2026, 11, 11, 0, 0, 0))).toBe(24 * 60 * 60 * 1000);
  });

  it("counts the tasks finished since the start of the day", () => {
    const since = new Date(2026, 11, 11);
    const at = (hour: number, day = 11) => new Date(2026, 11, day, hour).toISOString();
    expect(countTasksDoneSince([
      { status: "done", completedAt: at(0) },
      { status: "done", completedAt: at(14) },
      { status: "done", completedAt: at(23, 10) },
      { status: "done", completedAt: null },
      { status: "cancelled", completedAt: at(10) },
      { status: "in_progress" },
    ], since)).toBe(2);
  });
});
