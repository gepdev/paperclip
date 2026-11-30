// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attentionNotificationText,
  attentionNotificationsEnabled,
  getAttentionTitleCount,
  setAttentionNotificationsEnabled,
  shouldNotifyAttention,
} from "@/lib/attention-notifications";
import { coordinatorAttentionSummaryQueryKey } from "@/lib/coordinator-attention";
import { HIDDEN_ATTENTION_POLL_MS, useAttentionSignals } from "./useAttentionNotifications";

const navigate = vi.hoisted(() => vi.fn());
const summary = vi.hoisted(() => vi.fn());
vi.mock("@/lib/router", () => ({ useNavigate: () => navigate }));
vi.mock("@/api/attention", () => ({ attentionApi: { summary } }));
vi.mock("./useCoordinatorWorkspaceEnabled", () => ({ useCoordinatorWorkspaceEnabled: () => ({ userId: "user-1" }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Shown = { title: string; options?: NotificationOptions; onclick: (() => void) | null; close: () => void };
const shown: Shown[] = [];
let permission: NotificationPermission = "default";
let answer: NotificationPermission = "granted";
class FakeNotification {
  static get permission() { return permission; }
  static requestPermission = vi.fn(async () => { permission = answer; return answer; });
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(public title: string, public options?: NotificationOptions) { shown.push(this); }
}

function Signals({ companyId, count }: { companyId: string; count: number }) {
  useAttentionSignals(companyId, count);
  return null;
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let hidden = false;
let queryClient: QueryClient;
beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  summary.mockReset();
  shown.length = 0;
  permission = "default";
  answer = "granted";
  hidden = false;
  navigate.mockClear();
  localStorage.clear();
  vi.stubGlobal("Notification", FakeNotification);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const render = (companyId: string, count: number) => act(async () => {
  root.render(<QueryClientProvider client={queryClient}><Signals companyId={companyId} count={count} /></QueryClientProvider>);
});

describe("attention notifications", () => {
  it("notifies only when the count grows, in the background, after opting in", () => {
    const base = { previous: 2, next: 3, hidden: true, enabled: true };
    expect(shouldNotifyAttention(base)).toBe(true);
    expect(shouldNotifyAttention({ ...base, previous: null })).toBe(false);
    expect(shouldNotifyAttention({ ...base, next: 2 })).toBe(false);
    expect(shouldNotifyAttention({ ...base, next: 1 })).toBe(false);
    expect(shouldNotifyAttention({ ...base, hidden: false })).toBe(false);
    expect(shouldNotifyAttention({ ...base, enabled: false })).toBe(false);
  });

  it("names the count and no task", () => {
    expect(attentionNotificationText(1).title).toBe("1 item needs you");
    expect(attentionNotificationText(4).title).toBe("4 items need you");
  });

  it("stays off when the browser permission is refused or later revoked", async () => {
    answer = "denied";
    expect(await setAttentionNotificationsEnabled(true)).toBe(false);
    expect(attentionNotificationsEnabled()).toBe(false);
    permission = "default";
    answer = "granted";
    expect(await setAttentionNotificationsEnabled(true)).toBe(true);
    expect(attentionNotificationsEnabled()).toBe(true);
    permission = "denied";
    expect(attentionNotificationsEnabled()).toBe(false);
  });

  it("carries the count to the tab title and clears it on unmount", async () => {
    await render("company-1", 3);
    expect(getAttentionTitleCount()).toBe(3);
    await act(async () => root.render(null));
    expect(getAttentionTitleCount()).toBe(0);
  });

  it("shows one replaceable notification for new items and opens the Inbox on click", async () => {
    await setAttentionNotificationsEnabled(true);
    hidden = true;
    await render("company-1", 2);
    expect(shown).toHaveLength(0);
    await render("company-1", 3);
    expect(shown).toHaveLength(1);
    expect(shown[0]!.title).toBe("3 items need you");
    expect(shown[0]!.options?.tag).toBe("paperclip-attention-company-1");
    shown[0]!.onclick?.();
    expect(navigate).toHaveBeenCalledWith("/decisions");
    // Another company's first count is not growth.
    await render("company-2", 9);
    expect(shown).toHaveLength(1);
  });

  it("reads the count for a hidden tab only after the person opted in", async () => {
    vi.useFakeTimers();
    try {
      summary.mockResolvedValue({ totalCount: 5, generatedAt: new Date().toISOString() });
      await render("company-1", 2);
      hidden = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(HIDDEN_ATTENTION_POLL_MS); });
      expect(summary).not.toHaveBeenCalled();
      await setAttentionNotificationsEnabled(true);
      hidden = false;
      await act(async () => { await vi.advanceTimersByTimeAsync(HIDDEN_ATTENTION_POLL_MS); });
      expect(summary).not.toHaveBeenCalled();
      hidden = true;
      await act(async () => { await vi.advanceTimersByTimeAsync(HIDDEN_ATTENTION_POLL_MS); });
      expect(summary).toHaveBeenCalledTimes(1);
      expect(queryClient.getQueryData(coordinatorAttentionSummaryQueryKey("company-1", "user-1"))).toMatchObject({ totalCount: 5 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays silent while the tab is visible or the person has not opted in", async () => {
    hidden = true;
    await render("company-1", 1);
    await render("company-1", 2);
    expect(shown).toHaveLength(0);
    await setAttentionNotificationsEnabled(true);
    hidden = false;
    await render("company-1", 3);
    expect(shown).toHaveLength(0);
  });
});
