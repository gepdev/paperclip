import { describe, expect, it } from "vitest";
import { parseClaudeStdoutLine } from "@paperclipai/adapter-claude-local/ui";
import type { HeartbeatRunEvent } from "@paperclipai/shared";
import type { TranscriptEntry } from "@/adapters";
import type { TaskChatDiffLine } from "@/components/task-chat/task-chat-model";
import {
  CHANGE_COMMENT_QUOTE_LIMIT,
  RUN_LOG_MAX_BYTES,
  changeCommentBody,
  commentPath,
  commonDirectory,
  diffLineReference,
  mergeTaskChanges,
  readRunTranscript,
  runChangedFiles,
} from "./task-changes";

const TS = "2026-12-10T09:00:00.000Z";

/** The two stream lines of one Claude CLI tool call: the call and its result. */
function claudeCall(id: string, name: string, input: Record<string, unknown>, result: unknown, isError = false): string[] {
  return [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } }),
    JSON.stringify({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id, content: isError ? "failed" : "ok", ...(isError ? { is_error: true } : {}) }] },
      tool_use_result: result,
    }),
  ];
}

function edit(id: string, filePath: string, hunk: { start: number; lines: string[] }): string[] {
  const oldLines = hunk.lines.filter((line) => !line.startsWith("+")).length;
  const newLines = hunk.lines.filter((line) => !line.startsWith("-")).length;
  return claudeCall(id, "Edit", { file_path: filePath, old_string: "a", new_string: "b" }, {
    filePath,
    structuredPatch: [{ oldStart: hunk.start, oldLines, newStart: hunk.start, newLines, lines: hunk.lines }],
  });
}

function write(id: string, filePath: string, content: string): string[] {
  return claudeCall(id, "Write", { file_path: filePath, content }, { type: "create", filePath, content, structuredPatch: [] });
}

function transcript(lines: string[]): TranscriptEntry[] {
  return lines.flatMap((line) => parseClaudeStdoutLine(line, TS));
}

function run(runId: string, at: string, lines: string[]) {
  return { run: { runId, agentId: "agent-1", at }, files: runChangedFiles(transcript(lines), runId, false) };
}

describe("mergeTaskChanges", () => {
  it("lists a file edited in two runs once, with both changes in the order they happened", () => {
    const later = run("run-2", "2026-12-10T10:00:00.000Z", edit("t1", "/work/src/a.ts", { start: 8, lines: ["-two", "+2"] }));
    const earlier = run("run-1", "2026-12-10T09:00:00.000Z", [
      ...edit("t1", "/work/src/a.ts", { start: 3, lines: [" keep", "-one", "+1", "+1b"] }),
      ...edit("t2", "/work/src/b.ts", { start: 1, lines: ["-x", "+y"] }),
    ]);

    // Given newest first, as the task's runs arrive.
    const files = mergeTaskChanges([later, earlier]);

    expect(files.map((file) => file.path)).toEqual(["/work/src/a.ts", "/work/src/b.ts"]);
    expect(files[0]).toMatchObject({ created: false, deleted: false, additions: 3, deletions: 2 });
    expect(files[0]!.changes.map((change) => change.run.runId)).toEqual(["run-1", "run-2"]);
    expect(files[0]!.changes[0]!.lines).toEqual([
      { kind: "hunk", text: "@@ -3,2 +3,3 @@" },
      { kind: "context", text: "keep" },
      { kind: "remove", text: "one" },
      { kind: "add", text: "1" },
      { kind: "add", text: "1b" },
    ]);
    expect(files[0]!.changes[1]!.lines[0]).toEqual({ kind: "hunk", text: "@@ -8,1 +8,1 @@" });
  });

  it("joins two edits of one file in the same run into one change", () => {
    const files = mergeTaskChanges([run("run-1", TS, [
      ...edit("t1", "/work/a.ts", { start: 2, lines: ["-a", "+b"] }),
      ...edit("t2", "/work/a.ts", { start: 20, lines: ["+c"] }),
    ])]);

    expect(files).toHaveLength(1);
    expect(files[0]!.changes).toHaveLength(1);
    expect(files[0]).toMatchObject({ additions: 2, deletions: 1 });
    expect(files[0]!.changes[0]!.lines.filter((line) => line.kind === "hunk").map((line) => line.text))
      .toEqual(["@@ -2,1 +2,1 @@", "@@ -20,0 +20,1 @@"]);
  });

  it("marks a file as new when the task created it, also after a later edit", () => {
    const files = mergeTaskChanges([
      run("run-1", "2026-12-10T09:00:00.000Z", write("t1", "/work/notes.md", "one\ntwo\n")),
      run("run-2", "2026-12-10T10:00:00.000Z", edit("t1", "/work/notes.md", { start: 2, lines: ["-two", "+2"] })),
    ]);

    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ created: true, additions: 3, deletions: 1 });
    expect(files[0]!.changes.map((change) => change.operation)).toEqual(["create", "modify"]);
  });

  it("keeps the full counts of a shortened diff and says it is shortened", () => {
    const content = Array.from({ length: 450 }, (_, index) => `line ${index + 1}`).join("\n");
    const files = mergeTaskChanges([run("run-1", TS, write("t1", "/work/big.txt", content))]);

    expect(files[0]).toMatchObject({ additions: 450, deletions: 0 });
    expect(files[0]!.changes[0]!.truncated).toBe(true);
    expect(files[0]!.changes[0]!.lines).toHaveLength(400);
  });

  it("leaves out an edit that failed", () => {
    const files = mergeTaskChanges([run("run-1", TS, claudeCall(
      "t1", "Edit", { file_path: "/work/a.ts", old_string: "a", new_string: "b" }, "Error: String to replace not found in file.", true,
    ))]);

    expect(files).toEqual([]);
  });
});

describe("commonDirectory", () => {
  it("is the directory all paths share, down to whole segments", () => {
    expect(commonDirectory(["/work/src/a.ts", "/work/src/lib/b.ts", "/work/srcs/c.ts"])).toBe("/work/");
    expect(commonDirectory(["/work/src/a.ts"])).toBe("/work/src/");
    expect(commonDirectory(["a.ts", "src/b.ts"])).toBe("");
    expect(commonDirectory([])).toBe("");
  });

  it("is empty when the paths share only the root, or are not all absolute", () => {
    expect(commonDirectory(["/work/src/a.ts", "/tmp/script.py"])).toBe("");
    expect(commonDirectory(["/work/src/a.ts", "src/b.ts"])).toBe("");
    expect(commonDirectory(["src/a.ts", "/work/b.ts"])).toBe("");
  });
});

describe("commentPath", () => {
  it("names a file below the shared directory and keeps the directory of a bare file name", () => {
    expect(commentPath("/work/src/lib/a.ts", "/work/")).toBe("src/lib/a.ts");
    expect(commentPath("/work/src/a.ts", "/work/src/")).toBe("src/a.ts");
    expect(commentPath("/work/a.ts", "/work/")).toBe("work/a.ts");
    expect(commentPath("a.ts", "")).toBe("a.ts");
  });
});

describe("changeCommentBody", () => {
  const lines: TaskChatDiffLine[] = [
    { kind: "hunk", text: "@@ -10,3 +10,4 @@" },
    { kind: "context", text: "const a = 1;" },
    { kind: "remove", text: "const b = 2;" },
    { kind: "add", text: "const b = 3;" },
    { kind: "add", text: "const c = 4;" },
    { kind: "context", text: "export { a };" },
  ];

  it("names the file when no lines are quoted", () => {
    expect(changeCommentBody({ path: "/work/src/a.ts", note: "  Please keep the old name.  " }))
      .toBe("Comment on `/work/src/a.ts`:\n\nPlease keep the old name.");
  });

  it("names the lines and quotes them as a diff", () => {
    expect(changeCommentBody({ path: "/work/src/a.ts", note: "b must stay 2.", quote: { lines, start: 2, end: 4 } })).toBe([
      "Comment on `/work/src/a.ts`, lines 11-12:",
      "",
      "```diff",
      "-const b = 2;",
      "+const b = 3;",
      "+const c = 4;",
      "```",
      "",
      "b must stay 2.",
    ].join("\n"));
  });

  it("numbers a selection of removed lines by the file before the change", () => {
    expect(diffLineReference(lines, 2, 2)).toBe("line 11 before the change");
    expect(diffLineReference(lines, 5, 5)).toBe("line 13");
    expect(diffLineReference([{ kind: "add", text: "no hunk header" }], 0, 0)).toBeNull();
  });

  it("cuts a long quote and counts what it left out", () => {
    const long: TaskChatDiffLine[] = [
      { kind: "hunk", text: "@@ -0,0 +1,60 @@" },
      ...Array.from({ length: 60 }, (_, index): TaskChatDiffLine => ({ kind: "add", text: `line ${index + 1}` })),
    ];
    const body = changeCommentBody({ path: "a.txt", note: "Too long.", quote: { lines: long, start: 1, end: 60 } });

    expect(body.startsWith("Comment on `a.txt`, lines 1-60:")).toBe(true);
    expect(body.split("\n").filter((line) => line.startsWith("+line "))).toHaveLength(CHANGE_COMMENT_QUOTE_LIMIT);
    expect(body).toContain("\n\n(20 more selected lines not quoted)\n\nToo long.");
  });

  it("uses a fence the quoted lines cannot close", () => {
    const body = changeCommentBody({
      path: "README.md",
      note: "Keep the example.",
      quote: { lines: [{ kind: "hunk", text: "@@ -4,1 +4,1 @@" }, { kind: "remove", text: "```ts" }], start: 1, end: 1 },
    });

    expect(body).toContain("\n````diff\n-```ts\n````\n");
  });
});

describe("readRunTranscript", () => {
  const parser = { parseStdoutLine: parseClaudeStdoutLine };
  const noEvents = async () => [] as HeartbeatRunEvent[];

  function logRecords(streamLines: string[]): string {
    return streamLines.map((line) => `${JSON.stringify({ ts: TS, stream: "stdout", chunk: `${line}\n` })}\n`).join("");
  }

  it("reads a log from the start, across reads that split a record", async () => {
    const content = logRecords(edit("t1", "/work/a.ts", { start: 1, lines: ["-a", "+b"] }));
    const cut = Math.floor(content.length / 2);
    const offsets: number[] = [];
    const result = await readRunTranscript({ runId: "run-1" }, parser, {
      events: noEvents,
      log: async (_runId, offset) => {
        offsets.push(offset);
        return offset === 0
          ? { content: content.slice(0, cut), nextOffset: cut }
          : { content: content.slice(cut) };
      },
    });

    expect(offsets).toEqual([0, cut]);
    expect(result.partial).toBe(false);
    expect(runChangedFiles(result.entries, "run-1", false)).toMatchObject([{ path: "/work/a.ts", additions: 1, deletions: 1 }]);
  });

  it("stops at the size limit and reports the run as partly read", async () => {
    let reads = 0;
    const result = await readRunTranscript({ runId: "run-1" }, parser, {
      events: noEvents,
      log: async (_runId, offset) => {
        reads += 1;
        return { content: logRecords(["{}"]), nextOffset: offset + RUN_LOG_MAX_BYTES / 2 };
      },
    });

    expect(reads).toBe(2);
    expect(result.partial).toBe(true);
  });

  it("reads a native run from its events, page by page", async () => {
    const afterSeqs: number[] = [];
    const result = await readRunTranscript({ runId: "run-1", runtimeMode: "native" }, parser, {
      log: async () => { throw new Error("a native run has no stdout log to read"); },
      events: async (_runId, afterSeq, limit) => {
        afterSeqs.push(afterSeq);
        return afterSeq === 0
          ? Array.from({ length: limit }, (_, index) => ({ seq: index + 1, eventType: "lifecycle", payload: null }) as HeartbeatRunEvent)
          : [];
      },
    });

    expect(afterSeqs).toEqual([0, 1000]);
    expect(result).toEqual({ entries: [], partial: false });
  });
});
