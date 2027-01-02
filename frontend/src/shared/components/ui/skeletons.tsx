import * as React from "react";
import { LoadingStatus } from "@/shared/components/ui/loading-status";
import { Skeleton } from "@/shared/components/ui/skeleton";
import { cn } from "@/shared/utils/utils";

/**
 * Reusable content-aware skeleton layouts matching the enterprise workbench
 * geometry across dark and light modes with reduced-motion support.
 */

function LoadingSkeleton({
  children,
  className,
  label,
}: {
  children: React.ReactNode;
  className?: string;
  label: string;
}) {
  return (
    <>
      <LoadingStatus label={label} />
      <div className={cn("space-y-4", className)} aria-hidden="true">
        {children}
      </div>
    </>
  );
}

export function PageSkeleton({ className }: { className?: string }) {
  return (
    <LoadingSkeleton className={className} label="Loading page…">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 max-w-full space-y-1.5">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-3.5 w-80" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-9 w-24 rounded-lg" />
          <Skeleton className="h-9 w-28 rounded-lg" />
        </div>
      </div>

      <div className="grid grid-cols-2 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="min-w-0 space-y-2 px-4 py-3">
            <Skeleton className="h-3 w-full max-w-[6rem]" />
            <Skeleton className="h-6 w-full max-w-[4rem]" />
            <Skeleton className="h-3 w-full max-w-[7rem]" />
          </div>
        ))}
      </div>

      <TableSkeletonContent showHeader={false} rows={6} columns={5} />
    </LoadingSkeleton>
  );
}

interface TableSkeletonProps {
  columns?: number;
  rows?: number;
  showHeader?: boolean;
}

export function TableSkeleton({
  className,
  ...props
}: TableSkeletonProps & { className?: string }) {
  return (
    <LoadingSkeleton className={className} label="Loading table…">
      <TableSkeletonContent {...props} />
    </LoadingSkeleton>
  );
}

function TableSkeletonContent({
  columns = 5,
  rows = 6,
  showHeader = true,
}: TableSkeletonProps) {
  return (
    <div className="space-y-4">
      {showHeader ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1.5">
            <Skeleton className="h-6 w-44" />
            <Skeleton className="h-3.5 w-72 max-w-full" />
          </div>
          <Skeleton className="h-9 w-32 rounded-lg" />
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-[var(--card-shadow)]">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <Skeleton className="h-9 w-full max-w-[14rem] rounded-lg" />
            <Skeleton className="h-9 w-full max-w-[8rem] rounded-lg" />
          </div>
          <Skeleton className="h-9 w-24 shrink-0 rounded-lg" />
        </div>

        {/* Column headers */}
        <div
          className="grid gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 px-4 py-2.5"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: columns }).map((_, index) => (
            <Skeleton key={index} className="h-3 w-full max-w-[5rem]" />
          ))}
        </div>

        {/* Rows */}
        <div className="divide-y divide-[var(--border-subtle)]/70">
          {Array.from({ length: rows }).map((_, rowIndex) => (
            <div
              key={rowIndex}
              className="grid items-center gap-3 px-4 py-3"
              style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
            >
              {Array.from({ length: columns }).map((_, colIndex) => (
                <div key={colIndex} className="min-w-0">
                  <Skeleton
                    className={cn(
                      "h-4",
                      colIndex === 0
                        ? "w-3/4"
                        : colIndex === columns - 1
                          ? "ml-auto w-full max-w-[4rem]"
                          : "w-2/3",
                    )}
                  />
                </div>
              ))}
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-4 py-2.5">
          <Skeleton className="h-3.5 w-32" />
          <div className="flex items-center gap-1.5">
            <Skeleton className="h-7 w-16 rounded-md" />
            <Skeleton className="h-7 w-16 rounded-md" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function DashboardSkeleton({ className }: { className?: string }) {
  return (
    <LoadingSkeleton className={cn("space-y-6", className)} label="Loading dashboard…">
      {/* Borderless Overview Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Skeleton className="h-7 w-28" />
            <Skeleton className="h-5 w-20 rounded-full" />
          </div>
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-28 rounded-lg" />
          <Skeleton className="h-8 w-28 rounded-lg" />
        </div>
      </div>

      {/* Four Independent KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div
            key={index}
            className="min-w-0 space-y-2.5 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-3.5 w-full max-w-[7rem]" />
              <Skeleton className="h-4 w-4 shrink-0 rounded" />
            </div>
            <Skeleton className="h-7 w-16" />
            <Skeleton className="h-3 w-full max-w-[9rem]" />
          </div>
        ))}
      </div>

      {/* Middle 12-Col Row: Execution Health Donut + Needs Attention */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 space-y-4 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 lg:col-span-7">
          <div className="space-y-1">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-full max-w-[16rem]" />
          </div>
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            <Skeleton className="mx-auto h-36 w-36 shrink-0 rounded-full sm:mx-0" />
            <div className="min-w-0 flex-1 space-y-2.5">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
            </div>
          </div>
        </div>

        <div className="min-w-0 space-y-4 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 lg:col-span-5">
          <div className="space-y-1">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-full max-w-[14rem]" />
          </div>
          <div className="space-y-3">
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
            <Skeleton className="h-10 w-full rounded-lg" />
          </div>
        </div>
      </div>

      {/* Bottom 12-Col Row: Recent Executions Table + Recent Projects */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <TableSkeletonContent showHeader={false} columns={5} rows={5} />
        </div>
        <div className="min-w-0 space-y-3 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4 lg:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-4 w-full max-w-[7rem]" />
            <Skeleton className="h-3.5 w-14 shrink-0" />
          </div>
          <div className="space-y-2.5">
            {Array.from({ length: 5 }).map((_, index) => (
              <Skeleton key={index} className="h-10 w-full rounded-lg" />
            ))}
          </div>
        </div>
      </div>
    </LoadingSkeleton>
  );
}

export function FormSkeleton({
  fields = 4,
  className,
}: {
  fields?: number;
  className?: string;
}) {
  return (
    <LoadingSkeleton className={className} label="Loading form…">
      <div className="space-y-1.5">
        <Skeleton className="h-6 w-44" />
        <Skeleton className="h-3.5 w-72 max-w-full" />
      </div>
      <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5">
        {Array.from({ length: fields }).map((_, index) => (
          <div key={index} className="space-y-1.5">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-9 w-full rounded-lg" />
          </div>
        ))}
        <div className="flex justify-end gap-2 pt-2">
          <Skeleton className="h-9 w-24 rounded-lg" />
          <Skeleton className="h-9 w-28 rounded-lg" />
        </div>
      </div>
    </LoadingSkeleton>
  );
}

export function DetailPanelSkeleton({ className }: { className?: string }) {
  return (
    <LoadingSkeleton className={className} label="Loading details…">
      <div className="flex flex-wrap items-center justify-between gap-3 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
        <div className="min-w-0 max-w-full space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-5 w-20 rounded-full" />
          </div>
          <Skeleton className="h-3.5 w-64" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-8 w-24 rounded-lg" />
          <Skeleton className="h-8 w-28 rounded-lg" />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-3 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
          <Skeleton className="h-4 w-36" />
          <div className="grid grid-cols-2 gap-3">
            <Skeleton className="h-14 rounded-lg" />
            <Skeleton className="h-14 rounded-lg" />
          </div>
        </div>
        <div className="min-w-0 space-y-3 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-4">
          <Skeleton className="h-4 w-36" />
          <div className="grid grid-cols-2 gap-3">
            <Skeleton className="h-14 rounded-lg" />
            <Skeleton className="h-14 rounded-lg" />
          </div>
        </div>
      </div>

      <TableSkeletonContent showHeader={false} rows={5} columns={4} />
    </LoadingSkeleton>
  );
}
