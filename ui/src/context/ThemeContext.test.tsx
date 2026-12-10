// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ThemeProvider, useTheme, type ThemeName } from "./ThemeContext";

const THEME_STORAGE_KEY = "paperclip.theme";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

type MediaListener = (event: MediaQueryListEvent) => void;

interface FakeMediaQueryList {
  matches: boolean;
  addEventListener: (type: "change", listener: MediaListener) => void;
  removeEventListener: (type: "change", listener: MediaListener) => void;
  dispatch: (matches: boolean) => void;
  listenerCount: () => number;
}

function installMatchMedia(initialMatches: boolean): FakeMediaQueryList {
  const listeners = new Set<MediaListener>();
  const mql: FakeMediaQueryList = {
    matches: initialMatches,
    addEventListener: (_type, listener) => {
      listeners.add(listener);
    },
    removeEventListener: (_type, listener) => {
      listeners.delete(listener);
    },
    dispatch: (matches) => {
      mql.matches = matches;
      const event = { matches } as MediaQueryListEvent;
      listeners.forEach((listener) => listener(event));
    },
    listenerCount: () => listeners.size,
  };
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => {
      if (query !== "(prefers-color-scheme: dark)") {
        throw new Error(`unexpected media query: ${query}`);
      }
      return mql as unknown as MediaQueryList;
    },
  });
  return mql;
}

describe("ThemeContext", () => {
  let container: HTMLDivElement;
  let observedTheme: "light" | "dark" | null = null;
  let observedThemeName: ThemeName | null = null;
  let setTheme: ((theme: ThemeName) => void) | null = null;
  let toggleTheme: (() => void) | null = null;

  function Probe() {
    const ctx = useTheme();
    observedTheme = ctx.theme;
    observedThemeName = ctx.themeName;
    setTheme = ctx.setTheme;
    toggleTheme = ctx.toggleTheme;
    return null;
  }

  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.className = "";
    document.documentElement.style.colorScheme = "";
    observedTheme = null;
    observedThemeName = null;
    setTheme = null;
    toggleTheme = null;
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("follows OS prefers-color-scheme changes while no explicit choice has been made", () => {
    document.documentElement.classList.add("dark");
    const mql = installMatchMedia(true);

    const root = createRoot(container);
    act(() => {
      root.render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
    });

    expect(observedTheme).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(mql.listenerCount()).toBe(1);

    act(() => {
      mql.dispatch(false);
    });
    expect(observedTheme).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();

    act(() => {
      mql.dispatch(true);
    });
    expect(observedTheme).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();

    act(() => {
      root.unmount();
    });
  });

  it("stops listening to OS changes after the user makes an explicit choice", () => {
    document.documentElement.classList.add("dark");
    const mql = installMatchMedia(true);

    const root = createRoot(container);
    act(() => {
      root.render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
    });

    expect(mql.listenerCount()).toBe(1);

    act(() => {
      setTheme?.("light");
    });
    expect(observedTheme).toBe("light");
    expect(mql.listenerCount()).toBe(0);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");

    act(() => {
      mql.dispatch(true);
    });
    expect(observedTheme).toBe("light");

    act(() => {
      toggleTheme?.();
    });
    expect(observedTheme).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    act(() => {
      root.unmount();
    });
  });

  it("does not attach the OS listener when a stored choice already exists", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    const mql = installMatchMedia(true);

    const root = createRoot(container);
    act(() => {
      root.render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
    });

    expect(mql.listenerCount()).toBe(0);

    act(() => {
      mql.dispatch(true);
    });
    expect(observedTheme).not.toBe("dark");

    act(() => {
      root.unmount();
    });
  });

  it("turns the Control room theme on as a dark theme with a class of its own", () => {
    installMatchMedia(false);

    const root = createRoot(container);
    act(() => {
      root.render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
    });
    expect(observedThemeName).toBe("light");

    act(() => {
      setTheme?.("control-room");
    });
    // Code that asks for the colour scheme sees a dark theme.
    expect(observedTheme).toBe("dark");
    expect(observedThemeName).toBe("control-room");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("control-room")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("control-room");

    act(() => {
      setTheme?.("dark");
    });
    expect(observedThemeName).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("control-room")).toBe(false);

    act(() => {
      setTheme?.("control-room");
    });
    act(() => {
      toggleTheme?.();
    });
    expect(observedThemeName).toBe("light");
    expect(document.documentElement.className).toBe("");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");

    act(() => {
      root.unmount();
    });
  });

  it("keeps a stored Control room theme and never takes it from the system setting", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "control-room");
    document.documentElement.classList.add("dark", "control-room");
    const mql = installMatchMedia(false);

    const root = createRoot(container);
    act(() => {
      root.render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
    });

    expect(observedThemeName).toBe("control-room");
    expect(mql.listenerCount()).toBe(0);
    expect(document.documentElement.classList.contains("control-room")).toBe(true);

    act(() => {
      root.unmount();
    });

    // Without a choice the system setting decides, between light and dark only.
    window.localStorage.clear();
    document.documentElement.className = "dark";
    const followRoot = createRoot(container);
    act(() => {
      followRoot.render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
    });
    for (const prefersDark of [false, true]) {
      act(() => {
        mql.dispatch(prefersDark);
      });
      expect(observedThemeName).toBe(prefersDark ? "dark" : "light");
      expect(document.documentElement.classList.contains("control-room")).toBe(false);
    }

    act(() => {
      followRoot.unmount();
    });
  });
});

describe("the theme script of index.html", () => {
  // The script runs before React, so a stored theme shows on the first paint.
  const html = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../index.html"), "utf8");
  const script = /<script>\s*(\(\(\) => \{[\s\S]*?\}\)\(\);)\s*<\/script>/.exec(html)?.[1] ?? "";

  function boot(stored: string | null, prefersDark: boolean) {
    window.localStorage.clear();
    if (stored !== null) window.localStorage.setItem(THEME_STORAGE_KEY, stored);
    document.documentElement.className = "dark";
    document.documentElement.style.colorScheme = "";
    installMatchMedia(prefersDark);
    new Function(script)();
    return {
      classes: [...document.documentElement.classList].sort().join(" "),
      colorScheme: document.documentElement.style.colorScheme,
    };
  }

  afterEach(() => {
    window.localStorage.clear();
    document.documentElement.className = "";
    document.documentElement.style.colorScheme = "";
  });

  it("applies each stored theme with the classes ThemeContext uses", () => {
    expect(script).toContain("paperclip.theme");
    expect(boot("light", true)).toEqual({ classes: "", colorScheme: "light" });
    expect(boot("dark", false)).toEqual({ classes: "dark", colorScheme: "dark" });
    expect(boot("control-room", false)).toEqual({ classes: "control-room dark", colorScheme: "dark" });
  });

  it("follows the system setting, between light and dark, when nothing valid is stored", () => {
    expect(boot(null, true)).toEqual({ classes: "dark", colorScheme: "dark" });
    expect(boot(null, false)).toEqual({ classes: "", colorScheme: "light" });
    expect(boot("sepia", true)).toEqual({ classes: "dark", colorScheme: "dark" });
  });
});
