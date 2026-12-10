import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Stands where a coordinator screen's content will be while it loads, in the
 * shape of that content, so the screen does not start as one line of text and
 * then jump. The label is what a screen reader hears; the frames do not animate.
 */
function CoordinatorLoading({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return <div role="status" aria-label={label} className={className}>
    <span className="sr-only">{label}…</span>
    {children}
  </div>;
}

/** Rows of a task list or a table: the first row stands for the column header. */
export function CoordinatorRowsSkeleton({ label, rows, className }: { label: string; rows: number; className?: string }) {
  return <CoordinatorLoading label={label} className={className}>
    {Array.from({ length: rows }, (_, row) => <div key={row} aria-hidden="true" className="task-row-skeleton">
      <Skeleton className="h-4 w-4 shrink-0" />
      <Skeleton className={row ? "h-4 w-2/5" : "h-4 w-16"} />
      <Skeleton className="ml-auto hidden h-4 w-20 sm:block" />
      <Skeleton className="hidden h-4 w-24 sm:block" />
    </div>)}
  </CoordinatorLoading>;
}

/** The columns of the task board, each with its heading and two cards. */
export function CoordinatorBoardSkeleton({ label }: { label: string }) {
  return <CoordinatorLoading label={label} className="flex gap-3 overflow-hidden pb-4">
    {Array.from({ length: 8 }, (_, column) => <div key={column} aria-hidden="true" className="w-(--sz-260px) shrink-0">
      <div className="mb-1 flex items-center gap-2 px-3 py-2"><Skeleton className="h-4 w-4" /><Skeleton className="h-4 w-20" /></div>
      <div className="space-y-1 rounded-md bg-muted/20 p-2"><Skeleton className="h-24 w-full" /><Skeleton className="h-24 w-full" /></div>
    </div>)}
  </CoordinatorLoading>;
}

/** A list of bordered cards: `detail` adds the third line a decision receipt has. */
export function CoordinatorCardListSkeleton({ label, cards = 3, detail = false }: { label: string; cards?: number; detail?: boolean }) {
  return <CoordinatorLoading label={label} className="space-y-3">
    {Array.from({ length: cards }, (_, card) => <div key={card} aria-hidden="true" className="flex items-center gap-3 rounded-xl border border-border bg-card p-4">
      <Skeleton className="size-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        <Skeleton className="h-5 w-3/5" />
        {detail ? <Skeleton className="h-5 w-4/5" /> : null}
        <Skeleton className="h-4 w-1/3" />
      </div>
    </div>)}
  </CoordinatorLoading>;
}

/** A document or an approval in the review panel: `heading` when its title is not on screen yet. */
export function CoordinatorDocumentSkeleton({ label, heading = false }: { label: string; heading?: boolean }) {
  return <CoordinatorLoading label={label} className="space-y-4">
    {heading ? <Skeleton aria-hidden="true" className="h-7 w-2/5" /> : null}
    <div aria-hidden="true" className="space-y-2">
      <Skeleton className="h-5 w-full" /><Skeleton className="h-5 w-11/12" /><Skeleton className="h-5 w-4/5" /><Skeleton className="h-5 w-3/5" />
    </div>
  </CoordinatorLoading>;
}
