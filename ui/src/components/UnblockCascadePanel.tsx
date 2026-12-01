import { lazy, Suspense, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useUnblockCascade, type UnblockCascade } from "@/hooks/useUnblockCascade";
import { blockerMapDownstream, blockerMapTopDecision, type BlockerMap } from "@/lib/unblock-cascade";
import { issueUrl } from "@/lib/utils";

// The map is drawn only where there is blocked work to show: its own chunk.
const UnblockCascadeMap = lazy(() => import("./UnblockCascadeMap"));

const tasks = (count: number) => `${count} blocked task${count === 1 ? "" : "s"}`;
const waits = (count: number) => `${tasks(count)} wait${count === 1 ? "s" : ""}`;

/** One sentence on the blocked work: the move that frees the most, or that none is the person's. */
export function describeBlockedWork(map: BlockerMap, freedCount = 0): string {
  if (freedCount > 0) return `${freedCount} task${freedCount === 1 ? " is" : "s are"} free to continue.`;
  const top = blockerMapTopDecision(map);
  if (top) return `${waits(top.frees)} behind ${top.node.identifier ?? top.node.title}, which needs you: no decision of yours frees more.`;
  const yours = [...map.nodes.values()].filter((node) => node.needsYou).length;
  if (yours > 0) return `${yours === 1 ? "1 blocked task needs" : `${yours} blocked tasks need`} you. No other task waits behind ${yours === 1 ? "it" : "them"}.`;
  return "No blocked task waits on you: they wait on work in progress.";
}

const mapFallback = <p className="text-sm text-muted-foreground" role="status">Loading the map…</p>;

/**
 * The dashboard's view of the blocked work: what holds it up, what waits
 * behind, and the decision that frees the most. The dashboard owns the read
 * (`useUnblockCascade`), because the agent floor shows the same release.
 */
export function UnblockCascadePanel({ cascade, blockedCount }: {
  cascade: UnblockCascade;
  /** The dashboard summary's count: it says there is something to show before the map has loaded. */
  blockedCount: number;
}) {
  const { map, freed } = cascade;
  const waiting = map ? [...map.nodes.values()].filter((node) => node.waiting).length : blockedCount;
  if (waiting === 0 && freed.size === 0) return null;
  const top = map && freed.size === 0 ? blockerMapTopDecision(map) : null;
  return (
    <div className="min-w-0">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Blocked work</h3>
        <span className="text-xs text-muted-foreground">{tasks(waiting)}</span>
      </div>
      <Card className="block space-y-3 p-4">
        {!map ? (
          <p className="text-sm text-muted-foreground" role={cascade.isError ? "alert" : "status"}>
            {cascade.isError ? "The blocked tasks could not be loaded." : "Loading the blocked tasks…"}
          </p>
        ) : (
          <>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" aria-live="polite">
              <span>{describeBlockedWork(map, freed.size)}</span>
              {top ? <Link to={issueUrl(top.node)} className="text-xs underline underline-offset-2">Open {top.node.identifier ?? "the task"}</Link> : null}
            </p>
            <Suspense fallback={mapFallback}>
              <UnblockCascadeMap map={map} freed={freed} />
            </Suspense>
            <p className="text-(length:--text-nano) text-muted-foreground">
              Left: what holds work up. Right: what waits behind it. +N: blocked tasks behind a task. Point at a task to follow its chain.
            </p>
          </>
        )}
      </Card>
    </div>
  );
}

/**
 * On an Inbox card about a blocker: the tasks that wait behind it, on request.
 * Closed, it reads nothing.
 */
export function UnblockCascadeDisclosure({ companyId, blockerId }: { companyId: string; blockerId: string }) {
  const [open, setOpen] = useState(false);
  const cascade = useUnblockCascade(companyId, open);
  const { map } = cascade;
  const behind = map?.nodes.has(blockerId) ? blockerMapDownstream(map, blockerId).length : 0;
  return (
    <div className="space-y-3">
      <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        {open ? "Hide what waits on it" : "Show what waits on it"}
      </Button>
      {!open ? null : !map ? (
        <p className="text-sm text-muted-foreground" role={cascade.isError ? "alert" : "status"}>
          {cascade.isError ? "The blocked tasks could not be loaded." : "Loading the blocked tasks…"}
        </p>
      ) : behind === 0 && cascade.freed.size === 0 ? (
        <p className="text-sm text-muted-foreground">No blocked task waits on it through a dependency.</p>
      ) : (
        <Suspense fallback={mapFallback}>
          <UnblockCascadeMap map={map} freed={cascade.freed} focusId={blockerId} />
        </Suspense>
      )}
    </div>
  );
}
