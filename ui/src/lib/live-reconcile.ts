import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";
import { queryKeys } from "./queryKeys";

/**
 * Instance- and person-level reads that no company live event updates.
 *
 * `LiveUpdatesProvider` closes its socket while the tab is hidden, and events
 * are not replayed, so it invalidates every active query when the socket opens
 * and when the tab returns. That reconcile recovers missed events. These reads
 * have no events to miss: they change only through this person's own
 * mutations, which invalidate them directly, or through an instance setting.
 * Reconciling them only adds requests to every tab return.
 *
 * Session, health, board access and the company list are not here. They
 * detect sign-out, reconnects and company changes, and keep the reconcile.
 */
export const LIVE_EVENT_FREE_QUERY_KEYS: readonly QueryKey[] = [
  queryKeys.instance.settings,
  queryKeys.instance.generalSettings,
  queryKeys.instance.experimentalSettings,
  queryKeys.plugins.uiContributions,
  ["workspace-preferences"],
  ["sidebar-preferences"],
  // A setup checklist's prompt token and URLs: created once per setup, never changed by an event
  // (the checklist's progress has its own key and does reconcile).
  ["agent-setup-progress-handoff"],
];

/** How long the reads above stay fresh. A window-focus refetch runs at most this often. */
export const LIVE_EVENT_FREE_STALE_TIME_MS = 5 * 60_000;

function startsWith(key: QueryKey, prefix: QueryKey) {
  return prefix.length <= key.length && prefix.every((part, index) => part === key[index]);
}

/** Whether a socket reconcile should refresh this query. */
export function isLiveReconciledQuery(query: Pick<Query, "queryKey">) {
  return !LIVE_EVENT_FREE_QUERY_KEYS.some((prefix) => startsWith(query.queryKey, prefix));
}

/**
 * Reads that are complete before the socket can open for the first time.
 *
 * The socket needs the session, the server's mode and the selected company, so
 * the session, health and company-list reads always finish before its first
 * open, and that open's reconcile fetched each of them a second time on every
 * page load. No company event updates the session, health or board access, and
 * the company list was read moments earlier. A reconnect and a tab return
 * still reconcile all four: they detect sign-out, a restart and a changed
 * company after a real gap.
 */
export const FIRST_OPEN_SETTLED_QUERY_KEYS: readonly QueryKey[] = [
  queryKeys.auth.session,
  queryKeys.health,
  queryKeys.access.currentBoardAccess,
  ["companies", "list"],
];

/** Whether the reconcile of the first healthy socket open should refresh this query. */
export function isFirstOpenReconciledQuery(query: Pick<Query, "queryKey">) {
  return isLiveReconciledQuery(query)
    && !FIRST_OPEN_SETTLED_QUERY_KEYS.some((prefix) => startsWith(query.queryKey, prefix));
}

/** Gives the event-free reads a longer stale time, so tab focus does not refetch them each time. */
export function applyLiveEventFreeQueryDefaults(client: QueryClient) {
  for (const queryKey of LIVE_EVENT_FREE_QUERY_KEYS) {
    client.setQueryDefaults(queryKey, { staleTime: LIVE_EVENT_FREE_STALE_TIME_MS });
  }
}
