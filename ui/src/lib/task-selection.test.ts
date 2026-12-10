import { describe, expect, it, vi } from "vitest";
import {
  BULK_TASK_CONFIRM_ABOVE,
  BULK_TASK_STATUSES,
  bulkTaskChangeNeedsConfirmation,
  bulkTaskConfirmation,
  bulkTaskResultMessage,
  currentTaskSelection,
  emptyTaskSelection,
  runBulkTaskChange,
  taskSelectionState,
  toggleAllTaskSelection,
  toggleTaskSelection,
} from "./task-selection";

describe("task selection", () => {
  it("counts a selection only for the list state it was made in, and only for tasks still listed", () => {
    const selection = { key: "list:all", ids: new Set(["a", "b", "gone"]) };
    expect([...currentTaskSelection(selection, "list:all", ["a", "b", "c"])]).toEqual(["a", "b"]);
    expect(currentTaskSelection(selection, "list:backlog", ["a", "b", "c"]).size).toBe(0);
    expect(currentTaskSelection(selection, "board:all", ["a", "b", "c"]).size).toBe(0);
    expect(currentTaskSelection(emptyTaskSelection, "", ["a"]).size).toBe(0);
  });

  it("keeps the same empty set between renders so an unselected list does not change", () => {
    const selection = { key: "list:all", ids: new Set(["gone"]) };
    expect(currentTaskSelection(selection, "list:all", ["a"])).toBe(currentTaskSelection(emptyTaskSelection, "list:all", ["a"]));
  });

  it("toggles one row without touching the others", () => {
    const selected = new Set(["a"]);
    expect([...toggleTaskSelection(selected, "b", true)]).toEqual(["a", "b"]);
    expect([...toggleTaskSelection(selected, "a", false)]).toEqual([]);
    expect(toggleTaskSelection(selected, "a", true)).toBe(selected);
    expect([...selected]).toEqual(["a"]);
  });

  it("selects and clears every row from the header, keeping rows the header does not cover", () => {
    const selected = new Set(["hidden-child", "a"]);
    expect([...toggleAllTaskSelection(selected, ["a", "b", "c"], true)].sort()).toEqual(["a", "b", "c", "hidden-child"]);
    expect([...toggleAllTaskSelection(selected, ["a", "b", "c"], false)]).toEqual(["hidden-child"]);
  });

  it("tells the header whether none, some or all rows are selected", () => {
    expect(taskSelectionState(new Set(), ["a", "b"])).toBe("none");
    expect(taskSelectionState(new Set(["a"]), ["a", "b"])).toBe("some");
    expect(taskSelectionState(new Set(["a", "b", "elsewhere"]), ["a", "b"])).toBe("all");
    expect(taskSelectionState(new Set(["a"]), [])).toBe("none");
  });
});

describe("bulk task changes", () => {
  it("offers only the statuses a task can take without more input", () => {
    expect(BULK_TASK_STATUSES).toEqual(["backlog", "todo", "in_review", "done"]);
  });

  it("asks first only for a change of more than ten tasks", () => {
    expect(BULK_TASK_CONFIRM_ABOVE).toBe(10);
    expect(bulkTaskChangeNeedsConfirmation(1)).toBe(false);
    expect(bulkTaskChangeNeedsConfirmation(10)).toBe(false);
    expect(bulkTaskChangeNeedsConfirmation(11)).toBe(true);
    expect(bulkTaskChangeNeedsConfirmation(200)).toBe(true);
  });

  it("names the count and the change in the question, and says that an agent can start a run per task", () => {
    expect(bulkTaskConfirmation(37, { status: "Done" })).toEqual({
      title: "Set 37 tasks to Done?", description: "Every selected task is changed. A bulk change has no undo.", confirm: "Set status",
    });
    expect(bulkTaskConfirmation(37, { assignee: "Plum Picker", agent: true })).toEqual({
      title: "Assign 37 tasks to Plum Picker?",
      description: "Each assigned task can start a run of this agent. Tasks with a run in progress are skipped. A bulk change has no undo.",
      confirm: "Assign",
    });
    expect(bulkTaskConfirmation(11, { assignee: "Quince Keeper", agent: false })).toEqual({
      title: "Assign 11 tasks to Quince Keeper?", description: "Tasks with a run in progress are skipped. A bulk change has no undo.", confirm: "Assign",
    });
  });

  it("changes each task once, a few at a time, and reports them in the order given", async () => {
    let running = 0;
    let most = 0;
    const change = vi.fn(async (_id: string) => {
      most = Math.max(most, ++running);
      await new Promise(resolve => setTimeout(resolve, 1));
      running--;
    });
    const ids = Array.from({ length: 11 }, (_, index) => `task-${index}`);
    const result = await runBulkTaskChange(ids, change, { concurrency: 3 });
    expect(change.mock.calls.map(([id]) => id).sort()).toEqual([...ids].sort());
    expect(most).toBe(3);
    expect(result).toEqual({ changed: ids, failed: [], skipped: [], error: null });
  });

  it("goes on after a failure and keeps the first reason", async () => {
    const result = await runBulkTaskChange(["a", "b", "c", "d"], async id => {
      if (id === "b") throw new Error("Task is locked");
      if (id === "d") throw new Error("Another reason");
    }, { concurrency: 1 });
    expect(result).toEqual({ changed: ["a", "c"], failed: ["b", "d"], skipped: [], error: "Task is locked" });
  });

  it("leaves skipped tasks untouched", async () => {
    const change = vi.fn(async (_id: string) => {});
    const result = await runBulkTaskChange(["a", "b", "c"], change, { skip: id => id === "b" });
    expect(change.mock.calls.map(([id]) => id)).toEqual(["a", "c"]);
    expect(result).toEqual({ changed: ["a", "c"], failed: [], skipped: ["b"], error: null });
  });

  it("makes no call for an empty selection", async () => {
    const change = vi.fn(async (_id: string) => {});
    expect(await runBulkTaskChange([], change)).toEqual({ changed: [], failed: [], skipped: [], error: null });
    expect(change).not.toHaveBeenCalled();
  });

  it("says how many tasks changed, how many failed and what stays selected", () => {
    const result = (changed: number, failed: number, skipped: number, error: string | null = null) => ({
      changed: Array.from({ length: changed }, (_, index) => `c${index}`),
      failed: Array.from({ length: failed }, (_, index) => `f${index}`),
      skipped: Array.from({ length: skipped }, (_, index) => `s${index}`),
      error,
    });
    expect(bulkTaskResultMessage(result(3, 0, 0), "a run is in progress")).toEqual({ title: "3 tasks changed", tone: "success" });
    expect(bulkTaskResultMessage(result(1, 0, 0), "a run is in progress")).toEqual({ title: "1 task changed", tone: "success" });
    expect(bulkTaskResultMessage(result(2, 1, 0, "Task is locked"), "a run is in progress")).toEqual({
      title: "2 of 3 tasks changed", body: "1 failed: Task is locked. It stays selected.", tone: "warn",
    });
    expect(bulkTaskResultMessage(result(0, 2, 0, "Forbidden"), "a run is in progress")).toEqual({
      title: "0 of 2 tasks changed", body: "2 failed: Forbidden. They stay selected.", tone: "error",
    });
    expect(bulkTaskResultMessage(result(1, 1, 2), "a run is in progress")).toEqual({
      title: "1 of 4 tasks changed", body: "1 failed. 2 skipped: a run is in progress. They stay selected.", tone: "warn",
    });
  });
});
