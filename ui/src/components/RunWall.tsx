import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Square } from "lucide-react";
import type { TranscriptEntry } from "../adapters";
import { agentsApi } from "../api/agents";
import { ApiError } from "../api/client";
import { heartbeatsApi, type LiveRunForIssue } from "../api/heartbeats";
import { issuesApi } from "../api/issues";
import { useToastActions } from "../context/ToastContext";
import { usePublishSharedQueryData, useSharedPollingQuery } from "../hooks/useSharedPolling";
import { canStopRun, useStopRun } from "../hooks/useStopRun";
import { taskRetryNotStartedReason } from "../hooks/useTaskRetry";
import { usePageVisibility } from "../lib/page-visibility";
import { queryKeys } from "../lib/queryKeys";
import { canRetryRun, isLiveRun, nextWallSlots, type WallSlot } from "../lib/run-wall";
import { cn, formatDateTime } from "../lib/utils";
import { createUuid } from "../lib/uuid";
import { AgentRunCard } from "./ActiveAgentsPanel";
import { useLiveRunTranscripts } from "./transcript/useLiveRunTranscripts";
import { Button } from "./ui/button";

export const RUN_WALL_RUN_LIMIT = 50;
// What a tile reads of its run: the budget of the run card's transcript mode.
const TILE_LOG_POLL_INTERVAL_MS = 15_000;
const TILE_LOG_READ_LIMIT_BYTES = 64_000;
const TILE_MAX_CHUNKS = 40;
const EMPTY_RUNS: LiveRunForIssue[] = [];
const EMPTY_TRANSCRIPT: TranscriptEntry[] = [];

/**
 * The runs in progress as tiles with their live transcripts, and the recent
 * runs below as compact cards. A tile reads its transcript only while it is
 * on screen in a visible tab.
 */
export function RunWall({ companyId }: { companyId: string }) {
  // The places on the wall belong to one company.
  return <CompanyRunWall key={companyId} companyId={companyId} />;
}

function CompanyRunWall({ companyId }: { companyId: string }) {
  const liveRunsQueryKey = [...queryKeys.liveRuns(companyId), "run-wall", RUN_WALL_RUN_LIMIT] as const;
  const sharedLiveRuns = useSharedPollingQuery({
    companyId,
    resourceKey: `live-runs:run-wall:${RUN_WALL_RUN_LIMIT}`,
    queryKey: liveRunsQueryKey,
    leaderOnly: true,
  });
  const { data: liveRuns, dataUpdatedAt: liveRunsUpdatedAt } = useQuery({
    queryKey: liveRunsQueryKey,
    queryFn: () => heartbeatsApi.liveRunsForCompany(companyId, { minCount: RUN_WALL_RUN_LIMIT, limit: RUN_WALL_RUN_LIMIT }),
    enabled: sharedLiveRuns.enabled,
  });
  usePublishSharedQueryData(sharedLiveRuns, liveRuns, liveRunsUpdatedAt);

  const runs = liveRuns ?? EMPTY_RUNS;
  const runById = useMemo(() => new Map(runs.map((run) => [run.id, run])), [runs]);

  const gridRef = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<readonly WallSlot[]>([]);
  useLayoutEffect(() => {
    if (!liveRuns) return;
    // A tile the person points at or works in is not handed to another run.
    const pinned = new Set<string>();
    for (const tile of gridRef.current?.querySelectorAll<HTMLElement>("[data-wall-run]:hover, [data-wall-run]:focus-within") ?? []) {
      pinned.add(tile.dataset.wallRun!);
    }
    setSlots((previous) => nextWallSlots(previous, liveRuns.filter(isLiveRun).map((run) => run.id), Date.now(), pinned));
  }, [liveRuns]);

  const liveCount = slots.filter((slot) => slot.endedAt === null).length;
  const endedCount = slots.length - liveCount;
  const recentRuns = useMemo(() => {
    const onWall = new Set(slots.map((slot) => slot.runId));
    return runs.filter((run) => !isLiveRun(run) && !onWall.has(run.id));
  }, [runs, slots]);

  return (
    <div className="space-y-6">
      <section aria-label="Runs in progress">
        <div className="mb-3 flex min-h-6 items-center justify-between gap-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            In progress · {liveCount}
          </h3>
          {endedCount > 0 && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setSlots((previous) => previous.filter((slot) => slot.endedAt === null))}
            >
              Clear {endedCount} ended
            </Button>
          )}
        </div>
        {slots.length > 0 ? (
          <div ref={gridRef} className="run-wall-grid">
            {slots.map((slot) => (
              <RunWallTile
                key={slot.runId}
                companyId={companyId}
                listedRun={runById.get(slot.runId)}
                runs={runs}
                ended={slot.endedAt !== null}
              />
            ))}
          </div>
        ) : liveRuns ? (
          <div className="rounded-xl border border-border p-4">
            <p className="text-sm text-muted-foreground">No run is in progress.</p>
          </div>
        ) : null}
      </section>

      {recentRuns.length > 0 && (
        <section aria-label="Recent runs">
          <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Recent</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
            {recentRuns.map((run) => (
              <RecentRunCard key={run.id} companyId={companyId} run={run} runs={runs} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function useRunIssue(run: LiveRunForIssue) {
  return useQuery({
    queryKey: queryKeys.issues.detail(run.issueId ?? "none"),
    queryFn: () => issuesApi.get(run.issueId!),
    enabled: !!run.issueId,
    staleTime: 30_000,
  });
}

function RunWallTile({
  companyId,
  listedRun,
  runs,
  ended,
}: {
  companyId: string;
  /** The run as the list has it; missing once the run has ended and left the recent runs the list returns. */
  listedRun: LiveRunForIssue | undefined;
  runs: readonly LiveRunForIssue[];
  ended: boolean;
}) {
  const lastListedRun = useRef(listedRun);
  if (listedRun) lastListedRun.current = listedRun;
  const knownRun = lastListedRun.current!;
  // A long run that ends can already be older than the recent runs the list returns: read how it ended.
  const { data: endedRun } = useQuery({
    queryKey: queryKeys.runDetail(knownRun.id),
    queryFn: () => heartbeatsApi.get(knownRun.id),
    enabled: ended && !listedRun && !knownRun.redacted,
  });
  const run = useMemo<LiveRunForIssue>(() => {
    if (listedRun || !endedRun) return knownRun;
    const finishedAt = endedRun.finishedAt ? new Date(endedRun.finishedAt).toISOString() : null;
    return { ...knownRun, status: endedRun.status, finishedAt, execution: endedRun.execution };
  }, [listedRun, endedRun, knownRun]);
  const issue = useRunIssue(run);

  const tileRef = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(false);
  // The transcript surface is the costly part of a tile: it is built when the tile first comes on screen.
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const tile = tileRef.current;
    const update = (isOnScreen: boolean) => {
      setOnScreen(isOnScreen);
      if (isOnScreen) setSeen(true);
    };
    if (!tile || typeof IntersectionObserver === "undefined") {
      update(true);
      return;
    }
    // A tile that only touches the edge of the screen counts as on screen without the margin.
    const observer = new IntersectionObserver((entries) => update(entries[entries.length - 1]!.isIntersecting), { rootMargin: "-1px" });
    observer.observe(tile);
    return () => observer.disconnect();
  }, []);

  // Off screen or in a hidden tab the tile hands the hook no run: it stops
  // reading, and a return later starts from the newest output instead of
  // fetching everything in between.
  const { visible } = usePageVisibility();
  const reading = onScreen && visible && !run.redacted;
  const transcriptRuns = useMemo(() => (reading ? [run] : EMPTY_RUNS), [reading, run]);
  const { transcriptByRun, hasOutputForRun } = useLiveRunTranscripts({
    runs: transcriptRuns,
    companyId,
    maxChunksPerRun: TILE_MAX_CHUNKS,
    logPollIntervalMs: TILE_LOG_POLL_INTERVAL_MS,
    logReadLimitBytes: TILE_LOG_READ_LIMIT_BYTES,
    enabled: reading,
  });
  // What the tile showed last stays on it while it does not read.
  const shown = useRef({ transcript: EMPTY_TRANSCRIPT, hasOutput: false });
  const transcript = transcriptByRun.get(run.id);
  if (transcript && transcript.length > 0) shown.current.transcript = transcript;
  if (hasOutputForRun(run.id)) shown.current.hasOutput = true;

  return (
    <div ref={tileRef} data-wall-run={run.id} className={cn("min-w-0", !run.redacted && "h-(--run-wall-tile-height)")}>
      <AgentRunCard
        companyId={companyId}
        run={run}
        issue={issue.data}
        issueLoadFailed={issue.isError}
        transcript={shown.current.transcript}
        hasOutput={shown.current.hasOutput}
        showTranscript={seen && !run.redacted}
        followOutput
        actions={
          run.redacted ? <span className="text-xs text-muted-foreground">You cannot open this run.</span>
          : !ended && canStopRun(run) ? <StopRunButton companyId={companyId} run={run} />
          : canRetryRun(run, runs) ? <RetryRunButton companyId={companyId} run={run} />
          : null
        }
      />
    </div>
  );
}

function RecentRunCard({ companyId, run, runs }: { companyId: string; run: LiveRunForIssue; runs: readonly LiveRunForIssue[] }) {
  const issue = useRunIssue(run);
  return (
    <AgentRunCard
      companyId={companyId}
      run={run}
      issue={issue.data}
      issueLoadFailed={issue.isError}
      actions={canRetryRun(run, runs) ? <RetryRunButton companyId={companyId} run={run} /> : null}
    />
  );
}

/**
 * Stop takes two clicks, like the two steps of "Stop a run…" in the command
 * palette: on a wall of tiles one stray click must not cut an agent's work.
 */
function StopRunButton({ companyId, run }: { companyId: string; run: LiveRunForIssue }) {
  const stopRun = useStopRun(companyId);
  const [armed, setArmed] = useState(false);
  if (stopRun.isPending || stopRun.isSuccess) {
    return <Button variant="ghost" size="xs" className="text-destructive" disabled>Stopping…</Button>;
  }
  if (!armed) {
    return (
      <Button variant="ghost" size="xs" className="text-destructive hover:text-destructive" onClick={() => setArmed(true)}>
        <Square className="fill-current" />
        Stop
      </Button>
    );
  }
  // "Keep running" takes the place of Stop, so a double click does not stop the run.
  return (
    <div
      className="flex items-center gap-1"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setArmed(false); }}
      onKeyDown={(event) => { if (event.key === "Escape") setArmed(false); }}
    >
      <Button variant="ghost" size="xs" autoFocus onClick={() => setArmed(false)}>Keep running</Button>
      <Button
        variant="destructive"
        size="xs"
        aria-label={`Stop the run of ${run.agentName}`}
        onClick={() => stopRun.mutate(run)}
      >
        Stop run
      </Button>
    </div>
  );
}

/**
 * The board's own retry, as the Inbox offers it on a failed run: the task's
 * Retry for a run that works on a task, a new wake of the agent for one that
 * does not.
 */
function RetryRunButton({ companyId, run }: { companyId: string; run: LiveRunForIssue }) {
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const idempotencyKey = useRef<string | null>(null);
  const retryRun = useMutation({
    /** Resolves to the time the server scheduled the new run for, or null when it starts now. */
    mutationFn: async (): Promise<string | null> => {
      if (!run.issueId) {
        await agentsApi.retryFailedRun(run.agentId, run.id, companyId);
        return null;
      }
      idempotencyKey.current ??= createUuid();
      const result = await issuesApi.retryTask(run.issueId, { idempotencyKey: idempotencyKey.current, observedRunId: run.id }).catch((error) => {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) idempotencyKey.current = null;
        throw error;
      });
      const notStarted = taskRetryNotStartedReason(result);
      if (notStarted) {
        idempotencyKey.current = null;
        throw new Error(notStarted);
      }
      return result.presentation?.state === "retry_scheduled" ? result.presentation.nextRetryAt : null;
    },
    onSuccess: (scheduledFor) => pushToast(scheduledFor
      ? { title: "Retry scheduled", body: `${run.agentName} · the run starts ${formatDateTime(scheduledFor, { includeYear: false })}`, tone: "success" }
      : { title: "Retry started", body: run.agentName, tone: "success" }),
    onError: (error) => {
      pushToast({
        title: "Run retry failed",
        body: error instanceof Error ? error.message : "Unable to retry run",
        tone: "error",
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.liveRuns(companyId) }),
  });
  return (
    <Button variant="ghost" size="xs" onClick={() => retryRun.mutate()} disabled={retryRun.isPending || retryRun.isSuccess}>
      <RotateCcw />
      {retryRun.isPending ? "Retrying…" : retryRun.isSuccess ? "Retry requested" : "Retry"}
    </Button>
  );
}
