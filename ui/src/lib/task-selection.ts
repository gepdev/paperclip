/**
 * Row selection and bulk changes of a task list.
 *
 * A selection belongs to one state of the list (its view, filters and search):
 * under another key it counts as empty, so a bulk action never reaches rows
 * the person selected in a list they no longer see.
 */
export interface TaskSelection {
  key: string;
  ids: ReadonlySet<string>;
}

const none: ReadonlySet<string> = new Set();
export const emptyTaskSelection: TaskSelection = { key: "", ids: none };

/** The selected tasks of the list as it is now: same list state, and still listed. */
export function currentTaskSelection(selection: TaskSelection, key: string, listedIds: Iterable<string>): ReadonlySet<string> {
  if (selection.key !== key || selection.ids.size === 0) return none;
  const current = new Set<string>();
  for (const id of listedIds) if (selection.ids.has(id)) current.add(id);
  return current.size ? current : none;
}

export function toggleTaskSelection(selected: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> {
  if (selected.has(id) === on) return selected;
  const next = new Set(selected);
  if (on) next.add(id); else next.delete(id);
  return next;
}

/** The header checkbox: add or remove every row of the list, keeping what else is selected. */
export function toggleAllTaskSelection(selected: ReadonlySet<string>, rowIds: readonly string[], on: boolean): ReadonlySet<string> {
  const next = new Set(selected);
  for (const id of rowIds) if (on) next.add(id); else next.delete(id);
  return next;
}

export function taskSelectionState(selected: ReadonlySet<string>, rowIds: readonly string[]): "none" | "some" | "all" {
  const count = rowIds.reduce((total, id) => total + (selected.has(id) ? 1 : 0), 0);
  return count === 0 ? "none" : count === rowIds.length ? "all" : "some";
}

/**
 * The statuses a bulk change may set. The others need more than a click:
 * in progress needs an assignee, blocked needs a blocker, and cancelling asks
 * what to do with the subtasks.
 */
export const BULK_TASK_STATUSES = ["backlog", "todo", "in_review", "done"] as const;
export type BulkTaskStatus = (typeof BULK_TASK_STATUSES)[number];

/** A bulk change of more tasks than this asks first: one click should not change a whole list or start that many runs. */
export const BULK_TASK_CONFIRM_ABOVE = 10;
export const bulkTaskChangeNeedsConfirmation = (count: number) => count > BULK_TASK_CONFIRM_ABOVE;

/** The words of that question. `status` and `assignee` are the labels the person chose from. */
export function bulkTaskConfirmation(count: number, change: { status: string } | { assignee: string; agent: boolean }): { title: string; description: string; confirm: string } {
  if ("status" in change) return { title: `Set ${count} tasks to ${change.status}?`, description: "Every selected task is changed. A bulk change has no undo.", confirm: "Set status" };
  return {
    title: `Assign ${count} tasks to ${change.assignee}?`,
    description: `${change.agent ? "Each assigned task can start a run of this agent. " : ""}Tasks with a run in progress are skipped. A bulk change has no undo.`,
    confirm: "Assign",
  };
}

export interface BulkTaskResult {
  changed: string[];
  failed: string[];
  skipped: string[];
  /** The first failure's message, to tell the person why. */
  error: string | null;
}

/**
 * Apply one change to each task with the single-task call, a few at a time.
 * One task's failure does not stop the others. `skip` leaves a task untouched.
 */
export async function runBulkTaskChange(
  ids: readonly string[],
  change: (id: string) => Promise<unknown>,
  { skip, concurrency = 4 }: { skip?: (id: string) => boolean; concurrency?: number } = {},
): Promise<BulkTaskResult> {
  const result: BulkTaskResult = { changed: [], failed: [], skipped: [], error: null };
  const outcome = new Map<string, "changed" | "failed">();
  const queue = ids.filter(id => !skip?.(id));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (next < queue.length) {
      const id = queue[next++];
      try {
        await change(id);
        outcome.set(id, "changed");
      } catch (error) {
        outcome.set(id, "failed");
        result.error ??= error instanceof Error ? error.message : String(error);
      }
    }
  }));
  for (const id of ids) result[outcome.get(id) ?? "skipped"].push(id);
  return result;
}

const tasks = (count: number) => `${count} ${count === 1 ? "task" : "tasks"}`;

/** What a bulk change did, in the words of a toast. */
export function bulkTaskResultMessage(result: BulkTaskResult, skippedReason: string): { title: string; body?: string; tone: "success" | "warn" | "error" } {
  const left = result.failed.length + result.skipped.length;
  const body = [
    result.failed.length ? `${result.failed.length} failed${result.error ? `: ${result.error}` : ""}.` : "",
    result.skipped.length ? `${result.skipped.length} skipped: ${skippedReason}.` : "",
    left ? `${left === 1 ? "It stays" : "They stay"} selected.` : "",
  ].filter(Boolean).join(" ");
  return {
    title: left ? `${result.changed.length} of ${tasks(result.changed.length + left)} changed` : `${tasks(result.changed.length)} changed`,
    ...(body ? { body } : {}),
    tone: result.failed.length ? (result.changed.length ? "warn" : "error") : result.skipped.length ? "warn" : "success",
  };
}
