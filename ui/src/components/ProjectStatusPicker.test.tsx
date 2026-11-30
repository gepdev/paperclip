// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectStatusPicker } from "./ProjectStatusPicker";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const option = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[data-slot="popover-content"] button, [role="dialog"] button')]
    .find((button) => button.textContent === name);

describe("ProjectStatusPicker", () => {
  it("shows the current status and offers every project status", async () => {
    const onChange = vi.fn();
    await act(async () => root.render(<ProjectStatusPicker status="planned" onChange={onChange} />));
    const trigger = container.querySelector<HTMLButtonElement>("button")!;
    expect(trigger.textContent).toBe("planned");
    expect(trigger.getAttribute("aria-label")).toBe("Project status: Planned. Change status");
    await act(async () => trigger.click());
    for (const name of ["Backlog", "Planned", "In progress", "Completed", "Cancelled"]) {
      expect(option(name), name).toBeDefined();
    }
    expect(option("Planned")!.getAttribute("aria-pressed")).toBe("true");
  });

  it("reports a new status once and ignores the current one", async () => {
    const onChange = vi.fn();
    await act(async () => root.render(<ProjectStatusPicker status="planned" onChange={onChange} />));
    const trigger = container.querySelector<HTMLButtonElement>("button")!;
    await act(async () => trigger.click());
    await act(async () => option("Planned")!.click());
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => trigger.click());
    await act(async () => option("In progress")!.click());
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("in_progress");
  });

  it("cannot be opened while disabled", async () => {
    await act(async () => root.render(<ProjectStatusPicker status="completed" onChange={vi.fn()} disabled />));
    const trigger = container.querySelector<HTMLButtonElement>("button")!;
    await act(async () => trigger.click());
    expect(option("Backlog")).toBeUndefined();
  });
});
