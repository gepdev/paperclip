import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import type { AttentionItem } from "@paperclipai/shared";
import { attentionApi } from "@/api/attention";
import { inboxDismissalsApi } from "@/api/inboxDismissals";
import { Button } from "@/components/ui/button";
import { attentionDetailLine } from "@/lib/attention";
import { queryKeys } from "@/lib/queryKeys";
import { cn } from "@/lib/utils";

export const coordinatorDismissedQueryKey = (companyId: string) => [...queryKeys.attention(companyId), "coordinator", "dismissed"] as const;

/** Every read that a dismissal or its restore changes: the feed and its counts, and the classic views. */
export function invalidateDismissalReads(queryClient: ReturnType<typeof useQueryClient>, companyId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.attention(companyId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.inboxDismissals(companyId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.sidebarBadges(companyId) }),
  ]);
}

/**
 * The way back for a dismissed card. A dismissal hides an item until something
 * new happens on it, and the agent behind it may be waiting all that time, so
 * the Inbox keeps a place where the item can be found and restored. It is read
 * only when opened.
 */
export function CoordinatorDismissedItems({ companyId }: { companyId: string }) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const dismissed = useQuery({
    queryKey: coordinatorDismissedQueryKey(companyId),
    queryFn: () => attentionApi.list(companyId, { all: true, includeDismissed: true }),
    select: (feed) => feed.items.filter((item) => item.dismissal?.isActive),
    enabled: open,
  });
  const restore = useMutation({
    mutationFn: (item: AttentionItem) => inboxDismissalsApi.restore(companyId, item.dismissalKey),
    onSettled: () => invalidateDismissalReads(queryClient, companyId),
  });
  return <section className="space-y-3" aria-label="Dismissed">
    <Button variant="ghost" aria-expanded={open} onClick={() => setOpen(value => !value)} className="text-muted-foreground">
      <ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} />Dismissed
    </Button>
    {open && dismissed.isPending ? <p role="status" className="px-1 text-sm text-muted-foreground">Loading dismissed items…</p> : null}
    {open && dismissed.isError ? <p role="alert" className="px-1 text-sm text-muted-foreground">Dismissed items could not be loaded. <button className="underline" onClick={() => void dismissed.refetch()}>Retry</button></p> : null}
    {open && dismissed.data && !dismissed.data.length ? <p className="px-1 text-sm text-muted-foreground">Nothing is dismissed.</p> : null}
    {open ? dismissed.data?.map((item) => <div key={item.id} className="coordinator-decision-receipt justify-between">
      <div className="min-w-0 space-y-1">
        <p className="truncate text-sm font-medium">{item.subject.title ?? item.whyNow}</p>
        <p className="truncate text-xs text-muted-foreground">{[item.relatedIssue?.identifier, attentionDetailLine(item)].filter(Boolean).join(" · ") || item.whyNow}</p>
      </div>
      <Button variant="outline" size="sm" disabled={restore.isPending} onClick={() => restore.mutate(item)}>Restore</Button>
    </div>) : null}
  </section>;
}
