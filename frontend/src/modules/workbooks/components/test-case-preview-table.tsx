"use client";

import * as React from "react";
import { ChevronDown, ChevronUp, Eye } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";
import { Pagination } from "@/shared/components/ui/pagination";
import { ReadinessBadge } from "@/modules/workbooks/components/readiness-badge";
import {
  clampPage,
  DEFAULT_PAGE_SIZE,
  paginateItems,
} from "@/shared/utils/pagination";
import type { ImportedTestCase } from "@/shared/types";

export interface TestCasePreviewTableProps {
  records: readonly ImportedTestCase[];
  isMinimized?: boolean;
  onToggleMinimize?: () => void;
  onInspectRecord: (recordId: string) => void;
}

function displayOrDash(value: string | undefined): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : "—";
}

export function TestCasePreviewTable({
  records,
  isMinimized = false,
  onToggleMinimize,
  onInspectRecord,
}: TestCasePreviewTableProps) {
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(DEFAULT_PAGE_SIZE);

  const currentPage = clampPage(page, records.length, pageSize);
  const visibleRecords = paginateItems(records, currentPage, pageSize);

  const handlePageSizeChange = (nextSize: number) => {
    setPageSize(nextSize);
    setPage(1);
  };

  return (
    <Card className="min-w-0">
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <CardTitle className="text-base font-semibold">
            Imported Test Cases Preview
          </CardTitle>
          <CardDescription>
            Review imported test cases, readiness status, and validation notes.
            Select View Details to inspect preconditions, test data, and
            original workbook data.
          </CardDescription>
        </div>
        <div className="flex shrink-0 items-center gap-2 self-start sm:self-center">
          <Badge variant="muted" className="tabular-nums">
            {records.length} test case{records.length === 1 ? "" : "s"}
          </Badge>
          {onToggleMinimize ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onToggleMinimize}
              aria-expanded={!isMinimized}
              aria-label={
                isMinimized
                  ? "Expand imported test cases preview"
                  : "Minimize imported test cases preview"
              }
            >
              {isMinimized ? (
                <>
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  Expand
                </>
              ) : (
                <>
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  Minimize
                </>
              )}
            </Button>
          ) : null}
        </div>
      </CardHeader>

      {!isMinimized ? (
        <CardContent className="min-w-0 space-y-4">
        {records.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-8 text-center text-sm text-[var(--text-secondary)]">
            No usable data rows were found under the selected header row.
          </div>
        ) : (
          <>
            {/* Mobile & narrow tablet stacked card layout (< lg) */}
            <div className="space-y-3 lg:hidden">
              {visibleRecords.map((record) => {
                const issueCount = record.validationIssues.length;
                return (
                  <div
                    key={record.id}
                    className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs tabular-nums text-[var(--text-primary)]">
                        <span className="font-semibold">
                          {displayOrDash(record.testCaseId)}
                        </span>
                        <span className="ml-2 text-[var(--text-muted)]">
                          Row {record.sourceRowNumber}
                        </span>
                      </div>
                      <ReadinessBadge readiness={record.readiness} />
                    </div>

                    <p className="text-sm font-medium text-[var(--text-primary)] break-words [overflow-wrap:anywhere]">
                      {displayOrDash(record.title)}
                    </p>

                    <div className="space-y-2 text-xs text-[var(--text-secondary)]">
                      <div>
                        <p className="font-medium text-[var(--text-muted)]">
                          Test Steps:
                        </p>
                        <p className="mt-0.5 h-auto max-h-none overflow-visible whitespace-pre-line break-words [overflow-wrap:anywhere] leading-relaxed">
                          {displayOrDash(record.stepsOriginal)}
                        </p>
                      </div>
                      <div>
                        <p className="font-medium text-[var(--text-muted)]">
                          Expected Result:
                        </p>
                        <p className="mt-0.5 h-auto max-h-none overflow-visible whitespace-pre-line break-words [overflow-wrap:anywhere] leading-relaxed">
                          {displayOrDash(record.expectedResult)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)]/50 pt-2.5">
                      {issueCount > 0 ? (
                        <Badge variant="gold" className="tabular-nums">
                          {issueCount} issue{issueCount === 1 ? "" : "s"}
                        </Badge>
                      ) : (
                        <span className="text-xs text-[var(--text-muted)]">
                          No issues
                        </span>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onInspectRecord(record.id)}
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        View Details
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop table (>= lg): fits card width without horizontal scroll and expands rows dynamically */}
            <div className="hidden lg:block min-w-0 overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
              <table className="w-full table-fixed border-collapse text-left text-[13px] font-normal">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/70 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    <th scope="col" className="w-[100px] px-3 py-2.5 whitespace-nowrap">
                      Test Case ID
                    </th>
                    <th
                      scope="col"
                      style={{ width: "calc(26% - 119px)" }}
                      className="px-3 py-2.5"
                    >
                      Test Case Title
                    </th>
                    <th
                      scope="col"
                      style={{ width: "calc(43% - 196px)" }}
                      className="px-3 py-2.5"
                    >
                      Test Steps
                    </th>
                    <th
                      scope="col"
                      style={{ width: "calc(31% - 141px)" }}
                      className="px-3 py-2.5"
                    >
                      Expected Result
                    </th>
                    <th scope="col" className="w-[152px] px-3 py-2.5 whitespace-nowrap">
                      Readiness
                    </th>
                    <th scope="col" className="w-[64px] px-2 py-2.5 text-center whitespace-nowrap">
                      Issues
                    </th>
                    <th scope="col" className="w-[140px] px-3 py-2.5 text-right whitespace-nowrap">
                      Details
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]/70 font-normal">
                  {visibleRecords.map((record) => {
                    const issueCount = record.validationIssues.length;
                    return (
                      <tr
                        key={record.id}
                        className="h-auto align-top transition-colors hover:bg-[var(--surface-secondary)]/35"
                      >
                        <td className="px-3 py-2.5 align-top text-xs tabular-nums text-[var(--text-primary)]">
                          <div
                            className="truncate font-medium"
                            title={displayOrDash(record.testCaseId)}
                          >
                            {displayOrDash(record.testCaseId)}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            Row {record.sourceRowNumber}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 align-top text-[var(--text-primary)]">
                          <div className="h-auto max-h-none overflow-visible whitespace-normal break-words [overflow-wrap:anywhere] leading-snug">
                            {displayOrDash(record.title)}
                          </div>
                        </td>

                        <td className="h-auto max-h-none overflow-visible px-3 py-2.5 align-top whitespace-normal [overflow-wrap:anywhere] text-[var(--text-secondary)]">
                          <div className="h-auto max-h-none overflow-visible whitespace-pre-line break-words [overflow-wrap:anywhere] leading-relaxed">
                            {displayOrDash(record.stepsOriginal)}
                          </div>
                        </td>

                        <td className="h-auto max-h-none overflow-visible px-3 py-2.5 align-top whitespace-normal [overflow-wrap:anywhere] text-[var(--text-secondary)]">
                          <div className="h-auto max-h-none overflow-visible whitespace-pre-line break-words [overflow-wrap:anywhere] leading-relaxed">
                            {displayOrDash(record.expectedResult)}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 align-top whitespace-nowrap">
                          <ReadinessBadge readiness={record.readiness} />
                        </td>

                        <td className="px-2 py-2.5 align-top text-center whitespace-nowrap">
                          {issueCount > 0 ? (
                            <Badge variant="gold" className="tabular-nums">
                              {issueCount}
                            </Badge>
                          ) : (
                            <span className="text-xs text-[var(--text-muted)]">
                              0
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => onInspectRecord(record.id)}
                            aria-label={`View details for row ${record.sourceRowNumber}${record.testCaseId ? ` (${record.testCaseId})` : ""}`}
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            View Details
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <Pagination
              currentPage={currentPage}
              totalItems={records.length}
              pageSize={pageSize}
              itemLabel="test cases"
              ariaLabel="Imported test cases pagination"
              onPageChange={setPage}
              onPageSizeChange={handlePageSizeChange}
            />
          </>
        )}
        </CardContent>
      ) : null}
    </Card>
  );
}
