// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent, Issue, Project } from "@paperclipai/shared";
import { AgentFloor } from "./AgentFloor";

// jsdom draws nothing: the renderer is a stand-in that records what it is given, or is absent like in a browser without WebGL 2.
const gl = vi.hoisted(() => ({ available: true, frames: 0, pods: 0, cores: 0, avatars: 0, lines: 0 }));
vi.mock("../lib/agent-floor-orbit-gl", async (original) => ({
  ...(await original<typeof import("../lib/agent-floor-orbit-gl")>()),
  createOrbitColors: () => ({ read: () => [0.1, 0.1, 0.1], css: () => "", clear: () => {}, dispose: () => {} }),
  createOrbitRenderer: () => (gl.available ? {
    texture: () => ({ texture: {}, ready: true }),
    begin: () => { gl.frames += 1; },
    pods: (batch: { count: number }) => { gl.pods = batch.count; },
    cores: (batch: { count: number }) => { gl.cores = batch.count; },
    avatars: (list: unknown[]) => { gl.avatars = list.length; },
    lines: (batch: { count: number }) => { gl.lines = batch.count; },
    glows: () => {},
    dispose: () => {},
  } : null),
}));
vi.mock("./ActiveAgentsPanel", () => ({
  AgentRunCard: ({ run }: { run: { id: string } }) => <div data-testid="run-card">{run.id}</div>,
}));
vi.mock("./transcript/useLiveRunTranscripts", () => ({
  useLiveRunTranscripts: () => ({ transcriptByRun: new Map(), hasOutputForRun: () => false }),
}));
vi.mock("../api/issues", () => ({ issuesApi: { get: vi.fn(async () => ({ id: "issue-1", title: "Ship the release" })) } }));
vi.mock("@/lib/router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => <a href={to} {...props}>{children}</a>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const agent = (id: string, name: string, status: string, spentMonthlyCents: number) =>
  ({ id, name, urlKey: id, status, spentMonthlyCents, title: null, companyId: "company", role: "engineer" }) as unknown as Agent;
const agents = [agent("idle", "Reviewer", "idle", 2500), agent("busy", "Builder", "idle", 10000), agent("stuck", "Planner", "error", 0)];
const projects = [{ id: "project-1", name: "Apollo", urlKey: "apollo", color: null, icon: null, archivedAt: null }] as unknown as Project[];
const issues = [
  { id: "issue-1", projectId: "project-1", status: "in_progress", updatedAt: "2026-12-01T10:00:00Z", assigneeAgentId: "busy" },
  { id: "issue-2", projectId: "project-1", status: "done", updatedAt: "2026-12-01T09:00:00Z", assigneeAgentId: "idle" },
] as unknown as Issue[];
const liveRun = { id: "run-1", agentId: "busy", agentName: "Builder", issueId: "issue-1", status: "running", startedAt: "2026-12-01T10:00:00Z", createdAt: "2026-12-01T10:00:00Z" };

let root: Root, container: HTMLDivElement;
const viewButton = (label: string) => [...container.querySelectorAll<HTMLButtonElement>(".agent-floor-views button")].find((button) => button.textContent === label)!;
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const render = (liveRuns: unknown[] = [liveRun]) => act(async () => root.render(
  <QueryClientProvider client={queryClient}>
    <AgentFloor agents={agents} liveRuns={liveRuns as never} issueTitles={new Map([["issue-1", "Ship the release"]])} companyId="company" projects={projects} issues={issues} />
  </QueryClientProvider>,
));
/** The orbit is loaded when it is first shown, then drawn frame by frame: the first load takes a moment. */
const settle = (ready: () => boolean) => vi.waitFor(async () => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(ready()).toBe(true);
}, { timeout: 15_000, interval: 20 });

beforeEach(() => {
  Object.assign(gl, { available: true, frames: 0, pods: 0, cores: 0, avatars: 0, lines: 0 });
  window.localStorage.clear();
  // The scene has a size, so its frames are drawn.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(480);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("AgentFloor, orbit view", () => {
  it("shows the floor first, with a switch that tells which view is on", async () => {
    await render();
    expect(container.querySelectorAll(".agent-floor-pad")).toHaveLength(3);
    expect(container.querySelector(".agent-floor-orbit")).toBeNull();
    expect(viewButton("Floor").getAttribute("aria-pressed")).toBe("true");
    expect(viewButton("Orbit").getAttribute("aria-pressed")).toBe("false");
  });

  it("switches to the orbit, keeps the choice, and gives every agent and project the control the floor gives it", async () => {
    await render();
    const floor = {
      pads: [...container.querySelectorAll(".agent-floor-pad")].map((pad) => [pad.tagName, pad.getAttribute("href"), pad.getAttribute("aria-label")]),
      towers: [...container.querySelectorAll(".agent-floor-tower")].map((tower) => [tower.getAttribute("href"), tower.getAttribute("aria-label")]),
    };
    await act(async () => viewButton("Orbit").click());
    await settle(() => container.querySelector<HTMLElement>(".agent-floor-orbit-overlay")?.dataset.ready === "true");

    expect(window.localStorage.getItem("paperclip.agentFloorView")).toBe("orbit");
    expect(viewButton("Orbit").getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".agent-floor-pad")).toBeNull();
    const pods = [...container.querySelectorAll<HTMLElement>(".agent-floor-orbit-pod")];
    expect(pods.map((pod) => [pod.tagName, pod.getAttribute("href"), pod.getAttribute("aria-label")])).toEqual(floor.pads);
    expect(floor.pads[0]).toEqual(["BUTTON", null, "Builder: running, working on Ship the release, project Apollo, $100.00 spent this month. Show the live transcript"]);
    expect([...container.querySelectorAll(".agent-floor-orbit-core")].map((core) => [core.getAttribute("href"), core.getAttribute("aria-label")])).toEqual(floor.towers);
    // The running agent is on its project's orbit; the others are in their cells.
    expect(pods.map((pod) => pod.dataset.place)).toEqual(["orbit", "home", "home"]);
    expect(container.querySelector(".agent-floor-chip")?.textContent).toBe("Apollo50%");
    expect([...container.querySelectorAll(".agent-floor-label")].map((label) => label.textContent)).toEqual(["Builder"]);

    // What was drawn: a pod and a character per agent, the project, its ring and the running agent's trail and line.
    expect(gl.frames).toBeGreaterThan(0);
    expect([gl.pods, gl.avatars, gl.cores]).toEqual([3, 3, 1]);
    expect(gl.lines).toBe(6);
    // Every control was placed over what it stands for, with a size.
    for (const slot of container.querySelectorAll<HTMLElement>(".agent-floor-orbit-slot")) {
      expect(slot.style.transform).toMatch(/^translate3d\(-?[\d.]+px, -?[\d.]+px, 0\)$/);
      expect(Number.parseFloat(slot.style.width)).toBeGreaterThan(8);
    }

    // The legend explains the orbit, and the floor comes back with its own.
    expect(container.textContent).toContain("In flight: running, around its project");
    await act(async () => viewButton("Floor").click());
    expect(window.localStorage.getItem("paperclip.agentFloorView")).toBe("floor");
    expect(container.querySelectorAll(".agent-floor-pad")).toHaveLength(3);
    expect(container.textContent).toContain("Towers: projects in progress");
  });

  it("opens with the orbit for a person who chose it, and a running agent opens its live transcript", async () => {
    window.localStorage.setItem("paperclip.agentFloorView", "orbit");
    await render();
    await settle(() => container.querySelectorAll(".agent-floor-orbit-pod").length === 3);
    await act(async () => container.querySelector<HTMLButtonElement>("button.agent-floor-orbit-pod")!.click());
    expect(document.querySelector('[data-testid="run-card"]')?.textContent).toBe("run-1");
  });

  it("lets a running agent whose task has no project on the scene hover over its own cell", async () => {
    window.localStorage.setItem("paperclip.agentFloorView", "orbit");
    await render([{ ...liveRun, issueId: "issue-elsewhere" }]);
    await settle(() => container.querySelectorAll(".agent-floor-orbit-pod").length === 3);
    expect(container.querySelector<HTMLElement>(".agent-floor-orbit-pod")!.dataset.place).toBe("hover");
  });

  it("keeps the floor in a browser that cannot draw the orbit, and says so on the switch", async () => {
    gl.available = false;
    window.localStorage.setItem("paperclip.agentFloorView", "orbit");
    await render();
    await settle(() => container.querySelectorAll(".agent-floor-pad").length === 3);
    expect(container.querySelector(".agent-floor-orbit")).toBeNull();
    expect(viewButton("Orbit").disabled).toBe(true);
    expect(viewButton("Orbit").title).toContain("WebGL 2");
    expect(viewButton("Floor").getAttribute("aria-pressed")).toBe("true");
  });
});
