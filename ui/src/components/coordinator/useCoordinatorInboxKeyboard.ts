import { useEffect, useState } from "react";
import type { AttentionItem } from "@paperclipai/shared";
import { hasBlockingShortcutDialog, resolveAttentionQueueKeyAction } from "@/lib/keyboardShortcuts";

/** The value of the card's `data-attention-card`. */
export const attentionCardKey = (item: AttentionItem) => item.id;

const CARD_CONTROLS = 'textarea:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), button:not([disabled]), a[href]';
const OWNS_ENTER = 'button, a[href], input, select, textarea, summary, [role="button"], [contenteditable="true"]';

function cardElement(key: string): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>("[data-attention-card]")].find((card) => card.dataset.attentionCard === key) ?? null;
}

/**
 * The keyboard cursor of the coordinator Inbox. j/k and the arrows move it
 * over the cards in the order they are shown, Enter puts the focus on the
 * selected card's first control so it can be answered, x dismisses the card,
 * and Escape hands the keys back to the list from inside a card. The cursor
 * exists only once a key has moved it: a click selects nothing.
 */
export function useCoordinatorInboxKeyboard({ items, onDismiss }: {
  items: AttentionItem[];
  onDismiss: (item: AttentionItem) => void;
}): string | null {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    if (selectedKey && !items.some((item) => attentionCardKey(item) === selectedKey)) setSelectedKey(null);
  }, [items, selectedKey]);

  useEffect(() => {
    const select = (item: AttentionItem | undefined) => {
      if (!item) return;
      const key = attentionCardKey(item);
      setSelectedKey(key);
      cardElement(key)?.scrollIntoView({ block: "nearest" });
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        const active = document.activeElement;
        if (!event.defaultPrevented && !hasBlockingShortcutDialog(document) && active instanceof HTMLElement && active.closest("[data-attention-card]")) active.blur();
        return;
      }
      const action = resolveAttentionQueueKeyAction({
        defaultPrevented: event.defaultPrevented,
        key: event.key,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        target: event.target,
        hasOpenDialog: hasBlockingShortcutDialog(document),
        hasSelection: selectedKey !== null,
      });
      if (action === "ignore" || items.length === 0) return;

      const index = selectedKey ? items.findIndex((item) => attentionCardKey(item) === selectedKey) : -1;
      if (action === "next" || action === "previous") {
        event.preventDefault();
        // The list has two ends: the cursor stops there instead of jumping to the other one.
        select(index < 0
          ? items[action === "next" ? 0 : items.length - 1]
          : items[Math.min(items.length - 1, Math.max(0, index + (action === "next" ? 1 : -1)))]);
        return;
      }

      const selected = items[index];
      if (!selected) return;
      if (action === "toggle") {
        // Enter on a focused button or field is that control's own key.
        if (event.target instanceof HTMLElement && event.target.closest(OWNS_ENTER)) return;
        event.preventDefault();
        // The card's own controls come before those of its header (who asked, the ⋯ menu).
        const controls = [...(cardElement(selectedKey!)?.querySelectorAll<HTMLElement>(CARD_CONTROLS) ?? [])];
        (controls.find((control) => !control.closest("[data-attention-context]")) ?? controls[0])?.focus();
        return;
      }
      if (action === "dismiss") {
        event.preventDefault();
        // The cursor moves on to the card that takes the dismissed one's place.
        const neighbour = items[index + 1] ?? items[index - 1];
        onDismiss(selected);
        setSelectedKey(neighbour ? attentionCardKey(neighbour) : null);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [items, selectedKey, onDismiss]);

  return selectedKey;
}
