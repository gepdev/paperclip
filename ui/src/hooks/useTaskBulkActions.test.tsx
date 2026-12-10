// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTaskBulkActions } from "./useTaskBulkActions";
import { issuesApi } from "../api/issues";
import { queryKeys } from "../lib/queryKeys";
import { TaskBulkActionBar } from "../components/TaskBulkActionBar";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
if (!globalThis.PointerEvent) (globalThis as Record<string, unknown>).PointerEvent = MouseEvent;
HTMLElement.prototype.scrollIntoView ??= () => {};
HTMLElement.prototype.hasPointerCapture ??= () => false;
HTMLElement.prototype.releasePointerCapture ??= () => {};
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

const pushToast = vi.fn();
vi.mock("../api/issues", () => ({ issuesApi: { update: vi.fn() } }));
vi.mock("../context/ToastContext", () => ({ useToastActions: () => ({ pushToast }) }));

const onSelectionChange = vi.fn();
function View({ selected, live = [] }: { selected: string[]; live?: string[] }) {
  const selectedIds = new Set(selected);
  const bulk = useTaskBulkActions({ companyId: "orchard", selectedIds, liveIssueIds: new Set(live), onSelectionChange });
  return <TaskBulkActionBar count={selectedIds.size} busy={bulk.busy} agents={[{ value: "agent:plum", label: "Plum Picker" }]} people={[{ value: "user:quince", label: "Quince Keeper" }]}
    onSetStatus={status => void bulk.setStatus(status)} onAssign={assignee => void bulk.assign(assignee)} onClear={() => onSelectionChange(new Set())} />;
}

describe("bulk actions on selected tasks", () => {
  let container: HTMLDivElement, root: Root, client: QueryClient;
  beforeEach(() => {
    vi.clearAllMocks(); container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    client = new QueryClient();
    vi.mocked(issuesApi.update).mockResolvedValue({} as Awaited<ReturnType<typeof issuesApi.update>>);
  });
  afterEach(async () => { await act(async () => root.unmount()); client.clear(); container.remove(); });
  const render = (selected: string[], live?: string[]) => act(async () => root.render(<QueryClientProvider client={client}><View selected={selected} live={live} /></QueryClientProvider>));
  const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  const button = (name: string) => [...container.querySelectorAll("button")].find(element => element.textContent === name)!;
  async function choose(menu: string, option: string) {
    await act(async () => { button(menu).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
    await flush();
    const items = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
    await act(async () => items.find(item => item.textContent === option)!.click());
    await flush();
    return items.map(item => item.textContent);
  }

  it("names the bar and its controls and says how many tasks are selected", async () => {
    await render(["a", "b"]);
    const bar = container.querySelector('[role="toolbar"]')!;
    expect(bar.getAttribute("aria-label")).toBe("Bulk actions");
    expect(bar.querySelector('[role="status"]')?.textContent).toBe("2 selected");
    expect([...bar.querySelectorAll("button")].map(element => element.textContent)).toEqual(["Set status", "Assign to", "Clear selection"]);
    await act(async () => button("Clear selection").click());
    expect(onSelectionChange).toHaveBeenCalledWith(new Set());
    expect(issuesApi.update).not.toHaveBeenCalled();
  });

  it("sets a status with one update per task, keeps the failed task selected and refreshes the list", async () => {
    vi.mocked(issuesApi.update).mockImplementation(async id => {
      if (id === "b") throw new Error("Task is locked");
      return {} as Awaited<ReturnType<typeof issuesApi.update>>;
    });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await render(["a", "b", "c"]);
    expect(await choose("Set status", "Done")).toEqual(["Backlog", "Todo", "In Review", "Done"]);
    expect(vi.mocked(issuesApi.update).mock.calls).toEqual([["a", { status: "done" }], ["b", { status: "done" }], ["c", { status: "done" }]]);
    expect(onSelectionChange).toHaveBeenCalledExactlyOnceWith(new Set(["b"]));
    expect(pushToast).toHaveBeenCalledExactlyOnceWith({ title: "2 of 3 tasks changed", body: "1 failed: Task is locked. It stays selected.", tone: "warn" });
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([queryKeys.issues.list("orchard"), queryKeys.attention("orchard")]);
  });

  it("assigns to an agent or a person and leaves a task with a run in progress alone", async () => {
    await render(["a", "running", "c"], ["running"]);
    expect(await choose("Assign to", "Plum Picker")).toEqual(["Plum Picker", "Quince Keeper"]);
    expect(vi.mocked(issuesApi.update).mock.calls).toEqual([
      ["a", { assigneeAgentId: "plum", assigneeUserId: null }], ["c", { assigneeAgentId: "plum", assigneeUserId: null }],
    ]);
    expect(onSelectionChange).toHaveBeenCalledExactlyOnceWith(new Set(["running"]));
    expect(pushToast).toHaveBeenCalledExactlyOnceWith({ title: "2 of 3 tasks changed", body: "1 skipped: a run is in progress. It stays selected.", tone: "warn" });

    vi.clearAllMocks();
    await choose("Assign to", "Quince Keeper");
    expect(vi.mocked(issuesApi.update).mock.calls[0]).toEqual(["a", { assigneeAgentId: null, assigneeUserId: "quince" }]);
  });

  const ids = (count: number) => Array.from({ length: count }, (_, index) => `task-${index}`);
  const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
  const dialogButton = (name: string) => [...dialog()!.querySelectorAll("button")].find(element => element.textContent === name)!;

  it("changes ten tasks without asking", async () => {
    await render(ids(10));
    await choose("Set status", "Done");
    expect(dialog()).toBeNull();
    expect(issuesApi.update).toHaveBeenCalledTimes(10);
  });

  it("asks before changing eleven tasks, and Cancel sends no request and keeps the selection", async () => {
    await render(ids(11));
    await choose("Set status", "Done");
    expect(dialog()!.querySelector("h2")?.textContent).toBe("Set 11 tasks to Done?");
    expect(dialog()!.textContent).toContain("Every selected task is changed. A bulk change has no undo.");
    expect([...dialog()!.querySelectorAll("button")].map(element => element.textContent)).toEqual(["Cancel", "Set status"]);
    expect(document.activeElement).toBe(dialogButton("Cancel"));
    expect(issuesApi.update).not.toHaveBeenCalled();

    await act(async () => dialogButton("Cancel").click());
    await flush();
    expect(dialog()).toBeNull();
    expect(issuesApi.update).not.toHaveBeenCalled();
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(pushToast).not.toHaveBeenCalled();
    expect(container.querySelector('[role="status"]')?.textContent).toBe("11 selected");

    await choose("Set status", "Done");
    await act(async () => dialogButton("Set status").click());
    await flush();
    expect(dialog()).toBeNull();
    expect(vi.mocked(issuesApi.update).mock.calls.map(([id, data]) => [id, data])).toEqual(ids(11).map(id => [id, { status: "done" }]));
    expect(pushToast).toHaveBeenCalledExactlyOnceWith({ title: "11 tasks changed", tone: "success" });
  });

  it("says before a bulk assignment that each task can start a run of the agent, and not for a person", async () => {
    await render(ids(11));
    await choose("Assign to", "Plum Picker");
    expect(dialog()!.querySelector("h2")?.textContent).toBe("Assign 11 tasks to Plum Picker?");
    expect(dialog()!.textContent).toContain("Each assigned task can start a run of this agent.");
    await act(async () => dialogButton("Cancel").click());
    await flush();
    expect(issuesApi.update).not.toHaveBeenCalled();

    await choose("Assign to", "Quince Keeper");
    expect(dialog()!.querySelector("h2")?.textContent).toBe("Assign 11 tasks to Quince Keeper?");
    expect(dialog()!.textContent).not.toContain("can start a run");
    await act(async () => dialogButton("Assign").click());
    await flush();
    expect(issuesApi.update).toHaveBeenCalledTimes(11);
    expect(vi.mocked(issuesApi.update).mock.calls[0]).toEqual(["task-0", { assigneeAgentId: null, assigneeUserId: "quince" }]);
  });
});
