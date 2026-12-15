"use client";

import * as React from "react";
import {
  AlertTriangle,
  Eye,
  History,
  RefreshCw,
  Search,
} from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Alert, AlertDescription, AlertTitle } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { EmptyState } from "@/shared/components/ui/empty-state";
import { Input } from "@/shared/components/ui/input";
import { Pagination } from "@/shared/components/ui/pagination";
import { Skeleton } from "@/shared/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
import { getPaginationBounds, paginateItems } from "@/shared/utils/pagination";
import {
  fetchAdminAuditLogs,
  type AdminAuditLogItem,
} from "@/modules/administration/services/admin-users-service";

const SENSITIVE_KEY_PATTERN =
  /(password|secret|token|api[_-]?key|session|cookie|credential|authorization)/i;

function sanitizeMetadata(
  metadata: Record<string, unknown>,
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) continue;
    safe[key] = value;
  }
  return safe;
}

function formatActionLabel(action: string): string {
  return action
    .replace(/^qa\./, "QA ")
    .replace(/^admin\./, "Admin ")
    .replace(/[._]/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function summarizeTarget(entry: AdminAuditLogItem): string {
  if (typeof entry.metadata.email === "string" && entry.metadata.email.trim()) {
    return entry.metadata.email;
  }
  if (
    typeof entry.metadata.reviewerName === "string" &&
    entry.metadata.reviewerName.trim()
  ) {
    return entry.metadata.reviewerName;
  }
  return entry.target_id || "—";
}

export function AdminAuditLogsTab() {
  const [logs, setLogs] = React.useState<AdminAuditLogItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [query, setQuery] = React.useState("");
  const [actionFilter, setActionFilter] = React.useState("all");
  const [sort, setSort] = React.useState<"newest" | "oldest">("newest");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);

  const [selectedEntry, setSelectedEntry] =
    React.useState<AdminAuditLogItem | null>(null);

  const loadLogs = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setLogs(await fetchAdminAuditLogs());
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load audit logs.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    void fetchAdminAuditLogs().then(
      (data) => {
        if (!active) return;
        setLogs(data);
        setError(null);
        setLoading(false);
      },
      (err) => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Unable to load audit logs.",
        );
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const actionOptions = React.useMemo(
    () => Array.from(new Set(logs.map((l) => l.action))).sort(),
    [logs],
  );

  const filtered = React.useMemo(() => {
    const term = query.trim().toLowerCase();
    const list = logs.filter((entry) => {
      if (actionFilter !== "all" && entry.action !== actionFilter) {
        return false;
      }
      if (term) {
        const haystack = [
          entry.action,
          formatActionLabel(entry.action),
          entry.actor_email ?? "",
          entry.actor_id ?? "",
          summarizeTarget(entry),
          entry.target_type ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(term)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      const diff =
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      return sort === "oldest" ? -diff : diff;
    });
  }, [logs, query, actionFilter, sort]);

  const bounds = getPaginationBounds(page, pageSize, filtered.length);
  const visible = paginateItems(filtered, bounds.currentPage, pageSize);

  const safeSelectedMetadata = selectedEntry
    ? sanitizeMetadata(selectedEntry.metadata ?? {})
    : {};

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <History
                className="h-4 w-4 text-[var(--primary)]"
                aria-hidden="true"
              />
              Audit Logs
              {!loading ? (
                <Badge variant="muted" className="tabular-nums">
                  {filtered.length} of {logs.length}
                </Badge>
              ) : null}
            </CardTitle>
            <CardDescription>
              Read-only server-recorded administrative, membership, and QA
              workflow events.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadLogs()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
        </CardHeader>

        <CardContent className="space-y-4">
          {/* Search & Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
              <Search
                className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <Input
                type="search"
                className="h-9 pl-9"
                aria-label="Search audit logs"
                placeholder="Search action, actor, or target"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <select
              aria-label="Filter by action"
              value={actionFilter}
              onChange={(e) => {
                setActionFilter(e.target.value);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="all">All actions</option>
              {actionOptions.map((act) => (
                <option key={act} value={act}>
                  {formatActionLabel(act)}
                </option>
              ))}
            </select>

            <select
              aria-label="Sort audit logs"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as "newest" | "oldest");
                setPage(1);
              }}
              className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </div>

          {loading && logs.length === 0 ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full rounded-lg" />
              <Skeleton className="h-10 w-full rounded-lg" />
              <Skeleton className="h-10 w-full rounded-lg" />
            </div>
          ) : error ? (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertTitle>Audit Log Error</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : visible.length === 0 ? (
            <EmptyState
              icon={<History className="h-5 w-5" aria-hidden="true" />}
              title={
                logs.length === 0
                  ? "No audit events recorded"
                  : "No matching audit events"
              }
              description={
                logs.length === 0
                  ? "Administrative actions will be logged here automatically."
                  : "Try adjusting your search or action filter."
              }
              action={
                logs.length > 0 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setQuery("");
                      setActionFilter("all");
                      setPage(1);
                    }}
                  >
                    Reset
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <TableContainer>
                <Table aria-label="Administrative audit logs">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Date &amp; Time (UTC)</TableHead>
                      <TableHead>Actor</TableHead>
                      <TableHead>Action</TableHead>
                      <TableHead>Target</TableHead>
                      <TableHead className="text-right">Details</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visible.map((entry) => {
                      const safeMeta = sanitizeMetadata(entry.metadata ?? {});
                      const hasMeta = Object.keys(safeMeta).length > 0;
                      return (
                        <TableRow key={entry.id}>
                          <TableCell className="whitespace-nowrap text-xs tabular-nums text-[var(--text-secondary)]">
                            {historyTimestamp(entry.created_at)}
                          </TableCell>
                          <TableCell className="max-w-[200px] truncate text-xs text-[var(--text-primary)]">
                            {entry.actor_email || entry.actor_id || "System"}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <span
                              className="font-medium text-[var(--text-primary)]"
                              title={entry.action}
                            >
                              {formatActionLabel(entry.action)}
                            </span>
                          </TableCell>
                          <TableCell className="max-w-[220px] truncate text-xs text-[var(--text-secondary)]">
                            {summarizeTarget(entry)}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-right">
                            {hasMeta ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => setSelectedEntry(entry)}
                                title="Inspect safe event metadata"
                              >
                                <Eye
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                View
                              </Button>
                            ) : (
                              <span className="text-xs text-[var(--text-muted)]">
                                —
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>

              {filtered.length > 10 || pageSize !== 10 ? (
                <Pagination
                  currentPage={bounds.currentPage}
                  totalItems={filtered.length}
                  pageSize={pageSize}
                  pageSizeOptions={[10, 25, 50]}
                  itemLabel="events"
                  ariaLabel="Audit logs pagination"
                  onPageChange={setPage}
                  onPageSizeChange={(nextSize) => {
                    setPageSize(nextSize);
                    setPage(1);
                  }}
                />
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      {/* Safe Event Metadata Detail Dialog */}
      <Dialog
        open={selectedEntry !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedEntry(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {selectedEntry
                ? formatActionLabel(selectedEntry.action)
                : "Audit Event"}
            </DialogTitle>
            <DialogDescription>
              {selectedEntry
                ? `${historyTimestamp(selectedEntry.created_at)} UTC · ${selectedEntry.actor_email || selectedEntry.actor_id || "System"}`
                : null}
            </DialogDescription>
          </DialogHeader>

          {selectedEntry ? (
            <div className="space-y-3 text-xs">
              <dl className="grid grid-cols-2 gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-3">
                <div>
                  <dt className="text-[var(--text-muted)]">Event Code</dt>
                  <dd className="mt-0.5 font-mono text-[var(--text-primary)]">
                    {selectedEntry.action}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--text-muted)]">Target</dt>
                  <dd className="mt-0.5 break-all text-[var(--text-primary)]">
                    {selectedEntry.target_type
                      ? `${selectedEntry.target_type}: `
                      : ""}
                    {summarizeTarget(selectedEntry)}
                  </dd>
                </div>
              </dl>

              <div className="space-y-1">
                <p className="font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Event Metadata (Read-Only)
                </p>
                <pre className="max-h-64 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 p-3 font-mono text-[11px] text-[var(--text-primary)]">
                  {JSON.stringify(safeSelectedMetadata, null, 2)}
                </pre>
              </div>
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setSelectedEntry(null)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
