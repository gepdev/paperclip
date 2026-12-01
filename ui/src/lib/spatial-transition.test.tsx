// @vitest-environment jsdom
import { act, type MouseEvent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SPATIAL_ROUTE_COMMIT_LIMIT_MS,
  spatialCollapse,
  spatialLinkClick,
  spatialNavigate,
  useSpatialTransitionHost,
} from "./spatial-transition";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Navigate = (to: string, options?: { replace?: boolean; state?: unknown }) => void;

/** What the browser hands back, with the two moments a test needs to drive:
 * the update callback (called once the old picture is taken) and the end. */
type FakeTransition = {
  skipTransition: ReturnType<typeof vi.fn>;
  runUpdate: () => Promise<void>;
  finish: () => void;
};

const transitions: FakeTransition[] = [];

function installViewTransitions() {
  const start = vi.fn((callback: () => Promise<void> | void) => {
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    const skipTransition = vi.fn();
    transitions.push({ skipTransition, finish, runUpdate: async () => { await callback(); } });
    return { skipTransition, finished, ready: Promise.resolve(), updateCallbackDone: Promise.resolve() };
  });
  (document as unknown as { startViewTransition: unknown }).startViewTransition = start;
  return start;
}

function preferReducedMotion(reduce: boolean) {
  window.matchMedia = vi.fn((query: string) => ({ matches: reduce && query.includes("reduce") })) as unknown as typeof window.matchMedia;
}

function Host({ navigate, locationKey, enabled = true }: { navigate: Navigate; locationKey: string; enabled?: boolean }) {
  useSpatialTransitionHost(navigate, locationKey, enabled);
  return null;
}

let root: Root | null = null;
function mountHost(navigate: Navigate, locationKey = "a", enabled = true) {
  root ??= createRoot(document.createElement("div"));
  act(() => root!.render(<Host navigate={navigate} locationKey={locationKey} enabled={enabled} />));
}

function card() {
  const element = document.createElement("div");
  document.body.append(element);
  return element;
}

function click(anchor: HTMLAnchorElement, overrides: Partial<MouseEvent<HTMLAnchorElement>> = {}) {
  const event = {
    currentTarget: anchor, button: 0, defaultPrevented: false,
    metaKey: false, altKey: false, ctrlKey: false, shiftKey: false,
    preventDefault: vi.fn(),
    ...overrides,
  };
  return event as unknown as MouseEvent<HTMLAnchorElement> & { preventDefault: ReturnType<typeof vi.fn> };
}

function link(href = "/LEA/issues/LEA-7?from=list#comment-2") {
  const row = card();
  row.dataset.slot = "task-row";
  const anchor = document.createElement("a");
  anchor.href = href;
  row.append(anchor);
  return { row, anchor };
}

const html = document.documentElement;

beforeEach(() => {
  transitions.length = 0;
  preferReducedMotion(false);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
  delete html.dataset.spatialTransition;
  delete html.dataset.spatialTo;
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe("spatialCollapse", () => {
  it("applies the update at once in a browser without view transitions", () => {
    const source = card();
    const update = vi.fn();
    spatialCollapse(source, update);
    expect(update).toHaveBeenCalledTimes(1);
    expect(source.hasAttribute("data-spatial-source")).toBe(false);
    expect(html.dataset.spatialTransition).toBeUndefined();
  });

  it("applies the update at once and starts nothing under reduced motion", () => {
    const start = installViewTransitions();
    preferReducedMotion(true);
    const update = vi.fn();
    spatialCollapse(card(), update);
    expect(update).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  it("names the card for the old picture only, applies the update once, and clears up", async () => {
    installViewTransitions();
    const source = card();
    const update = vi.fn(() => {
      // The destination state is rendered without the name on the source.
      expect(source.hasAttribute("data-spatial-source")).toBe(false);
    });
    spatialCollapse(source, update);
    expect(update).not.toHaveBeenCalled();
    expect(source.hasAttribute("data-spatial-source")).toBe(true);
    expect(html.dataset.spatialTransition).toBe("collapse");

    await transitions[0].runUpdate();
    expect(update).toHaveBeenCalledTimes(1);
    expect(html.dataset.spatialTransition).toBe("collapse");

    transitions[0].finish();
    await Promise.resolve();
    expect(html.dataset.spatialTransition).toBeUndefined();
  });

  it("still applies the update, once, when starting the transition throws", () => {
    (document as unknown as { startViewTransition: unknown }).startViewTransition = () => { throw new Error("no"); };
    const source = card();
    const update = vi.fn();
    spatialCollapse(source, update);
    expect(update).toHaveBeenCalledTimes(1);
    expect(source.hasAttribute("data-spatial-source")).toBe(false);
    expect(html.dataset.spatialTransition).toBeUndefined();
  });

  it("leaves the attributes to a later transition when an earlier one ends", async () => {
    installViewTransitions();
    spatialCollapse(card(), vi.fn());
    spatialCollapse(card(), vi.fn());
    transitions[0].finish();
    await Promise.resolve();
    expect(html.dataset.spatialTransition).toBe("collapse");
    transitions[1].finish();
    await Promise.resolve();
    expect(html.dataset.spatialTransition).toBeUndefined();
  });
});

describe("spatialNavigate", () => {
  it("navigates at once when no layout hosts the transition", () => {
    const start = installViewTransitions();
    const navigate = vi.fn();
    spatialNavigate("task", card(), navigate);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  it("navigates at once on a host that is switched off", () => {
    const start = installViewTransitions();
    mountHost(vi.fn(), "a", false);
    const navigate = vi.fn();
    spatialNavigate("task", card(), navigate);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  it("holds the transition until the next route has mounted, then names the destination", async () => {
    installViewTransitions();
    const hostNavigate = vi.fn();
    mountHost(hostNavigate, "a");
    const source = card();
    const navigate = vi.fn();
    spatialNavigate("task", source, navigate);
    expect(navigate).not.toHaveBeenCalled();
    expect(source.hasAttribute("data-spatial-source")).toBe(true);

    let updated = false;
    const update = transitions[0].runUpdate().then(() => { updated = true; });
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(source.hasAttribute("data-spatial-source")).toBe(false);
    await Promise.resolve();
    expect(updated).toBe(false);
    expect(html.dataset.spatialTo).toBeUndefined();

    mountHost(hostNavigate, "b");
    await update;
    expect(html.dataset.spatialTo).toBe("task");
    expect(transitions[0].skipTransition).not.toHaveBeenCalled();

    transitions[0].finish();
    await Promise.resolve();
    expect(html.dataset.spatialTo).toBeUndefined();
    expect(html.dataset.spatialTransition).toBeUndefined();
  });

  it("drops the transition, not the navigation, when the route is slow to mount", async () => {
    vi.useFakeTimers();
    installViewTransitions();
    mountHost(vi.fn(), "a");
    const navigate = vi.fn();
    spatialNavigate("run", card(), navigate);
    const update = transitions[0].runUpdate();
    expect(navigate).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SPATIAL_ROUTE_COMMIT_LIMIT_MS);
    await update;
    expect(transitions[0].skipTransition).toHaveBeenCalledTimes(1);
    expect(html.dataset.spatialTo).toBeUndefined();
  });
});

describe("spatialLinkClick", () => {
  it("takes over a plain click and navigates to the link's own target with its state", async () => {
    installViewTransitions();
    const hostNavigate = vi.fn();
    mountHost(hostNavigate);
    const { row, anchor } = link();
    const event = click(anchor);
    const state = { issueDetailHeaderSeed: { title: "Seed" } };
    spatialLinkClick(event, "task", { within: '[data-slot="task-row"]', state });
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(row.hasAttribute("data-spatial-source")).toBe(true);
    expect(hostNavigate).not.toHaveBeenCalled();

    void transitions[0].runUpdate();
    expect(hostNavigate).toHaveBeenCalledWith("/LEA/issues/LEA-7?from=list#comment-2", { replace: false, state });
  });

  it("morphs the link itself when no ancestor is named", () => {
    installViewTransitions();
    mountHost(vi.fn());
    const { anchor } = link();
    spatialLinkClick(click(anchor), "run");
    expect(anchor.hasAttribute("data-spatial-source")).toBe(true);
  });

  it.each([
    ["a middle click", { button: 1 }],
    ["a meta click", { metaKey: true }],
    ["a ctrl click", { ctrlKey: true }],
    ["a shift click", { shiftKey: true }],
    ["an alt click", { altKey: true }],
    ["a click another handler already took", { defaultPrevented: true }],
  ])("leaves %s to the link", (_name, overrides) => {
    const start = installViewTransitions();
    mountHost(vi.fn());
    const event = click(link().anchor, overrides);
    spatialLinkClick(event, "task");
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it("leaves a link that opens another tab or another origin to the link", () => {
    const start = installViewTransitions();
    mountHost(vi.fn());
    const blank = link().anchor;
    blank.target = "_blank";
    const foreign = link("https://example.org/LEA/issues/LEA-7").anchor;
    for (const anchor of [blank, foreign]) {
      const event = click(anchor);
      spatialLinkClick(event, "task");
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(start).not.toHaveBeenCalled();
  });

  it("leaves every click to the link without a host, without the API, or under reduced motion", () => {
    const { anchor } = link();

    const noApi = click(anchor);
    mountHost(vi.fn());
    spatialLinkClick(noApi, "task");
    expect(noApi.preventDefault).not.toHaveBeenCalled();

    const start = installViewTransitions();
    preferReducedMotion(true);
    const reduced = click(anchor);
    spatialLinkClick(reduced, "task");
    expect(reduced.preventDefault).not.toHaveBeenCalled();

    preferReducedMotion(false);
    act(() => root?.unmount());
    root = null;
    const noHost = click(anchor);
    spatialLinkClick(noHost, "task");
    expect(noHost.preventDefault).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });
});
