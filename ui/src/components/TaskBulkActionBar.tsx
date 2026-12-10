import { useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { BULK_TASK_STATUSES, bulkTaskChangeNeedsConfirmation, bulkTaskConfirmation, type BulkTaskStatus } from "@/lib/task-selection";
import { taskStatusLabel } from "@/lib/task-status-presentation";
import { StatusGlyph } from "./StatusGlyph";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "./ui/alert-dialog";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "./ui/dropdown-menu";

/** An assignee as the pickers name one: `agent:<id>` or `user:<id>`. */
export type TaskBulkAssigneeOption = { value: string; label: string };

type BulkChange = { status: BulkTaskStatus } | { assignee: TaskBulkAssigneeOption; agent: boolean };

/**
 * The actions on the selected rows of a task list. Stays in view at the bottom of the list while rows are selected.
 * A change of many tasks asks first; Cancel leaves the tasks and the selection as they are.
 */
export function TaskBulkActionBar({ count, busy, agents, people, onSetStatus, onAssign, onClear }: {
  count: number;
  busy: boolean;
  agents: readonly TaskBulkAssigneeOption[];
  people: readonly TaskBulkAssigneeOption[];
  onSetStatus: (status: BulkTaskStatus) => void;
  onAssign: (assignee: string) => void;
  onClear: () => void;
}) {
  const [pending, setPending] = useState<BulkChange>();
  const apply = (change: BulkChange) => "status" in change ? onSetStatus(change.status) : onAssign(change.assignee.value);
  const choose = (change: BulkChange) => bulkTaskChangeNeedsConfirmation(count) ? setPending(change) : apply(change);
  const confirmation = pending ? bulkTaskConfirmation(count, "status" in pending ? { status: taskStatusLabel(pending.status) } : { assignee: pending.assignee.label, agent: pending.agent }) : null;
  const assignees = (label: string, options: readonly TaskBulkAssigneeOption[], agent: boolean) => options.length ? <>
    <DropdownMenuLabel>{label}</DropdownMenuLabel>
    {options.map(option => <DropdownMenuItem key={option.value} onSelect={() => choose({ assignee: option, agent })}><span className="truncate">{option.label}</span></DropdownMenuItem>)}
  </> : null;
  return (<>
    <div role="toolbar" aria-label="Bulk actions" className="sticky bottom-4 z-20 flex flex-wrap items-center gap-2 self-center rounded-lg border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-md">
      <span role="status" className="px-1 font-medium tabular-nums">{busy ? `Updating ${count} ${count === 1 ? "task" : "tasks"}…` : `${count} selected`}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="outline" size="sm" disabled={busy}>Set status<ChevronDown aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent collisionPadding={8} align="start" aria-label="Set the status of the selected tasks">
          {BULK_TASK_STATUSES.map(status => <DropdownMenuItem key={status} onSelect={() => choose({ status })}><StatusGlyph status={status} size="md" />{taskStatusLabel(status)}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="outline" size="sm" disabled={busy || agents.length + people.length === 0}>Assign to<ChevronDown aria-hidden="true" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent collisionPadding={8} align="start" className="max-w-64" aria-label="Assign the selected tasks">
          {assignees("Agents", agents, true)}
          {agents.length && people.length ? <DropdownMenuSeparator /> : null}
          {assignees("People", people, false)}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="ghost" size="sm" disabled={busy} onClick={onClear}><X aria-hidden="true" />Clear selection</Button>
    </div>
    {pending && confirmation ? <AlertDialog open onOpenChange={open => { if (!open) setPending(undefined); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{confirmation.title}</AlertDialogTitle>
          <AlertDialogDescription>{confirmation.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => apply(pending)}>{confirmation.confirm}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog> : null}
  </>);
}
