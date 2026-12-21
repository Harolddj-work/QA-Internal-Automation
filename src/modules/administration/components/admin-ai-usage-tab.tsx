"use client";

import * as React from "react";
import Link from "next/link";
import { Activity, Sparkles } from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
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
import { Combobox } from "@/shared/components/ui/combobox";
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
import { APP_ROUTES } from "@/shared/constants/constants";
import { getPaginationBounds, paginateItems } from "@/shared/utils/pagination";

export interface AdminAiUsageEvent {
  responseId: string;
  projectId: string;
  projectName: string;
  activity: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  createdAt: string;
}

export interface AdminAiUsageSummary {
  totalTokens: number;
  requests: number;
  estimatedCostUsd: number | null;
  unpricedRequests: number;
}

type DateRangeFilter = "all" | "7d" | "30d";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

function formatCost(value: number | null, unpriced = 0): string {
  if (value === null) return unpriced > 0 ? "Rate unavailable" : "—";
  return unpriced > 0 ? `${usd.format(value)} (partial)` : usd.format(value);
}

function BreakdownBar({
  label,
  value,
  max,
  detail,
  accentClass = "bg-[var(--primary)]",
}: {
  label: string;
  value: number;
  max: number;
  detail: string;
  accentClass?: string;
}) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="truncate font-medium text-[var(--text-primary)]">
          {label}
        </span>
        <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
          {detail}
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-secondary)]">
        <div
          className={`h-full rounded-full ${accentClass}`}
          style={{ width: `${value > 0 ? pct : 0}%` }}
        />
      </div>
    </div>
  );
}

export function AdminAiUsageTab({
  events,
  allTimeSummary,
  totalRecordedEvents,
  loadError,
}: {
  events: AdminAiUsageEvent[];
  allTimeSummary: AdminAiUsageSummary | null;
  totalRecordedEvents: number;
  loadError: boolean;
}) {
  const [nowMs] = React.useState(() => Date.now());
  const [dateRange, setDateRange] = React.useState<DateRangeFilter>("all");
  const [projectFilter, setProjectFilter] = React.useState("all");
  const [activityFilter, setActivityFilter] = React.useState("all");
  const [modelFilter, setModelFilter] = React.useState("all");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);

  const projectOptions = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const e of events) map.set(e.projectId, e.projectName);
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [events]);

  const activityOptions = React.useMemo(
    () => Array.from(new Set(events.map((e) => e.activity))).sort(),
    [events],
  );

  const modelOptions = React.useMemo(
    () => Array.from(new Set(events.map((e) => e.model))).sort(),
    [events],
  );

  const isFiltered =
    dateRange !== "all" ||
    projectFilter !== "all" ||
    activityFilter !== "all" ||
    modelFilter !== "all";

  const filteredEvents = React.useMemo(() => {
    const cutoffMs =
      dateRange === "7d"
        ? nowMs - 7 * 86_400_000
        : dateRange === "30d"
          ? nowMs - 30 * 86_400_000
          : null;

    return events.filter((e) => {
      if (cutoffMs !== null && new Date(e.createdAt).getTime() < cutoffMs) {
        return false;
      }
      if (projectFilter !== "all" && e.projectId !== projectFilter) {
        return false;
      }
      if (activityFilter !== "all" && e.activity !== activityFilter) {
        return false;
      }
      if (modelFilter !== "all" && e.model !== modelFilter) {
        return false;
      }
      return true;
    });
  }, [events, dateRange, projectFilter, activityFilter, modelFilter, nowMs]);

  const aggregated = React.useMemo(() => {
    let inputTokens = 0;
    let outputTokens = 0;
    let totalTokens = 0;
    let costSum = 0;
    let pricedCount = 0;
    let unpricedCount = 0;

    const byActivity = new Map<string, { tokens: number; requests: number }>();
    const byProject = new Map<
      string,
      { name: string; tokens: number; requests: number }
    >();
    const byModel = new Map<string, { tokens: number; requests: number }>();
    const byDay = new Map<string, number>();

    for (const e of filteredEvents) {
      inputTokens += e.inputTokens;
      outputTokens += e.outputTokens;
      totalTokens += e.totalTokens;
      if (e.estimatedCostUsd === null) {
        unpricedCount += 1;
      } else {
        costSum += e.estimatedCostUsd;
        pricedCount += 1;
      }

      const act = byActivity.get(e.activity) ?? { tokens: 0, requests: 0 };
      act.tokens += e.totalTokens;
      act.requests += 1;
      byActivity.set(e.activity, act);

      const proj = byProject.get(e.projectId) ?? {
        name: e.projectName,
        tokens: 0,
        requests: 0,
      };
      proj.tokens += e.totalTokens;
      proj.requests += 1;
      byProject.set(e.projectId, proj);

      const mod = byModel.get(e.model) ?? { tokens: 0, requests: 0 };
      mod.tokens += e.totalTokens;
      mod.requests += 1;
      byModel.set(e.model, mod);

      const dayKey = e.createdAt.slice(0, 10);
      byDay.set(dayKey, (byDay.get(dayKey) ?? 0) + e.totalTokens);
    }

    return {
      inputTokens,
      outputTokens,
      totalTokens,
      requests: filteredEvents.length,
      estimatedCostUsd: pricedCount > 0 ? costSum : null,
      unpricedCount,
      activities: Array.from(byActivity.entries()).sort(
        (a, b) => b[1].tokens - a[1].tokens,
      ),
      projects: Array.from(byProject.entries()).sort(
        (a, b) => b[1].tokens - a[1].tokens,
      ),
      models: Array.from(byModel.entries()).sort(
        (a, b) => b[1].tokens - a[1].tokens,
      ),
      days: Array.from(byDay.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(-14),
    };
  }, [filteredEvents]);

  const useAllTimeTotals = !isFiltered && allTimeSummary !== null;
  const displayTotalTokens = useAllTimeTotals
    ? allTimeSummary.totalTokens
    : aggregated.totalTokens;
  const displayRequests = useAllTimeTotals
    ? allTimeSummary.requests
    : aggregated.requests;
  const displayCost = useAllTimeTotals
    ? formatCost(
        allTimeSummary.estimatedCostUsd,
        allTimeSummary.unpricedRequests,
      )
    : formatCost(aggregated.estimatedCostUsd, aggregated.unpricedCount);

  const bounds = getPaginationBounds(page, pageSize, filteredEvents.length);
  const visibleEvents = paginateItems(
    filteredEvents,
    bounds.currentPage,
    pageSize,
  );

  const maxActivity = Math.max(
    ...aggregated.activities.map(([, v]) => v.tokens),
    1,
  );
  const maxProject = Math.max(
    ...aggregated.projects.map(([, v]) => v.tokens),
    1,
  );
  const maxModel = Math.max(...aggregated.models.map(([, v]) => v.tokens), 1);
  const maxDay = Math.max(...aggregated.days.map(([, v]) => v), 1);

  return (
    <div className="space-y-6">
      {loadError ? (
        <Alert variant="destructive">
          <AlertDescription>
            Some OpenAI usage data could not be loaded.
          </AlertDescription>
        </Alert>
      ) : null}

      {totalRecordedEvents > events.length ? (
        <Alert variant="warning">
          <AlertDescription>
            Showing the latest{" "}
            <strong className="font-semibold tabular-nums">
              {events.length.toLocaleString()}
            </strong>{" "}
            of{" "}
            <strong className="font-semibold tabular-nums">
              {totalRecordedEvents.toLocaleString()}
            </strong>{" "}
            recorded AI usage events. Charts and filtered totals reflect only
            this {events.length.toLocaleString()}-event window
            {!isFiltered && allTimeSummary
              ? "; unfiltered Total Tokens reflects the all-time summary."
              : "."}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Total Tokens
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
              {displayTotalTokens.toLocaleString()}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Input Tokens
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
              {aggregated.inputTokens.toLocaleString()}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Output Tokens
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
              {aggregated.outputTokens.toLocaleString()}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              AI Requests
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
              {displayRequests.toLocaleString()}
            </p>
          </CardContent>
        </Card>
        <Card className="col-span-2 lg:col-span-1">
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Estimated Cost (USD)
            </p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-[var(--text-primary)]">
              {displayCost}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <SelectField
          aria-label="Filter by date range"
          value={dateRange}
          onValueChange={(next) => {
            setDateRange(next as DateRangeFilter);
            setPage(1);
          }}
          className="w-36 text-xs"
          options={[
            { value: "all", label: "All dates" },
            { value: "7d", label: "Last 7 days" },
            { value: "30d", label: "Last 30 days" },
          ]}
        />

        <Combobox
          aria-label="Filter by project"
          placeholder="All projects"
          searchPlaceholder="Search projects..."
          emptyText="No matching projects."
          value={projectFilter}
          onValueChange={(next) => {
            setProjectFilter(next || "all");
            setPage(1);
          }}
          className="w-52 text-xs"
          options={[
            { value: "all", label: "All projects" },
            ...projectOptions.map(([id, name]) => ({
              value: id,
              label: name,
            })),
          ]}
        />

        <SelectField
          aria-label="Filter by activity"
          value={activityFilter}
          onValueChange={(next) => {
            setActivityFilter(next);
            setPage(1);
          }}
          className="w-44 text-xs"
          options={[
            { value: "all", label: "All activities" },
            ...activityOptions.map((act) => ({ value: act, label: act })),
          ]}
        />

        <SelectField
          aria-label="Filter by model"
          value={modelFilter}
          onValueChange={(next) => {
            setModelFilter(next);
            setPage(1);
          }}
          className="w-40 text-xs"
          options={[
            { value: "all", label: "All models" },
            ...modelOptions.map((mod) => ({ value: mod, label: mod })),
          ]}
        />

        {isFiltered ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setDateRange("all");
              setProjectFilter("all");
              setActivityFilter("all");
              setModelFilter("all");
              setPage(1);
            }}
          >
            Reset
          </Button>
        ) : null}

        {totalRecordedEvents > events.length ? (
          <span className="ml-auto text-xs text-[var(--text-muted)]">
            Breakdowns reflect the latest {events.length.toLocaleString()} of{" "}
            {totalRecordedEvents.toLocaleString()} recorded events.
          </span>
        ) : null}
      </div>

      {/* Breakdown Visualizations */}
      {filteredEvents.length > 0 ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-semibold">
                Usage by Activity &amp; Model
              </CardTitle>
              <CardDescription>
                Token consumption reconciled against filtered events
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  By Activity
                </p>
                {aggregated.activities.map(([activity, stats]) => (
                  <BreakdownBar
                    key={activity}
                    label={activity}
                    value={stats.tokens}
                    max={maxActivity}
                    detail={`${stats.tokens.toLocaleString()} tokens (${stats.requests})`}
                  />
                ))}
              </div>
              <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  By Model
                </p>
                {aggregated.models.map(([model, stats]) => (
                  <BreakdownBar
                    key={model}
                    label={model}
                    value={stats.tokens}
                    max={maxModel}
                    detail={`${stats.tokens.toLocaleString()} tokens (${stats.requests})`}
                    accentClass="bg-[var(--gold-primary)]"
                  />
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-semibold">
                Usage by Project &amp; Daily Trend
              </CardTitle>
              <CardDescription>
                Top projects and daily UTC token totals
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  By Project
                </p>
                {aggregated.projects.slice(0, 5).map(([id, stats]) => (
                  <BreakdownBar
                    key={id}
                    label={stats.name}
                    value={stats.tokens}
                    max={maxProject}
                    detail={`${stats.tokens.toLocaleString()} tokens`}
                    accentClass="bg-emerald-500"
                  />
                ))}
              </div>

              {aggregated.days.length > 0 ? (
                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Daily Trend (UTC)
                  </p>
                  <div
                    className="flex h-24 items-end gap-1.5 pt-2"
                    role="img"
                    aria-label="Daily OpenAI token consumption trend"
                  >
                    {aggregated.days.map(([day, total]) => {
                      const heightPct = Math.max(
                        8,
                        Math.round((total / maxDay) * 100),
                      );
                      return (
                        <div
                          key={day}
                          className="flex flex-1 flex-col items-center gap-1"
                          title={`${day}: ${total.toLocaleString()} tokens`}
                        >
                          <div className="flex h-16 w-full items-end">
                            <div
                              className="w-full rounded-t bg-[var(--primary)]/85 transition-all hover:bg-[var(--primary)]"
                              style={{ height: `${heightPct}%` }}
                            />
                          </div>
                          <span className="text-[10px] tabular-nums text-[var(--text-muted)]">
                            {day.slice(5)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* Usage Events Table */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Activity
                className="h-4 w-4 text-[var(--primary)]"
                aria-hidden="true"
              />
              AI Usage History
            </CardTitle>
            <CardDescription>
              Individual OpenAI requests recorded across projects
            </CardDescription>
          </div>
          <Badge variant="muted" className="tabular-nums">
            {filteredEvents.length.toLocaleString()}{" "}
            {filteredEvents.length === 1 ? "request" : "requests"}
          </Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          <TableContainer>
            <Table aria-label="AI usage events">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Date (UTC)</TableHead>
                  <TableHead>Project</TableHead>
                  <TableHead>Activity</TableHead>
                  <TableHead>Model</TableHead>
                  <TableHead className="text-right">Input</TableHead>
                  <TableHead className="text-right">Output</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Est. Cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleEvents.length === 0 ? (
                  <TableEmptyRow
                    colSpan={8}
                    icon={<Sparkles className="h-5 w-5" aria-hidden="true" />}
                    title={isFiltered ? "No results match your filters" : "No AI usage events yet"}
                    description={
                      isFiltered
                        ? "No usage events match the selected filters."
                        : "Recorded OpenAI usage events will appear here."
                    }
                    action={
                      isFiltered ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setDateRange("all");
                            setProjectFilter("all");
                            setActivityFilter("all");
                            setModelFilter("all");
                            setPage(1);
                          }}
                        >
                          Clear filters
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  visibleEvents.map((row) => (
                    <TableRow key={row.responseId}>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums text-[var(--text-secondary)]">
                        {historyTimestamp(row.createdAt)}
                      </TableCell>
                      <TableCell className="max-w-[200px]">
                        <Link
                          href={`${APP_ROUTES.projects}/${row.projectId}`}
                          className="block truncate font-medium text-[var(--link-accent)] hover:text-[var(--link-accent-hover)] hover:underline"
                          title={row.projectName}
                        >
                          {row.projectName}
                        </Link>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {row.activity}
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs text-[var(--text-secondary)]">
                        {row.model}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right text-xs tabular-nums">
                        {row.inputTokens.toLocaleString()}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right text-xs tabular-nums">
                        {row.outputTokens.toLocaleString()}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right text-xs font-semibold tabular-nums">
                        {row.totalTokens.toLocaleString()}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right text-xs tabular-nums text-[var(--text-secondary)]">
                        {formatCost(
                          row.estimatedCostUsd,
                          row.estimatedCostUsd === null ? 1 : 0,
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableContainer>

          {filteredEvents.length > 10 || pageSize !== 10 ? (
            <Pagination
              currentPage={bounds.currentPage}
              totalItems={filteredEvents.length}
              pageSize={pageSize}
              itemLabel="events"
              ariaLabel="AI usage events pagination"
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
            />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
