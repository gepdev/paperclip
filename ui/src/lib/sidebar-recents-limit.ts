/** How many rows the sidebar's Recents list shows. Kept per browser. */
export const SIDEBAR_RECENTS_LIMIT_STORAGE_KEY = "paperclip.sidebarRecentsLimit";
export const SIDEBAR_RECENTS_LIMIT_CHOICES = ["5", "10", "20", "all"] as const;
export type SidebarRecentsLimit = (typeof SIDEBAR_RECENTS_LIMIT_CHOICES)[number];
export const DEFAULT_SIDEBAR_RECENTS_LIMIT: SidebarRecentsLimit = "10";

export function parseSidebarRecentsLimit(value: unknown): SidebarRecentsLimit {
  return SIDEBAR_RECENTS_LIMIT_CHOICES.find((choice) => choice === value) ?? DEFAULT_SIDEBAR_RECENTS_LIMIT;
}

export function readSidebarRecentsLimit(): SidebarRecentsLimit {
  try {
    return parseSidebarRecentsLimit(window.localStorage.getItem(SIDEBAR_RECENTS_LIMIT_STORAGE_KEY));
  } catch {
    return DEFAULT_SIDEBAR_RECENTS_LIMIT;
  }
}

export function writeSidebarRecentsLimit(limit: SidebarRecentsLimit) {
  try {
    window.localStorage.setItem(SIDEBAR_RECENTS_LIMIT_STORAGE_KEY, limit);
  } catch {
    // The choice then lasts for this page only.
  }
}

export function limitSidebarRecents<T>(rows: readonly T[], limit: SidebarRecentsLimit): readonly T[] {
  return limit === "all" ? rows : rows.slice(0, Number(limit));
}
