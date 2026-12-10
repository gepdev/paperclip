import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { heartbeatRunEvents, heartbeatRuns, issueRecoveryActions, nativeRunFinalizations, type Db } from "@paperclipai/db";
import { canonicalExecutionUuid } from "./execution-identity.js";
import { executionStartedEventPredicate } from "./pre-dispatch-execution-evidence.js";
import { requestedRunCancellation } from "./run-cancellation.js";
import { LEGACY_WORKSPACE_RECOVERY_SCHEMA } from "./workspace-restore-recovery-state.js";

type Run = typeof heartbeatRuns.$inferSelect;

export const SUPPRESSED_DISPOSITION_REPAIR_CODE = "legacy_disposition_repair_suppressed";

/**
 * The dispatch gate cancelled a disposition repair in place of dispatching it:
 * between its queueing and its dispatch the task gained a disposition, an
 * owner change or a gate (`legacyRepairDispatchBlock`).
 *
 * The run is already `running` under a controller lease, so it is not a
 * never-started dispatch cancellation (`noRetainedExecutionPredicate`). The
 * proof that no provider work happened is the one a shutdown before dispatch
 * carries (`legacyShutdownBeforeDispatchCondition`):
 * - `budgetDispatch.handedOffAt`: the dispatch gate writes it under the run
 *   lock before it calls the adapter, and the repair check runs before that gate.
 * - No process identity and no execution-start event.
 * Rows with any native, remote-workspace or file-recovery obligation stay with
 * their own recovery.
 */
function suppressedDispositionRepairCondition() {
  return and(
    eq(heartbeatRuns.runtimeMode, "legacy"),
    eq(heartbeatRuns.status, "cancelled"),
    eq(heartbeatRuns.errorCode, SUPPRESSED_DISPOSITION_REPAIR_CODE),
    isNotNull(heartbeatRuns.finishedAt),
    isNull(heartbeatRuns.processPid), isNull(heartbeatRuns.processGroupId), isNull(heartbeatRuns.processStartedAt),
    isNull(heartbeatRuns.nativeIssueId), isNull(heartbeatRuns.nativeSessionId), isNull(heartbeatRuns.sessionIdAfter),
    sql`${heartbeatRuns.usageJson}#>'{budgetDispatch,handedOffAt}' is null`,
    sql`coalesce(${heartbeatRuns.resultJson}#>'{executionRecovery,providerWorkStarted}', 'false'::jsonb) = 'false'::jsonb`,
    sql`${heartbeatRuns.resultJson}->'workspaceRestoreFailure' is null`,
    sql`${heartbeatRuns.resultJson}->'workspaceRestoreRecovery' is null`,
    sql`not (coalesce(${heartbeatRuns.runnerProfileJson}, '{}'::jsonb) ?| array[
      'nativeExecutionInput', 'nativeWorkspaceSync', 'remoteWorkspace', 'nativeWorkspaceFinalizationOwner', 'sessionCheckpoint'])`,
    sql`not exists (select 1 from ${nativeRunFinalizations}
      where ${nativeRunFinalizations.companyId} = ${heartbeatRuns.companyId} and ${nativeRunFinalizations.runId} = ${heartbeatRuns.id})`,
    sql`not exists (select 1 from ${heartbeatRunEvents}
      where ${and(eq(heartbeatRunEvents.companyId, heartbeatRuns.companyId),
        eq(heartbeatRunEvents.runId, heartbeatRuns.id), executionStartedEventPredicate())})`,
  )!;
}

/** What the dispatch gate records with the cancellation: the control plane
 * decided it, and the adapter was never called. */
export function suppressedDispositionRepairResult(run: Pick<Run, "resultJson">, reason: string): Record<string, unknown> {
  return {
    executionRecovery: { kind: "bootstrap", providerWorkStarted: false },
    cancellation: requestedRunCancellation(run.resultJson, `Disposition repair suppressed: ${reason}`),
  };
}

export async function isSuppressedDispositionRepairVerified(db: Db,
  run: Pick<Run, "id" | "companyId" | "errorCode" | "runtimeMode">): Promise<boolean> {
  if (run.errorCode !== SUPPRESSED_DISPOSITION_REPAIR_CODE || run.runtimeMode !== "legacy") return false;
  const [verified] = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(and(
    eq(heartbeatRuns.companyId, run.companyId), eq(heartbeatRuns.id, run.id), suppressedDispositionRepairCondition(),
  )).limit(1);
  return Boolean(verified);
}

/** Holds recorded before the classifier knew this cancellation carry the same
 * row proof. Their audit rows stay; they no longer block the task. */
export function suppressedDispositionRepairRecoveryActionPredicate() {
  return sql`(${issueRecoveryActions.cause} = 'legacy_execution_requires_reconciliation'
    and coalesce(${issueRecoveryActions.evidence}->>'workspaceRestoreFailure', '') <> 'restore_unsafe_archive'
    and coalesce(${issueRecoveryActions.evidence}->'workspaceRestoreRecovery'->>'schema', '') <> ${LEGACY_WORKSPACE_RECOVERY_SCHEMA}
    and exists (select 1 from ${heartbeatRuns}
      where ${heartbeatRuns.companyId} = ${issueRecoveryActions.companyId}
        and ${heartbeatRuns.id} = ${canonicalExecutionUuid(sql`coalesce(${issueRecoveryActions.evidence}->>'runId', ${issueRecoveryActions.evidence}->>'sourceRunId')`)}
        and ${issueRecoveryActions.sourceIssueId} = ${canonicalExecutionUuid(sql`${heartbeatRuns.contextSnapshot}->>'issueId'`)}
        and ${suppressedDispositionRepairCondition()}))`;
}
