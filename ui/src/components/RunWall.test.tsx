// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveRunForIssue } from "../api/heartbeats";
import { queryKeys } from "../lib/queryKeys";
import { ENDED_TILE_HOLD_MS } from "../lib/run-wall";
import { RunWall } from "./RunWall";

const api = vi.hoisted(() => ({
  liveRuns: vi.fn(),
  cancel: vi.fn(),
  getRun: vi.fn(),
  getIssue: vi.fn(),
  retryTask: vi.fn(),
  retryFailedRun: vi.fn(),
  pushToast: vi.fn(),
}));
/** The runs some tile reads the transcript of right now. */
const reading = vi.hoisted(() => new Set<string>());
const page = vi.hoisted(() => ({ visible: true }));

vi.mock("../api/heartbeats", () => ({ heartbeatsApi: { liveRunsForCompany: api.liveRuns, cancel: api.cancel, get: api.getRun } }));
vi.mock("../api/issues", () => ({ issuesApi: { get: api.getIssue, retryTask: api.retryTask } }));
vi.mock("../api/agents", () => ({ agentsApi: { retryFailedRun: api.retryFailedRun } }));
vi.mock("../hooks/useSharedPolling", () => ({ useSharedPollingQuery: () => ({ enabled: true }), usePublishSharedQueryData: () => {} }));
vi.mock("../context/ToastContext", () => ({ useToastActions: () => ({ pushToast: api.pushToast }) }));
vi.mock("../lib/page-visibility", () => ({ usePageVisibility: () => ({ visible: page.visible, focused: page.visible }) }));
vi.mock("./transcript/useLiveRunTranscripts", async () => {
  const { useEffect } = await import("react");
  return {
    useLiveRunTranscripts: ({ runs, enabled }: { runs: Array<{ id: string }>; enabled: boolean }) => {
      const ids = enabled ? runs.map((run) => run.id).join(",") : "";
      useEffect(() => {
        if (!ids) return;
        for (const id of ids.split(",")) reading.add(id);
        return () => { for (const id of ids.split(",")) reading.delete(id); };
      }, [ids]);
      return { transcriptByRun: new Map(), hasOutputForRun: () => false };
    },
  };
});
vi.mock("./RunChatSurface", () => ({ RunChatSurface: () => <div data-testid="transcript" /> }));
vi.mock("@/components/AgentIdentity", () => ({ AgentIdentity: ({ agent }: { agent: { name: string } }) => <span>{agent.name}</span> }));
vi.mock("@/lib/router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => <a href={to} {...props}>{children}</a>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const run = (id: string, status: string, extra: Partial<LiveRunForIssue> = {}): LiveRunForIssue => ({
  id,
  status,
  invocationSource: "assignment",
  triggerDetail: null,
  startedAt: "2026-12-10T10:00:00.000Z",
  finishedAt: status === "running" || status === "queued" ? null : "2026-12-10T10:05:00.000Z",
  createdAt: `2026-12-10T10:00:0${id.length % 10}.000Z`,
  agentId: `agent-${id}`,
  agentName: `Agent ${id}`,
  adapterType: "claude_local",
  issueId: `issue-${id}`,
  ...extra,
});

/** Tiles and their observer callbacks: the test decides which tile is on screen. */
const observers = new Map<Element, (entries: Array<{ isIntersecting: boolean }>) => void>();
class TestIntersectionObserver {
  constructor(private callback: (entries: Array<{ isIntersecting: boolean }>) => void) {}
  observe(element: Element) { observers.set(element, this.callback); }
  disconnect() { for (const [element, callback] of observers) if (callback === this.callback) observers.delete(element); }
}

let root: Root, container: HTMLDivElement, queryClient: QueryClient;
const tile = (id: string) => container.querySelector<HTMLElement>(`[data-wall-run="${id}"]`);
const tiles = () => [...container.querySelectorAll<HTMLElement>("[data-wall-run]")].map((node) => node.dataset.wallRun);
const button = (scope: ParentNode | null, label: string) =>
  [...(scope?.querySelectorAll("button") ?? [])].find((candidate) => candidate.textContent?.trim() === label);
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const show = (id: string, onScreen: boolean) => act(async () => observers.get(tile(id)!)!([{ isIntersecting: onScreen }]));
async function renderWall(runs: LiveRunForIssue[]) {
  api.liveRuns.mockResolvedValue(runs);
  await act(async () => root.render(<QueryClientProvider client={queryClient}><RunWall companyId="company" /></QueryClientProvider>));
  await settle();
}
/** What a live event does: the list is read again. */
async function listBecomes(runs: LiveRunForIssue[]) {
  api.liveRuns.mockResolvedValue(runs);
  await act(async () => { await queryClient.invalidateQueries({ queryKey: queryKeys.liveRuns("company") }); });
  await settle();
}

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  api.getIssue.mockImplementation(async (id: string) => ({ id, identifier: id.toUpperCase(), title: `Task ${id}`, status: "in_progress" }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  observers.clear();
  reading.clear();
  page.visible = true;
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("RunWall", () => {
  it("shows runs in progress as tiles with a transcript and finished runs as compact cards", async () => {
    await renderWall([run("a", "running"), run("b", "queued"), run("c", "succeeded"), run("d", "failed")]);
    expect(tiles()).toEqual(["a", "b"]);
    // The transcript surface of a tile is built when the tile first comes on screen, and stays.
    expect(container.querySelectorAll('[data-wall-run] [data-testid="transcript"]')).toHaveLength(0);
    await show("a", true);
    await show("b", true);
    await show("a", false);
    expect(container.querySelectorAll('[data-wall-run] [data-testid="transcript"]')).toHaveLength(2);
    const recent = container.querySelector('[aria-label="Recent runs"]')!;
    expect([...recent.querySelectorAll(".dashboard-agent-card")].map((card) => card.getAttribute("data-run-status"))).toEqual(["succeeded", "failed"]);
    expect(recent.querySelector('[data-testid="transcript"]')).toBeNull();
    expect(container.textContent).toContain("In progress · 2");
  });

  it("reads the transcript of a tile only while it is on screen", async () => {
    await renderWall([run("a", "running"), run("b", "running"), run("c", "running")]);
    expect([...reading]).toEqual([]);
    await show("a", true);
    await show("b", true);
    expect([...reading].sort()).toEqual(["a", "b"]);
    await show("a", false);
    expect([...reading]).toEqual(["b"]);
  });

  it("reads nothing while the tab is hidden", async () => {
    page.visible = false;
    await renderWall([run("a", "running")]);
    await show("a", true);
    expect([...reading]).toEqual([]);
  });

  it("stops a run on the second click, with the call the command palette makes", async () => {
    api.cancel.mockResolvedValue(null);
    const live = run("a", "running");
    await renderWall([live]);
    await act(async () => button(tile("a"), "Stop")!.click());
    expect(api.cancel).not.toHaveBeenCalled();
    await act(async () => button(tile("a"), "Keep running")!.click());
    expect(api.cancel).not.toHaveBeenCalled();
    await act(async () => button(tile("a"), "Stop")!.click());
    await act(async () => button(tile("a"), "Stop run")!.click());
    expect(api.cancel).toHaveBeenCalledWith("a");
    expect(api.pushToast).toHaveBeenCalledWith({ title: "Run stopped", body: "Agent a", tone: "success" });
  });

  it("gives a run the server will not stop no Stop button and no transcript read", async () => {
    await renderWall([run("a", "running", { redacted: true, issueId: null })]);
    await show("a", true);
    expect(button(tile("a"), "Stop")).toBeUndefined();
    expect(tile("a")!.textContent).toContain("You cannot open this run.");
    expect(tile("a")!.querySelector('[data-testid="transcript"]')).toBeNull();
    expect([...reading]).toEqual([]);
  });

  it("keeps the tile of a run that ended in its place, without Stop, until the person clears it", async () => {
    await renderWall([run("a", "running"), run("b", "running")]);
    await listBecomes([run("b", "running"), run("a", "cancelled")]);
    expect(tiles()).toEqual(["a", "b"]);
    expect(tile("a")!.querySelector(".dashboard-agent-card")!.getAttribute("data-run-status")).toBe("cancelled");
    expect(button(tile("a"), "Stop")).toBeUndefined();
    expect(container.querySelector('[aria-label="Recent runs"]')).toBeNull();
    expect(container.textContent).toContain("In progress · 1");
    await act(async () => button(container, "Clear 1 ended")!.click());
    expect(tiles()).toEqual(["b"]);
    expect(container.querySelector('[aria-label="Recent runs"] .dashboard-agent-card')!.getAttribute("data-run-status")).toBe("cancelled");
  });

  it("hands the place of a run that ended a while ago to the next run", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await renderWall([run("a", "running"), run("b", "running")]);
    await listBecomes([run("b", "running"), run("a", "succeeded")]);
    await listBecomes([run("c", "running"), run("b", "running"), run("a", "succeeded")]);
    expect(tiles()).toEqual(["a", "b", "c"]);
    vi.setSystemTime(Date.now() + ENDED_TILE_HOLD_MS);
    await listBecomes([run("d", "running"), run("c", "running"), run("b", "running"), run("a", "succeeded")]);
    expect(tiles()).toEqual(["d", "b", "c"]);
  });

  it("reads how a run ended when it has left the list", async () => {
    api.getRun.mockResolvedValue({ id: "a", status: "failed", finishedAt: "2026-12-10T10:09:00.000Z", execution: null });
    await renderWall([run("a", "running")]);
    await listBecomes([]);
    await settle();
    expect(api.getRun).toHaveBeenCalledWith("a");
    expect(tile("a")!.querySelector(".dashboard-agent-card")!.getAttribute("data-run-status")).toBe("failed");
    expect(button(tile("a"), "Retry")).toBeDefined();
  });

  it("retries a failed run on a task with the task's Retry", async () => {
    api.retryTask.mockResolvedValue({ accepted: true });
    await renderWall([run("d", "failed"), run("e", "succeeded")]);
    const recent = container.querySelector('[aria-label="Recent runs"]')!;
    expect([...recent.querySelectorAll("button")].map((candidate) => candidate.textContent?.trim())).toEqual(["Retry"]);
    await act(async () => button(recent, "Retry")!.click());
    expect(api.retryTask).toHaveBeenCalledWith("issue-d", { idempotencyKey: expect.any(String), observedRunId: "d" });
    expect(api.retryFailedRun).not.toHaveBeenCalled();
    expect(api.pushToast).toHaveBeenCalledWith({ title: "Retry started", body: "Agent d", tone: "success" });
    expect(button(recent, "Retry requested")!.disabled).toBe(true);
  });

  it("says when the server scheduled the retry for later", async () => {
    api.retryTask.mockResolvedValue({ accepted: true, presentation: { state: "retry_scheduled", nextRetryAt: "2026-12-10T12:00:00.000Z" } });
    await renderWall([run("d", "failed")]);
    await act(async () => button(container, "Retry")!.click());
    expect(api.pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Retry scheduled", body: expect.stringContaining("Agent d · the run starts Dec 1") }));
  });

  it("says why when the task's Retry starts nothing", async () => {
    api.retryTask.mockResolvedValue({ accepted: false, stale: true });
    await renderWall([run("d", "timed_out")]);
    await act(async () => button(container, "Retry")!.click());
    expect(api.pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Run retry failed", tone: "error" }));
    expect(button(container, "Retry")).toBeDefined();
  });

  it("retries a failed run without a task by waking its agent again", async () => {
    api.retryFailedRun.mockResolvedValue({ runId: "new", issueId: null });
    await renderWall([run("d", "failed", { issueId: null })]);
    await act(async () => button(container, "Retry")!.click());
    expect(api.retryFailedRun).toHaveBeenCalledWith("agent-d", "d", "company");
    expect(api.retryTask).not.toHaveBeenCalled();
  });

  it("says so when no run is in progress", async () => {
    await renderWall([run("c", "succeeded")]);
    expect(container.textContent).toContain("No run is in progress.");
    expect(tiles()).toEqual([]);
  });
});
