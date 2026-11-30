// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent } from "@paperclipai/shared";
import { AgentFloor } from "./AgentFloor";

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
});
