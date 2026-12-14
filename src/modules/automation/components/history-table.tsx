"use client";

import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ExternalLink,
  SearchX,
} from "lucide-react";
import { StatusBadge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip";
import { ExecutionModeBadge } from "@/modules/automation/components/execution-mode-badge";
import { APP_ROUTES } from "@/shared/constants/constants";
import {
  deriveRunOutcomeSummary,
  formatHistoryDuration,
  formatHistoryTimestamp,
} from "@/modules/automation/services";
import type {
  ExecutionHistoryRun,
  HistorySortConfig,
  HistorySortField,
} from "@/shared/types";

export interface HistoryTableProps {
  runs: readonly ExecutionHistoryRun[];
  totalUnfilteredCount: number;
  sort: HistorySortConfig;
  onSortChange: (field: HistorySortField) => void;
  onResetFilters: () => void;
}

export function HistoryTable({
  runs,
  totalUnfilteredCount,
  sort,
  onSortChange,
  onResetFilters,
}: HistoryTableProps) {
  return (
    <Card>
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <CardTitle className="text-base">Execution Records</CardTitle>
          <CardDescription>
            Showing {runs.length} of {totalUnfilteredCount} run
            {totalUnfilteredCount === 1 ? "" : "s"}.
          </CardDescription>
        </div>
      </CardHeader>

      <CardContent>
        {runs.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-subtle)] px-6 py-10 text-center">
            <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]">
              <SearchX className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              No matching runs found
            </p>
            <p className="mt-1 max-w-md text-xs text-[var(--text-secondary)]">
              No history records match your current search query or filter
              selections.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-4"
              onClick={onResetFilters}
            >
              Reset Filters
            </Button>
          </div>
        ) : (
          <>
            {/* Mobile card layout (< md) so narrow viewports never overflow horizontally */}
            <div className="space-y-3 md:hidden">
              {runs.map((run) => {
                const outcomeSummary = deriveRunOutcomeSummary(run);
                const detailHref = `${APP_ROUTES.history}/${encodeURIComponent(run.runId)}`;
                const primaryTitle = run.runName || run.sourceFileName || "—";

                return (
                  <div
                    key={run.runId}
                    className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/35 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link
                        href={detailHref}
                        className="font-mono text-xs font-semibold text-[var(--primary)] underline-offset-4 hover:underline"
                      >
                        {run.runId}
                      </Link>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={run.runStatus} />
                        <ExecutionModeBadge mode={run.executionMode} />
                      </div>
                    </div>

                    <div className="space-y-0.5">
                      <p className="break-words text-sm font-semibold text-[var(--text-primary)]">
                        {primaryTitle}
                      </p>
                      {run.runName && run.sourceFileName ? (
                        <p className="break-all font-mono text-xs text-[var(--text-muted)]">
                          {run.sourceFileName}
                        </p>
                      ) : null}
                    </div>

                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                      <div>
                        <dt className="text-[var(--text-muted)]">Started</dt>
                        <dd className="font-mono text-[var(--text-secondary)]">
                          {formatHistoryTimestamp(run.startedAt)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--text-muted)]">Duration</dt>
                        <dd className="font-mono text-[var(--text-secondary)]">
                          {formatHistoryDuration(run.durationMs)}
                        </dd>
                      </div>
                      <div className="col-span-2 flex items-center gap-4 pt-1">
                        <span>
                          <span className="text-[var(--text-muted)]">
                            Total:{" "}
                          </span>
                          <span className="font-mono font-semibold text-[var(--text-primary)]">
                            {outcomeSummary.totalTests}
                          </span>
                        </span>
                        <span>
                          <span className="text-[var(--text-muted)]">
                            Passed:{" "}
                          </span>
                          <span className="font-mono text-[var(--status-pass-fg)]">
                            {outcomeSummary.passedCount}
                          </span>
                        </span>
                        <span>
                          <span className="text-[var(--text-muted)]">
                            Failed:{" "}
                          </span>
                          <span className="font-mono text-[var(--status-fail-fg)]">
                            {outcomeSummary.failedCount}
                          </span>
                        </span>
                      </div>
                    </dl>

                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full"
                      asChild
                    >
                      <Link href={detailHref}>
                        View Details
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                );
              })}
            </div>

            {/* Desktop & tablet table (>= md), sized cleanly to fit without horizontal scroll at >= 1280px */}
            <div className="hidden md:block overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
              <table className="w-full border-collapse text-left text-[13px] font-normal">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/70 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    <SortableHeader
                      label="Run ID"
                      field="runId"
                      sort={sort}
                      onSort={onSortChange}
                    />
                    <th scope="col" className="px-2.5 py-2 lg:px-3">
                      Run / Source File
                    </th>
                    <SortableHeader
                      label="Started At"
                      field="startedAt"
                      sort={sort}
                      onSort={onSortChange}
                    />
                    <SortableHeader
                      label="Duration"
                      field="durationMs"
                      sort={sort}
                      onSort={onSortChange}
                    />
                    <SortableHeader
                      label="Total"
                      field="totalTests"
                      sort={sort}
                      onSort={onSortChange}
                    />
                    <th scope="col" className="px-2 py-2 text-center whitespace-nowrap">
                      Passed
                    </th>
                    <th scope="col" className="px-2 py-2 text-center whitespace-nowrap">
                      Failed
                    </th>
                    <SortableHeader
                      label="Status"
                      field="runStatus"
                      sort={sort}
                      onSort={onSortChange}
                    />
                    <th scope="col" className="px-2.5 py-2 whitespace-nowrap lg:px-3">
                      Mode
                    </th>
                    <th
                      scope="col"
                      className="px-2.5 py-2 text-right whitespace-nowrap lg:px-3"
                    >
                      Actions
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-[var(--border-subtle)]/70 font-normal">
                  {runs.map((run) => {
                    const outcomeSummary = deriveRunOutcomeSummary(run);
                    const detailHref = `${APP_ROUTES.history}/${encodeURIComponent(run.runId)}`;
                    const primaryName = run.runName || run.sourceFileName || "—";

                    return (
                      <tr
                        key={run.runId}
                        className="align-middle transition-colors hover:bg-[var(--surface-secondary)]/35"
                      >
                        <td className="px-2.5 py-2 whitespace-nowrap lg:px-3">
                          <Link
                            href={detailHref}
                            className="text-xs font-normal tabular-nums text-[var(--primary)] underline-offset-4 hover:underline"
                          >
                            {run.runId}
                          </Link>
                        </td>

                        <td className="px-2.5 py-2 lg:px-3">
                          <div className="max-w-[180px] space-y-0.5 lg:max-w-[220px] xl:max-w-[260px]">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <p className="truncate font-normal text-[var(--text-primary)]">
                                  {primaryName}
                                </p>
                              </TooltipTrigger>
                              <TooltipContent side="top">
                                {primaryName}
                              </TooltipContent>
                            </Tooltip>

                            {run.runName && run.sourceFileName ? (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <p className="truncate text-xs text-[var(--text-muted)]">
                                    {run.sourceFileName}
                                  </p>
                                </TooltipTrigger>
                                <TooltipContent side="bottom">
                                  {run.sourceFileName}
                                </TooltipContent>
                              </Tooltip>
                            ) : null}
                          </div>
                        </td>

                        <td className="px-2.5 py-2 text-xs tabular-nums text-[var(--text-secondary)] whitespace-nowrap lg:px-3">
                          {formatHistoryTimestamp(run.startedAt)}
                        </td>

                        <td className="px-2.5 py-2 text-xs tabular-nums text-[var(--text-secondary)] whitespace-nowrap lg:px-3">
                          {formatHistoryDuration(run.durationMs)}
                        </td>

                        <td className="px-2.5 py-2 text-center text-xs tabular-nums text-[var(--text-primary)] whitespace-nowrap">
                          {outcomeSummary.totalTests}
                        </td>

                        <td className="px-2 py-2 text-center text-xs tabular-nums text-[var(--status-pass-fg)] whitespace-nowrap">
                          {outcomeSummary.passedCount}
                        </td>

                        <td className="px-2 py-2 text-center text-xs tabular-nums text-[var(--status-fail-fg)] whitespace-nowrap">
                          {outcomeSummary.failedCount}
                        </td>

                        <td className="px-2.5 py-2 whitespace-nowrap lg:px-3">
                          <StatusBadge status={run.runStatus} />
                        </td>

                        <td className="px-2.5 py-2 whitespace-nowrap lg:px-3">
                          <ExecutionModeBadge mode={run.executionMode} />
                        </td>

                        <td className="px-2.5 py-2 text-right whitespace-nowrap lg:px-3">
                          <Button variant="outline" size="sm" asChild>
                            <Link href={detailHref}>
                              View Details
                              <ExternalLink
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                            </Link>
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function SortableHeader({
  label,
  field,
  sort,
  onSort,
}: {
  label: string;
  field: HistorySortField;
  sort: HistorySortConfig;
  onSort: (field: HistorySortField) => void;
}) {
  const isSorted = sort.field === field;
  const ariaSort = isSorted
    ? sort.direction === "asc"
      ? "ascending"
      : "descending"
    : "none";

  const SortIcon = !isSorted
    ? ArrowUpDown
    : sort.direction === "asc"
      ? ArrowUp
      : ArrowDown;

  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className="px-2.5 py-2 whitespace-nowrap lg:px-3"
    >
      <button
        type="button"
        onClick={() => onSort(field)}
        className="inline-flex cursor-pointer items-center gap-1 rounded text-left uppercase tracking-wide text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
      >
        <span>{label}</span>
        <SortIcon
          className={`h-3.5 w-3.5 ${isSorted ? "text-[var(--primary)]" : "opacity-60"}`}
          aria-hidden="true"
        />
      </button>
    </th>
  );
}
