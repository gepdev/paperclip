import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import type { AttentionItem } from "@paperclipai/shared";
import { approvalsApi } from "@/api/approvals";
import { Button } from "@/components/ui/button";
import { useToastActions } from "@/context/ToastContext";
import { queryKeys } from "@/lib/queryKeys";

/**
 * A plain board approval says everything it asks in its title and summary,
 * which the card already shows, so it can be answered there. A hire, a
 * strategy or a budget override carries a payload the card does not show, and
 * keeps opening its own page.
 */
export function isCardApproval(item: AttentionItem): boolean {
  return item.sourceKind === "approval"
    && item.subject.status === "pending"
    && item.subject.metadata?.type === "request_board_approval";
}

export function ApprovalInlineActions({ approvalId, companyId, onOpen, onResolved }: {
  approvalId: string;
  companyId: string;
  /** Opens the approval's own page; absent when it has none. */
  onOpen?: () => void;
  onResolved: () => void;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const decide = useMutation({
    mutationFn: (action: "approve" | "reject") =>
      action === "approve" ? approvalsApi.approve(approvalId) : approvalsApi.reject(approvalId),
    onSuccess: (_approval, action) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.attention(companyId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.approvals.list(companyId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.approvals.detail(approvalId) });
      pushToast({ title: action === "approve" ? "Approved" : "Rejected", tone: "success" });
      onResolved();
    },
    onError: (error) => {
      pushToast({
        title: "Could not record the decision",
        body: error instanceof Error ? error.message : "Please try again.",
        tone: "error",
      });
    },
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button disabled={decide.isPending} onClick={() => decide.mutate("approve")}>Approve</Button>
      <Button variant="outline" disabled={decide.isPending} onClick={() => decide.mutate("reject")}>Reject</Button>
      {onOpen ? <Button variant="ghost" onClick={onOpen}>Open to review<ArrowUpRight className="size-4" /></Button> : null}
    </div>
  );
}
