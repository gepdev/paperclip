// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent, Issue, Project } from "@paperclipai/shared";
import { AgentFloor } from "./AgentFloor";

vi.mock("./ActiveAgentsPanel", () => ({
  AgentRunCard: ({ run, showTranscript }: { run: { id: string }; showTranscript?: boolean }) => <div data-testid="run-card">{run.id}:{String(showTranscript)}</div>,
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
  ({ id, name, urlKey: id, status, spentMonthlyCents, title: null, companyId: "company" }) as unknown as Agent;

let root: Root, container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("AgentFloor", () => {
  it("renders nothing until there is an agent to place", async () => {
    await act(async () => root.render(<AgentFloor agents={undefined} liveRuns={undefined} issueTitles={new Map()} />));
    expect(container.textContent).toBe("");
    await act(async () => root.render(<AgentFloor agents={[agent("gone", "Gone", "terminated", 5)]} liveRuns={[]} issueTitles={new Map()} />));
    expect(container.textContent).toBe("");
  });

  it("gives every agent a pad that links to it and says its state, task and spend", async () => {
    await act(async () => root.render(
      <AgentFloor
        agents={[agent("idle", "Reviewer", "idle", 2500), agent("busy", "Builder", "idle", 10000), agent("stuck", "Planner", "error", 0)]}
        liveRuns={[{ agentId: "busy", issueId: "issue-1" }]}
        issueTitles={new Map([["issue-1", "Ship the release"]])}
      />,
    ));
    const pads = [...container.querySelectorAll<HTMLAnchorElement>("a.agent-floor-pad")];
    expect(pads.map((pad) => [pad.getAttribute("href"), pad.dataset.state, pad.getAttribute("aria-label")])).toEqual([
      ["/agents/busy", "running", "Builder: running, working on Ship the release, $100.00 spent this month"],
      ["/agents/stuck", "error", "Planner: error, $0.00 spent this month"],
      ["/agents/idle", "idle", "Reviewer: idle, $25.00 spent this month"],
    ]);
    // Height follows spend on a square-root scale: 4px floor, 44px for the largest spender.
    expect(pads.map((pad) => pad.style.getPropertyValue("--pad-rise"))).toEqual(["44px", "4px", "24px"]);
    expect(pads[0]!.style.getPropertyValue("--pad-color")).toBe("var(--status-agent-running)");
    expect(container.textContent).toContain("1 running · 1 error · 1 idle");
    expect(container.querySelector('a[href="/dashboard/live"]')?.textContent).toBe("All runs");
  });

  it("names only the running agents over the scene and loads every character eagerly", async () => {
    await act(async () => root.render(
      <AgentFloor
        agents={[agent("a", "Builder", "running", 1), agent("b", "Reviewer", "idle", 1)]}
        liveRuns={[]}
        issueTitles={new Map()}
      />,
    ));
    expect([...container.querySelectorAll(".agent-floor-label")].map((label) => label.textContent)).toEqual(["Builder"]);
    const images = [...container.querySelectorAll("img")];
    expect(images).toHaveLength(2);
    expect(images.every((image) => image.getAttribute("loading") === "eager")).toBe(true);
    expect(images[0]!.getAttribute("src")).toContain("working");
  });

  it("gives every agent its own icon as a badge and tells the roles apart in the legend", async () => {
    const withRole = (id: string, name: string, role: string, icon: string | null) => ({ ...agent(id, name, "idle", 1), role, icon }) as unknown as Agent;
    await act(async () => root.render(
      <AgentFloor
        agents={[withRole("q", "Tester", "qa", "bug"), withRole("e1", "Builder", "engineer", "code"), withRole("e2", "Fixer", "engineer", null)]}
        liveRuns={[]}
        issueTitles={new Map()}
      />,
    ));
    const pads = [...container.querySelectorAll<HTMLElement>("a.agent-floor-pad")];
    // Engineers stand together, before QA.
    expect(pads.map((pad) => pad.getAttribute("href"))).toEqual(["/agents/e1", "/agents/e2", "/agents/q"]);
    // One badge per pad, in the pads' order: the agent's icon, or the default robot. Nothing reads it out.
    const badges = [...container.querySelectorAll<HTMLElement>(".agent-floor-badge")];
    expect(badges.map((badge) => [badge.getAttribute("aria-hidden"), badge.querySelector("svg")?.getAttribute("class")?.match(/lucide-[\w-]+/)?.[0]]))
      .toEqual([["true", "lucide-code"], ["true", "lucide-bot"], ["true", "lucide-bug"]]);
    const legend = container.querySelector<HTMLElement>('[role="group"][aria-label="Roles on the floor"]')!;
    const entries = [...legend.querySelectorAll("button")];
    expect(entries.map((entry) => [entry.textContent, entry.getAttribute("aria-label")])).toEqual([
      ["Engineer2", "Engineer: 2 agents. Shows them on the floor"],
      ["QA1", "QA: 1 agent. Shows them on the floor"],
    ]);
    const dim = () => [pads.map((pad) => pad.dataset.dim), badges.map((badge) => badge.dataset.dim)];
    expect(dim()).toEqual([[undefined, undefined, undefined], [undefined, undefined, undefined]]);
    // The keyboard on a role: the agents of the other roles step back, their badges with them.
    await act(async () => entries[1]!.focus());
    expect(dim()).toEqual([["true", "true", undefined], ["true", "true", undefined]]);
    await act(async () => entries[1]!.blur());
    expect(dim()).toEqual([[undefined, undefined, undefined], [undefined, undefined, undefined]]);
  });

  it("says an agent's role and model in its tooltip and shows no role legend for a single role", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const builder = { ...agent("e1", "Builder", "idle", 1), role: "engineer", title: "Backend", adapterConfig: { model: "claude-sonnet-5-5" } } as unknown as Agent;
    await act(async () => root.render(<AgentFloor agents={[builder]} liveRuns={[]} issueTitles={new Map()} />));
    expect(container.querySelector('[aria-label="Roles on the floor"]')).toBeNull();
    expect(container.querySelectorAll(".agent-floor-badge")).toHaveLength(1);
    await act(async () => container.querySelector<HTMLElement>("a.agent-floor-pad")!.focus());
    const tooltip = document.querySelector('[data-slot="tooltip-content"]');
    expect(tooltip?.textContent).toContain("Builder");
    expect(tooltip?.textContent).toContain("Backend");
    expect(tooltip?.textContent).toContain("Engineer · claude-sonnet-5-5");
  });

  it("hovers over a grid that continues the floor's cells and is not read out", async () => {
    await act(async () => root.render(
      <AgentFloor agents={[agent("a", "Builder", "idle", 1), agent("b", "Reviewer", "idle", 1)]} liveRuns={[]} issueTitles={new Map()} />,
    ));
    const backdrop = container.querySelector<HTMLElement>(".agent-floor-backdrop")!;
    expect(backdrop.getAttribute("aria-hidden")).toBe("true");
    expect(backdrop.querySelector("a, button")).toBeNull();
    const box = (element: HTMLElement) => [element.style.left, element.style.top, element.style.width, element.style.height].map(parseFloat);
    const [left, top, width, height] = box(container.querySelector<HTMLElement>(".agent-floor-stage")!);
    // Six cells of 88px past every edge of the floor, so the two share their centre and their lines.
    expect(box(backdrop.querySelector<HTMLElement>(".agent-floor-grid")!)).toEqual([left! - 528, top! - 528, width! + 1056, height! + 1056]);
    // The floor's glow lies right under it, and a light runs beside each of its four edges.
    expect(box(backdrop.querySelector<HTMLElement>(".agent-floor-underglow")!)).toEqual([528, 528, width, height]);
    const traces = [...backdrop.querySelectorAll<HTMLElement>(".agent-floor-trace")];
    expect(traces.map((trace) => [trace.dataset.axis, trace.style.getPropertyValue("--trace-from"), trace.style.getPropertyValue("--trace-to")])).toEqual([
      ["y", "440px 264px", `440px ${528 + height! + 264 - 176}px`],
      ["x", `${528 + width! + 264 - 176}px ${528 + height! + 88}px`, `264px ${528 + height! + 88}px`],
      ["x", "264px 264px", `${528 + width! + 264 - 176}px 264px`],
      ["y", `${528 + Math.ceil(width! / 88) * 88 + 176}px ${528 + height! + 264 - 176}px`, `${528 + Math.ceil(width! / 88) * 88 + 176}px 264px`],
    ]);
  });

  it("shows a finished run on the character and sends a task from one pad to the next", async () => {
    const agents = [agent("a", "Builder", "idle", 1), agent("b", "Reviewer", "idle", 1)];
    const render = (liveRuns: { agentId: string; issueId: string }[]) => act(async () => root.render(
      <AgentFloor agents={agents} liveRuns={liveRuns} issueTitles={new Map()} />,
    ));
    const pose = (id: string) => container.querySelector<HTMLElement>(`a.agent-floor-pad[href="/agents/${id}"]`)!.dataset.pose;
    await render([{ agentId: "a", issueId: "issue-1" }]);
    expect([pose("a"), pose("b")]).toEqual(["working", "rest"]);
    expect(container.querySelector(".agent-floor-handoff")).toBeNull();
    // The task passes to the reviewer: the builder's run ended, the token travels.
    await render([{ agentId: "b", issueId: "issue-1" }]);
    expect([pose("a"), pose("b")]).toEqual(["success", "working"]);
    expect(container.querySelectorAll(".agent-floor-handoff")).toHaveLength(1);
  });

  it("wakes the agents whose blocked task was just freed, in the order of the release", async () => {
    const agents = [agent("a", "Ada", "idle", 10), agent("b", "Bo", "idle", 5), agent("c", "Cy", "idle", 1)];
    await act(async () => root.render(<AgentFloor agents={agents} liveRuns={[]} issueTitles={new Map()} wakingAgents={new Map([["a", 0], ["b", 3]])} />));
    const pad = (name: string) => container.querySelector<HTMLElement>(`.agent-floor-pad[aria-label^="${name}:"]`)!;
    expect(pad("Ada").dataset.waking).toBe("true");
    expect(pad("Ada").dataset.pose).toBe("listening");
    expect(pad("Ada").style.getPropertyValue("--wake-delay")).toBe("0ms");
    expect(pad("Bo").style.getPropertyValue("--wake-delay")).toBe("420ms");
    expect(pad("Bo").getAttribute("aria-label")).toContain("a blocked task of it was just freed");
    expect(pad("Cy").dataset.waking).toBeUndefined();
    expect(pad("Cy").dataset.pose).toBe("rest");
  });

  it("opens the live transcript of a running agent when the floor knows the company", async () => {
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const run = { id: "run-1", agentId: "a", agentName: "Builder", issueId: "issue-1", status: "running" };
    await act(async () => root.render(
      <QueryClientProvider client={new QueryClient()}>
        <AgentFloor agents={[agent("a", "Builder", "running", 1), agent("b", "Reviewer", "idle", 1)]} liveRuns={[run]} issueTitles={new Map()} companyId="company" />
      </QueryClientProvider>,
    ));
    // An agent with nothing running still links to its page.
    expect(container.querySelector('a.agent-floor-pad')?.getAttribute("href")).toBe("/agents/b");
    const button = container.querySelector<HTMLButtonElement>("button.agent-floor-pad")!;
    expect(button.getAttribute("aria-label")).toContain("Show the live transcript");
    await act(async () => button.click());
    expect(document.body.querySelector('[data-testid="run-card"]')?.textContent).toBe("run-1:true");
  });

  describe("with the projects and the tasks", () => {
    const project = (id: string, name: string, color: string | null) => ({ id, name, urlKey: id, color, icon: null, archivedAt: null }) as unknown as Project;
    const task = (id: string, projectId: string, status: string, assigneeAgentId: string | null = null) =>
      ({ id, projectId, status, assigneeAgentId, updatedAt: new Date("2026-11-30T00:00:00Z") }) as unknown as Issue;
    const agents = [agent("busy", "Builder", "idle", 1), agent("next", "Reviewer", "idle", 1), agent("other", "Planner", "idle", 1)];
    const projects = [project("p1", "Checkout", "teal"), project("p2", "Docs", null), project("p3", "Finished", null)];
    const issues = [
      task("t1", "p1", "in_progress", "busy"), task("t2", "p1", "done"), task("t3", "p1", "done"), task("t4", "p1", "todo", "next"),
      task("t5", "p2", "todo"), task("t6", "p3", "done"),
    ];
    const render = (liveRuns: { agentId: string; issueId: string }[]) => act(async () => root.render(
      <AgentFloor agents={agents} liveRuns={liveRuns} issueTitles={new Map()} projects={projects} issues={issues} />,
    ));
    const pad = (id: string) => container.querySelector<HTMLElement>(`a.agent-floor-pad[href="/agents/${id}"]`)!;
    const towers = () => [...container.querySelectorAll<HTMLAnchorElement>("a.agent-floor-tower")];

    it("stands the projects in progress behind the agents, as tall as they are large and solid as far as they are done", async () => {
      await render([{ agentId: "busy", issueId: "t1" }]);
      // The finished project has no tower.
      expect(towers().map((tower) => [tower.getAttribute("href"), tower.getAttribute("aria-label"), tower.dataset.live])).toEqual([
        ["/projects/p1", "Checkout: 1 in progress · 1 to do · 2 of 4 done, 1 agent working on it now", "true"],
        ["/projects/p2", "Docs: 1 to do · 0 of 1 done", undefined],
      ]);
      const size = (tower: HTMLElement) => ["--tower-full", "--tower-done", "--tower-color"].map((name) => tower.style.getPropertyValue(name));
      expect(towers().map(size)).toEqual([["120px", "60px", "teal"], ["82px", "3px", "var(--muted-foreground)"]]);
      expect([...container.querySelectorAll(".agent-floor-chip")].map((chip) => chip.textContent)).toEqual(["Checkout50%", "Docs0%"]);
      expect(container.textContent).toContain("Towers: projects in progress");
    });

    it("draws a line from a running agent to its project and puts the project's tile on its name", async () => {
      await render([{ agentId: "busy", issueId: "t1" }]);
      const lines = [...container.querySelectorAll<SVGGElement>(".agent-floor-conduits g")];
      expect(lines).toHaveLength(1);
      expect(lines[0]!.style.getPropertyValue("--conduit-color")).toBe("teal");
      expect(lines[0]!.querySelector(".agent-floor-conduit-flow")?.getAttribute("d")).toMatch(/^M\d/);
      const label = container.querySelector(".agent-floor-label")!;
      expect(label.textContent).toBe("Builder");
      expect(label.querySelector("svg")).not.toBeNull();
      expect(pad("busy").getAttribute("aria-label")).toBe("Builder: running, project Checkout, $0.01 spent this month");
      // Nobody runs: no line, and the floor keeps its towers.
      await render([]);
      expect(container.querySelector(".agent-floor-conduits")).toBeNull();
      expect(towers()).toHaveLength(2);
    });

    it("shows a project's team while its tower has the keyboard or the pointer", async () => {
      // Focus opens the tooltip, which measures itself.
      vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
      await render([{ agentId: "busy", issueId: "t1" }]);
      const dimmed = () => ["busy", "next", "other"].filter((id) => pad(id).dataset.dim === "true");
      expect(dimmed()).toEqual([]);
      // The agent running a task of the project and the one holding an open task of it stay lit.
      await act(async () => towers()[0]!.focus());
      expect(dimmed()).toEqual(["other"]);
      expect(towers().map((tower) => tower.dataset.focus)).toEqual(["on", "off"]);
      expect(container.querySelector<SVGGElement>(".agent-floor-conduits g")!.dataset.focus).toBe("on");
      await act(async () => towers()[0]!.blur());
      expect(dimmed()).toEqual([]);
      // A running agent points at its project without dimming anyone.
      await act(async () => pad("busy").focus());
      expect(towers().map((tower) => tower.dataset.focus)).toEqual(["on", "off"]);
      expect(dimmed()).toEqual([]);
    });

    it("sends the task of a finished run to its project, unless another agent took it over", async () => {
      await render([{ agentId: "busy", issueId: "t1" }]);
      await render([]);
      const sent = [...container.querySelectorAll<HTMLElement>(".agent-floor-handoff")];
      expect(sent.map((token) => token.style.getPropertyValue("--handoff-color"))).toEqual(["teal"]);
      // Handed to the reviewer: one token, to the reviewer.
      await render([{ agentId: "busy", issueId: "t4" }]);
      await render([{ agentId: "next", issueId: "t4" }]);
      const tokens = [...container.querySelectorAll<HTMLElement>(".agent-floor-handoff")];
      expect(tokens.map((token) => token.style.getPropertyValue("--handoff-color"))).toEqual(["teal", ""]);
    });
  });
});
