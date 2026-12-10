import { describe, expect, it } from "vitest";
import {
  SAVED_TASK_VIEW_NAME_MAX_LENGTH,
  SAVED_TASK_VIEWS_MAX,
  addSavedTaskView,
  findSavedTaskViewByName,
  loadSavedTaskViews,
  normalizeSavedTaskViews,
  removeSavedTaskView,
  saveSavedTaskViews,
  savedTaskViewSearch,
  savedTaskViewsStorageKey,
} from "./saved-task-views";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, values };
}

describe("saved task views", () => {
  it("keeps the page's own address values in one spelling", () => {
    expect(savedTaskViewSearch("sortDir=asc&status=todo&view=all&status=blocked&status=todo&q=report&utm=x&assignee=&sortField=title"))
      .toBe("view=all&q=report&status=blocked&status=todo&sortField=title&sortDir=asc");
    expect(savedTaskViewSearch(new URLSearchParams("status=todo&status=blocked&view=all")))
      .toBe(savedTaskViewSearch(new URLSearchParams("view=all&status=blocked&status=todo")));
    expect(savedTaskViewSearch("view=active&label=l1&updated=7d&originKind=routine_execution&workspace=w1&participantAgentId=a1"))
      .toBe("view=active&label=l1&participantAgentId=a1&workspace=w1&originKind=routine_execution&updated=7d");
    expect(savedTaskViewSearch("")).toBe("");
  });

  it("separates companies and people", () => {
    const keys = [savedTaskViewsStorageKey("c1", "u1"), savedTaskViewsStorageKey("c1", "u2"), savedTaskViewsStorageKey("c2", "u1"), savedTaskViewsStorageKey("c1", null)];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("saves under a trimmed name, replaces a view of the same name in place and deletes by id", () => {
    let views = addSavedTaskView([], "  My   review queue ", "view=all&status=in_review", "one");
    views = addSavedTaskView(views, "Backlog of the week", "view=backlog&updated=7d", "two");
    expect(views).toEqual([
      { id: "one", name: "My review queue", search: "view=all&status=in_review" },
      { id: "two", name: "Backlog of the week", search: "view=backlog&updated=7d" },
    ]);
    expect(findSavedTaskViewByName(views, " my review QUEUE ")?.id).toBe("one");
    expect(findSavedTaskViewByName(views, "")).toBeUndefined();

    views = addSavedTaskView(views, "my review queue", "view=all&status=in_review&assignee=me", "three");
    expect(views.map(view => [view.id, view.name, view.search])).toEqual([
      ["one", "my review queue", "view=all&status=in_review&assignee=me"],
      ["two", "Backlog of the week", "view=backlog&updated=7d"],
    ]);
    expect(addSavedTaskView(views, "   ", "view=all")).toBe(views);
    expect(new Set([addSavedTaskView([], "a", "")[0].id, addSavedTaskView([], "a", "")[0].id]).size).toBe(2);
    expect(removeSavedTaskView(views, "one").map(view => view.id)).toEqual(["two"]);
    expect(removeSavedTaskView(views, "missing")).toEqual(views);
  });

  it("stops at the limit but still replaces a view by name", () => {
    let views = Array.from({ length: SAVED_TASK_VIEWS_MAX }, (_, index) => ({ id: `id-${index}`, name: `View ${index}`, search: "view=all" })) as ReturnType<typeof addSavedTaskView>;
    expect(addSavedTaskView(views, "One more", "view=done")).toBe(views);
    views = addSavedTaskView(views, "view 3", "view=done");
    expect(views).toHaveLength(SAVED_TASK_VIEWS_MAX);
    expect(views[3]).toEqual({ id: "id-3", name: "view 3", search: "view=done" });
  });

  it("drops what a stored value holds that is not a view", () => {
    expect(normalizeSavedTaskViews([
      { id: "a", name: " Kept ", search: "status=todo&view=all&junk=1" },
      { id: "a", name: "Same id", search: "view=all" },
      { id: "b", name: "", search: "view=all" },
      { id: "", name: "No id", search: "view=all" },
      { id: "c", name: "No search" },
      { id: "d", name: "x".repeat(SAVED_TASK_VIEW_NAME_MAX_LENGTH + 20), search: 3 },
      { id: "e", name: "y".repeat(SAVED_TASK_VIEW_NAME_MAX_LENGTH + 20), search: "" },
      null, "text", 7,
    ])).toEqual([
      { id: "a", name: "Kept", search: "view=all&status=todo" },
      { id: "e", name: "y".repeat(SAVED_TASK_VIEW_NAME_MAX_LENGTH), search: "" },
    ]);
    for (const value of [null, undefined, "text", { views: [] }, 4]) expect(normalizeSavedTaskViews(value)).toEqual([]);
    expect(normalizeSavedTaskViews(Array.from({ length: SAVED_TASK_VIEWS_MAX + 5 }, (_, index) => ({ id: `id-${index}`, name: "n", search: "" })))).toHaveLength(SAVED_TASK_VIEWS_MAX);
  });

  it("round-trips through storage and survives broken or denied storage", () => {
    const key = savedTaskViewsStorageKey("c1", "u1");
    const storage = memoryStorage();
    const views = addSavedTaskView([], "Mine", "view=all&assignee=me", "one");
    saveSavedTaskViews(key, views, storage);
    expect(loadSavedTaskViews(key, storage)).toEqual(views);
    expect(loadSavedTaskViews(savedTaskViewsStorageKey("c2", "u1"), storage)).toEqual([]);
    expect(loadSavedTaskViews(key, memoryStorage({ [key]: "{not json" }))).toEqual([]);
    expect(loadSavedTaskViews(key, null)).toEqual([]);
    const denied = { getItem: () => { throw new Error("Storage denied"); }, setItem: () => { throw new Error("Storage denied"); } };
    expect(loadSavedTaskViews(key, denied)).toEqual([]);
    expect(() => saveSavedTaskViews(key, views, denied)).not.toThrow();
  });
});
