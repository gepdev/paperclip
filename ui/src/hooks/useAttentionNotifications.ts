import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { attentionApi } from "@/api/attention";
import { coordinatorAttentionSummaryQueryKey } from "@/lib/coordinator-attention";
import { useNavigate } from "@/lib/router";
import { useCoordinatorWorkspaceEnabled } from "./useCoordinatorWorkspaceEnabled";
import {
  attentionNotificationText,
  attentionNotificationsEnabled,
  attentionNotificationsSupported,
  setAttentionNotificationsEnabled,
  setAttentionTitleCount,
  shouldNotifyAttention,
  subscribeAttentionNotificationPreference,
} from "@/lib/attention-notifications";

/** A hidden tab refetches nothing on its own, so the count is read this often for a person who opted in. */
export const HIDDEN_ATTENTION_POLL_MS = 60_000;

/** Carries the Inbox count to the tab title and, when the person opted in, to a browser notification. */
export function useAttentionSignals(companyId: string | null | undefined, count: number) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // The person the sidebar reads the count for: the read lands under the sidebar's key.
  const { userId } = useCoordinatorWorkspaceEnabled();

  useEffect(() => {
    if (!companyId || !userId) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden" || !attentionNotificationsEnabled()) return;
      void queryClient.fetchQuery({
        queryKey: coordinatorAttentionSummaryQueryKey(companyId, userId),
        queryFn: () => attentionApi.summary(companyId),
        staleTime: 0,
      }).catch(() => {});
    }, HIDDEN_ATTENTION_POLL_MS);
    return () => window.clearInterval(timer);
  }, [companyId, userId, queryClient]);
  const previous = useRef<{ companyId: string; count: number } | null>(null);

  useEffect(() => { setAttentionTitleCount(count); }, [count]);
  useEffect(() => () => setAttentionTitleCount(0), []);

  useEffect(() => {
    if (!companyId) return;
    const known = previous.current?.companyId === companyId ? previous.current.count : null;
    previous.current = { companyId, count };
    if (!shouldNotifyAttention({
      previous: known,
      next: count,
      hidden: document.visibilityState === "hidden",
      enabled: attentionNotificationsEnabled(),
    })) return;
    const { title, body } = attentionNotificationText(count);
    // One notification per company: a newer count replaces the older one.
    const notification = new window.Notification(title, { body, tag: `paperclip-attention-${companyId}` });
    notification.onclick = () => {
      window.focus();
      navigate("/decisions");
      notification.close();
    };
  }, [companyId, count, navigate]);
}

export function useAttentionNotificationPreference() {
  const supported = attentionNotificationsSupported();
  const enabled = useSyncExternalStore(subscribeAttentionNotificationPreference, attentionNotificationsEnabled, () => false);
  const toggle = useCallback(() => setAttentionNotificationsEnabled(!attentionNotificationsEnabled()), []);
  return { supported, enabled, toggle };
}
