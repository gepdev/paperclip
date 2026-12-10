// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskChangesContext } from "@/context/TaskChangesContext";
import { TaskChatProtocolCard } from "./TaskChatProtocolCard";
import { TaskChatTurnStatusIsland } from "./TaskChatTurnStatusIsland";
import type { TaskChatWorkspaceChangeItem } from "./task-chat-model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const change: TaskChatWorkspaceChangeItem = {
  id: "run-1:workspace:edits",
  kind: "protocol",
  surface: "workspace_change",
  changeSetId: "run-1:edits",
  revision: 1,
  source: "harness_reported",
  complete: true,
  files: [{ path: "src/a.ts", operation: "modify", previousPath: null, additions: 2, deletions: 1, binary: false, diff: "@@ -1,1 +1,2 @@\n-a\n+b\n+c\n" }],
  totals: { files: 1, additions: 2, deletions: 1 },
  patchArtifactRef: null,
};
const island = <TaskChatTurnStatusIsland model={{ segments: [{ kind: "workspace_diff", files: 1, additions: 2, deletions: 1 }] }} />;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const render = (node: ReactNode, open: (() => void) | null) => act(async () => {
  root.render(<TaskChangesContext.Provider value={open}>{node}</TaskChangesContext.Provider>);
});
const countButton = () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("1 file changed"));

describe("the chat's files-changed count", () => {
  it("opens the task's Changes tab from the turn's change card", async () => {
    const open = vi.fn();
    await render(<TaskChatProtocolCard item={change} />, open);
    await act(async () => countButton()!.click());
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("opens the task's Changes tab from the live status island", async () => {
    const open = vi.fn();
    await render(island, open);
    await act(async () => countButton()!.click());
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("stays text where there is no Changes tab to open", async () => {
    await render(<>{island}<TaskChatProtocolCard item={change} /></>, null);
    expect(container.textContent).toContain("1 file changed");
    expect(countButton()).toBeUndefined();
  });
});
