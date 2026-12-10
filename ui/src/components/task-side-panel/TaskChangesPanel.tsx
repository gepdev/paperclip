import { useMemo, useRef, useState, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import type { Issue } from "@paperclipai/shared";
import { ChevronRight, MessageSquarePlus, RefreshCw } from "lucide-react";
import { getUIAdapter } from "@/adapters";
import { activityApi, type RunForIssue } from "@/api/activity";
import { agentsApi } from "@/api/agents";
import { ApiError } from "@/api/client";
import { heartbeatsApi } from "@/api/heartbeats";
import { instanceSettingsApi } from "@/api/instanceSettings";
import { TaskChatDiffCounts, TaskChatDiffView } from "@/components/task-chat/TaskChatDiffView";
import type { TaskChatWorkspaceChangeFile } from "@/components/task-chat/task-chat-model";
import { isTerminalRunStatus } from "@/components/task-chat/transcript-adapter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { queryKeys } from "@/lib/queryKeys";
import { Link } from "@/lib/router";
import {
  changeCommentBody,
  commentPath,
  commonDirectory,
  mergeTaskChanges,
  readRunTranscript,
  runChangedFiles,
  type TaskChangedFile,
  type TaskChangeRun,
} from "@/lib/task-changes";
import { cn, formatDateTime } from "@/lib/utils";

/** Runs read when the tab opens, newest first; earlier ones are read on request. */
const RUNS_READ_AT_ONCE = 25;
/** With more changed files than this, the diffs start closed. */
const OPEN_DIFFS_LIMIT = 5;

interface RunChanges {
  files: TaskChatWorkspaceChangeFile[];
  partial: boolean;
}

/** The lines of a diff that the person selected, as a range of one change's lines. */
interface SelectedLines {
  change: number;
  start: number;
  end: number;
}

/**
 * The selected rows of a diff inside `container`. `TaskChatDiffView` renders
 * one table row per diff line, in order, so a row's position is its line.
 */
function selectedDiffLines(container: HTMLElement | null): SelectedLines | null {
  const selection = window.getSelection();
  if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  for (const diff of container.querySelectorAll<HTMLElement>("[data-task-change]")) {
    const selected: number[] = [];
    for (const [index, row] of [...diff.querySelectorAll("tbody > tr")].entries()) {
      // The part of the selection that lies inside this row, if any.
      const inRow = range.cloneRange();
      const rowRange = document.createRange();
      rowRange.selectNodeContents(row);
      if (inRow.compareBoundaryPoints(Range.START_TO_START, rowRange) < 0) inRow.setStart(rowRange.startContainer, rowRange.startOffset);
      if (inRow.compareBoundaryPoints(Range.END_TO_END, rowRange) > 0) inRow.setEnd(rowRange.endContainer, rowRange.endOffset);
      if (!inRow.collapsed && inRow.toString().length > 0) selected.push(index);
    }
    if (selected.length > 0) {
      return { change: Number(diff.dataset.taskChange), start: selected[0]!, end: selected.at(-1)! };
    }
  }
  return null;
}

function ChangedFile({
  file,
  root,
  open,
  onToggle,
  agentNames,
  onAddComment,
}: {
  file: TaskChangedFile;
  /** The directory all changed files share; the row shows the path below it. */
  root: string;
  open: boolean;
  onToggle: () => void;
  agentNames: ReadonlyMap<string, string>;
  onAddComment?: (body: string) => Promise<void>;
}) {
  const diffsRef = useRef<HTMLDivElement>(null);
  const selectionRef = useRef<SelectedLines | null>(null);
  const [comment, setComment] = useState<{ quote: SelectedLines | null } | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shownPath = file.path.slice(root.length);
  const slash = shownPath.lastIndexOf("/");
  const quotedChange = comment?.quote ? file.changes[comment.quote.change] : undefined;

  async function send() {
    if (!onAddComment || !note.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      await onAddComment(changeCommentBody({
        path: commentPath(file.path, root),
        note,
        quote: comment?.quote && quotedChange
          ? { lines: quotedChange.lines, start: comment.quote.start, end: comment.quote.end }
          : null,
      }));
      setComment(null);
      setNote("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The comment could not be sent.");
    } finally {
      setSending(false);
    }
  }

  return (
    <li className="flex min-w-0 flex-col" data-testid="task-changes-file">
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-2 py-1 text-left text-xs hover:bg-muted/60"
          onClick={onToggle}
        >
          <ChevronRight
            aria-hidden
            className={cn("h-3 w-3 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", open && "rotate-90")}
          />
          <span className="flex min-w-0 flex-1 font-mono" title={file.path}>
            <span className="truncate text-muted-foreground">{shownPath.slice(0, slash + 1)}</span>
            <span className="shrink-0 text-foreground">{shownPath.slice(slash + 1)}</span>
          </span>
          {file.created || file.deleted ? (
            <span className="shrink-0 text-(length:--text-micro) text-muted-foreground">
              {file.deleted ? "deleted" : "new"}
            </span>
          ) : null}
          <TaskChatDiffCounts added={file.additions} removed={file.deletions} />
        </button>
        {onAddComment ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="shrink-0 text-muted-foreground hover:text-foreground"
            aria-label={`Comment on ${shownPath}`}
            title="Comment to the agent. Select lines in the diff first to quote them."
            // Read the selection before the press can clear it.
            onPointerDown={() => { selectionRef.current = selectedDiffLines(diffsRef.current); }}
            onClick={() => {
              setComment({ quote: selectionRef.current });
              selectionRef.current = null;
            }}
          >
            <MessageSquarePlus aria-hidden />
          </Button>
        ) : null}
      </div>
      {comment ? (
        <form
          className="ml-7 mt-1 flex flex-col gap-2"
          aria-label={`Comment on ${shownPath}`}
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          {comment.quote && quotedChange ? (
            <TaskChatDiffView lines={quotedChange.lines.slice(comment.quote.start, comment.quote.end + 1)} />
          ) : (
            <p className="text-xs text-muted-foreground">
              The comment names this file. To quote lines, select them in the diff, then press the comment button.
            </p>
          )}
          <Textarea
            autoFocus
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="What should the agent change?"
            aria-label="Comment to the agent"
          />
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setComment(null)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={!note.trim() || sending}>
              {sending ? "Sending…" : "Send comment"}
            </Button>
          </div>
        </form>
      ) : null}
      {open ? (
        <div ref={diffsRef} className="ml-7 mt-1 flex min-w-0 flex-col gap-2">
          {file.changes.map((change, index) => (
            <div key={`${change.run.runId}:${index}`} className="flex min-w-0 flex-col gap-1" data-task-change={index}>
              <RunLabel run={change.run} agentNames={agentNames} />
              {change.binary ? (
                <p className="text-xs text-muted-foreground">Binary file; text diff is unavailable.</p>
              ) : change.lines.length > 0 ? (
                <TaskChatDiffView lines={change.lines} truncated={change.truncated} />
              ) : (
                <p className="text-xs text-muted-foreground">This patch is too large to show here.</p>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </li>
  );
}

function RunLabel({ run, agentNames }: { run: TaskChangeRun; agentNames: ReadonlyMap<string, string> }) {
  const label = [
    (run.agentId && agentNames.get(run.agentId)) || `Run ${run.runId.slice(0, 8)}`,
    run.at ? formatDateTime(run.at) : null,
  ].filter(Boolean).join(" · ");
  return run.agentId ? (
    <Link
      to={`/agents/${run.agentId}/runs/${run.runId}`}
      className="self-start text-(length:--text-micro) text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
    >
      {label}
    </Link>
  ) : (
    <span className="text-(length:--text-micro) text-muted-foreground">{label}</span>
  );
}

/**
 * The Changes tab of the task side panel: the files the task's runs changed,
 * each with its diffs in the order they happened, and the task's evidence.
 * Everything it reads, it reads when the tab is open.
 */
export default function TaskChangesPanel({
  issue,
  evidence,
  onAddComment,
}: {
  issue: Issue;
  /** The task's work products, documents and files, as the Artifacts tab shows them. */
  evidence: ReactNode;
  /** Sends an ordinary task comment; without it the tab is read-only. */
  onAddComment?: (body: string) => Promise<void>;
}) {
  const [runLimit, setRunLimit] = useState(RUNS_READ_AT_ONCE);
  const [openPaths, setOpenPaths] = useState<ReadonlySet<string> | null>(null);
  const runsQuery = useQuery({
    queryKey: queryKeys.issues.runs(issue.id),
    queryFn: () => activityApi.runsForIssue(issue.id),
  });
  const { data: agents } = useQuery({
    queryKey: queryKeys.agents.list(issue.companyId),
    queryFn: () => agentsApi.list(issue.companyId),
  });
  const generalSettings = useQuery({
    queryKey: queryKeys.instance.generalSettings,
    queryFn: () => instanceSettingsApi.getGeneral(),
  });
  const censorUsernameInLogs = generalSettings.data?.censorUsernameInLogs === true;

  // Only a run that started has a transcript; a run known to have an empty log has nothing to read.
  const readableRuns = useMemo(
    () => (runsQuery.data ?? [])
      .filter((run) => (run.status === "running" || isTerminalRunStatus(run.status)) && run.logBytes !== 0)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
    [runsQuery.data],
  );
  const runs = useMemo(() => readableRuns.slice(-runLimit), [readableRuns, runLimit]);
  const earlierRuns = readableRuns.length - runs.length;

  const changeQueries = useQueries({
    queries: runs.map((run: RunForIssue) => ({
      queryKey: ["task-changes", issue.id, run.runId, run.status, censorUsernameInLogs] as const,
      queryFn: async ({ signal }: { signal: AbortSignal }): Promise<RunChanges> => {
        try {
          const { entries, partial } = await readRunTranscript(
            run,
            getUIAdapter(run.adapterType),
            heartbeatsApi,
            { censorUsernameInLogs, signal },
          );
          return { files: runChangedFiles(entries, run.runId, !isTerminalRunStatus(run.status)), partial };
        } catch (error) {
          // A run that ended before it wrote a log has changed nothing.
          if (error instanceof ApiError && error.status === 404) return { files: [], partial: false };
          throw error;
        }
      },
      enabled: !generalSettings.isPending,
      // A finished run's transcript does not change; a live one is read again on request.
      staleTime: isTerminalRunStatus(run.status) ? Number.POSITIVE_INFINITY : 0,
      refetchOnWindowFocus: false,
    })),
  });

  const loaded = changeQueries.map((query) => query.dataUpdatedAt).join(",");
  const files = useMemo(
    () => mergeTaskChanges(runs.flatMap((run, index) => {
      const data = changeQueries[index]?.data;
      return data ? [{ run: { runId: run.runId, agentId: run.agentId, at: run.startedAt ?? run.createdAt }, files: data.files }] : [];
    })),
    // The query results change identity on every render; `loaded` changes when their data does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runs, loaded],
  );
  const agentNames = useMemo(() => new Map((agents ?? []).map((agent) => [agent.id, agent.name])), [agents]);

  const pendingRuns = changeQueries.filter((query) => query.isPending).length;
  const reading = runsQuery.isPending || pendingRuns > 0;
  const failed = changeQueries.filter((query) => query.isError);
  const partialRuns = changeQueries.filter((query) => query.data?.partial).length;
  const liveQueries = changeQueries.filter((_, index) => !isTerminalRunStatus(runs[index]?.status));
  const root = useMemo(() => commonDirectory(files.map((file) => file.path)), [files]);
  const defaultOpen = files.length <= OPEN_DIFFS_LIMIT;
  const isOpen = (path: string) => (openPaths ? openPaths.has(path) : defaultOpen);
  const anyOpen = files.some((file) => isOpen(file.path));
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);

  function toggle(path: string) {
    setOpenPaths((current) => {
      const next = new Set(current ?? (defaultOpen ? files.map((file) => file.path) : []));
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="task-changes-panel">
      <section aria-label="Changed files" className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 items-center gap-2 px-2 text-xs text-muted-foreground">
          <h3 className="font-medium text-foreground">
            {reading && files.length === 0 ? "Changed files" : `${files.length} ${files.length === 1 ? "file" : "files"} changed`}
          </h3>
          {files.length > 0 ? <TaskChatDiffCounts added={additions} removed={deletions} /> : null}
          <span className="ml-auto flex shrink-0 items-center gap-2">
            {files.length > 1 ? (
              <button
                type="button"
                className="text-foreground underline-offset-2 hover:underline"
                onClick={() => setOpenPaths(anyOpen ? new Set() : new Set(files.map((file) => file.path)))}
              >
                {anyOpen ? "Collapse all" : "Expand all"}
              </button>
            ) : null}
            {liveQueries.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Read the running agent's changes again"
                title="A run is still working. Read its changes again."
                onClick={() => { for (const query of liveQueries) void query.refetch(); }}
              >
                <RefreshCw aria-hidden />
              </Button>
            ) : null}
          </span>
        </div>
        {runsQuery.isError ? (
          <p role="alert" className="px-2 text-sm text-muted-foreground">
            The task's runs could not be loaded.
            <button type="button" className="ml-2 underline" onClick={() => void runsQuery.refetch()}>Retry</button>
          </p>
        ) : reading ? (
          <p role="status" className="px-2 text-sm text-muted-foreground">
            {runsQuery.isPending ? "Reading the task's runs…" : `Reading the transcripts of ${pendingRuns} ${pendingRuns === 1 ? "run" : "runs"}…`}
          </p>
        ) : files.length === 0 ? (
          <p className="px-2 py-4 text-sm text-muted-foreground">
            {readableRuns.length === 0
              ? "This task has no runs yet. The files its agents change will appear here."
              : "No file changes are recorded for this task. The files its agents edit will appear here."}
          </p>
        ) : null}
        {failed.length > 0 ? (
          <p role="alert" className="px-2 text-sm text-muted-foreground">
            The changes of {failed.length} {failed.length === 1 ? "run" : "runs"} could not be read.
            <button type="button" className="ml-2 underline" onClick={() => { for (const query of failed) void query.refetch(); }}>Retry</button>
          </p>
        ) : null}
        {partialRuns > 0 ? (
          <p className="px-2 text-xs text-muted-foreground">
            The log of {partialRuns} {partialRuns === 1 ? "run is" : "runs are"} too large to read in full. Later changes of {partialRuns === 1 ? "that run" : "those runs"} are missing here.
          </p>
        ) : null}
        {root ? (
          <p className="truncate px-2 font-mono text-(length:--text-micro) text-muted-foreground" title={root}>in {root}</p>
        ) : null}
        {files.length > 0 ? (
          <ul className="flex min-w-0 flex-col gap-0.5">
            {files.map((file) => (
              <ChangedFile
                key={file.path}
                file={file}
                root={root}
                open={isOpen(file.path)}
                onToggle={() => toggle(file.path)}
                agentNames={agentNames}
                onAddComment={onAddComment}
              />
            ))}
          </ul>
        ) : null}
        {earlierRuns > 0 ? (
          <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => setRunLimit((limit) => limit + RUNS_READ_AT_ONCE)}>
            Read {Math.min(earlierRuns, RUNS_READ_AT_ONCE)} earlier {Math.min(earlierRuns, RUNS_READ_AT_ONCE) === 1 ? "run" : "runs"}
          </Button>
        ) : null}
      </section>
      <section aria-label="Evidence" className="flex min-w-0 flex-col gap-2">
        <h3 className="px-2 text-xs font-medium text-foreground">Evidence</h3>
        {evidence}
      </section>
    </div>
  );
}
