// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "../context/ThemeContext";
import { ThemeSwitch } from "./ThemeSwitch";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe("ThemeSwitch", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.className = "dark";
    // The menu's popper measures its anchor.
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }),
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <ThemeProvider>
          <TooltipProvider>
            <ThemeSwitch />
          </TooltipProvider>
        </ThemeProvider>,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = "";
    document.documentElement.className = "";
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  const trigger = () => container.querySelector("button")!;
  const openFromKeyboard = (key: string) => {
    act(() => {
      trigger().focus();
      trigger().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  };
  const choices = () => [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];

  it("names the current theme and lists the three themes from the keyboard", () => {
    expect(trigger().getAttribute("aria-label")).toBe("Theme: Dark");
    expect(choices()).toHaveLength(0);

    openFromKeyboard("Enter");

    expect(document.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe("Theme");
    expect(choices().map((item) => [item.textContent, item.getAttribute("aria-checked")])).toEqual([
      ["Light", "false"],
      ["Dark", "true"],
      ["Control room", "false"],
    ]);
  });

  it("applies and stores the chosen theme, and names it on the button", () => {
    openFromKeyboard("ArrowDown");
    const controlRoom = choices().find((item) => item.textContent === "Control room")!;
    act(() => {
      controlRoom.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("control-room")).toBe(true);
    expect(window.localStorage.getItem("paperclip.theme")).toBe("control-room");
    expect(trigger().getAttribute("aria-label")).toBe("Theme: Control room");
    expect(choices()).toHaveLength(0);

    openFromKeyboard(" ");
    act(() => {
      choices().find((item) => item.textContent === "Light")!.click();
    });
    expect(document.documentElement.className).toBe("");
    expect(window.localStorage.getItem("paperclip.theme")).toBe("light");
    expect(trigger().getAttribute("aria-label")).toBe("Theme: Light");
  });
});
