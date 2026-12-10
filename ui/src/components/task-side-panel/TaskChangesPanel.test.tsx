// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Issue } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TaskChangesPanel from "./TaskChangesPanel";

const api = vi.hoisted(() => ({
  runs: [] as Array<Record<string, unknown>>,
  logs: new Map<string, string>(),
  logReads: [] as string[],
}));
vi.mock("@/api/activity", () => ({ activityApi: { runsForIssue: async () => api.runs } }));
vi.mock("@/api/agents", () => ({ agentsApi: { list: async () => [{ id: "agent-1", name: "Coder" }] } }));
vi.mock("@/api/instanceSettings", () => ({ instanceSettingsApi: { getGeneral: async () => ({}) } }));
vi.mock("@/api/heartbeats", () => ({
  heartbeatsApi: {
    log: async (runId: string) => { api.logReads.push(runId); return { content: api.logs.get(runId) ?? "" }; },
    events: async () => [],
  },
}));
vi.mock("@/lib/router", () => ({ Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The stored log of a Claude CLI run that made one edit. */
function editLog(id: string, filePath: string, start: number, lines: string[]): string {
  const stream = [
    { type: "assistant", message: { content: [{ type: "tool_use", id, name: "Edit", input: { file_path: filePath } }] } },
    {
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] },
      tool_use_result: {
        filePath,
        structuredPatch: [{
          oldStart: start,
          oldLines: lines.filter((line) => !line.startsWith("+")).length,
          newStart: start,
          newLines: lines.filter((line) => !line.startsWith("-")).length,
          lines,
        }],
      },
    },
  ];
  return stream.map((event) => `${JSON.stringify({ ts: "2026-12-10T09:00:00.000Z", stream: "stdout", chunk: `${JSON.stringify(event)}\n` })}\n`).join("");
}

function run(runId: string, createdAt: string) {
  return { runId, agentId: "agent-1", adapterType: "claude_local", status: "succeeded", createdAt, startedAt: createdAt, logBytes: 100 };
}

const issue = { id: "issue-1", companyId: "company-1" } as Issue;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  api.runs = [run("run-2", "2026-12-10T10:00:00.000Z"), run("run-1", "2026-12-10T09:00:00.000Z")];
  api.logs = new Map([
    ["run-1", editLog("t1", "/work/src/a.ts", 10, [" const a = 1;", "-const b = 2;", "+const b = 3;"])],
    ["run-2", editLog("t2", "/work/docs/b.md", 1, ["-old", "+new"])],
  ]);
  api.logReads = [];
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.getSelection()?.removeAllRanges();
});

async function render(onAddComment?: (body: string) => Promise<void>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <TaskChangesPanel issue={issue} evidence={<div data-testid="evidence" />} onAddComment={onAddComment} />
      </QueryClientProvider>,
    );
  });
  // The run list, then each run's log, each reported on a timer.
  for (let step = 0; step < 6; step += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  }
}

const files = () => [...container.querySelectorAll('[data-testid="task-changes-file"]')];

describe("TaskChangesPanel", () => {
  it("lists the files the runs changed, oldest change first, with the evidence below", async () => {
    await render();

    expect(api.logReads.sort()).toEqual(["run-1", "run-2"]);
    expect(container.querySelector("h3")?.textContent).toBe("2 files changed");
    expect(files().map((file) => file.querySelector("button")?.textContent)).toEqual(["src/a.ts+1−1", "docs/b.md+1−1"]);
    expect(container.querySelectorAll('[data-testid="task-chat-diff-view"]')).toHaveLength(2);
    expect(files()[0]!.querySelector("a")?.getAttribute("href")).toBe("/agents/agent-1/runs/run-1");
    expect(container.querySelector('section[aria-label="Evidence"] [data-testid="evidence"]')).not.toBeNull();
  });

  it("says so when the runs changed no file", async () => {
    api.logs = new Map();
    await render();

    expect(container.textContent).toContain("No file changes are recorded for this task.");
    expect(files()).toHaveLength(0);
  });

  it("reads the newest 25 runs first and the earlier ones on request", async () => {
    api.runs = Array.from({ length: 27 }, (_, index) => run(`run-${index + 1}`, `2026-12-10T09:${String(index).padStart(2, "0")}:00.000Z`));
    api.logs = new Map([["run-1", editLog("t1", "/work/src/old.ts", 1, ["-a", "+b"])]]);
    await render();

    expect(api.logReads).toHaveLength(25);
    expect(api.logReads).not.toContain("run-1");
    expect(files()).toHaveLength(0);
    const earlier = [...container.querySelectorAll("button")].find((button) => button.textContent === "Read 2 earlier runs")!;
    await act(async () => earlier.click());
    for (let step = 0; step < 4; step += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    }

    expect(api.logReads).toHaveLength(27);
    expect(files().map((file) => file.querySelector("button")?.textContent)).toEqual(["old.ts+1−1"]);
  });

  it("sends a comment that names the file and quotes the selected lines", async () => {
    const sent: string[] = [];
    await render(async (body) => { sent.push(body); });
    const file = files()[0]!;
    const rows = file.querySelectorAll('[data-testid="task-chat-diff-view"] tbody > tr');
    // Rows: the hunk label, the kept line, the removed line, the added line.
    const range = document.createRange();
    range.setStart(rows[2]!.querySelectorAll("td")[1]!, 0);
    range.setEndAfter(rows[3]!.lastChild!);
    window.getSelection()!.addRange(range);

    const commentButton = file.querySelector<HTMLButtonElement>('button[aria-label="Comment on src/a.ts"]')!;
    await act(async () => {
      commentButton.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      commentButton.click();
    });
    const textarea = file.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "b must stay 2.");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      file.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(sent).toEqual([[
      "Comment on `src/a.ts`, line 11:",
      "",
      "```diff",
      "-const b = 2;",
      "+const b = 3;",
      "```",
      "",
      "b must stay 2.",
    ].join("\n")]);
    expect(file.querySelector("form")).toBeNull();
  });

  it("sends a comment about the whole file when nothing is selected", async () => {
    const sent: string[] = [];
    await render(async (body) => { sent.push(body); });
    const file = files()[1]!;
    const commentButton = file.querySelector<HTMLButtonElement>('button[aria-label="Comment on docs/b.md"]')!;
    await act(async () => {
      commentButton.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      commentButton.click();
    });
    const textarea = file.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "Why this file?");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      file.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(sent).toEqual(["Comment on `docs/b.md`:\n\nWhy this file?"]);
  });
});
