// @vitest-environment jsdom

import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CoordinatorBoardSkeleton, CoordinatorCardListSkeleton, CoordinatorDocumentSkeleton, CoordinatorRowsSkeleton } from "./CoordinatorSkeletons";

function render(element: ReactElement) {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(element);
  return container.firstElementChild!;
}

describe("coordinator skeletons", () => {
  it.each([
    ["rows", <CoordinatorRowsSkeleton label="Loading tasks" rows={3} />],
    ["board", <CoordinatorBoardSkeleton label="Loading tasks" />],
    ["cards", <CoordinatorCardListSkeleton label="Loading tasks" />],
    ["document", <CoordinatorDocumentSkeleton label="Loading tasks" heading />],
  ])("%s: one status a screen reader can read, with its frames hidden from it", (_name, element) => {
    const status = render(element);
    expect(status.getAttribute("role")).toBe("status");
    expect(status.getAttribute("aria-label")).toBe("Loading tasks");
    expect(status.textContent).toBe("Loading tasks…");
    const frames = [...status.querySelectorAll('[data-slot="skeleton"]')];
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every(frame => frame.closest('[aria-hidden="true"]'))).toBe(true);
  });

  it("draws the asked number of rows, the header row included", () => {
    expect(render(<CoordinatorRowsSkeleton label="Loading runs" rows={4} />).querySelectorAll(".task-row-skeleton")).toHaveLength(4);
  });
});
