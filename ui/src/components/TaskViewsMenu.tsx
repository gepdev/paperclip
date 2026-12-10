import { useId, useState } from "react";
import { Check, ChevronDown, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SAVED_TASK_VIEW_NAME_MAX_LENGTH, SAVED_TASK_VIEWS_MAX, findSavedTaskViewByName, type SavedTaskView } from "@/lib/saved-task-views";
import { TASK_VIEW_GROUPS, taskView, type TaskViewKey } from "@/lib/task-views";
import { cn } from "@/lib/utils";

/**
 * The single control for Inbox views and task status presets (PAP-670).
 * One menu, grouped by scope, so the
 * nav does not have to grow a row every time a view is added.
 */
export function TaskViewsMenu({
  value,
  onChange,
  badgeCount,
  coordinator = false,
  saved,
}: {
  value: TaskViewKey;
  onChange: (next: TaskViewKey) => void;
  /** Unread count surfaced next to the My-work group, mirroring the nav badge. */
  badgeCount?: number;
  coordinator?: boolean;
  /** The person's named views of this page. Without it the menu offers none. */
  saved?: {
    views: readonly SavedTaskView[];
    /** The saved view the page shows right now, if any. */
    activeId?: string | null;
    onOpen: (view: SavedTaskView) => void;
    onSave: (name: string) => void;
    onDelete: (view: SavedTaskView) => void;
  };
}) {
  const active = taskView(value);
  const activeSaved = saved?.views.find(view => view.id === saved.activeId);
  const [saveOpen, setSaveOpen] = useState(false);
  const [name, setName] = useState("");
  const nameId = useId();
  const replaced = saved ? findSavedTaskViewByName(saved.views, name) : undefined;
  const full = !!saved && saved.views.length >= SAVED_TASK_VIEWS_MAX && !replaced;
  return (
    <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          className="h-8 gap-1.5"
          aria-label={`Change view — currently ${activeSaved?.name ?? active.label}`}
        >
          <span className="max-w-(--sz-160px) truncate font-medium">{activeSaved?.name ?? active.label}</span>
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent collisionPadding={8} align="start" className="w-(--sz-260px)">
        {TASK_VIEW_GROUPS.map((group, groupIndex) => (
          <div key={group.label}>
            {groupIndex > 0 ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel className="flex items-center justify-between gap-2">
              <span>{group.label}</span>
              {groupIndex === 0 && badgeCount != null && badgeCount > 0 ? (
                <span className="rounded-full bg-primary px-1.5 text-(length:--text-nano) leading-tight text-primary-foreground">
                  {badgeCount > 99 ? "99+" : badgeCount}
                </span>
              ) : null}
            </DropdownMenuLabel>
            {group.views.filter(view => coordinator || !view.coordinatorOnly).map((view) => {
              const selected = view.key === value && !activeSaved;
              return (
                <DropdownMenuItem
                  key={view.key}
                  onSelect={() => onChange(view.key)}
                  className="items-start gap-2"
                  aria-current={selected ? "true" : undefined}
                >
                  <Check
                    aria-hidden="true"
                    className={cn("mt-0.5 size-3.5 shrink-0", selected ? "opacity-100" : "opacity-0")}
                  />
                  <span className="min-w-0">
                    <span className={cn("block truncate", selected && "font-medium")}>{view.label}</span>
                    <span className="block text-(length:--text-nano) text-muted-foreground">{view.hint}</span>
                  </span>
                </DropdownMenuItem>
              );
            })}
          </div>
        ))}
        {saved ? (
          <div role="group" aria-label="Saved views">
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Saved views</DropdownMenuLabel>
            {saved.views.map(view => (
              <div key={view.id} className="flex items-center gap-1">
                <DropdownMenuItem
                  onSelect={() => saved.onOpen(view)}
                  className="min-w-0 flex-1 gap-2"
                  aria-current={view.id === activeSaved?.id ? "true" : undefined}
                >
                  <Check aria-hidden="true" className={cn("size-3.5 shrink-0", view.id === activeSaved?.id ? "opacity-100" : "opacity-0")} />
                  <span className={cn("truncate", view.id === activeSaved?.id && "font-medium")}>{view.name}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  aria-label={`Delete saved view ${view.name}`}
                  // Keep the menu open: the person sees the view leave the list.
                  onSelect={event => { event.preventDefault(); saved.onDelete(view); }}
                  className="shrink-0"
                >
                  <Trash2 aria-hidden="true" />
                </DropdownMenuItem>
              </div>
            ))}
            <DropdownMenuItem onSelect={() => { setName(""); setSaveOpen(true); }} className="gap-2">
              <Plus aria-hidden="true" className="size-3.5 shrink-0" />
              Save current view…
            </DropdownMenuItem>
          </div>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
    {saved ? (
      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="sm:max-w-md">
          <form
            className="grid gap-4"
            onSubmit={event => {
              event.preventDefault();
              if (!name.trim() || full) return;
              saved.onSave(name);
              setSaveOpen(false);
            }}
          >
            <DialogHeader>
              <DialogTitle>Save current view</DialogTitle>
              <DialogDescription>Keeps the view, search, filters and sort of this page under a name. Columns and the list or board layout are not part of it.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor={nameId}>View name</Label>
              <Input id={nameId} value={name} onChange={event => setName(event.target.value)} maxLength={SAVED_TASK_VIEW_NAME_MAX_LENGTH} autoComplete="off" autoFocus />
              {replaced ? <p role="status" className="text-xs text-muted-foreground">Replaces the saved view “{replaced.name}”.</p> : null}
              {full ? <p role="status" className="text-xs text-muted-foreground">You have {SAVED_TASK_VIEWS_MAX} saved views. Delete one, or use the name of one to replace it.</p> : null}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSaveOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={!name.trim() || full}>{replaced ? "Replace view" : "Save view"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    ) : null}
    </>
  );
}
