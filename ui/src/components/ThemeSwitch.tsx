import { Moon, Radar, Sun, type LucideIcon } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { THEME_OPTIONS, useTheme, type ThemeName } from "../context/ThemeContext";

export const THEME_ICONS: Record<ThemeName, LucideIcon> = {
  light: Sun,
  dark: Moon,
  "control-room": Radar,
};

/**
 * The theme, one click away: a button that shows the current theme and opens
 * the list of themes. `ThemeToggle` stays the light/dark switch of the surfaces
 * that have no room for a list.
 */
export function ThemeSwitch({ className }: { className?: string }) {
  const { themeName, setTheme } = useTheme();
  const current = THEME_OPTIONS.find((option) => option.value === themeName) ?? THEME_OPTIONS[0];
  const label = `Theme: ${current.label}`;
  const CurrentIcon = THEME_ICONS[current.value];

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={label}
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground",
                className,
              )}
            >
              <CurrentIcon className="h-4 w-4" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top">{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="end" className="w-44">
        <DropdownMenuRadioGroup
          aria-label="Theme"
          value={themeName}
          onValueChange={(value) => setTheme(value as ThemeName)}
        >
          {THEME_OPTIONS.map((option) => {
            const Icon = THEME_ICONS[option.value];
            return (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                <Icon className="text-muted-foreground" aria-hidden="true" />
                {option.label}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
