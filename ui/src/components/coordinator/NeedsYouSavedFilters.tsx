import { useRef, useState, type FormEvent } from "react";
import { InboxFilter } from "@/components/InboxFilter";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { NEEDS_YOU_SAVED_FILTER_NAME_MAX, deleteNeedsYouSavedFilter, loadNeedsYouSavedFilters, saveNeedsYouSavedFilter, sameNeedsYouToolbar, type NeedsYouToolbar } from "@/lib/coordinator-attention";

/**
 * The toolbar combinations a person named: apply one, save the current one,
 * delete one. A saved filter holds what the toolbar keeps between visits
 * (assignee, agent, project, grouping); the search text is typed per visit and
 * is not part of it. Mount it with a key per company and person.
 */
export function NeedsYouSavedFilters({ storageKey, current, onApply, disabled }: {
  storageKey: string | null;
  current: NeedsYouToolbar;
  onApply: (toolbar: NeedsYouToolbar) => void;
  disabled?: boolean;
}) {
  const [filters, setFilters] = useState(() => loadNeedsYouSavedFilters(storageKey));
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const control = useRef<HTMLSpanElement>(null);
  const active = filters.find(filter => sameNeedsYouToolbar(filter.toolbar, current));
  const replaces = filters.some(filter => filter.name === name.trim());
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setFilters(saveNeedsYouSavedFilter(storageKey, name, current));
    setNaming(false);
  };
  return <span ref={control} className="contents">
    <InboxFilter label="Saved filters" heading="Saved filters" value={active?.name ?? ""} disabled={disabled}
      defaultLabel={active ? undefined : "Saved filters"}
      options={filters.map(filter => ({ value: filter.name, label: filter.name }))}
      onChange={chosen => { const filter = filters.find(entry => entry.name === chosen); if (filter) onApply(filter.toolbar); }}>
      {filters.length === 0 ? <p className="px-2 py-1.5 text-sm text-muted-foreground">No saved filters yet.</p> : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => { setName(""); setNaming(true); }}>Save current filters…</DropdownMenuItem>
      {filters.length > 0 ? <DropdownMenuSub>
        <DropdownMenuSubTrigger>Delete a saved filter</DropdownMenuSubTrigger>
        <DropdownMenuSubContent aria-label="Delete a saved filter" collisionPadding={8} className="max-w-(--sz-260px)">
          {filters.map(filter => <DropdownMenuItem key={filter.name} variant="destructive" aria-label={`Delete ${filter.name}`}
            onSelect={() => setFilters(deleteNeedsYouSavedFilter(storageKey, filter.name))}><span className="truncate">{filter.name}</span></DropdownMenuItem>)}
        </DropdownMenuSubContent>
      </DropdownMenuSub> : null}
    </InboxFilter>
    <Dialog open={naming} onOpenChange={setNaming}>
      {/* The menu item that opened the dialog is gone when it closes: focus goes back to the control. */}
      <DialogContent className="sm:max-w-md" onCloseAutoFocus={event => { event.preventDefault(); control.current?.querySelector("button")?.focus(); }}>
        <form className="flex min-w-0 flex-col gap-4" onSubmit={save}>
          <DialogHeader>
            <DialogTitle>Save current filters</DialogTitle>
            <DialogDescription>Keeps the assignee, agent, project and grouping chosen now, in this browser.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="needs-you-saved-filter-name">Name</label>
            <Input id="needs-you-saved-filter-name" value={name} maxLength={NEEDS_YOU_SAVED_FILTER_NAME_MAX} autoFocus
              aria-describedby={replaces ? "needs-you-saved-filter-replaces" : undefined}
              onChange={event => setName(event.target.value)} />
            {replaces ? <p id="needs-you-saved-filter-replaces" className="text-sm text-muted-foreground">Replaces the saved filter with this name.</p> : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setNaming(false)}>Cancel</Button>
            <Button type="submit" disabled={!name.trim()}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </span>;
}
