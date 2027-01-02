import * as React from "react";
import { cn } from "@/shared/utils/utils";

export interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  /** "surface" renders a solid bordered panel; "embedded" renders borderless inside tables or cards. */
  variant?: "surface" | "embedded";
}

/**
 * Consistent, theme-aware empty state for tables, lists, and panels.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  variant = "surface",
  className,
  ...props
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2.5 text-center",
        variant === "surface"
          ? "min-h-[13rem] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-6 py-10 shadow-[var(--card-shadow)]"
          : "min-h-[11rem] px-6 py-10",
        className,
      )}
      {...props}
    >
      {icon ? (
        <div
          aria-hidden="true"
          className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/60 text-[var(--text-secondary)]"
        >
          {icon}
        </div>
      ) : null}
      <div className="space-y-1">
        <p className="text-sm font-semibold text-[var(--text-primary)]">
          {title}
        </p>
        {description ? (
          <p className="max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  );
}
