// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildBlockerMap, type BlockedTask } from "../lib/unblock-cascade";
import { useUnblockCascade, type UnblockCascade } from "../hooks/useUnblockCascade";
import UnblockCascadeMap from "./UnblockCascadeMap";
import { describeBlockedWork, UnblockCascadeDisclosure, UnblockCascadePanel } from "./UnblockCascadePanel";

const list = vi.hoisted(() => vi.fn());
vi.mock("@/api/issues", () => ({ issuesApi: { list } }));
vi.mock("@/lib/router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => <a href={to} {...props}>{children}</a>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Blocker = NonNullable<BlockedTask["blockedBy"]>[number];
const ref = (id: string, status = "blocked") =>
  ({ id, identifier: id.toUpperCase(), title: `Task ${id}`, status, priority: "medium", assigneeAgentId: null, assigneeUserId: null }) as Blocker;
const blocked = (id: string, blockedBy: Blocker[] = [], extra: Partial<BlockedTask> = {}) =>
  ({ id, identifier: id.toUpperCase(), title: `Task ${id}`, status: "blocked", assigneeAgentId: `agent-${id}`, blockedBy, ...extra }) as BlockedTask;
const needsYou = { state: "needs_attention", terminalBlockerIssueId: null, terminalBlocker: null } as unknown as BlockedTask["blockerAttention"];

/** `gate` needs a person and holds a and b; `work` is in progress and holds d. */
const tasks = [blocked("gate", [], { blockerAttention: needsYou }), blocked("a", [ref("gate")]), blocked("b", [ref("a")]), blocked("d", [ref("work", "in_progress")])];
const cascadeOf = (map: UnblockCascade["map"], freed: [string, number][] = []): UnblockCascade =>
  ({ map, freed: new Map(freed), wakingAgents: new Map(), isLoading: false, isError: false });

let root: Root, container: HTMLDivElement, client: QueryClient;
const render = (node: ReactNode) => act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
/** Lets the map's chunk and the pending reads settle. */
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const node = (id: string) => container.querySelector<HTMLAnchorElement>(`a[href="/issues/${id.toUpperCase()}"].unblock-map-node`);

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  list.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("UnblockCascadeMap", () => {
  it("draws every task as a link, marks the decision that frees the most and says what waits where", async () => {
    await render(<UnblockCascadeMap map={buildBlockerMap(tasks)} />);
    expect(container.querySelectorAll("a.unblock-map-node")).toHaveLength(5);
    expect(container.querySelectorAll(".unblock-map-edges path")).toHaveLength(3);
    expect(node("gate")?.dataset.top).toBe("true");
    expect(node("gate")?.textContent).toContain("Frees the most");
    expect(node("gate")?.textContent).toContain("+2");
    expect(node("gate")?.getAttribute("aria-label")).toBe("GATE Task gate: needs you; 2 blocked tasks wait behind it, the most a decision of yours frees");
    expect(node("b")?.getAttribute("aria-label")).toBe("B Task b: blocked; waits on A");
    expect(node("work")?.dataset.needsYou).toBeUndefined();
  });

  it("follows the chain of the task the pointer or the keyboard is on", async () => {
    await render(<UnblockCascadeMap map={buildBlockerMap(tasks)} />);
    await act(async () => node("a")!.focus());
    expect(node("a")?.dataset.focus).toBe("on");
    expect(node("b")?.dataset.focus).toBe("on");
    expect(node("gate")?.dataset.focus).toBe("off");
    expect(node("d")?.dataset.focus).toBe("off");
    await act(async () => node("a")!.blur());
    expect(node("gate")?.dataset.focus).toBeUndefined();
  });

  it("lights the freed tasks one after the other", async () => {
    await render(<UnblockCascadeMap map={buildBlockerMap(tasks)} freed={new Map([["gate", 0], ["a", 1]])} />);
    expect(node("gate")?.dataset.freed).toBe("true");
    expect(node("gate")?.dataset.top).toBeUndefined();
    expect(node("gate")?.style.getPropertyValue("--unblock-delay")).toBe("0ms");
    expect(node("a")?.style.getPropertyValue("--unblock-delay")).toBe("140ms");
    expect(node("a")?.getAttribute("aria-label")).toContain("freed");
    expect(node("b")?.dataset.freed).toBeUndefined();
    expect(container.querySelectorAll(".unblock-map-edge-freed")).toHaveLength(1);
  });

  it("shows one blocker and what waits behind it when asked", async () => {
    await render(<UnblockCascadeMap map={buildBlockerMap(tasks)} focusId="a" />);
    expect([...container.querySelectorAll("a.unblock-map-node")].map((link) => link.getAttribute("href"))).toEqual(["/issues/A", "/issues/B"]);
  });
});

describe("UnblockCascadePanel", () => {
  it("says which decision frees the most, or that none is the person's", () => {
    expect(describeBlockedWork(buildBlockerMap(tasks))).toBe("2 blocked tasks wait behind GATE, which needs you: no decision of yours frees more.");
    expect(describeBlockedWork(buildBlockerMap([tasks[3]!]))).toBe("No blocked task waits on you: they wait on work in progress.");
    expect(describeBlockedWork(buildBlockerMap([tasks[0]!]))).toBe("1 blocked task needs you. No other task waits behind it.");
    expect(describeBlockedWork(buildBlockerMap(tasks), 2)).toBe("2 tasks are free to continue.");
  });

  it("renders nothing without blocked work and the map with it", async () => {
    await render(<UnblockCascadePanel cascade={cascadeOf(buildBlockerMap([]))} blockedCount={0} />);
    expect(container.textContent).toBe("");
    await render(<UnblockCascadePanel cascade={cascadeOf(null)} blockedCount={3} />);
    expect(container.textContent).toContain("3 blocked tasks");
    expect(container.querySelector("[role=status]")?.textContent).toBe("Loading the blocked tasks…");
    await render(<UnblockCascadePanel cascade={cascadeOf(buildBlockerMap(tasks))} blockedCount={4} />);
    await settle();
    expect(container.textContent).toContain("4 blocked tasks");
    expect(container.querySelector('a[href="/issues/GATE"]:not(.unblock-map-node)')?.textContent).toBe("Open GATE");
    expect(container.querySelectorAll("a.unblock-map-node")).toHaveLength(5);
  });
});

describe("UnblockCascadeDisclosure", () => {
  it("reads nothing until it is opened, then shows what waits behind the blocker", async () => {
    list.mockResolvedValue(tasks);
    await render(<UnblockCascadeDisclosure companyId="company" blockerId="gate" />);
    expect(list).not.toHaveBeenCalled();
    await act(async () => container.querySelector("button")!.click());
    await settle();
    await settle();
    expect(list).toHaveBeenCalledWith("company", { status: "blocked", includeBlockedBy: true });
    expect([...container.querySelectorAll("a.unblock-map-node")].map((link) => link.getAttribute("href"))).toEqual(["/issues/GATE", "/issues/A", "/issues/B"]);
    expect(container.querySelector("button")?.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("useUnblockCascade", () => {
  function Probe({ companyId, onRead }: { companyId: string; onRead: (cascade: UnblockCascade) => void }) {
    onRead(useUnblockCascade(companyId));
    return null;
  }

  it("plays a release between two reads and not on the first", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let latest!: UnblockCascade;
    list.mockResolvedValueOnce(tasks);
    await render(<Probe companyId="company" onRead={(cascade) => { latest = cascade; }} />);
    await settle();
    expect(latest.map?.nodes.size).toBe(5);
    expect(latest.freed.size).toBe(0);

    // The person answered `gate`: a is free, b now waits on a task that works.
    list.mockResolvedValueOnce([blocked("b", [ref("a", "todo")]), tasks[3]!]);
    await act(async () => { await client.invalidateQueries({ queryKey: ["issues", "company"] }); });
    await settle();
    expect([...latest.freed]).toEqual([["gate", 0], ["a", 1]]);
    expect([...latest.wakingAgents]).toEqual([["agent-gate", 0], ["agent-a", 1]]);
    // The freed tasks stay on the map while the release plays.
    expect(latest.map?.nodes.get("gate")?.waiting).toBe(true);

    await act(async () => { vi.advanceTimersByTime(6_000); });
    expect(latest.freed.size).toBe(0);
    expect(latest.map?.nodes.has("gate")).toBe(false);
  });
});
