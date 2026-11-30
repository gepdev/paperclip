// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@paperclipai/shared";
import { ActiveProjectsPanel } from "./ActiveProjectsPanel";

vi.mock("@/lib/router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => <a href={to} {...props}>{children}</a>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project = (id: string, name: string) => ({ id, name, urlKey: id, archivedAt: null, color: null, icon: null }) as unknown as Project;
const task = (id: string, projectId: string, status: string) => ({ id, projectId, status, updatedAt: new Date("2026-11-30T09:00:00Z") }) as never;

let root: Root, container: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-30T10:00:00Z"));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("ActiveProjectsPanel", () => {
  it("shows the heading at once and waits only for the rows", async () => {
    await act(async () => root.render(<ActiveProjectsPanel projects={undefined} issues={undefined} liveIssueIds={new Set()} />));
    expect(container.querySelector("h3")!.textContent).toBe("Projects in progress");
    expect(container.querySelector('[role="status"]')!.textContent).toBe("Loading projects…");
  });

  it("lists the project with live work first, with its split, figures and link", async () => {
    await act(async () => root.render(
      <ActiveProjectsPanel
        projects={[project("docs", "Docs"), project("restyle", "UI Restyle")]}
        issues={[task("a", "docs", "blocked"), task("b", "restyle", "in_progress"), task("c", "restyle", "done"), task("d", "restyle", "done")]}
        liveIssueIds={new Set(["b"])}
      />,
    ));
    const rows = [...container.querySelectorAll<HTMLAnchorElement>('a[href^="/projects/"]')];
    expect(rows.map((row) => row.getAttribute("href"))).toEqual(["/projects/restyle", "/projects/docs"]);
    expect(rows[0]!.textContent).toContain("UI Restyle");
    expect(rows[0]!.textContent).toContain("1 live");
    expect(rows[0]!.textContent).toContain("1 in progress · 2 of 3 done");
    expect(rows[0]!.querySelector('[role="img"]')!.getAttribute("aria-label")).toBe("Tasks: 1 in progress · 2 of 3 done");
    expect(rows[0]!.querySelectorAll('[role="img"] > span')).toHaveLength(2);
    expect(rows[1]!.textContent).not.toContain("live");
    expect(rows[1]!.textContent).toContain("1 blocked · 0 of 1 done");
  });

  it("says so when no project has open work", async () => {
    await act(async () => root.render(
      <ActiveProjectsPanel projects={[project("done", "Done")]} issues={[task("a", "done", "done")]} liveIssueIds={new Set()} />,
    ));
    expect(container.textContent).toContain("No project has open work.");
  });
});
