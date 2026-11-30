// What the board tells a person who is looking elsewhere: how many items
// need them, in the tab title, and a browser notification when that number
// grows while the tab is in the background. Notifications are opt-in and the
// choice is kept in this browser.

const PREFERENCE_KEY = "paperclip:attention-notifications";
const PREFERENCE_EVENT = "paperclip:attention-notifications-changed";

let titleCount = 0;
const titleListeners = new Set<() => void>();

export function setAttentionTitleCount(count: number) {
  const next = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (next === titleCount) return;
  titleCount = next;
  for (const listener of titleListeners) listener();
}

export function getAttentionTitleCount() {
  return titleCount;
}

export function subscribeAttentionTitleCount(listener: () => void) {
  titleListeners.add(listener);
  return () => { titleListeners.delete(listener); };
}

export function attentionNotificationsSupported() {
  return typeof window !== "undefined" && "Notification" in window;
}

function readPreference() {
  try {
    return window.localStorage.getItem(PREFERENCE_KEY) === "on";
  } catch {
    return false;
  }
}

/** On only while the browser permission still stands: a person can revoke it outside the board. */
export function attentionNotificationsEnabled() {
  return attentionNotificationsSupported() && window.Notification.permission === "granted" && readPreference();
}

export function subscribeAttentionNotificationPreference(listener: () => void) {
  window.addEventListener(PREFERENCE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(PREFERENCE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

/** Turning it on asks the browser for permission; a refusal leaves it off. */
export async function setAttentionNotificationsEnabled(enabled: boolean): Promise<boolean> {
  if (!attentionNotificationsSupported()) return false;
  let granted = false;
  if (enabled) {
    granted = window.Notification.permission === "granted"
      || (window.Notification.permission !== "denied" && await window.Notification.requestPermission() === "granted");
  }
  try {
    if (granted) window.localStorage.setItem(PREFERENCE_KEY, "on");
    else window.localStorage.removeItem(PREFERENCE_KEY);
  } catch {
    // Without storage the choice lasts for this page only: leave it off.
    granted = false;
  }
  window.dispatchEvent(new Event(PREFERENCE_EVENT));
  return granted;
}

/**
 * Only growth is news, and only for someone who is not looking: a first count
 * after load, a count that falls, and a visible tab stay silent.
 */
export function shouldNotifyAttention(input: { previous: number | null; next: number; hidden: boolean; enabled: boolean }) {
  return input.enabled && input.hidden && input.previous !== null && input.next > input.previous;
}

/** No task titles: a notification can show on a locked or shared screen. */
export function attentionNotificationText(count: number) {
  return {
    title: count === 1 ? "1 item needs you" : `${count} items need you`,
    body: "Open the Paperclip Inbox to answer.",
  };
}
