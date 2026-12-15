"use client";

import { ThemeSwitch } from "@/shared/components/layout/theme-switch";
import { useTheme } from "@/shared/components/theme/theme-provider";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip";

export interface ThemeToggleProps {
  className?: string;
}

/**
 * Accessible Dark/Light theme switcher that persists preference without altering the route.
 */
export function ThemeToggle({ className }: ThemeToggleProps) {
  const { theme, isHydrated, toggleTheme } = useTheme();

  const effectiveTheme = isHydrated ? theme : "dark";
  const isDark = effectiveTheme === "dark";
  const nextLabel = isDark ? "Light" : "Dark";
  const ariaLabel = isHydrated
    ? `Switch to ${nextLabel.toLowerCase()} theme (currently ${effectiveTheme})`
    : "Toggle color theme";

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <ThemeSwitch
          checked={isDark}
          onToggle={toggleTheme}
          aria-label={ariaLabel}
          className={className}
        />
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {isHydrated ? `Switch to ${nextLabel} mode` : "Toggle theme"}
      </TooltipContent>
    </Tooltip>
  );
}
