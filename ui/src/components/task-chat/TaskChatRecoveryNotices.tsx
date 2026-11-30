import { useMemo, type ComponentProps } from "react";
import type { IssueChatThread } from "@/components/IssueChatThread";
import { IssueBlockedNotice } from "@/components/IssueBlockedNotice";
import { IssueRecoveryActionCard } from "@/components/IssueRecoveryActionCard";
import { useCurrentWorkspaceRetry } from "@/components/WorkspaceBaseRefRecovery";

type ThreadProps = ComponentProps<typeof IssueChatThread>;

/**
 * The recovery control and the "why is nothing running" notice of the classic
 * thread, for the task chat. Without the card a recovery action can only be
 * resolved from the classic interface, which the Coordinator never shows.
 */
export function TaskChatRecoveryNotices({ thread, hasLiveRun, showBlockedNotice }: {
  thread: ThreadProps;
  /** A run on this task is queued or running right now. */
  hasLiveRun: boolean;
  /** False where the thread already names the blockers itself. */
  showBlockedNotice: boolean;
}) {
  const workspaceRetry = useCurrentWorkspaceRetry();
  const { recoveryAction, successfulRunHandoff, blockedBy, issueId, liveIssueIds, agentMap } = thread;
  const unresolvedBlockers = useMemo(
    () => (blockedBy ?? []).filter((blocker) => blocker.status !== "done" && blocker.status !== "cancelled"),
    [blockedBy],
  );
  // A run that started after the task was fetched quiets the handoff warning
  // without waiting for a refetch.
  const handoff = useMemo(() => {
    if (!successfulRunHandoff || successfulRunHandoff.hasLiveContinuation) return successfulRunHandoff ?? null;
    return hasLiveRun || Boolean(issueId && liveIssueIds?.has(issueId))
      ? { ...successfulRunHandoff, hasLiveContinuation: true }
      : successfulRunHandoff;
  }, [successfulRunHandoff, hasLiveRun, issueId, liveIssueIds]);

  return (
    <div data-testid="task-chat-recovery-notices" className="space-y-2 empty:hidden">
      {recoveryAction && !workspaceRetry ? (
        <IssueRecoveryActionCard
          action={recoveryAction}
          agentMap={agentMap}
          scheduledRetry={thread.scheduledRetry}
          onResolve={thread.onResolveRecoveryAction}
          onReissueIsolated={thread.onReissueIsolatedRecoveryAction}
          reissuePending={thread.reissueIsolatedRecoveryActionPending}
          onReconcileForward={thread.onReconcileForwardRecoveryAction}
          onBreakGlassOverride={thread.onBreakGlassOverrideRecoveryAction}
          onQuarantineRestore={thread.onQuarantineRestoreRecoveryAction}
          quarantineRestorePending={thread.quarantineRestoreRecoveryActionPending}
          canBreakGlass={thread.canBreakGlassRecoveryAction}
          reconcilePending={thread.reconcileRecoveryActionPending}
          canFalsePositive={thread.canFalsePositiveRecoveryAction}
        />
      ) : null}
      {showBlockedNotice ? (
        <IssueBlockedNotice
          issueId={issueId}
          issueStatus={thread.issueStatus}
          blockers={unresolvedBlockers}
          allBlockers={blockedBy}
          liveIssueIds={liveIssueIds}
          blockerAttention={thread.blockerAttention}
          successfulRunHandoff={recoveryAction ? null : handoff}
          scheduledRetry={thread.scheduledRetry}
          agentName={successfulRunHandoff?.assigneeAgentId ? (agentMap?.get(successfulRunHandoff.assigneeAgentId)?.name ?? null) : null}
        />
      ) : null}
    </div>
  );
}
