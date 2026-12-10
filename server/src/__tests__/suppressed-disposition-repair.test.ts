import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  agentWakeupRequests, agents, companies, createDb, heartbeatRunEvents, heartbeatRuns, issueComments,
  issueRecoveryActions, issues,
} from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { getExecutionBlocker } from "../services/execution-blocker.js";
import { heartbeatService } from "../services/heartbeat.js";
import { legacyExecutionNeedsReconciliationWithEvidence, terminalizeLegacyExecution } from "../services/legacy-execution-recovery.js";
import { cancellationResultJson, readRunCancellation } from "../services/run-cancellation.js";
import { suppressedDispositionRepairResult } from "../services/suppressed-disposition-repair.js";
import { taskInterruptionPresentation } from "../services/task-interruption-presentation.js";

const support = await getEmbeddedPostgresTestSupport();
(support.supported ? describe : describe.skip)("suppressed disposition repair", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("suppressed-disposition-repair-");
    db = createDb(database.connectionString);
  }, 90_000);
  afterAll(async () => { await database?.cleanup(); });

  // The row the dispatch gate leaves: marked running under a controller lease,
  // then cancelled before the adapter was called.
  async function seed(input: { status?: string; withHistoricalHold?: boolean } = {}) {
    const companyId = randomUUID(), agentId = randomUUID(), issueId = randomUUID();
    const runId = randomUUID(), sourceRunId = randomUUID(), actionId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Suppressed repair", defaultResponsibleUserId: "board", issuePrefix: "S" + companyId.replaceAll("-", "") });
    await db.insert(agents).values({ id: agentId, companyId, name: "Worker", role: "engineer", adapterType: "claude_local", status: "idle", runtimeConfig: { heartbeat: { maxConcurrentRuns: 1 } } });
    await db.insert(issues).values({ id: issueId, companyId, title: "Answer the question", status: "in_review", assigneeAgentId: agentId });
    const finishedAt = new Date(Date.now() - 60_000);
    const [run] = await db.insert(heartbeatRuns).values({
      id: runId, companyId, agentId, issueId, runtimeMode: "legacy", status: input.status ?? "cancelled",
      errorCode: "legacy_disposition_repair_suppressed", error: "Disposition repair suppressed: recorded_disposition",
      startedAt: new Date(finishedAt.getTime() - 2_000), finishedAt, runtimeModeResolvedAt: finishedAt,
      controllerBootId: randomUUID(), executionStage: "settled",
      contextSnapshot: { issueId, taskId: issueId, wakeReason: "issue_disposition_repair", dispositionRepairSourceRunId: sourceRunId,
        legacyDispositionEpisode: { id: sourceRunId, attempt: 1, maxAttempts: 2 } },
      runnerProfileJson: { adapterDispatch: { adapterType: "claude_local" } },
      usageJson: { accountingProviderWorkStarted: false },
      resultJson: { cancellation: { source: "unknown", expected: false, initiator: { type: "system" },
        reason: "Execution stopped without a recorded cancellation request: Disposition repair suppressed: recorded_disposition",
        recordedAt: finishedAt.toISOString() } },
    }).returning();
    if (input.withHistoricalHold) await db.insert(issueRecoveryActions).values({
      id: actionId, companyId, sourceIssueId: issueId, kind: "active_run_watchdog",
      cause: "legacy_execution_requires_reconciliation", fingerprint: "legacy-execution:" + runId,
      status: "resolved", outcome: "blocked", ownerType: "board", returnOwnerAgentId: agentId,
      nextAction: "Automatic recovery stopped.",
      evidence: { runId, attempt: 1, originalFailureCode: "legacy_disposition_repair_suppressed",
        automaticRecovery: { runId, policy: "preserve_without_replay_v1", replay: "blocked", actionOutcome: "unknown" } },
    });
    return { companyId, agentId, issueId, runId, actionId, run };
  }

  it("records the gate's cancellation as an expected one with no provider work", () => {
    const patch = suppressedDispositionRepairResult({ resultJson: null }, "recorded_disposition");
    expect(patch.executionRecovery).toEqual({ kind: "bootstrap", providerWorkStarted: false });
    const result = cancellationResultJson({ status: "running", startedAt: new Date(), finishedAt: null, runtimeMode: "legacy",
      errorCode: null, error: null, resultJson: null }, "cancelled", patch, "legacy_disposition_repair_suppressed",
      "Disposition repair suppressed: recorded_disposition");
    expect(readRunCancellation(result)).toMatchObject({ source: "control_plane", expected: true, initiator: { type: "system" },
      reason: "Disposition repair suppressed: recorded_disposition" });
  });

  it("does not hold the task when the gate cancels the repair", async () => {
    const f = await seed({ status: "running" });
    await db.update(heartbeatRuns).set({ finishedAt: null, executionStage: "dispatching", resultJson: null }).where(eq(heartbeatRuns.id, f.runId));
    const [running] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, f.runId));
    const terminal = await terminalizeLegacyExecution({ db, run: running, status: "cancelled", reconcileIfNeeded: true, patch: {
      finishedAt: new Date(), errorCode: "legacy_disposition_repair_suppressed", error: "Disposition repair suppressed: recorded_disposition",
      resultJson: suppressedDispositionRepairResult(running, "recorded_disposition"),
    } });
    expect(terminal).toMatchObject({ status: "cancelled", errorCode: "legacy_disposition_repair_suppressed" });
    expect(await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.companyId, f.companyId))).toHaveLength(0);
    expect(await getExecutionBlocker(db, f.companyId, f.issueId)).toBeNull();
  });

  it("does not hold the task for a cancellation recorded before the receipt existed", async () => {
    const f = await seed();
    expect(await legacyExecutionNeedsReconciliationWithEvidence(db, f.run)).toBe(false);
    await terminalizeLegacyExecution({ db, run: f.run, status: "cancelled", reconcileIfNeeded: true });
    expect(await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.companyId, f.companyId))).toHaveLength(0);
  });

  it("recognizes a historical false hold without deleting its audit history", async () => {
    const f = await seed({ withHistoricalHold: true });
    expect(await getExecutionBlocker(db, f.companyId, f.issueId)).toBeNull();
    expect((await db.select().from(issueRecoveryActions).where(eq(issueRecoveryActions.id, f.actionId)))[0])
      .toMatchObject({ status: "resolved", outcome: "blocked", evidence: { automaticRecovery: { replay: "blocked" } } });
  });

  it("starts the saved answer through normal admission despite a historical hold", async () => {
    const f = await seed({ withHistoricalHold: true });
    await db.update(issues).set({ status: "in_progress" }).where(eq(issues.id, f.issueId));
    // Occupy the agent so admission cannot launch a provider in this test.
    await db.insert(heartbeatRuns).values({ companyId: f.companyId, agentId: f.agentId, status: "running" });
    const commentId = randomUUID(), queueId = randomUUID();
    await db.insert(issueComments).values({ id: commentId, companyId: f.companyId, issueId: f.issueId,
      authorType: "user", authorUserId: "board", body: "Here is the answer." });
    await db.insert(agentWakeupRequests).values({ id: queueId, companyId: f.companyId, agentId: f.agentId,
      source: "automation", reason: "issue_commented", status: "deferred_issue_execution",
      requestedByActorType: "user", requestedByActorId: "board", payload: { issueId: f.issueId, commentId,
        _paperclipWakeContext: { issueId: f.issueId, wakeReason: "issue_commented", wakeCommentId: commentId, wakeCommentIds: [commentId] } } });
    await heartbeatService(db).resumeQueuedRuns();
    const successors = await db.select().from(heartbeatRuns).where(and(
      eq(heartbeatRuns.companyId, f.companyId), eq(heartbeatRuns.status, "queued")));
    expect(successors).toHaveLength(1);
    expect(successors[0].contextSnapshot).toMatchObject({ issueId: f.issueId, wakeCommentIds: [commentId] });
    expect((await db.select().from(agentWakeupRequests).where(eq(agentWakeupRequests.id, queueId)))[0])
      .toMatchObject({ status: "queued", runId: successors[0].id });
  });

  it.each([false, true])("does not present the cancelled repair as a failed attempt (historical hold: %s)", async withHistoricalHold => {
    const f = await seed({ withHistoricalHold });
    const worked = randomUUID(), before = new Date(f.run.startedAt!.getTime() - 60_000);
    await db.insert(heartbeatRuns).values({ id: worked, companyId: f.companyId, agentId: f.agentId, issueId: f.issueId,
      runtimeMode: "legacy", status: "succeeded", createdAt: before, startedAt: before, finishedAt: f.run.startedAt,
      contextSnapshot: { issueId: f.issueId } });
    const [issue] = await db.select().from(issues).where(eq(issues.id, f.issueId));
    expect(await taskInterruptionPresentation(db, issue)).toMatchObject({ state: "resolved", canRetry: false, observedRunId: worked });
  });

  it.each(["foreign_run", "wrong_issue", "malformed_run", "workspace"])(
    "retains historical actions with %s evidence", async kind => {
      const f = await seed({ withHistoricalHold: true });
      let issueId = f.issueId;
      if (kind === "wrong_issue") {
        issueId = randomUUID();
        await db.insert(issues).values({ id: issueId, companyId: f.companyId, title: "Different source", status: "todo", assigneeAgentId: f.agentId });
        await db.update(issueRecoveryActions).set({ sourceIssueId: issueId }).where(eq(issueRecoveryActions.id, f.actionId));
      } else {
        const evidence = { runId: kind === "foreign_run" ? (await seed({ status: "failed" })).runId : kind === "malformed_run" ? "invalid-uuid" : f.runId,
          automaticRecovery: { replay: "blocked" }, ...(kind === "workspace" ? { workspaceRestoreFailure: "restore_unsafe_archive" } : {}) };
        await db.update(issueRecoveryActions).set({ evidence }).where(eq(issueRecoveryActions.id, f.actionId));
      }
      expect(await getExecutionBlocker(db, f.companyId, issueId)).toMatchObject({ recoveryActionId: f.actionId });
    },
  );

  it.each(["other_code", "handoff", "process", "process_group", "session", "native", "provider_work", "restore", "profile", "launch", "provider"])(
    "retains a hold with conflicting %s evidence", async kind => {
      const f = await seed({ withHistoricalHold: true });
      const patch = kind === "other_code" ? { errorCode: "cancelled" }
        : kind === "handoff" ? { usageJson: { budgetDispatch: { handedOffAt: new Date().toISOString() } } }
        : kind === "process" ? { processPid: 999999999 }
        : kind === "process_group" ? { processGroupId: 999999999 }
        : kind === "session" ? { sessionIdAfter: randomUUID() }
        : kind === "native" ? { nativeSessionId: randomUUID() }
        : kind === "provider_work" ? { resultJson: { ...f.run.resultJson, executionRecovery: { kind: "interrupted", providerWorkStarted: true } } }
        : kind === "restore" ? { resultJson: { ...f.run.resultJson, workspaceRestoreFailure: "restore_unsafe_archive" } }
        : kind === "profile" ? { runnerProfileJson: { nativeWorkspaceSync: { retained: true } } } : {};
      const run = Object.keys(patch).length
        ? (await db.update(heartbeatRuns).set(patch).where(eq(heartbeatRuns.id, f.runId)).returning())[0]
        : f.run;
      if (kind === "launch" || kind === "provider") await db.insert(heartbeatRunEvents).values({
        companyId: f.companyId, agentId: f.agentId, runId: f.runId, seq: 1,
        eventType: kind === "launch" ? "adapter.invoke" : "provider.event", stream: "system" });
      expect(await legacyExecutionNeedsReconciliationWithEvidence(db, run)).toBe(true);
      expect(await getExecutionBlocker(db, f.companyId, f.issueId)).toMatchObject({ recoveryActionId: f.actionId });
    },
  );
});
