import * as React from "react";
import { EmptyState, type EmptyStateProps } from "@/shared/components/ui/empty-state";
import { Skeleton } from "@/shared/components/ui/skeleton";
import { cn } from "@/shared/utils/utils";

/**
 * Persistent solid enterprise surface wrapping a toolbar, data table, and
 * optional pagination footer so layout geometry never collapses on empty data.
 */
function DataSurface({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-[var(--card-shadow)]",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Unified table toolbar header inside a DataSurface for search, filters, and
 * secondary actions.
 */
function DataToolbar({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3",
        className,
      )}
      {...props}
    />
  );
}

function TableContainer({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "w-full overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] qa-scrollbar",
        className,
      )}
      {...props}
    />
  );
}

function Table({
  className,
  ...props
}: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <table
      className={cn("w-full caption-bottom text-left text-sm", className)}
      {...props}
    />
  );
}

function TableHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead
      className={cn(
        "border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/70 text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]",
        className,
      )}
      {...props}
    />
  );
}

function TableBody({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tbody
      className={cn("divide-y divide-[var(--border-subtle)]", className)}
      {...props}
    />
  );
}

function TableRow({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      className={cn(
        "transition-colors hover:bg-[var(--surface-secondary)]/40",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({
  className,
  ...props
}: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      scope="col"
      className={cn(
        "px-3 py-2 text-left align-middle font-semibold whitespace-nowrap",
        className,
      )}
      {...props}
    />
  );
}

function TableCell({
  className,
  ...props
}: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      className={cn(
        "px-3 py-2 align-middle text-[var(--text-primary)]",
        className,
      )}
      {...props}
    />
  );
}

function TableEmptyRow({
  colSpan,
  icon,
  title,
  description,
  action,
  className,
}: Pick<EmptyStateProps, "icon" | "title" | "description" | "action" | "className"> & {
  colSpan: number;
}) {
  return (
    <tr className="hover:bg-transparent">
      <td colSpan={colSpan} className="p-0">
        <EmptyState
          variant="embedded"
          icon={icon}
          title={title}
          description={description}
          action={action}
          className={cn("min-h-[12rem] py-10", className)}
        />
      </td>
    </tr>
  );
}

function TableSkeletonRows({
  columns,
  rows = 5,
}: {
  columns: number;
  rows?: number;
}) {
  return (
    <>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <tr key={rowIndex} className="hover:bg-transparent" aria-hidden="true">
          {Array.from({ length: columns }).map((__, colIndex) => (
            <td key={colIndex} className="px-3 py-2.5">
              <Skeleton
                className={cn(
                  "h-4",
                  colIndex === 0
                    ? "w-3/4"
                    : colIndex === columns - 1
                      ? "ml-auto w-14"
                      : "w-2/3",
                )}
              />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

export {
  DataSurface,
  DataToolbar,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableEmptyRow,
  TableHead,
  TableHeader,
  TableRow,
  TableSkeletonRows,
};
