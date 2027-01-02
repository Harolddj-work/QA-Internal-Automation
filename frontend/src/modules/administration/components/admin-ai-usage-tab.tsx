"use client";

import { displayDay } from "@/shared/utils/display-time";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Activity, AlertTriangle, CheckCircle2, SlidersHorizontal, Sparkles } from "lucide-react";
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
import { Input } from "@/shared/components/ui/input";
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
import {
  DEFAULT_OVERALL_TOKEN_LIMIT,
  DEFAULT_PROJECT_TOKEN_THRESHOLD,
  DEFAULT_WARNING_PERCENT,
  evaluateTokenBudget,
  resolveProjectTokenThreshold,
  type AiTokenBudgetConfig,
  type TokenThresholdStatus,
} from "@/modules/administration/services/ai-token-budget";

export interface AdminAiUsageEvent {
  responseId: string;
  projectId: string;
  projectName: string;
  activity: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  estimatedCostUsd: number | null;
  createdAt: string;
}

export interface AdminAiUsageSummary {
  totalTokens: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cachedInputTokens?: number | null;
  reasoningTokens?: number | null;
  requests: number;
  estimatedCostUsd: number | null;
  unpricedRequests: number;
}

export interface AdminAiUsageProjectTotal {
  projectId: string;
  projectName: string;
  totalTokens: number;
  requests: number;
}

export interface AdminAiUsageBreakdownItem {
  label: string;
  totalTokens: number;
  requests: number;
}

const THRESHOLD_STORAGE_KEY = "qa_admin_ai_token_thresholds_v1";

interface StoredThresholdOverrides {
  overallTokenLimit?: number;
  defaultProjectThreshold?: number;
  projectThresholds?: Record<string, number>;
}

function readStoredOverrides(): StoredThresholdOverrides {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(THRESHOLD_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredThresholdOverrides;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeStoredOverrides(next: StoredThresholdOverrides) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(THRESHOLD_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function thresholdBarColor(status: TokenThresholdStatus): string {
  if (status === "exceeded") return "bg-[var(--status-fail-fg)]";
  if (status === "warning") return "bg-[var(--status-flaky-fg)]";
  return "bg-emerald-500";
}

function ThresholdStatusBadge({ status }: { status: TokenThresholdStatus }) {
  if (status === "exceeded") {
    return (
      <Badge
        variant="muted"
        className="inline-flex items-center gap-1 border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[11px] text-[var(--status-fail-fg)]"
      >
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
        Threshold reached · Non-blocking
      </Badge>
    );
  }
  if (status === "warning") {
    return (
      <Badge
        variant="muted"
        className="inline-flex items-center gap-1 border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[11px] text-[var(--status-flaky-fg)]"
      >
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
        Approaching threshold
      </Badge>
    );
  }
  return (
    <Badge
      variant="muted"
      className="inline-flex items-center gap-1 border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[11px] text-[var(--status-pass-fg)]"
    >
      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
      Within threshold
    </Badge>
  );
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

const FALLBACK_BUDGET_CONFIG: AiTokenBudgetConfig = {
  overallTokenLimit: DEFAULT_OVERALL_TOKEN_LIMIT,
  defaultProjectThreshold: DEFAULT_PROJECT_TOKEN_THRESHOLD,
  warningPercent: DEFAULT_WARNING_PERCENT,
  projectThresholds: {},
};

export function AdminAiUsageTab({
  events,
  allTimeSummary,
  projectTotals = [],
  activityTotals = [],
  modelTotals = [],
  budgetConfig,
  totalRecordedEvents,
  loadError,
}: {
  events: AdminAiUsageEvent[];
  allTimeSummary: AdminAiUsageSummary | null;
  projectTotals?: AdminAiUsageProjectTotal[];
  activityTotals?: AdminAiUsageBreakdownItem[];
  modelTotals?: AdminAiUsageBreakdownItem[];
  budgetConfig?: AiTokenBudgetConfig;
  totalRecordedEvents: number;
  loadError: boolean;
}) {
  const router = useRouter();
  const [savedServerConfig, setSavedServerConfig] =
    React.useState<AiTokenBudgetConfig | null>(null);
  const effectiveDefaultConfig =
    savedServerConfig ?? budgetConfig ?? FALLBACK_BUDGET_CONFIG;
  const [nowMs] = React.useState(() => Date.now());
  const [dateRange, setDateRange] = React.useState<DateRangeFilter>("all");
  const [projectFilter, setProjectFilter] = React.useState("all");
  const [activityFilter, setActivityFilter] = React.useState("all");
  const [modelFilter, setModelFilter] = React.useState("all");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);
  const [overrides, setOverrides] = React.useState<StoredThresholdOverrides>(() =>
    readStoredOverrides(),
  );
  const [editingThresholds, setEditingThresholds] = React.useState(false);
  const [savingThresholds, setSavingThresholds] = React.useState(false);
  const [thresholdNotice, setThresholdNotice] = React.useState<string | null>(null);
  const [overallLimitDraft, setOverallLimitDraft] = React.useState("");
  const [defaultProjectDraft, setDefaultProjectDraft] = React.useState("");
  const [projectDrafts, setProjectDrafts] = React.useState<Record<string, string>>({});

  const activeOverallLimit =
    overrides.overallTokenLimit ?? effectiveDefaultConfig.overallTokenLimit;
  const activeDefaultProjectThreshold =
    overrides.defaultProjectThreshold ?? effectiveDefaultConfig.defaultProjectThreshold;
  const activeProjectThresholds = React.useMemo(
    () => overrides.projectThresholds ?? {},
    [overrides.projectThresholds],
  );

  function openThresholdEditor() {
    setThresholdNotice(null);
    setOverallLimitDraft(String(activeOverallLimit));
    setDefaultProjectDraft(String(activeDefaultProjectThreshold));
    const drafts: Record<string, string> = {};
    for (const proj of mergedProjectTotals) {
      drafts[proj.projectId] = String(
        resolveProjectTokenThreshold(
          proj.projectId,
          {
            defaultProjectThreshold: activeDefaultProjectThreshold,
            projectThresholds: effectiveDefaultConfig.projectThresholds,
          },
          activeProjectThresholds,
        ),
      );
    }
    setProjectDrafts(drafts);
    setEditingThresholds(true);
  }

  async function saveThresholdSettings() {
    const nextOverall = Number(overallLimitDraft.replace(/[,_\s]/g, ""));
    const nextDefaultProject = Number(defaultProjectDraft.replace(/[,_\s]/g, ""));
    const nextProjectMap: Record<string, number> = {
      ...effectiveDefaultConfig.projectThresholds,
      ...activeProjectThresholds,
    };
    for (const [projId, rawVal] of Object.entries(projectDrafts)) {
      const parsed = Number(rawVal.replace(/[,_\s]/g, ""));
      if (Number.isFinite(parsed) && parsed > 0) {
        nextProjectMap[projId] = Math.round(parsed);
      }
    }
    const payload = {
      overallTokenLimit:
        Number.isFinite(nextOverall) && nextOverall > 0 ? Math.round(nextOverall) : null,
      defaultProjectThreshold:
        Number.isFinite(nextDefaultProject) && nextDefaultProject > 0
          ? Math.round(nextDefaultProject)
          : null,
      projectThresholds: nextProjectMap,
    };

    setSavingThresholds(true);
    setThresholdNotice(null);
    try {
      const response = await fetch("/api/admin/ai-budget", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => ({}))) as {
        config?: AiTokenBudgetConfig;
        error?: string;
      };
      if (response.ok && data.config) {
        setSavedServerConfig(data.config);
        setOverrides({});
        writeStoredOverrides({});
        setEditingThresholds(false);
        setThresholdNotice("Thresholds saved and synced across Admin and Project pages.");
        router.refresh();
        return;
      }
      if (response.status === 503) {
        const localFallback: StoredThresholdOverrides = {
          ...(payload.overallTokenLimit ? { overallTokenLimit: payload.overallTokenLimit } : {}),
          ...(payload.defaultProjectThreshold
            ? { defaultProjectThreshold: payload.defaultProjectThreshold }
            : {}),
          projectThresholds: nextProjectMap,
        };
        setOverrides(localFallback);
        writeStoredOverrides(localFallback);
        setEditingThresholds(false);
        setThresholdNotice(
          data.error ?? "Saved locally in this browser. Apply the latest DB migration to sync across Project pages.",
        );
        return;
      }
      setThresholdNotice(data.error ?? "Unable to save threshold settings.");
    } catch {
      setThresholdNotice("Unable to save threshold settings. Check your connection and try again.");
    } finally {
      setSavingThresholds(false);
    }
  }

  async function resetThresholdSettings() {
    setSavingThresholds(true);
    setThresholdNotice(null);
    try {
      const response = await fetch("/api/admin/ai-budget", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reset: true }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        config?: AiTokenBudgetConfig;
        error?: string;
      };
      setOverrides({});
      writeStoredOverrides({});
      if (response.ok && data.config) {
        setSavedServerConfig(data.config);
        setThresholdNotice("Thresholds reset to server environment defaults.");
        router.refresh();
      } else if (response.status === 503) {
        setThresholdNotice("Local threshold overrides cleared.");
      } else {
        setThresholdNotice(data.error ?? "Unable to reset threshold settings.");
      }
      setEditingThresholds(false);
    } catch {
      setOverrides({});
      writeStoredOverrides({});
      setEditingThresholds(false);
      setThresholdNotice("Local threshold overrides cleared.");
    } finally {
      setSavingThresholds(false);
    }
  }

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
    let cachedInputTokens = 0;
    let reasoningTokens = 0;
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
      cachedInputTokens += e.cachedInputTokens ?? 0;
      reasoningTokens += e.reasoningTokens ?? 0;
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

      const dayKey = displayDay(e.createdAt);
      byDay.set(dayKey, (byDay.get(dayKey) ?? 0) + e.totalTokens);
    }

    return {
      inputTokens,
      outputTokens,
      totalTokens,
      cachedInputTokens,
      reasoningTokens,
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
  const useAllTimeInputOutput =
    useAllTimeTotals &&
    allTimeSummary.inputTokens != null &&
    allTimeSummary.outputTokens != null;
  const displayTotalTokens = useAllTimeTotals
    ? allTimeSummary.totalTokens
    : aggregated.totalTokens;
  const displayInputTokens = useAllTimeInputOutput
    ? allTimeSummary.inputTokens!
    : aggregated.inputTokens;
  const displayOutputTokens = useAllTimeInputOutput
    ? allTimeSummary.outputTokens!
    : aggregated.outputTokens;
  const displayCachedInputTokens =
    useAllTimeInputOutput && allTimeSummary.cachedInputTokens != null
      ? allTimeSummary.cachedInputTokens
      : aggregated.cachedInputTokens;
  const displayReasoningTokens =
    useAllTimeInputOutput && allTimeSummary.reasoningTokens != null
      ? allTimeSummary.reasoningTokens
      : aggregated.reasoningTokens;
  const displayRequests = useAllTimeTotals
    ? allTimeSummary.requests
    : aggregated.requests;
  const displayCost = useAllTimeTotals
    ? formatCost(
        allTimeSummary.estimatedCostUsd,
        allTimeSummary.unpricedRequests,
      )
    : formatCost(aggregated.estimatedCostUsd, aggregated.unpricedCount);

  const displayActivities = React.useMemo<Array<[string, { tokens: number; requests: number }]>>(() => {
    if (!isFiltered && activityTotals.length > 0) {
      return activityTotals.map((row) => [
        row.label,
        { tokens: row.totalTokens, requests: row.requests },
      ]);
    }
    return aggregated.activities;
  }, [isFiltered, activityTotals, aggregated.activities]);

  const displayModels = React.useMemo<Array<[string, { tokens: number; requests: number }]>>(() => {
    if (!isFiltered && modelTotals.length > 0) {
      return modelTotals.map((row) => [
        row.label,
        { tokens: row.totalTokens, requests: row.requests },
      ]);
    }
    return aggregated.models;
  }, [isFiltered, modelTotals, aggregated.models]);

  const mergedProjectTotals: AdminAiUsageProjectTotal[] =
    !isFiltered && projectTotals.length > 0
      ? projectTotals
      : aggregated.projects.map(([projectId, stats]) => ({
          projectId,
          projectName: stats.name,
          totalTokens: stats.tokens,
          requests: stats.requests,
        }));

  const overallBudget = React.useMemo(
    () =>
      evaluateTokenBudget(
        displayTotalTokens,
        activeOverallLimit,
        effectiveDefaultConfig.warningPercent,
      ),
    [displayTotalTokens, activeOverallLimit, effectiveDefaultConfig.warningPercent],
  );

  const projectBudgetRows = React.useMemo(
    () =>
      mergedProjectTotals.map((proj) => {
        const threshold = resolveProjectTokenThreshold(
          proj.projectId,
          {
            defaultProjectThreshold: activeDefaultProjectThreshold,
            projectThresholds: effectiveDefaultConfig.projectThresholds,
          },
          activeProjectThresholds,
        );
        const evaluation = evaluateTokenBudget(
          proj.totalTokens,
          threshold,
          effectiveDefaultConfig.warningPercent,
        );
        return { ...proj, threshold, evaluation };
      }),
    [
      mergedProjectTotals,
      activeDefaultProjectThreshold,
      effectiveDefaultConfig.projectThresholds,
      effectiveDefaultConfig.warningPercent,
      activeProjectThresholds,
    ],
  );

  const bounds = getPaginationBounds(page, pageSize, filteredEvents.length);
  const visibleEvents = paginateItems(
    filteredEvents,
    bounds.currentPage,
    pageSize,
  );

  const maxActivity = Math.max(
    ...displayActivities.map(([, v]) => v.tokens),
    1,
  );
  const maxModel = Math.max(...displayModels.map(([, v]) => v.tokens), 1);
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
            The history table and daily trend show the latest{" "}
            <strong className="font-semibold tabular-nums">
              {events.length.toLocaleString()}
            </strong>{" "}
            of{" "}
            <strong className="font-semibold tabular-nums">
              {totalRecordedEvents.toLocaleString()}
            </strong>{" "}
            recorded AI usage events
            {!isFiltered && allTimeSummary
              ? useAllTimeInputOutput
                ? ". Unfiltered KPI totals and Activity/Project/Model breakdowns reflect all-time usage."
                : ". Unfiltered Total Tokens, Requests, Cost, and Project/Activity breakdowns reflect all-time usage."
              : ". Filtered totals reflect only this event window."}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Overall Token Budget (Used vs Remaining — Non-Blocking Soft Threshold) */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-3 pb-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-base font-semibold">
                Token Budget &amp; Soft Thresholds
              </CardTitle>
              <ThresholdStatusBadge status={overallBudget.status} />
            </div>
            <CardDescription>
              Tracks tokens used vs. remaining against your soft budget. Advisory
              only — AI runs are never blocked when a threshold is reached.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              editingThresholds ? setEditingThresholds(false) : openThresholdEditor()
            }
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            {editingThresholds ? "Close Settings" : "Set Thresholds"}
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-3">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Tokens Used
              </p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-[var(--text-primary)]">
                {overallBudget.used.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] tabular-nums text-[var(--text-secondary)]">
                {overallBudget.percentUsed}% of soft limit
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-3">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                {overallBudget.overBy > 0 ? "Over Threshold By" : "Tokens Remaining"}
              </p>
              <p
                className={`mt-1 text-xl font-semibold tabular-nums ${
                  overallBudget.overBy > 0
                    ? "text-[var(--status-fail-fg)]"
                    : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {overallBudget.overBy > 0
                  ? `+${overallBudget.overBy.toLocaleString()}`
                  : overallBudget.remaining.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                {overallBudget.overBy > 0
                  ? "Soft threshold exceeded (runs continue)"
                  : `Warning at ${effectiveDefaultConfig.warningPercent}%`}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-3">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Overall Soft Limit
              </p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-[var(--text-primary)]">
                {overallBudget.limit.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] tabular-nums text-[var(--text-secondary)]">
                Default per project: {activeDefaultProjectThreshold.toLocaleString()}
              </p>
            </div>
          </div>

          <div className="space-y-1">
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-secondary)]">
              <div
                className={`h-full rounded-full transition-all ${thresholdBarColor(overallBudget.status)}`}
                style={{
                  width: `${overallBudget.used > 0 ? Math.max(2, overallBudget.barPercent) : 0}%`,
                }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] tabular-nums text-[var(--text-muted)]">
              <span>0</span>
              <span>
                {overallBudget.used.toLocaleString()} /{" "}
                {overallBudget.limit.toLocaleString()} tokens
              </span>
            </div>
          </div>

          {editingThresholds ? (
            <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-3.5">
              <p className="text-xs font-semibold text-[var(--text-primary)]">
                Adjust Soft Token Thresholds (Non-Blocking)
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-[var(--text-secondary)]">
                    Overall soft token limit
                  </span>
                  <Input
                    type="number"
                    min={1000}
                    step={100000}
                    value={overallLimitDraft}
                    onChange={(e) => setOverallLimitDraft(e.target.value)}
                    className="h-8 text-xs tabular-nums"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-[var(--text-secondary)]">
                    Default per-project threshold
                  </span>
                  <Input
                    type="number"
                    min={1000}
                    step={50000}
                    value={defaultProjectDraft}
                    onChange={(e) => setDefaultProjectDraft(e.target.value)}
                    className="h-8 text-xs tabular-nums"
                  />
                </label>
              </div>
              {mergedProjectTotals.length > 0 ? (
                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Per-Project Soft Thresholds
                  </p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {mergedProjectTotals.map((proj) => (
                      <label
                        key={`threshold-input-${proj.projectId}`}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="truncate font-medium text-[var(--text-primary)]">
                          {proj.projectName}
                        </span>
                        <Input
                          type="number"
                          min={1000}
                          step={50000}
                          value={projectDrafts[proj.projectId] ?? ""}
                          onChange={(e) =>
                            setProjectDrafts((prev) => ({
                              ...prev,
                              [proj.projectId]: e.target.value,
                            }))
                          }
                          className="h-8 w-36 shrink-0 text-xs tabular-nums"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={savingThresholds}
                  onClick={() => void resetThresholdSettings()}
                >
                  Reset to Defaults
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={savingThresholds}
                  onClick={() => setEditingThresholds(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={savingThresholds}
                  onClick={() => void saveThresholdSettings()}
                >
                  {savingThresholds ? "Saving..." : "Save Thresholds"}
                </Button>
              </div>
            </div>
          ) : null}
          {thresholdNotice ? (
            <p className="text-xs text-[var(--text-secondary)]">
              {thresholdNotice}
            </p>
          ) : null}
        </CardContent>
      </Card>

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
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              {useAllTimeTotals ? "All-time cumulative" : "Filtered window"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Input Tokens
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
              {displayInputTokens.toLocaleString()}
            </p>
            {displayCachedInputTokens > 0 ? (
              <p className="mt-0.5 text-[11px] tabular-nums text-[var(--text-muted)]">
                {displayCachedInputTokens.toLocaleString()} cached
              </p>
            ) : !isFiltered && !useAllTimeInputOutput && totalRecordedEvents > events.length ? (
              <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                Latest {events.length.toLocaleString()} events
              </p>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Output Tokens
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
              {displayOutputTokens.toLocaleString()}
            </p>
            {displayReasoningTokens > 0 ? (
              <p className="mt-0.5 text-[11px] tabular-nums text-[var(--text-muted)]">
                {displayReasoningTokens.toLocaleString()} reasoning
              </p>
            ) : !isFiltered && !useAllTimeInputOutput && totalRecordedEvents > events.length ? (
              <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                Latest {events.length.toLocaleString()} events
              </p>
            ) : null}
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
                {!isFiltered && activityTotals.length > 0
                  ? "All-time token consumption by activity and model"
                  : "Token consumption reconciled against filtered events"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  By Activity
                </p>
                {displayActivities.map(([activity, stats]) => (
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
                {displayModels.map(([model, stats]) => (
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
                Top projects and daily token totals
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    By Project (Used vs. Remaining Threshold)
                  </p>
                  <span className="text-[10.5px] text-[var(--text-muted)]">
                    Non-blocking
                  </span>
                </div>
                {projectBudgetRows.slice(0, 6).map((row) => (
                  <div key={row.projectId} className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <Link
                        href={`${APP_ROUTES.projects}/${row.projectId}`}
                        className="truncate font-medium text-[var(--text-primary)] hover:underline"
                      >
                        {row.projectName}
                      </Link>
                      <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
                        {row.evaluation.used.toLocaleString()} used ·{" "}
                        {row.evaluation.overBy > 0 ? (
                          <span className="font-medium text-[var(--status-fail-fg)]">
                            +{row.evaluation.overBy.toLocaleString()} over
                          </span>
                        ) : (
                          <span>
                            {row.evaluation.remaining.toLocaleString()} left
                          </span>
                        )}{" "}
                        <span className="text-[var(--text-muted)]">
                          / {row.threshold.toLocaleString()}
                        </span>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-secondary)]">
                      <div
                        className={`h-full rounded-full ${thresholdBarColor(row.evaluation.status)}`}
                        style={{
                          width: `${row.evaluation.used > 0 ? Math.max(2, row.evaluation.barPercent) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {aggregated.days.length > 0 ? (
                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Daily Trend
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
                  <TableHead>Date</TableHead>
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
                        <div>{row.inputTokens.toLocaleString()}</div>
                        {(row.cachedInputTokens ?? 0) > 0 ? (
                          <div className="text-[10.5px] text-[var(--text-muted)]">
                            {row.cachedInputTokens!.toLocaleString()} cached
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right text-xs tabular-nums">
                        <div>{row.outputTokens.toLocaleString()}</div>
                        {(row.reasoningTokens ?? 0) > 0 ? (
                          <div className="text-[10.5px] text-[var(--text-muted)]">
                            {row.reasoningTokens!.toLocaleString()} reasoning
                          </div>
                        ) : null}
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
