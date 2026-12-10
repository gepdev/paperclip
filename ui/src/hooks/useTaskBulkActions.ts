import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { issuesApi } from "@/api/issues";
import { useToastActions } from "@/context/ToastContext";
import { parseAssigneeValue } from "@/lib/assignees";
import { queryKeys } from "@/lib/queryKeys";
import { bulkTaskResultMessage, runBulkTaskChange, type BulkTaskStatus } from "@/lib/task-selection";

/**
 * Bulk changes of the selected tasks: the single task update, once per task.
 * Tasks that did not change stay selected, a toast says how many did, and the
 * list refreshes through the invalidation a single change uses.
 */
export function useTaskBulkActions({ companyId, selectedIds, liveIssueIds, onSelectionChange }: {
  companyId: string | null;
  selectedIds: ReadonlySet<string>;
  /** Tasks with a live run. Reassigning one interrupts its run, which the task page confirms first, so a bulk assignment leaves them alone. */
  liveIssueIds: ReadonlySet<string>;
  onSelectionChange: (ids: ReadonlySet<string>) => void;
}) {
  const client = useQueryClient();
  const { pushToast } = useToastActions();
  const [busy, setBusy] = useState(false);
  const run = async (change: (id: string) => Promise<unknown>, skip?: (id: string) => boolean) => {
    if (busy || !companyId || selectedIds.size === 0) return;
    setBusy(true);
    try {
      const result = await runBulkTaskChange([...selectedIds], change, { skip });
      onSelectionChange(new Set([...result.failed, ...result.skipped]));
      pushToast(bulkTaskResultMessage(result, "a run is in progress"));
    } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey: queryKeys.issues.list(companyId) });
      void client.invalidateQueries({ queryKey: queryKeys.attention(companyId) });
    }
  };
  return {
    busy,
    setStatus: (status: BulkTaskStatus) => run(id => issuesApi.update(id, { status })),
    assign: (assignee: string) => run(id => issuesApi.update(id, { ...parseAssigneeValue(assignee) }), id => liveIssueIds.has(id)),
  };
}
