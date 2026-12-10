// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  SIDEBAR_RECENTS_LIMIT_STORAGE_KEY,
  limitSidebarRecents,
  parseSidebarRecentsLimit,
  readSidebarRecentsLimit,
  writeSidebarRecentsLimit,
} from "./sidebar-recents-limit";

describe("sidebar recents limit", () => {
  beforeEach(() => window.localStorage.clear());

  it("shows ten rows until the person chooses", () => {
    const rows = Array.from({ length: 30 }, (_, index) => index);
    expect(readSidebarRecentsLimit()).toBe("10");
    expect(limitSidebarRecents(rows, readSidebarRecentsLimit())).toEqual(rows.slice(0, 10));
  });

  it("keeps the person's choice and applies it", () => {
    const rows = Array.from({ length: 30 }, (_, index) => index);
    writeSidebarRecentsLimit("5");
    expect(window.localStorage.getItem(SIDEBAR_RECENTS_LIMIT_STORAGE_KEY)).toBe("5");
    expect(limitSidebarRecents(rows, readSidebarRecentsLimit())).toEqual([0, 1, 2, 3, 4]);
    writeSidebarRecentsLimit("all");
    expect(limitSidebarRecents(rows, readSidebarRecentsLimit())).toHaveLength(30);
  });

  it("falls back to the default for a value it does not offer", () => {
    expect(parseSidebarRecentsLimit("7")).toBe("10");
    expect(parseSidebarRecentsLimit(null)).toBe("10");
  });
});
