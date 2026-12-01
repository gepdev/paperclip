import { useLayoutEffect, type MouseEvent } from "react";
import { flushSync } from "react-dom";

/**
 * Spatial continuity on the View Transitions API: the element the person acted
 * on becomes the thing it leads to. A row or a card grows into the page it
 * opens, an answered Inbox card folds away.
 *
 * The transition is decoration around an update that happens either way. Where
 * the API is missing, the person asked for reduced motion, or anything here
 * fails, the update runs exactly as it would have without this module.
 *
 * The styles live in index.css under "Spatial transitions".
 */

export type SpatialNavigationKind = "task" | "run";

type SpatialNavigate = (to: string, options?: { replace?: boolean; state?: unknown }) => void;

/** How long the old page may stay frozen waiting for the next route to mount.
 * Past it the transition is dropped and the page appears the way it always did. */
export const SPATIAL_ROUTE_COMMIT_LIMIT_MS = 500;

const SOURCE_ATTRIBUTE = "data-spatial-source";

let hostNavigate: SpatialNavigate | null = null;
let onRouteCommitted: (() => void) | null = null;
let latestTransition = 0;

/**
 * Mounted once by the board layout. It lends its `navigate` to links that opt
 * in and reports each committed route, so a navigation transition animates to
 * the mounted page and not to the one being left. Without a host (or with
 * `enabled` false) every link keeps its ordinary behaviour.
 */
export function useSpatialTransitionHost(navigate: SpatialNavigate, locationKey: string, enabled: boolean) {
  useLayoutEffect(() => {
    if (!enabled) return;
    hostNavigate = navigate;
    return () => {
      if (hostNavigate === navigate) hostNavigate = null;
    };
  }, [navigate, enabled]);
  useLayoutEffect(() => {
    onRouteCommitted?.();
  }, [locationKey]);
}

function canTransition(): boolean {
  if (typeof document === "undefined" || typeof document.startViewTransition !== "function") return false;
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function nextRouteCommit(): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (committed: boolean) => {
      clearTimeout(timer);
      if (onRouteCommitted === listener) onRouteCommitted = null;
      resolve(committed);
    };
    const listener = () => settle(true);
    const timer = setTimeout(() => settle(false), SPATIAL_ROUTE_COMMIT_LIMIT_MS);
    onRouteCommitted = listener;
  });
}

function transition(name: string, source: Element | null, update: () => void, awaitsRoute: boolean) {
  let applied = false;
  const apply = () => {
    if (applied) return;
    applied = true;
    update();
  };
  if (!canTransition()) {
    apply();
    return;
  }
  const root = document.documentElement;
  const id = ++latestTransition;
  const cleanup = () => {
    source?.removeAttribute(SOURCE_ATTRIBUTE);
    // A later click owns the attributes by now: leave them to it.
    if (latestTransition !== id) return;
    delete root.dataset.spatialTransition;
    delete root.dataset.spatialTo;
  };
  try {
    delete root.dataset.spatialTo;
    root.dataset.spatialTransition = name;
    source?.setAttribute(SOURCE_ATTRIBUTE, "");
    const viewTransition = document.startViewTransition(async () => {
      // The old picture is taken. From here the name belongs to the destination.
      source?.removeAttribute(SOURCE_ATTRIBUTE);
      if (!awaitsRoute) {
        flushSync(apply);
        return;
      }
      const committed = nextRouteCommit();
      apply();
      if (!(await committed)) viewTransition.skipTransition();
      else if (latestTransition === id) root.dataset.spatialTo = name;
    });
    // A skipped transition rejects `ready`; that is an outcome, not an error.
    // A failing update still surfaces, through `updateCallbackDone`.
    viewTransition.ready.catch(() => {});
    viewTransition.finished.then(cleanup, cleanup);
  } catch {
    cleanup();
    apply();
  }
}

/** Runs a navigation so that `source` grows into the page it opens. */
export function spatialNavigate(kind: SpatialNavigationKind, source: Element | null, navigate: () => void) {
  // No host: nothing would report the next route, so there is nothing to animate to.
  if (!hostNavigate) navigate();
  else transition(kind, source, navigate, true);
}

/** Removes `source` from the page (through `update`) so that it folds away. */
export function spatialCollapse(source: Element | null, update: () => void) {
  transition("collapse", source, update, false);
}

/**
 * `onClick` for a router link that opts in. A plain left click navigates
 * through the host inside a transition; every other click (new tab, modifier
 * keys, no host, no API, reduced motion) is left to the link itself.
 *
 * `within` selects the ancestor that morphs when the link is not the visible
 * element (a row's overlay link). `state` must repeat the link's own `state`.
 */
export function spatialLinkClick(
  event: MouseEvent<HTMLAnchorElement>,
  kind: SpatialNavigationKind,
  options: { within?: string; state?: unknown } = {},
) {
  const anchor = event.currentTarget;
  const navigate = hostNavigate;
  if (!navigate || !canTransition()) return;
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
  if (anchor.target && anchor.target !== "_self") return;
  if (anchor.origin !== window.location.origin) return;
  event.preventDefault();
  const to = `${anchor.pathname}${anchor.search}${anchor.hash}`;
  const replace = anchor.href === window.location.href;
  const source = options.within ? anchor.closest(options.within) : anchor;
  spatialNavigate(kind, source, () => navigate(to, { replace, state: options.state }));
}
