// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AttentionItem } from "@paperclipai/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApprovalInlineActions, isCardApproval } from "./ApprovalInlineActions";

const approvals = vi.hoisted(() => ({ approve: vi.fn(), reject: vi.fn() }));
const pushToast = vi.hoisted(() => vi.fn());
vi.mock("@/api/approvals", () => ({ approvalsApi: approvals }));
vi.mock("@/context/ToastContext", () => ({ useToastActions: () => ({ pushToast }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (type: string, status = "pending", sourceKind = "approval") => ({
  sourceKind, subject: { id: "approval-1", status, metadata: { type } },
}) as unknown as AttentionItem;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const onResolved = vi.fn();
const onOpen = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const render = () => act(async () => {
  root.render(<QueryClientProvider client={new QueryClient()}>
    <ApprovalInlineActions approvalId="approval-1" companyId="company-1" onOpen={onOpen} onResolved={onResolved} />
  </QueryClientProvider>);
});
const click = (name: string) => act(async () => {
  [...container.querySelectorAll("button")].find((button) => button.textContent?.startsWith(name))!.click();
});

describe("ApprovalInlineActions", () => {
  it("answers only a pending plain board approval on the card", () => {
    expect(isCardApproval(item("request_board_approval"))).toBe(true);
    expect(isCardApproval(item("hire_agent"))).toBe(false);
    expect(isCardApproval(item("budget_override_required"))).toBe(false);
    expect(isCardApproval(item("request_board_approval", "approved"))).toBe(false);
    expect(isCardApproval(item("request_board_approval", "pending", "join_request"))).toBe(false);
  });

  it.each([["Approve", "approve", "Approved"], ["Reject", "reject", "Rejected"]] as const)("%s records the decision and resolves the card", async (label, method, toast) => {
    approvals[method].mockResolvedValue({ id: "approval-1" });
    await render();
    await click(label);
    expect(approvals[method]).toHaveBeenCalledWith("approval-1");
    expect(onResolved).toHaveBeenCalledTimes(1);
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ title: toast, tone: "success" }));
  });

  it("keeps the card when the decision fails, and still opens the approval page", async () => {
    approvals.approve.mockRejectedValue(new Error("Approval is no longer pending"));
    await render();
    await click("Approve");
    expect(onResolved).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ tone: "error", body: "Approval is no longer pending" }));
    await click("Open to review");
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
