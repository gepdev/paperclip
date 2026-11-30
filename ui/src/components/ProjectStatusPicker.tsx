import { useState } from "react";
import { PROJECT_STATUSES, type ProjectStatus } from "@paperclipai/shared";
import { cn } from "../lib/utils";
import { StatusBadge } from "./StatusBadge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";

function statusLabel(status: string): string {
  const text = status.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The project status is set by hand: nothing derives it from the tasks. This
 * is the control that changes it, so a project does not stay "planned" forever.
 */
export function ProjectStatusPicker({
  status,
  onChange,
  disabled,
}: {
  status: ProjectStatus;
  onChange: (status: ProjectStatus) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Project status: ${statusLabel(status)}. Change status`}
          disabled={disabled}
          className="cursor-pointer rounded-full transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60"
        >
          <StatusBadge status={status} />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-40 p-1" align="end">
        {PROJECT_STATUSES.map((option) => (
          <Button
            key={option}
            variant="ghost"
            size="sm"
            aria-pressed={option === status}
            className={cn("w-full justify-start text-xs", option === status && "bg-accent")}
            onClick={() => {
              setOpen(false);
              if (option !== status) onChange(option);
            }}
          >
            {statusLabel(option)}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
