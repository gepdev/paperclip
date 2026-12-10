import type { HeartbeatRunEvent } from "@paperclipai/shared";
import { buildTranscript, type RunLogChunk, type TranscriptEntry } from "@/adapters";
import type { StdoutLineParser, TranscriptParserSource } from "@/adapters/types";
import { parseUnifiedDiffLines } from "@/components/task-chat/diff-lines";
import type { TaskChatDiffLine, TaskChatWorkspaceChangeFile } from "@/components/task-chat/task-chat-model";
import { transcriptToTaskChatItems } from "@/components/task-chat/transcript-adapter";
import { nativeRunEventsToTranscript } from "@/components/transcript/native-run-events";
import { parsePersistedLogContent } from "@/lib/run-log-chunks";

/**
 * The Changes tab of a task: what its runs changed, per file, in the order
 * the edits happened. The source is the transcript of each run, read through
 * the same adapters and the same per-turn change set the chat shows.
 */

/** The run a change belongs to, as the tab names it. */
export interface TaskChangeRun {
  runId: string;
  agentId: string | null;
  /** When the run started; orders the changes. */
  at: string | null;
}

/** What one run changed in one file. */
export interface TaskFileChange {
  run: TaskChangeRun;
  operation: TaskChatWorkspaceChangeFile["operation"];
  previousPath: string | null;
  additions: number | null;
  deletions: number | null;
  binary: boolean;
  lines: TaskChatDiffLine[];
  /** The diff is shortened; the counts still cover all of it. */
  truncated: boolean;
}

export interface TaskChangedFile {
  path: string;
  /** The task's first change to the file created it. */
  created: boolean;
  /** The task's last change to the file deleted it. */
  deleted: boolean;
  additions: number;
  deletions: number;
  changes: TaskFileChange[];
}

/** The changed files of one run: the change set the chat shows at the end of its turn. */
export function runChangedFiles(
  entries: readonly TranscriptEntry[],
  runId: string,
  running: boolean,
): TaskChatWorkspaceChangeFile[] {
  let files: TaskChatWorkspaceChangeFile[] = [];
  for (const item of transcriptToTaskChatItems(entries, { runId, running })) {
    if (item.kind === "protocol" && item.surface === "workspace_change") files = item.files;
  }
  return files;
}

function runTime(run: TaskChangeRun): number {
  const time = run.at ? Date.parse(run.at) : Number.NaN;
  return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
}

/**
 * Merge the runs' changes per file. Runs are taken oldest first, so a file's
 * changes read in the order they happened; files keep the order of their
 * first change.
 */
export function mergeTaskChanges(
  runs: ReadonlyArray<{ run: TaskChangeRun; files: readonly TaskChatWorkspaceChangeFile[] }>,
): TaskChangedFile[] {
  const byPath = new Map<string, TaskChangedFile>();
  const ordered = runs
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => runTime(a.entry.run) - runTime(b.entry.run) || a.index - b.index);
  for (const { entry } of ordered) {
    for (const file of entry.files) {
      const parsed = file.diff ? parseUnifiedDiffLines(file.diff) : null;
      const merged = byPath.get(file.path) ?? {
        path: file.path,
        created: file.operation === "create",
        deleted: false,
        additions: 0,
        deletions: 0,
        changes: [],
      };
      merged.deleted = file.operation === "delete";
      merged.additions += file.additions ?? 0;
      merged.deletions += file.deletions ?? 0;
      merged.changes.push({
        run: entry.run,
        operation: file.operation,
        previousPath: file.previousPath,
        additions: file.additions,
        deletions: file.deletions,
        binary: file.binary,
        lines: parsed?.lines ?? [],
        truncated: file.diffTruncated === true || parsed?.truncated === true,
      });
      byPath.set(file.path, merged);
    }
  }
  return [...byPath.values()];
}

/**
 * The directory every path lies in, with its trailing slash, or "" when they
 * share none. The tab shows it once and the files relative to it. The root of
 * the file system is no shared directory: paths below it stay absolute.
 */
export function commonDirectory(paths: readonly string[]): string {
  if (paths.length === 0) return "";
  let prefix = paths[0]!.slice(0, paths[0]!.lastIndexOf("/") + 1);
  for (const path of paths) {
    while (prefix && !path.startsWith(prefix)) {
      const parentEnd = prefix.length > 1 ? prefix.lastIndexOf("/", prefix.length - 2) : -1;
      prefix = prefix.slice(0, parentEnd + 1);
    }
  }
  return prefix === "/" ? "" : prefix;
}

/**
 * How a comment names a file: its path below the directory the task's changed
 * files share, as the agent's own messages name it. An absolute workspace path
 * is long and goes stale when the workspace moves. A bare file name keeps its
 * directory, so the agent can tell it from a file of the same name elsewhere.
 */
export function commentPath(path: string, root: string): string {
  const below = path.slice(root.length);
  if (below.includes("/") || !root) return below;
  return path.slice(root.lastIndexOf("/", root.length - 2) + 1);
}

/** Lines quoted in one comment; a longer selection is cut and the rest counted. */
export const CHANGE_COMMENT_QUOTE_LIMIT = 40;

function lineRange(first: number, last: number): string {
  return first === last ? `line ${first}` : `lines ${first}-${last}`;
}

/**
 * Where the lines `start..end` of a diff sit in the file: the numbers of the
 * new file for added and kept lines, and of the file before the change when
 * only removed lines are selected. Null when no hunk header precedes them.
 */
export function diffLineReference(lines: readonly TaskChatDiffLine[], start: number, end: number): string | null {
  let oldLine: number | null = null;
  let newLine: number | null = null;
  const selectedNew: number[] = [];
  const selectedOld: number[] = [];
  for (const [index, line] of lines.entries()) {
    if (index > end) break;
    if (line.kind === "hunk") {
      const match = line.text.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      oldLine = match ? Number(match[1]) : null;
      newLine = match ? Number(match[2]) : null;
      continue;
    }
    if (line.kind === "file" || oldLine === null || newLine === null) continue;
    const selected = index >= start;
    if (line.kind === "remove") {
      if (selected) selectedOld.push(oldLine);
      oldLine += 1;
    } else {
      if (selected) selectedNew.push(newLine);
      newLine += 1;
      if (line.kind === "context") oldLine += 1;
    }
  }
  if (selectedNew.length > 0) return lineRange(selectedNew[0]!, selectedNew.at(-1)!);
  if (selectedOld.length > 0) return `${lineRange(selectedOld[0]!, selectedOld.at(-1)!)} before the change`;
  return null;
}

function patchText(line: TaskChatDiffLine): string {
  if (line.kind === "add") return `+${line.text}`;
  if (line.kind === "remove") return `-${line.text}`;
  if (line.kind === "context") return ` ${line.text}`;
  return line.text;
}

/** A backtick fence longer than any run of backticks in the text it wraps. */
function fenceFor(text: string, minimum: number): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  return "`".repeat(Math.max(minimum, longest + 1));
}

/**
 * The text of a comment about a change. It is an ordinary task comment, so it
 * must read well as plain text: the file by name, the place by line numbers,
 * the quoted lines as a fenced diff, then what the person wrote.
 */
export function changeCommentBody(input: {
  path: string;
  note: string;
  /** The change's diff and the selected range in it, when lines are quoted. */
  quote?: { lines: readonly TaskChatDiffLine[]; start: number; end: number } | null;
}): string {
  const pathFence = fenceFor(input.path, 1);
  const pathSpan = pathFence.length > 1 ? `${pathFence} ${input.path} ${pathFence}` : `\`${input.path}\``;
  const note = input.note.trim();
  const quote = input.quote;
  const selected = quote
    ? quote.lines.slice(quote.start, quote.end + 1).filter((line) => line.kind !== "file")
    : [];
  if (!quote || selected.length === 0) return `Comment on ${pathSpan}:\n\n${note}`;
  const reference = diffLineReference(quote.lines, quote.start, quote.end);
  const quoted = selected.slice(0, CHANGE_COMMENT_QUOTE_LIMIT).map(patchText).join("\n");
  const omitted = selected.length - Math.min(selected.length, CHANGE_COMMENT_QUOTE_LIMIT);
  const fence = fenceFor(quoted, 3);
  return [
    `Comment on ${pathSpan}${reference ? `, ${reference}` : ""}:`,
    "",
    `${fence}diff`,
    quoted,
    fence,
    ...(omitted > 0 ? ["", `(${omitted} more selected ${omitted === 1 ? "line" : "lines"} not quoted)`] : []),
    "",
    note,
  ].join("\n");
}

/** One read of a run's stored log. Larger logs are read in several. */
const RUN_LOG_READ_BYTES = 1_000_000;
/** A run's log is read up to this size; beyond it the run is reported as partly read. */
export const RUN_LOG_MAX_BYTES = 32_000_000;
const RUN_EVENT_PAGE_SIZE = 1_000;

export interface RunTranscriptSource {
  runId: string;
  runtimeMode?: "legacy" | "native";
}

export interface RunTranscriptReaders {
  log: (runId: string, offset: number, limitBytes: number, options: { signal?: AbortSignal }) => Promise<{ content: string; nextOffset?: number }>;
  events: (runId: string, afterSeq: number, limit: number, options: { signal?: AbortSignal }) => Promise<HeartbeatRunEvent[]>;
}

/**
 * A run's whole transcript, read once. The chat keeps only the end of a long
 * log; a review needs every edit, so this reads from the start and keeps
 * nothing but the transcript it returns.
 */
export async function readRunTranscript(
  run: RunTranscriptSource,
  parser: StdoutLineParser | TranscriptParserSource,
  readers: RunTranscriptReaders,
  options: { censorUsernameInLogs?: boolean; signal?: AbortSignal } = {},
): Promise<{ entries: TranscriptEntry[]; partial: boolean }> {
  if (run.runtimeMode === "native") {
    const events: HeartbeatRunEvent[] = [];
    for (;;) {
      const page = await readers.events(run.runId, events.at(-1)?.seq ?? 0, RUN_EVENT_PAGE_SIZE, { signal: options.signal });
      events.push(...page);
      if (page.length < RUN_EVENT_PAGE_SIZE) break;
    }
    return { entries: nativeRunEventsToTranscript(events), partial: false };
  }
  const chunks: RunLogChunk[] = [];
  const pending = new Map<string, string>();
  let offset = 0;
  let partial = false;
  for (;;) {
    const result = await readers.log(run.runId, offset, RUN_LOG_READ_BYTES, { signal: options.signal });
    chunks.push(...parsePersistedLogContent(run.runId, result.content, pending));
    if (result.nextOffset === undefined || result.content.length === 0 || result.nextOffset <= offset) break;
    offset = result.nextOffset;
    if (offset >= RUN_LOG_MAX_BYTES) {
      partial = true;
      break;
    }
  }
  return {
    entries: buildTranscript(chunks, parser, { censorUsernameInLogs: options.censorUsernameInLogs }),
    partial,
  };
}
