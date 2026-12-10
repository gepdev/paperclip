// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { Project } from "@paperclipai/shared";
import { projectPinKey } from "@/hooks/usePinnedNavigation";
import { buildPinnedNavigationItems } from "./CoordinatorSidebar";

describe("buildPinnedNavigationItems", () => {
  it("makes a pinned project a link to the project's tasks", () => {
    const project = { id: "project", companyId: "company", name: "Launch", urlKey: "launch" } as Project;
    const [item, ...rest] = buildPinnedNavigationItems([projectPinKey(project)], [], [], [], [project]);
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ key: "project:company:project", label: "Launch", to: "/projects/launch/issues" });
  });
});
