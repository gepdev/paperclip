// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KeyboardShortcutsCheatsheetContent } from "./KeyboardShortcutsCheatsheet";
import { CoordinatorPresentation } from "./coordinator/CoordinatorPresentation";

describe("KeyboardShortcutsCheatsheet", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
    document.body.innerHTML = "";
  });

  const titles = () => [...container.querySelectorAll("h3")].map((node) => node.textContent);
  const labels = () => [...container.querySelectorAll("span.text-sm")].map((node) => node.textContent);

  it("names the pages and keys of the coordinator shell where that shell is shown", () => {
    const root = createRoot(container);
    flushSync(() => {
      root.render(<KeyboardShortcutsCheatsheetContent />);
    });
    expect(titles()).toEqual(["Inbox", "Task detail", "Decisions", "Global"]);
    expect(labels()).toContain("Open or close selected decision");

    flushSync(() => {
      root.render(<CoordinatorPresentation.Provider value><KeyboardShortcutsCheatsheetContent /></CoordinatorPresentation.Provider>);
    });
    expect(titles()).toEqual(["My work", "Task detail", "Inbox", "Global"]);
    expect(labels()).toEqual(expect.arrayContaining(["Answer or open selected item", "Dismiss selected item", "Back to the list from a card"]));
    expect(labels()).not.toContain("Open or close selected decision");

    flushSync(() => {
      root.unmount();
    });
  });

  it("does not advertise the retired sidebar collapse shortcut", () => {
    const root = createRoot(container);
    flushSync(() => {
      root.render(<KeyboardShortcutsCheatsheetContent />);
    });

    const row = [...container.querySelectorAll("span")].find(
      (node) => node.textContent?.trim() === "Collapse or expand sidebar",
    )?.parentElement;
    expect(row).toBeUndefined();

    flushSync(() => {
      root.unmount();
    });
  });
});
