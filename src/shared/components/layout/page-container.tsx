import * as React from "react";
import { cn } from "@/shared/utils/utils";

export interface PageContainerProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  /**
   * `fluid` (default) uses the full workspace width for data-heavy pages.
   * `narrow` keeps forms and settings at a readable line length.
   */
  width?: "fluid" | "narrow";
}

export function PageContainer({
  children,
  className,
  width = "fluid",
  ...props
}: PageContainerProps) {
  return (
    <div
      className={cn(
        "w-full min-w-0 px-3 py-3 sm:px-4 lg:px-5 lg:py-4",
        width === "narrow" && "mx-auto max-w-5xl",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export interface PageHeaderProps {
  title: string;
  description?: string;
  breadcrumbs?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  breadcrumbs,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 border-b border-[var(--border-subtle)]/80 pb-3 sm:flex-row sm:items-end sm:justify-between",
        className,
      )}
    >
      <div className="min-w-0 space-y-1">
        {breadcrumbs ? <div className="mb-0.5">{breadcrumbs}</div> : null}
        <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-2xl">
          {title}
        </h1>
        {description ? (
          <p className="max-w-3xl text-sm text-[var(--text-secondary)]">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
