import { describe, expect, it } from "vitest";
import { parseClaudeStdoutLine } from "./parse-stdout.js";

const ts = "2026-12-10T09:00:00.000Z";

function toolResultLine(toolUseResult: unknown, options: { isError?: boolean } = {}) {
  return JSON.stringify({
    type: "user",
    message: {
      role: "user",
      content: [{
        type: "tool_result",
        tool_use_id: "toolu_1",
        content: "done",
        ...(options.isError ? { is_error: true } : {}),
      }],
    },
    tool_use_result: toolUseResult,
  });
}

describe("parseClaudeStdoutLine edit results", () => {
  it("turns the patch of an Edit result into diff entries addressed to the call", () => {
    const entries = parseClaudeStdoutLine(toolResultLine({
      filePath: "/work/src/greet.ts",
      oldString: "hello",
      newString: "hello, world",
      originalFile: "export const a = 1;\nconst greeting = \"hello\";\n",
      replaceAll: false,
      userModified: false,
      structuredPatch: [{
        oldStart: 1,
        oldLines: 2,
        newStart: 1,
        newLines: 2,
        lines: [" export const a = 1;", "-const greeting = \"hello\";", "+const greeting = \"hello, world\";", "\\ No newline at end of file"],
      }],
    }), ts);

    expect(entries).toEqual([
      { kind: "tool_result", ts, toolUseId: "toolu_1", content: "done", isError: false },
      { kind: "diff", ts, changeType: "file_header", text: "/work/src/greet.ts", toolUseId: "toolu_1", additions: 1, deletions: 1 },
      { kind: "diff", ts, changeType: "hunk", text: "@@ -1,2 +1,2 @@", toolUseId: "toolu_1" },
      { kind: "diff", ts, changeType: "context", text: "export const a = 1;", toolUseId: "toolu_1" },
      { kind: "diff", ts, changeType: "remove", text: "const greeting = \"hello\";", toolUseId: "toolu_1" },
      { kind: "diff", ts, changeType: "add", text: "const greeting = \"hello, world\";", toolUseId: "toolu_1" },
    ]);
  });

  it("shows a written new file as added lines", () => {
    const entries = parseClaudeStdoutLine(toolResultLine({
      type: "create",
      filePath: "/work/notes.md",
      content: "# Notes\n\nFirst line\n",
      originalFile: null,
      structuredPatch: [],
      userModified: false,
    }), ts);

    expect(entries.slice(1)).toEqual([
      { kind: "diff", ts, changeType: "file_header", text: "/work/notes.md", toolUseId: "toolu_1", additions: 3, deletions: 0 },
      { kind: "diff", ts, changeType: "hunk", text: "@@ -0,0 +1,3 @@", toolUseId: "toolu_1" },
      { kind: "diff", ts, changeType: "add", text: "# Notes", toolUseId: "toolu_1" },
      { kind: "diff", ts, changeType: "add", text: "", toolUseId: "toolu_1" },
      { kind: "diff", ts, changeType: "add", text: "First line", toolUseId: "toolu_1" },
    ]);
  });

  it("shortens a long patch and keeps the full counts on the file header", () => {
    const content = Array.from({ length: 450 }, (_, index) => `line ${index + 1}`).join("\n");
    const entries = parseClaudeStdoutLine(toolResultLine({ type: "create", filePath: "/work/big.txt", content, structuredPatch: [] }), ts);

    expect(entries[1]).toMatchObject({ changeType: "file_header", additions: 450, deletions: 0 });
    // The result, the header, 400 patch lines (the hunk line and 399 added lines), the truncation note.
    expect(entries).toHaveLength(403);
    expect(entries.at(-1)).toEqual({ kind: "diff", ts, changeType: "truncation", text: "Diff shortened for display.", toolUseId: "toolu_1" });
  });

  it("adds no diff for a failed edit or for a result without a patch", () => {
    const failed = parseClaudeStdoutLine(toolResultLine("Error: String to replace not found in file.", { isError: true }), ts);
    expect(failed).toEqual([{ kind: "tool_result", ts, toolUseId: "toolu_1", content: "done", isError: true }]);

    const read = parseClaudeStdoutLine(toolResultLine({ type: "text", file: { filePath: "/work/a.ts", content: "x" } }), ts);
    expect(read).toEqual([{ kind: "tool_result", ts, toolUseId: "toolu_1", content: "done", isError: false }]);
  });
});
