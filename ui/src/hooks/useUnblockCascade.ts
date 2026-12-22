import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { issuesApi } from "@/api/issues";
import { queryKeys } from "@/lib/queryKeys";
import { buildBlockerMap, unblockCascadeSteps, type BlockerMap } from "@/lib/unblock-cascade";

/** From one freed task to the next, and how long the freed tasks stay on the map after the last (see .unblock-map-node). */
export const UNBLOCK_STEP_MS = 140;
const UNBLOCK_HOLD_MS = 5_000;

export interface UnblockCascade {
  /** The map to show: while a release plays, the one from before it, so the freed tasks are still there. */
  map: BlockerMap | null;
  /** Freed task → its place in the sequence, while a release plays. */
  freed: ReadonlyMap<string, number>;
  /** Agent of a freed task → the place of its first freed task. */
  wakingAgents: ReadonlyMap<string, number>;
  isLoading: boolean;
  isError: boolean;
}

/** The blocked tasks with what each waits for. The unblock map and the agent floor's network share this one read. */
export const blockedWithBlockersQuery = (companyId: string) => ({
  queryKey: [...queryKeys.issues.list(companyId), "blocked-with-blockers"],
  queryFn: () => issuesApi.list(companyId, { status: "blocked", includeBlockedBy: true }),
});

const NONE: ReadonlyMap<string, number> = new Map();

/**
 * The blocked tasks with their blockers, read once and kept current by the
 * live events that refresh every task list. A release is the change between
 * two reads, as on the agent floor: it plays wherever this hook is mounted
 * when the change arrives.
 */
export function useUnblockCascade(companyId: string | null | undefined, enabled = true): UnblockCascade {
  const query = useQuery({
    ...blockedWithBlockersQuery(companyId!),
    enabled: enabled && !!companyId,
  });
  const current = useMemo(() => (query.data ? buildBlockerMap(query.data) : null), [query.data]);
  const previous = useRef<{ companyId: string; map: BlockerMap } | null>(null);
  const [release, setRelease] = useState<{ companyId: string; map: BlockerMap; freed: Map<string, number>; wakingAgents: Map<string, number> } | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  useEffect(() => {
    if (!current || !companyId) return;
    const before = previous.current;
    previous.current = { companyId, map: current };
    // The first read of a company is the state of things, not a change.
    if (!before || before.companyId !== companyId) return;
    const steps = unblockCascadeSteps(before.map, current);
    if (!steps.length) return;
    const wakingAgents = new Map<string, number>();
    for (const step of steps) if (step.assigneeAgentId && !wakingAgents.has(step.assigneeAgentId)) wakingAgents.set(step.assigneeAgentId, step.step);
    setRelease({ companyId, map: before.map, freed: new Map(steps.map((step) => [step.id, step.step])), wakingAgents });
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { timer.current = null; setRelease(null); }, steps.length * UNBLOCK_STEP_MS + UNBLOCK_HOLD_MS);
  }, [current, companyId]);
  const playing = release && release.companyId === companyId ? release : null;
  return {
    map: playing?.map ?? current,
    freed: playing?.freed ?? NONE,
    wakingAgents: playing?.wakingAgents ?? NONE,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
