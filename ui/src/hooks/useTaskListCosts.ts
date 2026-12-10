import { useQueries } from "@tanstack/react-query";
import { ISSUE_COST_SUMMARIES_MAX_IDS } from "@paperclipai/shared";
import { issuesApi } from "@/api/issues";
import { queryKeys } from "@/lib/queryKeys";
import { chunkTaskCostIds } from "@/lib/task-list";

/** Ledger cost in cents of the loaded tasks, read only while a list shows its Cost column. */
export function useTaskListCosts(companyId: string | null, issueIds: readonly string[], enabled: boolean) {
  const chunks = enabled && companyId ? chunkTaskCostIds(issueIds, ISSUE_COST_SUMMARIES_MAX_IDS) : [];
  const reads = useQueries({ queries: chunks.map(ids => ({
    queryKey: queryKeys.issues.treeCosts(companyId!, ids),
    queryFn: ({ signal }: { signal: AbortSignal }) => issuesApi.listTreeCosts(companyId!, ids, { signal }),
    staleTime: 60_000,
  })) });
  const byId = new Map<string, number>();
  for (const read of reads) for (const row of read.data ?? []) byId.set(row.issueId, row.costCents);
  return { byId, error: reads.find(read => read.error)?.error ?? null, retry: () => { for (const read of reads) if (read.error) void read.refetch(); } };
}
