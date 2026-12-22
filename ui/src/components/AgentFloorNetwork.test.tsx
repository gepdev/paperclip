// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent, Project } from "@paperclipai/shared";
import { AgentFloor } from "./AgentFloor";
import AgentFloorNetwork from "./AgentFloorNetwork";

const mocks = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn(), wakeup: vi.fn(), clearError: vi.fn(), pushToast: vi.fn(), draw: true }));
vi.mock("../lib/agent-floor-network-gl", async (original) => ({
  ...(await original<object>()),
  createNetworkRenderer: () => (mocks.draw ? { chip: "test", float: true, setFixed: () => {}, render: () => {}, dispose: () => {} } : null),
}));
vi.mock("../api/issues", () => ({ issuesApi: { list: mocks.list } }));
vi.mock("../api/agents", () => ({ agentsApi: { wakeup: mocks.wakeup, clearError: mocks.clearError } }));
vi.mock("../hooks/useUpdateIssueMutation", () => ({ useUpdateIssueMutation: () => ({ mutateAsync: mocks.update }) }));
vi.mock("../context/ToastContext", () => ({ useToastActions: () => ({ pushToast: mocks.pushToast }) }));
vi.mock("@/lib/router", () => ({ Link: ({ to, children, ref, disableIssueQuicklook: _, ...props }: { to: string; children: ReactNode; disableIssueQuicklook?: boolean; ref?: React.Ref<HTMLAnchorElement> }) => <a ref={ref} href={to} {...props}>{children}</a> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const agent = (id: string, status = "idle", extra: object = {}) => ({ id, name: id, urlKey: id.toLowerCase(), role: "engineer", status, updatedAt: ago(3), ...extra }) as unknown as Agent;
const issue = (id: string, status: string, extra: object = {}) => ({ id, identifier: id.toUpperCase(), title: `Task ${id}`, status, projectId: "p", assigneeAgentId: "Ada", assigneeUserId: null, updatedAt: ago(1), ...extra });
const root1 = issue("root", "todo");
const waiting = issue("wait", "blocked", { blockedTransitionAt: ago(8), blockedBy: [root1] });
const projects = [{ id: "p", name: "Checkout", urlKey: "checkout", color: null, archivedAt: null }] as unknown as Project[];

let root: Root, container: HTMLDivElement, client: QueryClient;
const unavailable = vi.fn(), peek = vi.fn();
const render = async (props: object = {}) => {
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <AgentFloorNetwork companyId="c" agents={[agent("Ada"), agent("Basho")]} issues={[root1, waiting] as never} projects={projects} liveRuns={[]} peekOf={() => peek} onUnavailable={unavailable} {...props} />
    </QueryClientProvider>,
  ));
  await act(async () => { await vi.advanceTimersByTimeAsync(20); });
};
const button = (words: string) => [...container.querySelectorAll<HTMLElement>("button, a")].find((element) => element.textContent?.includes(words))!;
const click = (words: string) => act(async () => { button(words).click(); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.draw = true;
  mocks.list.mockResolvedValue([waiting]);
  mocks.update.mockResolvedValue({});
  mocks.wakeup.mockResolvedValue({ id: "run" });
  mocks.clearError.mockResolvedValue({});
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("AgentFloorNetwork", () => {
  it("says in the lists what waits, for whom, and who runs", async () => {
    await render({ liveRuns: [{ id: "r", agentId: "Basho", issueId: "other", startedAt: ago(1), createdAt: ago(1) }] });
    expect(container.textContent).toContain("1 thing stands still, 1 task waits");
    expect(container.textContent).toContain("ROOT Task root");
    expect(container.textContent).toContain("nobody on it");
    expect(container.textContent).toContain("0 of 2 · 1 blocked");
    expect(container.querySelector(".agent-floor-network-counts")!.textContent).toBe("1running1idle0paused0error");
  });

  it("tells the board only after the time to take it back has passed", async () => {
    await render();
    await click("Take me to it");
    expect(container.querySelector('[role="dialog"]')!.textContent).toContain("Ada, Engineer, is free and owns it.");
    await click("Someone else");
    await click("Put Basho on it");
    expect(container.textContent).toContain("Basho takes it.");
    expect(mocks.update).not.toHaveBeenCalled();
    await pass(5_100);
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith({ id: "root", data: { assigneeAgentId: "Basho", assigneeUserId: null } });
    expect(mocks.wakeup).not.toHaveBeenCalled();
    expect(button("Undo")).toBeUndefined();
  });

  it("sends nothing after Undo", async () => {
    await render();
    await click("Take me to it");
    await click("Put Ada on it");
    await click("Undo");
    await pass(10_000);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.wakeup).not.toHaveBeenCalled();
    expect(button("Put Ada on it")).toBeDefined();
  });

  it("sends at once when the viewer goes on or leaves the page, and only once", async () => {
    await render();
    await click("Take me to it");
    await click("Put Ada on it");
    // The second half of a double click is no "Finish".
    await click("Finish");
    expect(mocks.wakeup).not.toHaveBeenCalled();
    await pass(700);
    await click("Finish");
    await pass(10_000);
    expect(mocks.wakeup).toHaveBeenCalledTimes(1);
    expect(mocks.wakeup.mock.calls[0]![1]).toMatchObject({ source: "assignment", payload: { issueId: "root" } });
    expect(container.textContent).toContain("You dealt with 1.");
  });

  it("takes an action back on Escape, then closes the walk", async () => {
    await render();
    await click("Take me to it");
    await click("Put Ada on it");
    const escape = () => act(async () => { container.querySelector(".agent-floor-network-card")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await escape();
    expect(button("Put Ada on it")).toBeDefined();
    await escape();
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    await pass(10_000);
    expect(mocks.wakeup).not.toHaveBeenCalled();
  });

  it("leaves a task alone that has moved on before the action was sent", async () => {
    await render();
    await click("Take me to it");
    await click("Someone else");
    await click("Put Basho on it");
    await render({ issues: [{ ...root1, status: "in_progress" }, waiting] });
    await pass(5_100);
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "ROOT has moved on by itself" }));
  });

  it("puts the cause back when the board refuses", async () => {
    mocks.wakeup.mockResolvedValue({ status: "skipped", message: "Budget reached" });
    await render();
    await click("Take me to it");
    await click("Put Ada on it");
    expect(container.textContent).toContain("Nothing stands still.");
    await pass(5_100);
    expect(mocks.pushToast).toHaveBeenCalledWith(expect.objectContaining({ tone: "error" }));
    expect(container.textContent).toContain("1 thing stands still");
  });

  it("restarts an agent in error on the task it left", async () => {
    mocks.list.mockResolvedValue([]);
    await render({ agents: [agent("Ada", "error", { errorReason: "Lost connection" })], issues: [issue("left", "in_progress")] });
    await click("Take me to it");
    expect(container.textContent).toContain("Lost connection");
    await click("Restart Ada");
    await pass(5_100);
    expect(mocks.clearError).toHaveBeenCalledWith("Ada", "c");
    expect(mocks.wakeup.mock.calls[0]![1]).toMatchObject({ payload: { issueId: "left" } });
  });

  it("offers the task itself where a person has to decide", async () => {
    const review = issue("root", "in_review");
    mocks.list.mockResolvedValue([issue("wait", "blocked", { blockedTransitionAt: ago(8), blockedBy: [review] })]);
    await render({ issues: [review] });
    await click("Take me to it");
    expect(button("Open the task").getAttribute("href")).toBe("/issues/ROOT");
    expect(button("on it")?.textContent ?? "").not.toContain("Put ");
  });

  it("gives ways on from what is held", async () => {
    await render({ liveRuns: [{ id: "r", agentId: "Basho", issueId: "root", startedAt: ago(1), createdAt: ago(1) }] });
    await act(async () => { [...container.querySelectorAll<HTMLElement>(".agent-floor-network-row")].find((row) => row.textContent?.startsWith("Basho"))!.click(); });
    await click("Live transcript");
    expect(peek).toHaveBeenCalledTimes(1);
    expect(button("Open the agent").getAttribute("href")).toBe("/agents/basho");
  });

  it("reports a browser that cannot draw it", async () => {
    mocks.draw = false;
    await render();
    expect(unavailable).toHaveBeenCalled();
  });

  it("is a view of the floor where the floor knows the company's tasks, with its own key", async () => {
    window.localStorage.setItem("paperclip.agentFloorView", "network");
    const floor = (props: object) => act(async () => {
      root.render(<QueryClientProvider client={client}><AgentFloor agents={[agent("Ada")]} liveRuns={[]} issueTitles={new Map()} {...props} /></QueryClientProvider>);
      await vi.advanceTimersByTimeAsync(20);
    });
    const shown = () => container.querySelector("[data-floor-view]")!.getAttribute("data-floor-view");
    await floor({});
    expect(shown()).toBe("floor");
    expect(button("Network")).toBeUndefined();
    await floor({ companyId: "c", projects, issues: [root1] });
    expect(shown()).toBe("network");
    expect(button("Network").getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelectorAll(".agent-floor-pad")).toHaveLength(0);
    expect(container.textContent).toContain("Drag to turn");
    expect(container.textContent).not.toContain("Towers");
    await click("Floor");
    expect(shown()).toBe("floor");
    expect(window.localStorage.getItem("paperclip.agentFloorView")).toBe("floor");
    expect(container.querySelectorAll(".agent-floor-pad")).toHaveLength(1);
    await click("Network");
    expect(window.localStorage.getItem("paperclip.agentFloorView")).toBe("network");
    window.localStorage.clear();
  });

  it("keeps the floor in a browser that cannot draw the network, and for a view that is gone", async () => {
    const floor = () => act(async () => {
      root.render(<QueryClientProvider client={client}><AgentFloor companyId="c" projects={projects} issues={[root1] as never} agents={[agent("Ada")]} liveRuns={[]} issueTitles={new Map()} /></QueryClientProvider>);
      await vi.advanceTimersByTimeAsync(20);
    });
    window.localStorage.setItem("paperclip.agentFloorView", "orbit");
    await floor();
    expect(container.querySelectorAll(".agent-floor-pad")).toHaveLength(1);
    mocks.draw = false;
    await click("Network");
    await pass(20);
    expect(container.querySelectorAll(".agent-floor-pad")).toHaveLength(1);
    expect((button("Network") as HTMLButtonElement).disabled).toBe(true);
    window.localStorage.clear();
  });
});
