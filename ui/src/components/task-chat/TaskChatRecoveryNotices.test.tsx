// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskChatRecoveryNotices } from "./TaskChatRecoveryNotices";

const seen = vi.hoisted(() => ({ card: null as Record<string, unknown> | null, blocked: null as Record<string, unknown> | null, retry: null as unknown }));
vi.mock("@/components/IssueRecoveryActionCard", () => ({
  IssueRecoveryActionCard: (props: Record<string, unknown>) => { seen.card = props; return <div data-testid="recovery-card" />; },
}));
vi.mock("@/components/IssueBlockedNotice", () => ({
  IssueBlockedNotice: (props: Record<string, unknown>) => { seen.blocked = props; return null; },
}));
vi.mock("@/components/WorkspaceBaseRefRecovery", () => ({ useCurrentWorkspaceRetry: () => seen.retry }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Props = ComponentProps<typeof TaskChatRecoveryNotices>;
const action = { id: "action-1", kind: "missing_disposition" } as unknown as NonNullable<Props["thread"]["recoveryAction"]>;
const handoff = { required: true, hasLiveContinuation: false, assigneeAgentId: null } as unknown as NonNullable<Props["thread"]["successfulRunHandoff"]>;
const blocker = (id: string, status: string) => ({ id, status }) as unknown as NonNullable<Props["thread"]["blockedBy"]>[number];

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  seen.card = null; seen.blocked = null; seen.retry = null;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const render = (thread: Partial<Props["thread"]>, rest: Partial<Omit<Props, "thread">> = {}) => act(async () => {
  root.render(<TaskChatRecoveryNotices thread={{ issueId: "issue-1", issueStatus: "in_progress", ...thread } as Props["thread"]} hasLiveRun={false} showBlockedNotice {...rest} />);
});

describe("TaskChatRecoveryNotices", () => {
  it("shows the recovery control with the thread's handlers", async () => {
    const onResolve = vi.fn();
    await render({ recoveryAction: action, onResolveRecoveryAction: onResolve, canFalsePositiveRecoveryAction: true });
    expect(container.querySelector('[data-testid="recovery-card"]')).not.toBeNull();
    expect(seen.card).toMatchObject({ action, onResolve, canFalsePositive: true });
  });

  it("leaves the control out while a workspace retry owns the recovery, and when there is none", async () => {
    seen.retry = { runId: "run-1" };
    await render({ recoveryAction: action });
    expect(seen.card).toBeNull();
    seen.retry = null;
    await render({});
    expect(seen.card).toBeNull();
  });

  it("passes only unresolved blockers and keeps the handoff warning for a task with no recovery action", async () => {
    await render({ blockedBy: [blocker("a", "done"), blocker("b", "in_progress"), blocker("c", "cancelled")], successfulRunHandoff: handoff });
    expect((seen.blocked?.blockers as Array<{ id: string }>).map((item) => item.id)).toEqual(["b"]);
    expect(seen.blocked?.successfulRunHandoff).toBe(handoff);
    await render({ recoveryAction: action, successfulRunHandoff: handoff });
    expect(seen.blocked?.successfulRunHandoff).toBeNull();
  });

  it("quiets the handoff warning as soon as a run is live", async () => {
    await render({ successfulRunHandoff: handoff }, { hasLiveRun: true });
    expect(seen.blocked?.successfulRunHandoff).toMatchObject({ hasLiveContinuation: true });
    await render({ successfulRunHandoff: handoff, liveIssueIds: new Set(["issue-1"]) });
    expect(seen.blocked?.successfulRunHandoff).toMatchObject({ hasLiveContinuation: true });
  });

  it("leaves the blocked notice to the thread where the thread names the blockers itself", async () => {
    await render({ blockedBy: [blocker("b", "in_progress")] }, { showBlockedNotice: false });
    expect(seen.blocked).toBeNull();
    expect(container.querySelector('[data-testid="task-chat-recovery-notices"]')?.childElementCount).toBe(0);
  });
});
