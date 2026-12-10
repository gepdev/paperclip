/**
 * A person's named views of the Tasks page. A saved view is a name and the
 * page address values (view, search, filters, sort) the page had when it was
 * saved; opening it navigates to `/issues?<search>`. Columns and the
 * list/board layout are remembered on their own and are not part of a view.
 */
export interface SavedTaskView {
  id: string;
  name: string;
  search: string;
}

export const SAVED_TASK_VIEW_NAME_MAX_LENGTH = 60;
export const SAVED_TASK_VIEWS_MAX = 50;

/** The address values the Tasks page reads, in the order a saved view writes them. */
const SAVED_TASK_VIEW_PARAMS = [
  "view", "q", "status", "assignee", "label", "participantAgentId", "workspace", "workspaceId",
  "originKind", "updated", "updatedFrom", "updatedTo", "sortField", "sortDir",
] as const;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

/** One spelling per page state: known values only, in a fixed order, so two addresses of the same view compare equal. */
export function savedTaskViewSearch(params: URLSearchParams | string): string {
  const source = typeof params === "string" ? new URLSearchParams(params) : params;
  const next = new URLSearchParams();
  for (const key of SAVED_TASK_VIEW_PARAMS) {
    for (const value of [...new Set(source.getAll(key))].filter(Boolean).sort()) next.append(key, value);
  }
  return next.toString();
}

export function savedTaskViewsStorageKey(companyId: string | null, userId: string | null): string {
  return JSON.stringify(["paperclip:coordinator-saved-task-views:v1", companyId, userId]);
}

function normalizeName(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, SAVED_TASK_VIEW_NAME_MAX_LENGTH).trim() : "";
}

/** Keep what a stored value holds of well-formed views; anything else is dropped. */
export function normalizeSavedTaskViews(value: unknown): SavedTaskView[] {
  if (!Array.isArray(value)) return [];
  const views = new Map<string, SavedTaskView>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const { id, name, search } = entry as Record<string, unknown>;
    const normalizedName = normalizeName(name);
    if (typeof id !== "string" || !id || views.has(id) || !normalizedName || typeof search !== "string") continue;
    views.set(id, { id, name: normalizedName, search: savedTaskViewSearch(search) });
    if (views.size === SAVED_TASK_VIEWS_MAX) break;
  }
  return [...views.values()];
}

export function loadSavedTaskViews(key: string, storage: StorageLike | null = typeof localStorage === "undefined" ? null : localStorage): SavedTaskView[] {
  try {
    return normalizeSavedTaskViews(JSON.parse(storage?.getItem(key) ?? "null"));
  } catch {
    return [];
  }
}

export function saveSavedTaskViews(key: string, views: readonly SavedTaskView[], storage: StorageLike | null = typeof localStorage === "undefined" ? null : localStorage): void {
  try {
    storage?.setItem(key, JSON.stringify(views));
  } catch {
    /* Saved views are an enhancement; storage denial must not break the page. */
  }
}

export function findSavedTaskViewByName(views: readonly SavedTaskView[], name: string): SavedTaskView | undefined {
  const wanted = normalizeName(name).toLocaleLowerCase();
  return wanted ? views.find(view => view.name.toLocaleLowerCase() === wanted) : undefined;
}

/**
 * Save the page state under a name. A view of the same name is replaced in
 * place. Returns the unchanged list for an empty name or a full list.
 */
export function addSavedTaskView(views: readonly SavedTaskView[], name: string, search: URLSearchParams | string, id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`): readonly SavedTaskView[] {
  const normalizedName = normalizeName(name);
  if (!normalizedName) return views;
  const existing = findSavedTaskViewByName(views, normalizedName);
  const view = { id: existing?.id ?? id, name: normalizedName, search: savedTaskViewSearch(search) };
  if (existing) return views.map(current => current === existing ? view : current);
  return views.length >= SAVED_TASK_VIEWS_MAX ? views : [...views, view];
}

export function removeSavedTaskView(views: readonly SavedTaskView[], id: string): readonly SavedTaskView[] {
  return views.filter(view => view.id !== id);
}
