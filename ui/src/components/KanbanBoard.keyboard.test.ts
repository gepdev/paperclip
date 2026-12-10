import type { Active, Over } from "@dnd-kit/core";
import type { Issue } from "@paperclipai/shared";
import { describe, expect, it, vi } from "vitest";
import { kanbanAnnouncements, kanbanKeyboardCoordinates } from "./KanbanBoard";

type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number };
const rect = (left: number, top: number, width: number, height: number): Rect => ({ left, top, width, height, right: left + width, bottom: top + height });

/** Three columns side by side; the middle one is empty and "monitoring" takes no drop. */
function press(code: string, card: Rect) {
  const rects = new Map<string, Rect>([
    ["todo", rect(0, 40, 260, 900)], ["in_progress", rect(272, 40, 260, 900)], ["monitoring", rect(544, 40, 260, 900)], ["done", rect(816, 40, 260, 900)],
    ["card-a", rect(8, 48, 244, 90)], ["card-z", rect(824, 48, 244, 90)],
  ]);
  const event = { code, preventDefault: vi.fn() };
  const coordinates = kanbanKeyboardCoordinates(event as unknown as KeyboardEvent, {
    active: "card-a", currentCoordinates: { x: card.left, y: card.top },
    context: { active: null, collisionRect: card, droppableRects: rects, over: null, scrollableAncestors: [],
      droppableContainers: { getEnabled: () => [...rects.keys()].filter(id => id !== "monitoring").map(id => ({ id })) } },
  } as unknown as Parameters<typeof kanbanKeyboardCoordinates>[1]);
  return { coordinates, event };
}

describe("kanbanKeyboardCoordinates", () => {
  it("steps right into the next column, also when it holds no card", () => {
    const { coordinates, event } = press("ArrowRight", rect(8, 600, 244, 90));
    expect(coordinates).toEqual({ x: 280, y: 600 });
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it("steps over a column that takes no drop", () => {
    expect(press("ArrowRight", rect(280, 48, 244, 90)).coordinates).toEqual({ x: 824, y: 48 });
    expect(press("ArrowLeft", rect(824, 48, 244, 90)).coordinates).toEqual({ x: 280, y: 48 });
  });

  it("keeps Up and Down inside the column of the card", () => {
    expect(press("ArrowDown", rect(280, 48, 244, 90)).coordinates).toBeUndefined();
    expect(press("ArrowUp", rect(8, 300, 244, 90)).event.preventDefault).toHaveBeenCalled();
  });

  it("stays put at the first and the last column", () => {
    expect(press("ArrowLeft", rect(8, 48, 244, 90)).coordinates).toBeUndefined();
    expect(press("ArrowRight", rect(824, 48, 244, 90)).coordinates).toBeUndefined();
  });
});

describe("kanbanAnnouncements", () => {
  const issues = [
    { id: "a", identifier: "ACME-1", title: "Write the brief", status: "todo" },
    { id: "b", identifier: "ACME-2", title: "Review the brief", status: "in_progress", displayStatus: "monitoring" },
    { id: "c", identifier: "ACME-3", title: "Send the brief", status: "done" },
  ] as Issue[];
  const say = kanbanAnnouncements(issues);
  const active = { id: "a" } as Active;
  const over = (id: string) => ({ id }) as Over;

  it("names the task by its identifier and the column by its heading", () => {
    expect(say.onDragStart({ active })).toBe("Picked up task ACME-1 in Todo.");
    expect(say.onDragOver({ active, over: over("todo") })).toBeUndefined();
    expect(say.onDragOver({ active, over: over("in_progress") })).toBe("Task ACME-1 is over In Progress.");
    expect(say.onDragOver({ active, over: over("c") })).toBe("Task ACME-1 is over Done.");
    expect(say.onDragOver({ active, over: null })).toBe("Task ACME-1 is not over a column.");
    expect(say.onDragCancel({ active, over: null })).toBe("Moving task ACME-1 was cancelled. It stays in Todo.");
  });

  it("says whether the drop changes the status", () => {
    expect(say.onDragEnd({ active, over: over("c") })).toBe("Task ACME-1 was dropped in Done.");
    expect(say.onDragEnd({ active, over: over("todo") })).toBe("Task ACME-1 was dropped in Todo. Its status is unchanged.");
    expect(say.onDragEnd({ active, over: over("b") })).toBe("Task ACME-1 was dropped in Monitoring. Its status is unchanged.");
    expect(say.onDragEnd({ active, over: null })).toBe("Task ACME-1 was dropped outside the columns. Its status is unchanged.");
  });
});
