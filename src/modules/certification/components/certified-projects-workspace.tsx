"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Award, ExternalLink, FileCheck2, Search } from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { Input } from "@/shared/components/ui/input";
import { Pagination } from "@/shared/components/ui/pagination";
import { SelectField } from "@/shared/components/ui/select-field";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableEmptyRow,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
import { cn } from "@/shared/utils/utils";
import {
  paginateCertifiedProjects,
  type CertifiedProjectRecord,
  type CertifiedScopeFilter,
  type CertifiedSortOrder,
  type CertifiedStatusFilter,
} from "@/modules/certification/services/certified-projects";
import { reviewStatusLabels } from "@/modules/reviews/services/qa-workflow";

export type { CertifiedProjectRecord };

const DEFAULT_PAGE_SIZE = 10;

export function CertifiedProjectsWorkspace({
  records,
  viewerId,
}: {
  records: CertifiedProjectRecord[];
  viewerId: string;
}) {
  // Default view for QA Managers is "Certified by Me"
  const [scope, setScope] = useState<CertifiedScopeFilter>("mine");
  const [statusFilter, setStatusFilter] =
    useState<CertifiedStatusFilter>("all");
  const [sort, setSort] = useState<CertifiedSortOrder>("newest");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const mineCount = useMemo(
    () => records.filter((item) => item.managerId === viewerId).length,
    [records, viewerId],
  );

  const paginated = useMemo(
    () =>
      paginateCertifiedProjects(records, {
        scope,
        status: statusFilter,
        query,
        sort,
        viewerId,
        page,
        pageSize,
      }),
    [records, scope, statusFilter, query, sort, viewerId, page, pageSize],
  );

  const hasFiltersActive =
    statusFilter !== "all" || query.trim().length > 0 || scope === "mine";

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Award
              className="h-4 w-4 text-[var(--gold-primary)]"
              aria-hidden="true"
            />
            Completed Certifications
          </CardTitle>
          <p className="text-xs text-[var(--text-secondary)]">
            Revisit certified projects, review records, and printable QA
            certifications.
          </p>
        </div>
        <Badge variant="muted" className="tabular-nums">
          {paginated.totalItems} of {records.length}{" "}
          {records.length === 1 ? "certification" : "certifications"}
        </Badge>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Filter & Sort Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 p-0.5"
              role="group"
              aria-label="Filter by certifier"
            >
              <button
                type="button"
                onClick={() => {
                  setScope("mine");
                  setPage(1);
                }}
                aria-pressed={scope === "mine"}
                className={cn(
                  "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                  scope === "mine"
                    ? "bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                )}
              >
                Certified by Me ({mineCount})
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope("all");
                  setPage(1);
                }}
                aria-pressed={scope === "all"}
                className={cn(
                  "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                  scope === "all"
                    ? "bg-[var(--surface-primary)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                )}
              >
                All Certified ({records.length})
              </button>
            </div>

            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Filter by certification type"
            >
              {(
                [
                  ["all", "All"],
                  ["certified", "Certified"],
                  ["certified_with_exceptions", "With Exceptions"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(value);
                    setPage(1);
                  }}
                  aria-pressed={statusFilter === value}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    statusFilter === value
                      ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <SelectField
              aria-label="Sort certified projects"
              value={sort}
              onValueChange={(next) => {
                setSort(next as CertifiedSortOrder);
                setPage(1);
              }}
              className="w-44 text-xs"
              options={[
                { value: "newest", label: "Newest certified" },
                { value: "oldest", label: "Oldest certified" },
                { value: "name_asc", label: "Project name (A–Z)" },
                { value: "name_desc", label: "Project name (Z–A)" },
              ]}
            />

            <div className="relative flex-1 sm:w-56 sm:flex-none">
              <Search
                className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <Input
                type="search"
                className="h-9 pl-9"
                aria-label="Search certified projects"
                placeholder="Search project or manager"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>
        </div>

        {/* Persistent Table Surface */}
        <TableContainer>
          <Table aria-label="Certified projects">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Project</TableHead>
                <TableHead>Scope</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Certified By</TableHead>
                <TableHead>Certified (UTC)</TableHead>
                <TableHead>Test Cases</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginated.items.length === 0 ? (
                <TableEmptyRow
                  colSpan={7}
                  icon={<Award className="h-5 w-5" aria-hidden="true" />}
                  title={
                    records.length === 0
                      ? "No certified projects yet"
                      : scope === "mine" &&
                          statusFilter === "all" &&
                          !query.trim()
                        ? "No projects certified by you yet"
                        : "No results match your filters"
                  }
                  description={
                    records.length === 0
                      ? "Projects certified by a QA Manager will appear here for quick reference and printing."
                      : scope === "mine" &&
                          statusFilter === "all" &&
                          !query.trim()
                        ? "Switch to All Certified to view certifications released by other QA Managers."
                        : "Try clearing your search or switching filter tabs."
                  }
                  action={
                    records.length > 0 && hasFiltersActive ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setScope("all");
                          setStatusFilter("all");
                          setQuery("");
                          setPage(1);
                        }}
                      >
                        Clear filters
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                paginated.items.map((item) => (
                    <TableRow key={item.reviewId}>
                      <TableCell className="max-w-[260px]">
                        <Link
                          href={`/projects/${item.projectId}`}
                          className="block truncate font-medium text-[var(--text-primary)] hover:text-[var(--link-accent)] hover:underline"
                          title={item.projectName}
                        >
                          {item.projectName}
                        </Link>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {item.rootRunId ? (
                          <Link
                            href={`/projects/${item.projectId}/runs/${item.rootRunId}`}
                            className="inline-flex items-center"
                          >
                            <Badge variant="emerald" className="font-mono text-[11px]">
                              Run {item.rootRunId.slice(0, 8)}
                            </Badge>
                          </Link>
                        ) : (
                          <Badge variant="muted" className="text-[11px]">
                            Project
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status="CERTIFIED" />
                          {item.status === "certified_with_exceptions" ? (
                            <Badge variant="gold" className="text-[11px]">
                              Exceptions
                            </Badge>
                          ) : null}
                        </div>
                        <span className="sr-only">
                          {reviewStatusLabels[item.status] ?? item.status}
                        </span>
                      </TableCell>
                      <TableCell className="text-sm text-[var(--text-primary)]">
                        {item.managerName}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums text-[var(--text-secondary)]">
                        {historyTimestamp(item.certifiedAt)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums text-[var(--text-secondary)]">
                        {item.passedCases} / {item.totalCases} passed
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            asChild
                            title="Open formal QA certification and print PDF"
                          >
                            <Link
                              href={`/projects/${item.projectId}/reviews/${item.reviewId}`}
                            >
                              <FileCheck2
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Certificate
                            </Link>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            asChild
                            title={
                              item.rootRunId
                                ? "Open certified test run report"
                                : "Open project workspace"
                            }
                          >
                            <Link
                              href={
                                item.rootRunId
                                  ? `/projects/${item.projectId}/runs/${item.rootRunId}`
                                  : `/projects/${item.projectId}`
                              }
                            >
                              <ExternalLink
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              {item.rootRunId ? "Run" : "Project"}
                            </Link>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableContainer>

          {paginated.totalItems > DEFAULT_PAGE_SIZE || pageSize !== DEFAULT_PAGE_SIZE ? (
            <Pagination
              currentPage={paginated.currentPage}
              totalItems={paginated.totalItems}
              pageSize={pageSize}
              itemLabel="certifications"
              ariaLabel="Certified projects pagination"
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
            />
          ) : null}
      </CardContent>
    </Card>
  );
}
