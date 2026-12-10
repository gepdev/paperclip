// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { SavedTaskView } from "@/lib/saved-task-views";
import { TaskViewsMenu } from "./TaskViewsMenu";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
if (!globalThis.PointerEvent) (globalThis as Record<string, unknown>).PointerEvent = MouseEvent;
HTMLElement.prototype.scrollIntoView ??= () => {};
HTMLElement.prototype.hasPointerCapture ??= () => false;
HTMLElement.prototype.releasePointerCapture ??= () => {};
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

const host = document.body.appendChild(document.createElement("div"));
const root = createRoot(host);
const views: SavedTaskView[] = [
  { id: "one", name: "Review queue", search: "view=all&status=in_review" },
  { id: "two", name: "Backlog of the week", search: "view=backlog&updated=7d" },
];
const handlers = { onOpen: vi.fn(), onSave: vi.fn(), onDelete: vi.fn() };
const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
const render = (saved?: { views: SavedTaskView[]; activeId?: string }) => act(() => root.render(
  <TaskViewsMenu coordinator value="all" onChange={() => {}} saved={saved ? { ...saved, ...handlers } : undefined} />,
));
const trigger = () => host.querySelector<HTMLButtonElement>('button[aria-label^="Change view"]')!;
async function items() {
  if (trigger().getAttribute("aria-expanded") !== "true") {
    await act(async () => { trigger().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 })); });
    await flush();
  }
  return [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
}
const item = async (label: string) => (await items()).find(option => (option.getAttribute("aria-label") ?? option.textContent) === label);

afterEach(async () => { await act(() => root.render(null)); vi.clearAllMocks(); });

it("offers no saved views to a page that keeps none", async () => {
  await render();
  expect(await item("Save current view…")).toBeUndefined();
  expect(document.querySelector('[role="group"][aria-label="Saved views"]')).toBeNull();
});

it("lists saved views in a group of their own, opens one and deletes one", async () => {
  await render({ views });
  const group = (await item("Review queue"))!.closest('[role="group"]')!;
  expect(group.getAttribute("aria-label")).toBe("Saved views");
  expect([...group.querySelectorAll('[role="menuitem"]')].map(option => option.getAttribute("aria-label") ?? option.textContent)).toEqual([
    "Review queue", "Delete saved view Review queue", "Backlog of the week", "Delete saved view Backlog of the week", "Save current view…",
  ]);

  await act(async () => (await item("Delete saved view Backlog of the week"))!.click());
  expect(handlers.onDelete).toHaveBeenCalledWith(views[1]);
  expect(handlers.onOpen).not.toHaveBeenCalled();
  expect(trigger().getAttribute("aria-expanded")).toBe("true");

  await act(async () => (await item("Review queue"))!.click());
  expect(handlers.onOpen).toHaveBeenCalledWith(views[0]);
});

it("names the open saved view on the control and marks it instead of the built-in view", async () => {
  await render({ views, activeId: "one" });
  expect(trigger().textContent).toBe("Review queue");
  expect(trigger().getAttribute("aria-label")).toBe("Change view — currently Review queue");
  expect((await items()).filter(option => option.getAttribute("aria-current") === "true").map(option => option.textContent)).toEqual(["Review queue"]);
});

it("asks for a name, says when it replaces a view, and saves", async () => {
  await render({ views });
  await act(async () => (await item("Save current view…"))!.click());
  await flush();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const input = dialog.querySelector<HTMLInputElement>("input")!;
  const submit = () => dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  expect(dialog.querySelector(`label[for="${input.id}"]`)?.textContent).toBe("View name");
  expect(submit().disabled).toBe(true);

  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await type("review QUEUE");
  expect(dialog.textContent).toContain("Replaces the saved view “Review queue”.");
  expect(submit().textContent).toBe("Replace view");
  await type("Blocked for a week");
  expect(submit().textContent).toBe("Save view");

  await act(async () => submit().click());
  await flush();
  expect(handlers.onSave).toHaveBeenCalledWith("Blocked for a week");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
