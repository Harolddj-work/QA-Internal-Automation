"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardCheck,
  Download,
  ExternalLink,
  FileSpreadsheet,
  History,
  KeyRound,
  Lock,
  Pencil,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge, StatusBadge, type StatusBadgeProps } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { EmptyState } from "@/shared/components/ui/empty-state";
import { Input } from "@/shared/components/ui/input";
import { Pagination } from "@/shared/components/ui/pagination";
import { Progress } from "@/shared/components/ui/progress";
import { SelectField } from "@/shared/components/ui/select-field";
import { Skeleton } from "@/shared/components/ui/skeleton";
import { LoadingStatus } from "@/shared/components/ui/loading-status";
import { Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow } from "@/shared/components/ui/table";
import { WorkflowScreenshotGallery } from "@/modules/automation/components/workflow-screenshot-gallery";
import {
  ApiValidationBadge,
  ApiValidationDetailsCard,
} from "@/modules/automation/components/api-validation-result-view";
import { QaRunCertificationCard } from "@/modules/automation/components/qa-run-certification-card";
import { QaRunPrintReport } from "@/modules/automation/components/qa-run-print-report";
import { emptyComparisonMessage } from "@/modules/automation/services/run-comparison";
import {
  buildRunReportModel,
  formatReportDuration,
  formatReportTimestampUtc,
} from "@/modules/automation/services/run-report";
import { formatFriendlyCaseSummary } from "@/modules/automation/services/case-summary-formatter";
import { FriendlyCaseSummaryCard } from "@/modules/automation/components/friendly-case-summary";
import { getPaginationBounds, paginateItems } from "@/shared/utils/pagination";
import { cn } from "@/shared/utils/utils";
import { workflowScreenshotPreviews } from "@/modules/automation/services/automation-service";
import {
  buildEffectiveClassificationMap,
  filterCasesByFailureCategory,
  isClassifiableFailureStatus,
  resolveCaseFailureClassification,
  summarizeFailureClassifications,
  UNCLASSIFIED_CATEGORY,
  type FailureCategoryFilter,
  type ResolvedFailureClassification,
} from "@/modules/automation/services/failure-classification";
import {
  formatMissingEvidenceField,
  summarizeRunEvidenceCoverage,
} from "@/modules/automation/services/failure-evidence";
import {
  buildTurnValidationSummary,
  summarizeAttemptValidationCategories,
  validationStatusBadgeClass,
} from "@/modules/automation/services/turn-validation-view";
import { formatCredentialsForDisplay } from "@/infrastructure/security/qa-credentials";
import {
  failureCategories,
  outcomeLabels,
  outcomeStatuses,
  qaOverrideStatuses,
  qaRequest,
  type FailureCategory,
  type FailureClassificationOverrideRecord,
  type QaResultCase,
  type QaRun,
  type QaVerdictOverride,
  type QaVerdictOverrideStatus,
} from "@/modules/reviews/services/qa-workflow";
import { isRunReviewCertified } from "@/modules/reviews/services/run-certification";
import { conversationTurnLabels, type OutcomeStatus } from "../../../../apps/worker/src/qa/contracts";

type StatusFilterValue = "ALL" | "ISSUES" | OutcomeStatus;

const ISSUE_STATUSES = new Set<OutcomeStatus>([
  "FAIL",
  "ERROR",
  "NEEDS_REVIEW",
  "BLOCKED",
]);

function outcomeToBadgeStatus(status: OutcomeStatus): StatusBadgeProps["status"] {
  if (status === "ERROR") return "EXECUTION_ERROR";
  return status;
}

function runStatusToBadge(status: string): StatusBadgeProps["status"] {
  if (status === "QUEUED") return "QUEUED";
  if (status === "RUNNING") return "RUNNING";
  if (status === "COMPLETED") return "COMPLETED";
  if (status === "CANCELLED") return "CANCELLED";
  return "FAILED";
}

function outcomeCardAccent(status: OutcomeStatus, count: number): string {
  if (count === 0) {
    return "border-[var(--border-subtle)] bg-[var(--surface-primary)]";
  }
  switch (status) {
    case "PASS":
      return "border-[var(--status-pass-border)] bg-[var(--status-pass-bg)]";
    case "FAIL":
    case "ERROR":
      return "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)]";
    case "FLAKY":
    case "NEEDS_REVIEW":
      return "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]";
    case "BLOCKED":
      return "border-[var(--status-blocked-border)] bg-[var(--status-blocked-bg)]";
    case "SKIPPED":
      return "border-[var(--status-skipped-border)] bg-[var(--status-skipped-bg)]";
  }
}

function outcomeRowBorder(status: OutcomeStatus): string {
  switch (status) {
    case "PASS":
      return "border-l-[var(--status-pass-fg)]";
    case "FAIL":
    case "ERROR":
      return "border-l-[var(--status-fail-fg)]";
    case "FLAKY":
    case "NEEDS_REVIEW":
      return "border-l-[var(--status-flaky-fg)]";
    case "BLOCKED":
      return "border-l-[var(--status-blocked-fg)]";
    case "SKIPPED":
      return "border-l-[var(--status-skipped-border)]";
  }
}

export function QaRunDetails({
  projectId,
  projectName = "QA Project",
  runId,
  viewerId,
  canRun,
  canClassify,
  defaultSeniorId,
}: {
  projectId: string;
  projectName?: string;
  runId: string;
  viewerId?: string;
  canRun: boolean;
  canClassify: boolean;
  defaultSeniorId: string | null;
}) {
  const router = useRouter();
  const printLogoRef = useRef<HTMLImageElement | null>(null);
  const url = `/api/qa/runs/${runId}`;
  const [run, setRun] = useState<QaRun | null>(null);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [answered, setAnswered] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilterValue>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<FailureCategoryFilter>("ALL");
  const [casePage, setCasePage] = useState(1);
  const [casePageSize, setCasePageSize] = useState(10);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [highlightedCaseId, setHighlightedCaseId] = useState<string | null>(null);
  const [bulkClassifyIds, setBulkClassifyIds] = useState<Set<string>>(() => new Set());
  const [bulkCategory, setBulkCategory] = useState<FailureCategory>("Environment");
  const [bulkReason, setBulkReason] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);
  const lastHandledHashRef = useRef<string>("");

  // Preserve exact 1.5-second polling loop (3.5s on poll error)
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const value = await qaRequest<QaRun>(url);
        if (disposed) return;
        setRun(value);
        setPollError("");
        if (value.status === "QUEUED" || value.status === "RUNNING") {
          timer = setTimeout(poll, 1500);
        }
      } catch (cause) {
        if (disposed) return;
        setPollError(cause instanceof Error ? cause.message : "Unable to load the run.");
        timer = setTimeout(poll, 3500);
      }
    }
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [url]);

  const cases = useMemo(() => {
    const rawCases = run?.result?.cases ?? [];
    const overrides = run?.overrides ?? {};
    return rawCases.map((item) => {
      const override = overrides[item.caseId];
      return override ? { ...item, status: override.overrideStatus } : item;
    });
  }, [run?.result?.cases, run?.overrides]);
  const classifications = useMemo(
    () => run?.classifications ?? {},
    [run?.classifications],
  );
  const classificationOverrides = useMemo(
    () => run?.classificationOverrides ?? {},
    [run?.classificationOverrides],
  );
  const effectiveClassifications = useMemo(
    () => buildEffectiveClassificationMap(cases, classifications),
    [cases, classifications],
  );
  const isRunCertified = Boolean(
    run?.certification &&
      (isRunReviewCertified(run.certification.latest?.status) ||
        run.certification.history.some((record) =>
          isRunReviewCertified(record.status),
        )),
  );
  const hasApiValidationCases = useMemo(
    () => cases.some((item) => item.apiValidation?.enabled),
    [cases],
  );

  const reportModel = useMemo(() => {
    if (!run || !run.result) return null;
    return buildRunReportModel({
      runId: run.runId,
      rootRunId: run.rootRunId,
      parentRunId: run.parentRunId,
      projectName,
      runStatus: run.status,
      startedAt: run.startedAt ?? null,
      completedAt: run.completedAt ?? null,
      createdAt: run.createdAt ?? null,
      generatedAt: run.result.generatedAt ?? null,
      selection: run.selection,
      cases: run.result.cases,
      classifications: effectiveClassifications,
      overrides: run.overrides ?? {},
      suite: run.suite,
      certification: run.certification?.latest ?? null,
      comparison: run.comparison,
    });
  }, [run, projectName, effectiveClassifications]);

  // Support #caseKey deep links without breaking under active status filters
  const applyHashDeepLink = useCallback(
    (force = false) => {
      if (typeof window === "undefined" || cases.length === 0) return;
      const rawHash = window.location.hash.replace(/^#/, "").trim();
      if (!rawHash) return;
      if (!force && lastHandledHashRef.current === rawHash) return;

      let decoded = rawHash;
      try {
        decoded = decodeURIComponent(rawHash);
      } catch {
        // Keep raw hash if malformed percent encoding
      }

      const target =
        cases.find((item) => item.key === decoded || item.caseId === decoded) ??
        cases.find(
          (item) => item.key.toLowerCase() === decoded.toLowerCase(),
        );

      if (!target) {
        lastHandledHashRef.current = rawHash;
        return;
      }

      lastHandledHashRef.current = rawHash;
      setSearchQuery("");
      setStatusFilter((current) =>
        current !== "ALL" && current !== target.status ? "ALL" : current,
      );
      setExpandedIds((current) => {
        if (current.has(target.caseId)) return current;
        const next = new Set(current);
        next.add(target.caseId);
        return next;
      });
      setSelectedCaseId(target.caseId);
      setHighlightedCaseId(target.caseId);

      window.requestAnimationFrame(() => {
        const el = document.getElementById(target.key);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    },
    [cases],
  );

  useEffect(() => {
    if (typeof window === "undefined" || cases.length === 0) return;
    const frame = window.requestAnimationFrame(() => {
      applyHashDeepLink(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [cases.length, applyHashDeepLink]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onHashChange = () => applyHashDeepLink(true);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [applyHashDeepLink]);

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to complete the action.");
    } finally {
      setBusy(false);
    }
  }

  const handleClassifyCase = useCallback(
    async (caseId: string, category: FailureCategory, reason: string) => {
      const response = await qaRequest<{
        ok: boolean;
        effectiveCategory: FailureCategory;
        originalCategory: FailureCategory | typeof UNCLASSIFIED_CATEGORY | null;
        updatedAt?: string;
      }>(url, {
        action: "classify",
        caseId,
        category,
        reason,
      });
      const updatedAt = response.updatedAt ?? new Date().toISOString();
      const trimmedReason = reason.trim();
      setRun((current) => {
        if (!current) return current;
        const nextClassifications = {
          ...current.classifications,
          [caseId]: category,
        };
        const nextOverrides: Record<string, FailureClassificationOverrideRecord> = {
          ...(current.classificationOverrides ?? {}),
          [caseId]: {
            effectiveCategory: category,
            originalCategory: response.originalCategory ?? UNCLASSIFIED_CATEGORY,
            source: "manual_override",
            reason: trimmedReason || "Manual classification applied.",
            actorId: viewerId ?? "",
            updatedAt,
            action: "override",
          },
        };
        return {
          ...current,
          classifications: nextClassifications,
          classificationOverrides: nextOverrides,
        };
      });
    },
    [url, viewerId],
  );

  const handleBulkClassify = useCallback(async () => {
    const ids = Array.from(bulkClassifyIds);
    const trimmedReason = bulkReason.trim();
    if (ids.length === 0) return;
    if (trimmedReason.length < 3) {
      setBulkNotice("Enter a short shared reason (at least 3 characters) before applying.");
      return;
    }
    setBulkSaving(true);
    setBulkNotice(null);
    try {
      const response = await qaRequest<{
        ok: boolean;
        updatedCount: number;
        effectiveCategory: FailureCategory;
        originalCategories?: Record<string, FailureCategory | typeof UNCLASSIFIED_CATEGORY>;
        updatedAt?: string;
      }>(url, {
        action: "bulk_classify",
        caseIds: ids,
        category: bulkCategory,
        reason: trimmedReason,
      });
      const updatedAt = response.updatedAt ?? new Date().toISOString();
      setRun((current) => {
        if (!current) return current;
        const nextClassifications = { ...current.classifications };
        const nextOverrides: Record<string, FailureClassificationOverrideRecord> = {
          ...(current.classificationOverrides ?? {}),
        };
        for (const id of ids) {
          nextClassifications[id] = bulkCategory;
          nextOverrides[id] = {
            effectiveCategory: bulkCategory,
            originalCategory: response.originalCategories?.[id] ?? UNCLASSIFIED_CATEGORY,
            source: "manual_override",
            reason: trimmedReason,
            actorId: viewerId ?? "",
            updatedAt,
            action: "override",
          };
        }
        return {
          ...current,
          classifications: nextClassifications,
          classificationOverrides: nextOverrides,
        };
      });
      setBulkClassifyIds(new Set());
      setBulkReason("");
      setBulkNotice(
        `Classified ${response.updatedCount} ${response.updatedCount === 1 ? "case" : "cases"} as ${bulkCategory}.`,
      );
    } catch (cause) {
      setBulkNotice(
        cause instanceof Error ? cause.message : "Unable to bulk classify selected failures.",
      );
    } finally {
      setBulkSaving(false);
    }
  }, [bulkClassifyIds, bulkCategory, bulkReason, url, viewerId]);

  const handleResetCaseClassification = useCallback(
    async (caseId: string, reason: string) => {
      const response = await qaRequest<{
        ok: boolean;
        effectiveCategory: FailureCategory | typeof UNCLASSIFIED_CATEGORY;
        originalCategory: FailureCategory | typeof UNCLASSIFIED_CATEGORY | null;
        updatedAt?: string;
      }>(url, {
        action: "reset_classification",
        caseId,
        reason,
      });
      const updatedAt = response.updatedAt ?? new Date().toISOString();
      const trimmedReason = reason.trim();
      setRun((current) => {
        if (!current) return current;
        const nextClassifications = { ...current.classifications };
        delete nextClassifications[caseId];
        const nextOverrides: Record<string, FailureClassificationOverrideRecord> = {
          ...(current.classificationOverrides ?? {}),
        };
        if (response.effectiveCategory !== UNCLASSIFIED_CATEGORY) {
          nextOverrides[caseId] = {
            effectiveCategory: response.effectiveCategory,
            originalCategory: response.originalCategory ?? response.effectiveCategory,
            source: "auto_deterministic",
            reason: trimmedReason,
            actorId: viewerId ?? "",
            updatedAt,
            action: "reset",
          };
        } else {
          delete nextOverrides[caseId];
        }
        return {
          ...current,
          classifications: nextClassifications,
          classificationOverrides: nextOverrides,
        };
      });
    },
    [url, viewerId],
  );

  const classificationSummary = useMemo(
    () =>
      summarizeFailureClassifications(
        cases,
        effectiveClassifications,
        "caseId",
      ),
    [cases, effectiveClassifications],
  );

  const evidenceCoverage = useMemo(
    () => summarizeRunEvidenceCoverage(cases),
    [cases],
  );

  const issueCases = useMemo(
    () => cases.filter((item) => ISSUE_STATUSES.has(item.status)),
    [cases],
  );

  const filteredCases = useMemo(() => {
    const statusFiltered =
      statusFilter === "ALL"
        ? cases
        : statusFilter === "ISSUES"
          ? cases.filter((item) => ISSUE_STATUSES.has(item.status))
          : cases.filter((item) => item.status === statusFilter);
    const categoryFiltered = filterCasesByFailureCategory(
      statusFiltered,
      effectiveClassifications,
      categoryFilter,
      "caseId",
    );
    const query = searchQuery.trim().toLowerCase();
    if (!query) return categoryFiltered;
    return categoryFiltered.filter((item) => {
      const category = effectiveClassifications[item.caseId] ?? "";
      return (
        item.key.toLowerCase().includes(query) ||
        item.title.toLowerCase().includes(query) ||
        item.actualResult.toLowerCase().includes(query) ||
        item.remarks.toLowerCase().includes(query) ||
        category.toLowerCase().includes(query)
      );
    });
  }, [cases, statusFilter, categoryFilter, searchQuery, effectiveClassifications]);

  const visibleClassifiableIds = useMemo(
    () =>
      filteredCases
        .filter((item) => isClassifiableFailureStatus(item.status))
        .map((item) => item.caseId),
    [filteredCases],
  );

  const jumpToNextIssue = useCallback(() => {
    if (issueCases.length === 0) return;
    const currentIndex = selectedCaseId
      ? issueCases.findIndex((item) => item.caseId === selectedCaseId)
      : -1;
    const nextIssue = issueCases[(currentIndex + 1) % issueCases.length];
    if (!nextIssue) return;

    // Ensure the target issue is visible in the current filter
    const targetList =
      statusFilter === "ALL" || statusFilter === "ISSUES"
        ? (statusFilter === "ISSUES" ? issueCases : cases)
        : issueCases;
    if (statusFilter !== "ALL" && statusFilter !== "ISSUES") {
      setStatusFilter("ISSUES");
    }
    if (categoryFilter !== "ALL") {
      setCategoryFilter("ALL");
    }
    if (searchQuery.trim()) {
      setSearchQuery("");
    }
    const targetIndex = targetList.findIndex((item) => item.caseId === nextIssue.caseId);
    if (targetIndex >= 0) {
      setCasePage(Math.floor(targetIndex / casePageSize) + 1);
    }
    setSelectedCaseId(nextIssue.caseId);
    setHighlightedCaseId(nextIssue.caseId);
    setExpandedIds((current) => {
      const next = new Set(current);
      next.add(nextIssue.caseId);
      return next;
    });
  }, [issueCases, selectedCaseId, statusFilter, cases, categoryFilter, searchQuery, casePageSize]);

  const toggleBulkClassifyId = useCallback((caseId: string) => {
    setBulkClassifyIds((current) => {
      const next = new Set(current);
      if (next.has(caseId)) next.delete(caseId);
      else next.add(caseId);
      return next;
    });
  }, []);

  const caseBounds = getPaginationBounds(
    casePage,
    casePageSize,
    filteredCases.length,
  );
  const paginatedCases = paginateItems(
    filteredCases,
    caseBounds.currentPage,
    casePageSize,
  );

  const activeDesktopCase = useMemo(() => {
    if (paginatedCases.length === 0) return null;
    if (selectedCaseId) {
      const found = paginatedCases.find((item) => item.caseId === selectedCaseId);
      if (found) return found;
    }
    return paginatedCases[0] ?? null;
  }, [paginatedCases, selectedCaseId]);

  const toggleCase = useCallback((caseId: string) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(caseId)) {
        next.delete(caseId);
      } else {
        next.add(caseId);
      }
      return next;
    });
  }, []);

  const expandAllVisible = useCallback(() => {
    setExpandedIds((current) => {
      const next = new Set(current);
      for (const item of filteredCases) {
        next.add(item.caseId);
      }
      return next;
    });
  }, [filteredCases]);

  const collapseAllVisible = useCallback(() => {
    setExpandedIds((current) => {
      const next = new Set(current);
      for (const item of filteredCases) {
        next.delete(item.caseId);
      }
      return next;
    });
  }, [filteredCases]);

  if (!run) {
    return (
      <div className="space-y-4">
        {pollError ? (
          <Alert variant="destructive" role="status">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription>{pollError}</AlertDescription>
          </Alert>
        ) : (
          <Card>
            <CardHeader>
              <LoadingStatus label="Loading run details…" />
              <Skeleton className="h-5 w-40" />
            </CardHeader>
            <CardContent className="space-y-3">
              <Skeleton className="h-4 w-64" />
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {Array.from({ length: 6 }).map((_, index) => (
                  <Skeleton key={index} className="h-16 w-full rounded-lg" />
                ))}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    );
  }

  const active = run.status === "QUEUED" || run.status === "RUNNING";
  const blocked = cases.filter((item) => item.status === "BLOCKED");
  const challenge = run.challenge;
  const snapshots = new Map(run.selection.map((item) => [item.caseId, item.content]));

  const allVisibleExpanded =
    filteredCases.length > 0 &&
    filteredCases.every((item) => expandedIds.has(item.caseId));
  const anyVisibleExpanded = filteredCases.some((item) =>
    expandedIds.has(item.caseId),
  );

  function respond(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challenge) return;
    void act(async () => {
      await qaRequest(url, { action: "2fa", challengeId: challenge.challengeId, code });
      setAnswered(challenge.challengeId);
      setCode("");
    });
  }

  function handlePrint() {
    const logo = printLogoRef.current;
    if (logo && !logo.complete) {
      const triggerPrint = () => {
        logo.removeEventListener("load", triggerPrint);
        logo.removeEventListener("error", triggerPrint);
        window.print();
      };
      logo.addEventListener("load", triggerPrint);
      logo.addEventListener("error", triggerPrint);
      return;
    }
    window.print();
  }

  const runHeading = challenge
    ? "Waiting for 2FA"
    : run.status === "QUEUED"
      ? "Run Queued"
      : run.status === "RUNNING"
        ? "Run in Progress"
        : run.status === "COMPLETED"
          ? "Execution Summary"
          : run.status === "CANCELLED"
            ? "Run Cancelled"
            : "Run Failed";

  const canonicalCounts = reportModel?.totals.counts ?? run.result?.counts;
  const comparison = reportModel?.comparison;

  return (
    <div className="space-y-6" data-qa-print-report>
      <div className="space-y-6 print:hidden">
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {pollError && (
        <Alert>
          <AlertDescription>{pollError}</AlertDescription>
        </Alert>
      )}

      {/* Execution Summary Card */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <CardTitle className="text-base font-semibold">{runHeading}</CardTitle>
            <StatusBadge status={runStatusToBadge(run.status)} />
            <Badge variant="muted" className="font-mono text-[11px]">
              {runId.slice(0, 8)}
            </Badge>
            {reportModel && (
              <Badge variant="muted" className="tabular-nums text-[11px]">
                {reportModel.totals.totalCases}{" "}
                {reportModel.totals.totalCases === 1 ? "case" : "cases"} ·{" "}
                {reportModel.totals.passRatePercent.toFixed(1)}% pass rate
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {run.parentRunId && !comparison && (
              <Button variant="ghost" size="sm" asChild title="Open previous run">
                <Link href={`/projects/${projectId}/runs/${run.parentRunId}`}>
                  <History className="h-3.5 w-3.5" aria-hidden="true" />
                  Previous
                </Link>
              </Button>
            )}
            {reportModel && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handlePrint}
                  title="Print or save formal QA run report as PDF"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  Export PDF
                </Button>
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  title="Download structured Excel run report with summary totals and details"
                >
                  <a href={`/api/qa/runs/${runId}/export?format=xlsx`}>
                    <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                    Export Excel
                  </a>
                </Button>
                <Button
                  asChild
                  variant="ghost"
                  size="sm"
                  title="Download raw worker workbook with embedded screenshots"
                >
                  <a href={`/api/automation/${runId}/workbook`}>
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Evidence Workbook
                  </a>
                </Button>
              </>
            )}
            {run.result && canRun && (canonicalCounts?.FAIL ?? 0) > 0 && (
              <Button
                size="sm"
                disabled={busy}
                title={`Rerun ${canonicalCounts?.FAIL ?? 0} failed test case${canonicalCounts?.FAIL === 1 ? "" : "s"}`}
                onClick={() =>
                  void act(async () => {
                    const { data } = await qaRequest<{ data: string }>(
                      `/api/projects/${projectId}/qa`,
                      { action: "run", previous: runId },
                    );
                    router.push(`/projects/${projectId}/runs/${data}`);
                  })
                }
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Re-run Failed Cases ({canonicalCounts?.FAIL ?? 0})
              </Button>
            )}
            {run.result && blocked.length > 0 && canRun && (
              <Button
                asChild
                variant="outline"
                size="sm"
                title="Review cases that need clarification"
              >
                <Link href={`/projects/${projectId}/cases`}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Clarify
                </Link>
              </Button>
            )}
            {canRun && run.status === "COMPLETED" && (
              <Button
                variant="outline"
                size="sm"
                asChild
                title="Open project review workflow"
              >
                <Link href={`/projects/${projectId}#project-review`}>
                  <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Review
                </Link>
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {active && (
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-4">
              <div className="flex items-center justify-between gap-3 text-sm">
                <p role="status" className="font-medium text-[var(--text-primary)]">
                  {run.progress?.phaseLabel ?? "Waiting for a background worker"}
                </p>
                <span className="text-xs font-semibold tabular-nums text-[var(--text-secondary)]">
                  {run.progress?.percent ?? 0}%
                </span>
              </div>
              <Progress
                value={run.progress?.percent ?? 0}
                aria-label="Run progress"
              />
              {run.progress?.detail ? (
                <p className="text-xs text-[var(--text-primary)]">
                  {run.progress.detail}
                </p>
              ) : null}
              {run.progress?.retrying ? (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
                  <p className="font-semibold text-amber-600 dark:text-amber-300">
                    Visible retry in progress
                    {run.progress.currentAttempt && run.progress.maxAttempts
                      ? ` (Attempt ${run.progress.currentAttempt} of ${run.progress.maxAttempts})`
                      : ""}
                  </p>
                  {run.progress.retryReason ? (
                    <p className="mt-0.5 text-[var(--text-secondary)]">
                      Previous attempt fail reason: {run.progress.retryReason}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <p className="text-xs text-[var(--text-secondary)]">
                {run.status === "QUEUED"
                  ? "A queue worker connected to this Supabase project must pick up the run. If it stays queued, check that the worker is running."
                  : "You can close this page and return from Runs & History."}
              </p>
            </div>
          )}

          {run.error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>{run.error}</AlertDescription>
            </Alert>
          )}

          {challenge && (
            <div className="rounded-lg border border-[var(--gold-badge-border)] bg-[var(--gold-badge-bg)]/40 p-4">
              {challenge.challengeId === answered ? (
                <p role="status" className="text-sm font-medium text-[var(--text-primary)]">
                  Code submitted. Waiting for the worker to continue.
                </p>
              ) : (
                <form onSubmit={respond} className="flex flex-wrap items-end gap-2.5">
                  <label className="space-y-1 text-sm font-medium text-[var(--text-primary)]">
                    <span className="flex items-center gap-1.5">
                      <KeyRound className="h-3.5 w-3.5 text-[var(--gold-primary)]" aria-hidden="true" />
                      Verification code for {challenge.testCaseId}
                    </span>
                    <Input
                      type="password"
                      autoComplete="one-time-code"
                      value={code}
                      required
                      maxLength={64}
                      onChange={(event) => setCode(event.target.value)}
                    />
                  </label>
                  <Button type="submit" size="sm" disabled={busy}>
                    Submit
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await qaRequest(url, {
                          action: "2fa",
                          challengeId: challenge.challengeId,
                          cancel: true,
                        });
                        setAnswered(challenge.challengeId);
                        setCode("");
                      })
                    }
                  >
                    Cancel
                  </Button>
                  <p className="basis-full text-xs text-[var(--text-secondary)]">
                    Expires at {new Date(challenge.expiresAt).toLocaleTimeString()}.
                  </p>
                </form>
              )}
            </div>
          )}

          {reportModel && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs tabular-nums text-[var(--text-secondary)]">
                <span>
                  Started:{" "}
                  <strong className="font-medium text-[var(--text-primary)]">
                    {formatReportTimestampUtc(reportModel.startedAt)}
                  </strong>
                </span>
                <span>
                  Completed:{" "}
                  <strong className="font-medium text-[var(--text-primary)]">
                    {formatReportTimestampUtc(reportModel.completedAt)}
                  </strong>
                </span>
                <span>
                  Duration:{" "}
                  <strong className="font-medium text-[var(--text-primary)]">
                    {formatReportDuration(reportModel.durationMs)}
                  </strong>
                </span>
                {reportModel.failureBreakdown.length > 0 && (
                  <span>
                    Failure Breakdown:{" "}
                    <strong className="font-medium text-[var(--text-primary)]">
                      {reportModel.failureBreakdown
                        .map((entry) => `${entry.category} (${entry.count})`)
                        .join(" · ")}
                    </strong>
                  </span>
                )}
                {reportModel.thresholds && (
                  <span>
                    AI Thresholds:{" "}
                    <strong className="font-medium tabular-nums text-[var(--text-primary)]">
                      Fail &lt; {reportModel.thresholds.failThreshold}% · Review{" "}
                      {reportModel.thresholds.failThreshold}–{reportModel.thresholds.passThreshold - 1}% · Pass ≥{" "}
                      {reportModel.thresholds.passThreshold}%
                    </strong>
                  </span>
                )}
                {reportModel.overrideCount > 0 && (
                  <span>
                    QA Overrides:{" "}
                    <strong className="font-medium tabular-nums text-[var(--text-primary)]">
                      {reportModel.overrideCount}
                    </strong>
                  </span>
                )}
              </div>
              <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
                {outcomeStatuses.map((status) => {
                  const count = canonicalCounts?.[status] ?? 0;
                  const isSelected = statusFilter === status;
                  return (
                    <button
                      key={status}
                      type="button"
                      onClick={() => {
                        setStatusFilter((current) =>
                          current === status ? "ALL" : status,
                        );
                        setCasePage(1);
                      }}
                      className={cn(
                        "rounded-lg border p-3 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]",
                        outcomeCardAccent(status, count),
                        isSelected && "ring-2 ring-[var(--primary)]",
                      )}
                      title={`Filter by ${outcomeLabels[status]}`}
                    >
                      <dt className="mb-2">
                        <StatusBadge
                          status={outcomeToBadgeStatus(status)}
                          className="px-2 py-0.5 text-[11px]"
                        />
                      </dt>
                      <dd className="text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
                        {count}
                      </dd>
                    </button>
                  );
                })}
              </dl>
            </div>
          )}
        </CardContent>
      </Card>

      {run.status === "COMPLETED" && run.result && (
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base font-semibold">Previous Run Comparison</CardTitle>
            {comparison && (
              <Button variant="outline" size="sm" asChild>
                <Link href={`/projects/${projectId}/runs/${comparison.previousRunId}`}>
                  Open previous run
                </Link>
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {comparison?.rows.length ? (
              <TableContainer>
                <Table aria-label="Case outcome comparison">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Test case</TableHead>
                      <TableHead>Previous</TableHead>
                      <TableHead>Current</TableHead>
                      <TableHead>Category</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {comparison.rows.map((row) => (
                      <TableRow key={row.caseId}>
                        <TableCell>{row.key} · {row.title}</TableCell>
                        <TableCell><StatusBadge status={outcomeToBadgeStatus(row.previousStatus)} /></TableCell>
                        <TableCell><StatusBadge status={outcomeToBadgeStatus(row.status)} /></TableCell>
                        <TableCell className="font-medium">{row.category}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : (
              <p className="text-sm text-[var(--text-secondary)]">
                {comparison ? emptyComparisonMessage(comparison) : "No previous completed QA run is available."}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {/* Run-level QA Certification (RPT-03) */}
      {run.status === "COMPLETED" && (
        <QaRunCertificationCard
          projectId={projectId}
          run={run}
          canRun={canRun}
          viewerId={viewerId}
          defaultSeniorId={defaultSeniorId}
        />
      )}

      {/* Paired Evidence Coverage & Failure Classification Summary */}
      {run.result && (
        <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 pb-3">
            <div className="space-y-0.5">
              <CardTitle className="text-sm font-semibold text-[var(--text-primary)]">
                Failure Evidence Coverage
              </CardTitle>
              <p className="text-xs text-[var(--text-secondary)]">
                {evidenceCoverage.state === "no_failures"
                  ? "No failures recorded in this run."
                  : evidenceCoverage.state === "historical_unrecorded"
                    ? "Historical run — structured DEF-01 failure evidence was not captured for this execution."
                    : `${evidenceCoverage.completeEvidenceCount} of ${evidenceCoverage.totalFailures} eligible failure${evidenceCoverage.totalFailures === 1 ? "" : "s"} with complete evidence (${evidenceCoverage.coveragePercent}% coverage)`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {run.result.environment?.environment ? (
                <Badge variant="muted" className="text-[11px]">
                  Env: {run.result.environment.environment}
                </Badge>
              ) : null}
              {run.result.environment?.applicationBuild ? (
                <Badge variant="muted" className="font-mono text-[11px]">
                  Build: {run.result.environment.applicationBuild}
                </Badge>
              ) : null}
            </div>
          </CardHeader>
          {evidenceCoverage.state === "recorded" ? (
            <CardContent className="space-y-3 pt-0">
              <Progress
                value={evidenceCoverage.coveragePercent}
                aria-label={`Failure evidence coverage: ${evidenceCoverage.withEvidenceCount} of ${evidenceCoverage.totalFailures} failures have evidence`}
              />
              <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2">
                  <dt className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Eligible Failures
                  </dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                    {evidenceCoverage.totalFailures}
                  </dd>
                </div>
                <div className="rounded-lg border border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] px-3 py-2">
                  <dt className="text-[11px] font-medium text-[var(--status-pass-fg)]">
                    Complete Evidence
                  </dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                    {evidenceCoverage.completeEvidenceCount}
                  </dd>
                </div>
                <div
                  className={cn(
                    "rounded-lg border px-3 py-2",
                    evidenceCoverage.incompleteEvidenceCount > 0
                      ? "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]"
                      : "border-[var(--border-subtle)] bg-[var(--surface-primary)]",
                  )}
                >
                  <dt className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Incomplete Evidence
                  </dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                    {evidenceCoverage.incompleteEvidenceCount}
                  </dd>
                </div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2">
                  <dt className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Evidence Coverage
                  </dt>
                  <dd className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text-primary)]">
                    {evidenceCoverage.coveragePercent}%
                  </dd>
                </div>
              </dl>
            </CardContent>
          ) : null}
        </Card>

        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 pb-3">
            <div className="space-y-0.5">
              <CardTitle className="text-sm font-semibold text-[var(--text-primary)]">
                Failures by Category
              </CardTitle>
              <p className="text-xs text-[var(--text-secondary)]">
                {classificationSummary.totalFailures === 0
                  ? "No failures recorded in this run."
                  : `${classificationSummary.classifiedCount} of ${classificationSummary.totalFailures} failure${classificationSummary.totalFailures === 1 ? "" : "s"} classified (${classificationSummary.percentClassified}%)`}
              </p>
            </div>
            {categoryFilter !== "ALL" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setCategoryFilter("ALL");
                  setCasePage(1);
                }}
              >
                Clear category filter
              </Button>
            ) : null}
          </CardHeader>
          {classificationSummary.totalFailures > 0 ? (
            <CardContent className="space-y-3 pt-0">
              <Progress
                value={classificationSummary.percentClassified}
                aria-label={`Failure classification progress: ${classificationSummary.classifiedCount} of ${classificationSummary.totalFailures} classified`}
              />
              <div
                className="grid grid-cols-2 gap-2 sm:grid-cols-4"
                role="group"
                aria-label="Filter failures by classification category"
              >
                {classificationSummary.categories.map(({ category, count }) => {
                  const isActive = categoryFilter === category;
                  return (
                    <button
                      key={category}
                      type="button"
                      onClick={() => {
                        setCategoryFilter((current) =>
                          current === category ? "ALL" : category,
                        );
                        setCasePage(1);
                      }}
                      aria-pressed={isActive}
                      className={cn(
                        "rounded-lg border px-2.5 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                        isActive
                          ? "border-[var(--primary)] bg-[var(--primary)]/12"
                          : "border-[var(--border-subtle)] bg-[var(--surface-primary)] hover:border-[var(--primary)]/50",
                      )}
                    >
                      <span className="block truncate text-[11px] font-medium text-[var(--text-secondary)]">
                        {category}
                      </span>
                      <span className="mt-0.5 block text-base font-semibold tabular-nums text-[var(--text-primary)]">
                        {count}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter((current) =>
                      current === UNCLASSIFIED_CATEGORY
                        ? "ALL"
                        : UNCLASSIFIED_CATEGORY,
                    );
                    setCasePage(1);
                  }}
                  aria-pressed={categoryFilter === UNCLASSIFIED_CATEGORY}
                  className={cn(
                    "rounded-lg border px-2.5 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                    categoryFilter === UNCLASSIFIED_CATEGORY
                      ? "border-[var(--primary)] bg-[var(--primary)]/12"
                      : classificationSummary.unclassifiedCount > 0
                        ? "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]"
                        : "border-[var(--border-subtle)] bg-[var(--surface-primary)] hover:border-[var(--primary)]/50",
                  )}
                >
                  <span className="block truncate text-[11px] font-medium text-[var(--text-secondary)]">
                    {UNCLASSIFIED_CATEGORY}
                  </span>
                  <span className="mt-0.5 block text-base font-semibold tabular-nums text-[var(--text-primary)]">
                    {classificationSummary.unclassifiedCount}
                  </span>
                </button>
              </div>
            </CardContent>
          ) : null}
        </Card>
        </div>
      )}

      {/* Case Results Section with Status Filters & Expand/Collapse All */}
      {run.result && (
        <section className="space-y-3" aria-label="Case results">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Filter case results by status"
            >
              <button
                type="button"
                onClick={() => {
                  setStatusFilter("ALL");
                  setCasePage(1);
                }}
                aria-pressed={statusFilter === "ALL"}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  statusFilter === "ALL"
                    ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                )}
              >
                All
                <span className="tabular-nums opacity-80">({cases.length})</span>
              </button>
              {issueCases.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter((current) =>
                      current === "ISSUES" ? "ALL" : "ISSUES",
                    );
                    setCasePage(1);
                  }}
                  aria-pressed={statusFilter === "ISSUES"}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    statusFilter === "ISSUES"
                      ? "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]"
                      : "border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--status-fail-fg)] hover:border-[var(--status-fail-border)]",
                  )}
                >
                  Issues Only
                  <span className="tabular-nums opacity-90">({issueCases.length})</span>
                </button>
              )}
              {outcomeStatuses.map((status) => {
                const count = canonicalCounts?.[status] ?? 0;
                if (count === 0 && statusFilter !== status) return null;
                const isActive = statusFilter === status;
                return (
                  <button
                    key={status}
                    type="button"
                    onClick={() => {
                      setStatusFilter((current) =>
                        current === status ? "ALL" : status,
                      );
                      setCasePage(1);
                    }}
                    aria-pressed={isActive}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      isActive
                        ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
                    )}
                  >
                    {outcomeLabels[status]}
                    <span className="tabular-nums opacity-80">({count})</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {issueCases.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={jumpToNextIssue}
                  title="Jump directly to the next failed, errored, blocked, or needs-review case"
                  className="h-8 text-xs"
                >
                  Next Issue →
                </Button>
              )}
              {canClassify && !isRunCertified && visibleClassifiableIds.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const allSelected = visibleClassifiableIds.every((id) =>
                      bulkClassifyIds.has(id),
                    );
                    setBulkClassifyIds(
                      allSelected ? new Set() : new Set(visibleClassifiableIds),
                    );
                    setBulkNotice(null);
                  }}
                  className="h-8 text-xs"
                >
                  {visibleClassifiableIds.every((id) => bulkClassifyIds.has(id))
                    ? "Deselect Issues"
                    : `Select Issues (${visibleClassifiableIds.length})`}
                </Button>
              )}
              <div className="relative min-w-[200px] sm:w-64">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => {
                    setSearchQuery(event.target.value);
                    setCasePage(1);
                  }}
                  placeholder="Search case ID, title, or remarks..."
                  aria-label="Search test cases in run report"
                  className="h-8 pl-8 text-xs"
                />
              </div>

              {filteredCases.length > 0 && (
                <div className="flex items-center gap-1.5 xl:hidden">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={allVisibleExpanded}
                    onClick={expandAllVisible}
                    title="Expand all visible test case results"
                  >
                    <ChevronsUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                    Expand
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!anyVisibleExpanded}
                    onClick={collapseAllVisible}
                    title="Collapse all visible test case results"
                  >
                    <ChevronsDownUp className="h-3.5 w-3.5" aria-hidden="true" />
                    Collapse
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* Bulk Failure Classification Bar */}
          {canClassify && !isRunCertified && (bulkClassifyIds.size > 0 || bulkNotice) && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3.5 py-2.5">
              {bulkClassifyIds.size > 0 ? (
                <div className="flex flex-1 flex-wrap items-center gap-2">
                  <Badge variant="gold" className="tabular-nums text-xs">
                    {bulkClassifyIds.size} {bulkClassifyIds.size === 1 ? "case" : "cases"} selected
                  </Badge>
                  <SelectField
                    aria-label="Bulk failure category"
                    value={bulkCategory}
                    onValueChange={(next) => setBulkCategory(next as FailureCategory)}
                    className="h-8 w-40 text-xs"
                    options={failureCategories.map((cat) => ({ value: cat, label: cat }))}
                  />
                  <Input
                    type="text"
                    value={bulkReason}
                    onChange={(event) => setBulkReason(event.target.value)}
                    placeholder="Shared reason (e.g. staging outage)..."
                    aria-label="Shared bulk classification reason"
                    className="h-8 min-w-[220px] flex-1 text-xs"
                    disabled={bulkSaving}
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={bulkSaving || bulkReason.trim().length < 3}
                    onClick={() => void handleBulkClassify()}
                    className="h-8 text-xs"
                  >
                    {bulkSaving
                      ? "Applying…"
                      : `Apply to ${bulkClassifyIds.size} ${bulkClassifyIds.size === 1 ? "Case" : "Cases"}`}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={bulkSaving}
                    onClick={() => {
                      setBulkClassifyIds(new Set());
                      setBulkNotice(null);
                    }}
                    className="h-8 text-xs"
                  >
                    Clear
                  </Button>
                </div>
              ) : null}
              {bulkNotice && (
                <p role="status" className="text-xs font-medium text-[var(--text-secondary)]">
                  {bulkNotice}
                </p>
              )}
            </div>
          )}

          {filteredCases.length === 0 ? (
            <EmptyState
              title="No matching test cases"
              description="No test cases in this run match the selected status, failure category, or search query."
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setStatusFilter("ALL");
                    setSearchQuery("");
                    setCategoryFilter("ALL");
                    setCasePage(1);
                  }}
                >
                  Reset
                </Button>
              }
            />
          ) : (
            <>
              {/* Separate Conditional API Validation Results Table (Beta — shown only when enabled on at least one case) */}
              {hasApiValidationCases && (
                <Card className="overflow-hidden">
                  <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle className="text-sm font-semibold text-[var(--text-primary)]">
                        Results Overview with API Validation
                      </CardTitle>
                      <Badge variant="gold" className="text-[10.5px]">
                        Beta · Does not affect Pass/Fail
                      </Badge>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)]">
                      API validation results are separated from Playwright UI outcomes.
                    </p>
                  </CardHeader>
                  <CardContent className="p-0">
                    <TableContainer className="border-0 rounded-none">
                      <Table className="w-full min-w-[640px]" aria-label="Test results with API validation column">
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead className="w-[18%]" scope="col">Case</TableHead>
                            <TableHead className="w-[26%]" scope="col">Title</TableHead>
                            <TableHead className="w-[14%] whitespace-nowrap" scope="col">UI Result</TableHead>
                            <TableHead className="w-[18%] whitespace-nowrap" scope="col">API Validation (Beta)</TableHead>
                            <TableHead className="w-[24%]" scope="col">API Summary</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {paginatedCases.map((item) => {
                            const isSelected = activeDesktopCase?.caseId === item.caseId;
                            return (
                              <TableRow
                                key={`api-overview-${item.caseId}`}
                                onClick={() => {
                                  setSelectedCaseId(item.caseId);
                                  setExpandedIds((current) => {
                                    const next = new Set(current);
                                    next.add(item.caseId);
                                    return next;
                                  });
                                }}
                                className={cn(
                                  "cursor-pointer",
                                  isSelected && "bg-[var(--primary)]/[0.06]",
                                )}
                              >
                                <TableCell className="font-semibold text-xs text-[var(--text-primary)]">
                                  {item.key}
                                </TableCell>
                                <TableCell className="max-w-[240px] truncate text-xs text-[var(--text-secondary)]">
                                  {item.title}
                                </TableCell>
                                <TableCell className="whitespace-nowrap">
                                  <StatusBadge status={outcomeToBadgeStatus(item.status)} />
                                </TableCell>
                                <TableCell className="whitespace-nowrap">
                                  <ApiValidationBadge result={item.apiValidation} compact />
                                </TableCell>
                                <TableCell className="max-w-[260px] truncate text-xs text-[var(--text-secondary)]">
                                  {item.apiValidation?.enabled
                                    ? formatCredentialsForDisplay(item.apiValidation.summary)
                                    : "Not enabled"}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  </CardContent>
                </Card>
              )}

              {/* Desktop Master-Detail Inspector (xl+) */}
              <div className="hidden xl:grid xl:grid-cols-[minmax(320px,390px)_minmax(0,1fr)] xl:items-start xl:gap-4">
                <div
                  role="listbox"
                  aria-label="Test case results list"
                  className="qa-scrollbar max-h-[calc(100dvh-13rem)] space-y-1.5 overflow-y-auto pr-1"
                >
                  {paginatedCases.map((item) => {
                    const isSelected = activeDesktopCase?.caseId === item.caseId;
                    const itemCategory = effectiveClassifications[item.caseId];
                    const shotCount = workflowScreenshotPreviews(runId, item.screenshots).length;
                    return (
                      <button
                        key={item.caseId}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => setSelectedCaseId(item.caseId)}
                        className={cn(
                          "flex w-full flex-col gap-1.5 rounded-lg border border-l-4 px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                          outcomeRowBorder(item.status),
                          isSelected
                            ? "border-[var(--primary)] bg-[var(--primary)]/10 shadow-xs"
                            : "border-[var(--border-subtle)] bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)]/50",
                          highlightedCaseId === item.caseId && "ring-2 ring-[var(--gold-primary)]/80",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            {canClassify && !isRunCertified && isClassifiableFailureStatus(item.status) && (
                              <input
                                type="checkbox"
                                aria-label={`Select ${item.key} for bulk classification`}
                                className="h-3.5 w-3.5 shrink-0 cursor-pointer rounded accent-[var(--primary)]"
                                checked={bulkClassifyIds.has(item.caseId)}
                                onClick={(event) => event.stopPropagation()}
                                onChange={() => toggleBulkClassifyId(item.caseId)}
                              />
                            )}
                            <span className="shrink-0 text-xs font-semibold text-[var(--text-primary)]">
                              {item.key}
                            </span>
                            <Badge variant="muted" className="shrink-0 px-1.5 py-0 text-[10px]">
                              v{item.version}
                            </Badge>
                          </div>
                          <StatusBadge status={outcomeToBadgeStatus(item.status)} />
                        </div>
                        <p className="line-clamp-2 text-xs text-[var(--text-primary)]">
                          {item.title}
                        </p>
                        {(itemCategory || shotCount > 0 || item.passedAfterRetry || item.apiValidation?.enabled) && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {item.apiValidation?.enabled ? (
                              <ApiValidationBadge result={item.apiValidation} compact />
                            ) : null}
                            {itemCategory ? (
                              <Badge variant="gold" className="px-1.5 py-0 text-[10px]">
                                {itemCategory}
                              </Badge>
                            ) : null}
                            {item.passedAfterRetry ? (
                              <Badge variant="gold" className="px-1.5 py-0 text-[10px]">
                                Retry pass
                              </Badge>
                            ) : null}
                            {shotCount > 0 ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                                <Camera className="h-3 w-3" aria-hidden="true" />
                                <span className="tabular-nums">{shotCount}</span>
                              </span>
                            ) : null}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                {activeDesktopCase ? (
                  <div className="qa-scrollbar sticky top-3 max-h-[calc(100dvh-13rem)] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
                    <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)]/95 px-4 py-3 backdrop-blur-sm">
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {activeDesktopCase.key}
                        </span>
                        <span className="min-w-0 truncate text-sm text-[var(--text-primary)]">
                          {activeDesktopCase.title}
                        </span>
                        <Badge variant="muted" className="shrink-0 text-[11px]">
                          v{activeDesktopCase.version}
                        </Badge>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {run.overrides?.[activeDesktopCase.caseId] ? (
                          <Badge variant="default" className="text-[11px]">
                            Overridden ({outcomeLabels[run.overrides[activeDesktopCase.caseId]!.originalStatus]} →{" "}
                            {outcomeLabels[run.overrides[activeDesktopCase.caseId]!.overrideStatus]})
                          </Badge>
                        ) : null}
                        {effectiveClassifications[activeDesktopCase.caseId] ? (
                          <Badge variant="gold" className="text-[11px]">
                            {effectiveClassifications[activeDesktopCase.caseId]}
                          </Badge>
                        ) : null}
                        <StatusBadge status={outcomeToBadgeStatus(activeDesktopCase.status)} />
                      </div>
                    </div>
                    <ResultCaseBody
                      item={activeDesktopCase}
                      runId={runId}
                      editUrl={
                        canRun && activeDesktopCase.status === "BLOCKED"
                          ? `/projects/${projectId}/cases?edit=${activeDesktopCase.caseId}`
                          : undefined
                      }
                      input={snapshots.get(activeDesktopCase.caseId)?.testData ?? ""}
                      expected={snapshots.get(activeDesktopCase.caseId)?.expected ?? ""}
                      manualCategory={classifications[activeDesktopCase.caseId]}
                      overrideRecord={classificationOverrides[activeDesktopCase.caseId]}
                      canClassify={canClassify}
                      certified={isRunCertified}
                      onClassify={(category, reason) =>
                        handleClassifyCase(activeDesktopCase.caseId, category, reason)
                      }
                      onResetClassification={(reason) =>
                        handleResetCaseClassification(activeDesktopCase.caseId, reason)
                      }
                      onOverride={
                        canClassify && run.status === "COMPLETED"
                          ? async (overrideStatus, reason) => {
                              await act(async () => {
                                await qaRequest<{ ok: true; override: QaVerdictOverride }>(url, {
                                  action: "override",
                                  caseId: activeDesktopCase.caseId,
                                  overrideStatus,
                                  reason,
                                });
                                const refreshed = await qaRequest<QaRun>(url);
                                setRun(refreshed);
                              });
                            }
                          : undefined
                      }
                      onClearOverride={
                        canClassify && run.status === "COMPLETED"
                          ? async () => {
                              await act(async () => {
                                await qaRequest(url, {
                                  action: "clear_override",
                                  caseId: activeDesktopCase.caseId,
                                });
                                const refreshed = await qaRequest<QaRun>(url);
                                setRun(refreshed);
                              });
                            }
                          : undefined
                      }
                    />
                  </div>
                ) : null}
              </div>

              {/* Tablet/Mobile Accordion View (< xl) */}
              <div className="space-y-2.5 xl:hidden">
                {paginatedCases.map((item) => (
                  <ResultCase
                    key={item.caseId}
                    item={item}
                    runId={runId}
                    expanded={expandedIds.has(item.caseId)}
                    highlighted={highlightedCaseId === item.caseId}
                    onToggle={() => toggleCase(item.caseId)}
                    editUrl={
                      canRun && item.status === "BLOCKED"
                        ? `/projects/${projectId}/cases?edit=${item.caseId}`
                        : undefined
                    }
                    input={snapshots.get(item.caseId)?.testData ?? ""}
                    expected={snapshots.get(item.caseId)?.expected ?? ""}
                    effectiveCategory={effectiveClassifications[item.caseId]}
                    manualCategory={classifications[item.caseId]}
                    overrideRecord={classificationOverrides[item.caseId]}
                    canClassify={canClassify}
                    certified={isRunCertified}
                    onClassify={(category, reason) =>
                      handleClassifyCase(item.caseId, category, reason)
                    }
                    onResetClassification={(reason) =>
                      handleResetCaseClassification(item.caseId, reason)
                    }
                    onOverride={
                      canClassify && run.status === "COMPLETED"
                        ? async (overrideStatus, reason) => {
                            await act(async () => {
                              await qaRequest<{ ok: true; override: QaVerdictOverride }>(url, {
                                action: "override",
                                caseId: item.caseId,
                                overrideStatus,
                                reason,
                              });
                              const refreshed = await qaRequest<QaRun>(url);
                              setRun(refreshed);
                            });
                          }
                        : undefined
                    }
                    onClearOverride={
                      canClassify && run.status === "COMPLETED"
                        ? async () => {
                            await act(async () => {
                              await qaRequest(url, {
                                action: "clear_override",
                                caseId: item.caseId,
                              });
                              const refreshed = await qaRequest<QaRun>(url);
                              setRun(refreshed);
                            });
                          }
                        : undefined
                    }
                  />
                ))}
              </div>
            </>
          )}

          {filteredCases.length > 10 || casePageSize !== 10 ? (
            <Pagination
              currentPage={caseBounds.currentPage}
              totalItems={filteredCases.length}
              pageSize={casePageSize}
              pageSizeOptions={[10, 25, 50]}
              itemLabel="case results"
              ariaLabel="Execution case results pagination"
              onPageChange={setCasePage}
              onPageSizeChange={(nextSize) => {
                setCasePageSize(nextSize);
                setCasePage(1);
              }}
            />
          ) : null}
        </section>
      )}

      {/* Latest Suite Results (shown when run is part of a multi-run chain) */}
      {run.suite.some((item) => item.runId !== runId) && (
        <Card>
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base font-semibold">
              Latest Suite Results
            </CardTitle>
            <p className="text-xs text-[var(--text-secondary)]">
              {outcomeStatuses
                .map((status) => {
                  const count = run.suite.filter((i) => i.status === status).length;
                  return count > 0
                    ? `${count} ${outcomeLabels[status].toLowerCase()}`
                    : null;
                })
                .filter(Boolean)
                .join(" · ")}
            </p>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-[var(--border-subtle)] text-sm">
              {run.suite.map((item) => (
                <li
                  key={item.caseId}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {item.key}
                    </span>
                    <span className="text-[var(--text-primary)]">
                      {item.title}
                    </span>
                    <Badge variant="muted" className="text-[11px]">
                      v{item.version}
                    </Badge>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <StatusBadge status={outcomeToBadgeStatus(item.status)} />
                    <Button variant="ghost" size="sm" asChild title="View run evidence">
                      <Link
                        href={`/projects/${projectId}/runs/${item.runId}#${encodeURIComponent(item.key)}`}
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        Evidence
                      </Link>
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      </div>

      {reportModel ? (
        <QaRunPrintReport report={reportModel} printLogoRef={printLogoRef} />
      ) : null}
    </div>
  );
}

function ResultCase({
  item,
  runId,
  expanded,
  highlighted,
  onToggle,
  input,
  expected,
  effectiveCategory,
  manualCategory,
  overrideRecord,
  canClassify,
  certified,
  category,
  override,
  editUrl,
  onClassify,
  onResetClassification,
  onOverride,
  onClearOverride,
}: {
  item: QaResultCase;
  runId: string;
  expanded: boolean;
  highlighted: boolean;
  onToggle: () => void;
  input: string;
  expected: string;
  effectiveCategory?: string | undefined;
  manualCategory?: string | undefined;
  overrideRecord?: FailureClassificationOverrideRecord | undefined;
  canClassify: boolean;
  certified: boolean;
  category?: string | undefined;
  override?: QaVerdictOverride | undefined;
  editUrl?: string | undefined;
  onClassify: (category: FailureCategory, reason: string) => Promise<void>;
  onResetClassification: (reason: string) => Promise<void>;
  onOverride?: ((overrideStatus: QaVerdictOverrideStatus, reason: string) => Promise<void>) | undefined;
  onClearOverride?: (() => Promise<void>) | undefined;
}) {
  const screenshots = workflowScreenshotPreviews(runId, item.screenshots);
  const passedAfterRetry =
    item.passedAfterRetry === true
    || (item.status === "FLAKY" && item.attempts.at(-1)?.status === "PASS");
  const passingAttempt = passedAfterRetry ? item.attempts.at(-1)?.attempt : undefined;

  return (
    <div
      id={item.key}
      className={cn(
        "scroll-mt-24 overflow-hidden rounded-lg border border-l-4 border-[var(--border-subtle)] bg-[var(--surface-primary)] transition-shadow",
        outcomeRowBorder(item.status),
        highlighted && "ring-2 ring-[var(--gold-primary)]/80",
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-secondary)]/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--primary)]"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {expanded ? (
            <ChevronDown
              className="h-4 w-4 shrink-0 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
          ) : (
            <ChevronRight
              className="h-4 w-4 shrink-0 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
          )}
          <span className="shrink-0 font-semibold text-[var(--text-primary)]">
            {item.key}
          </span>
          <span className="min-w-0 truncate text-sm text-[var(--text-primary)]">
            {item.title}
          </span>
          <Badge variant="muted" className="shrink-0 text-[11px]">
            v{item.version}
          </Badge>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {item.apiValidation?.enabled && (
            <ApiValidationBadge result={item.apiValidation} compact />
          )}
          {passedAfterRetry && (
            <Badge variant="gold" className="text-[11px]">
              Passed after retry{passingAttempt ? ` · Attempt ${passingAttempt}` : ""}
            </Badge>
          )}
          {override && (
            <Badge variant="default" className="text-[11px]">
              Overridden
            </Badge>
          )}
          {effectiveCategory && (
            <Badge variant="gold" className="text-[11px]">
              {effectiveCategory}
            </Badge>
          )}
          {screenshots.length > 0 && (
            <span
              className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)]"
              title={`${screenshots.length} screenshot${screenshots.length === 1 ? "" : "s"}`}
            >
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="tabular-nums">{screenshots.length}</span>
            </span>
          )}
          <StatusBadge status={outcomeToBadgeStatus(item.status)} />
        </div>
      </button>

      {expanded && (
        <ResultCaseBody
          item={item}
          runId={runId}
          input={input}
          expected={expected}
          manualCategory={manualCategory}
          overrideRecord={overrideRecord}
          canClassify={canClassify}
          certified={certified}
          category={category}
          override={override}
          editUrl={editUrl}
          onClassify={onClassify}
          onResetClassification={onResetClassification}
          onOverride={onOverride}
          onClearOverride={onClearOverride}
          borderedTop
        />
      )}
    </div>
  );
}

function classificationSourceBadgeMeta(
  source: ResolvedFailureClassification["source"],
): { label: string; variant: "default" | "gold" | "emerald" | "muted"; className?: string } {
  switch (source) {
    case "auto_deterministic":
      return { label: "Auto", variant: "default", className: "border-[var(--primary)]/35 bg-[var(--primary)]/10 text-[var(--text-primary)]" };
    case "auto_ai_assisted":
      return { label: "AI", variant: "emerald" };
    case "manual_override":
      return { label: "Overridden", variant: "gold" };
    case "historical":
      return { label: "Historical", variant: "muted" };
    case "unclassified":
      return { label: "Unclassified", variant: "muted" };
  }
}

function FailureClassificationPanel({
  item,
  manualCategory,
  overrideRecord,
  canClassify,
  certified,
  onClassify,
  onResetClassification,
}: {
  item: QaResultCase;
  manualCategory?: string | undefined;
  overrideRecord?: FailureClassificationOverrideRecord | undefined;
  canClassify: boolean;
  certified: boolean;
  onClassify: (category: FailureCategory, reason: string) => Promise<void>;
  onResetClassification: (reason: string) => Promise<void>;
}) {
  const resolved = useMemo(
    () => resolveCaseFailureClassification(item, manualCategory, overrideRecord),
    [item, manualCategory, overrideRecord],
  );
  const [mode, setMode] = useState<"view" | "edit" | "reset">("view");
  const [draftCategory, setDraftCategory] = useState<string>(resolved.effectiveCategory !== UNCLASSIFIED_CATEGORY ? resolved.effectiveCategory : "");
  const [draftReason, setDraftReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState("");

  function openEdit() {
    setDraftCategory(resolved.effectiveCategory !== UNCLASSIFIED_CATEGORY ? resolved.effectiveCategory : "");
    setDraftReason("");
    setLocalError("");
    setMode("edit");
  }

  function openReset() {
    setDraftReason("");
    setLocalError("");
    setMode("reset");
  }

  function cancelInline() {
    setMode("view");
    setDraftReason("");
    setLocalError("");
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draftCategory) { setLocalError("Select a failure category."); return; }
    const trimmed = draftReason.trim();
    if (trimmed.length < 3 || trimmed.length > 500) { setLocalError("Enter a brief reason (3–500 characters)."); return; }
    setSaving(true);
    setLocalError("");
    try {
      await onClassify(draftCategory as FailureCategory, trimmed);
      setMode("view");
      setDraftReason("");
    } catch (cause) {
      setLocalError(cause instanceof Error ? cause.message : "Unable to update classification.");
    } finally { setSaving(false); }
  }

  async function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = draftReason.trim();
    if (trimmed.length < 3 || trimmed.length > 500) { setLocalError("Enter a brief reason (3–500 characters)."); return; }
    setSaving(true);
    setLocalError("");
    try {
      await onResetClassification(trimmed);
      setMode("view");
      setDraftReason("");
    } catch (cause) {
      setLocalError(cause instanceof Error ? cause.message : "Unable to reset classification.");
    } finally { setSaving(false); }
  }

  return (
    <section
      aria-label={`Failure classification for ${item.key}`}
      className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">Failure Classification</h3>
          <Badge variant={resolved.effectiveCategory === UNCLASSIFIED_CATEGORY ? "muted" : "gold"} className="text-[11px]">{resolved.effectiveCategory}</Badge>
          <Badge variant={classificationSourceBadgeMeta(resolved.source).variant} className="text-[11px]">{classificationSourceBadgeMeta(resolved.source).label}</Badge>
          {resolved.isOverridden && resolved.originalCategory ? <Badge variant="muted" className="text-[11px]">Original: {resolved.originalCategory}</Badge> : null}
        </div>
        {canClassify && mode === "view" ? (
          <div className="flex gap-1.5">
            <Button type="button" variant="outline" size="sm" disabled={certified || saving} onClick={openEdit}>Edit</Button>
            {resolved.isOverridden && item.autoFailureClassification ? <Button type="button" variant="ghost" size="sm" disabled={certified || saving} onClick={openReset}>Reset</Button> : null}
          </div>
        ) : null}
      </div>
      {(resolved.systemReason || resolved.overrideReason) && <div className="space-y-1 text-xs">
        {resolved.systemReason ? <p className="break-words text-[var(--text-secondary)]"><strong>Reason:</strong> {formatCredentialsForDisplay(resolved.systemReason)}</p> : null}
        {resolved.overrideReason ? <p className="break-words text-[var(--text-secondary)]"><strong>QA override reason:</strong> {formatCredentialsForDisplay(resolved.overrideReason)}{resolved.overrideActorEmail ? ` · ${resolved.overrideActorEmail}` : ""}</p> : null}
      </div>}
      {mode === "edit" && canClassify && !certified && <form onSubmit={submitEdit} className="space-y-2.5">
        <SelectField aria-label={`Failure classification for ${item.key}`} value={draftCategory} onValueChange={setDraftCategory} placeholder="Select category" options={failureCategories.map(option => ({ value: option, label: option }))} />
        <Input value={draftReason} onChange={event => setDraftReason(event.target.value)} minLength={3} maxLength={500} required placeholder="Why are you changing this category?" aria-label={`Classification override reason for ${item.key}`} />
        {localError ? <p role="alert" className="text-xs text-[var(--status-fail-fg)]">{localError}</p> : null}
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={cancelInline}>Cancel</Button>
        <Button type="submit" size="sm" disabled={saving || !draftCategory || draftReason.trim().length < 3 || draftReason.trim().length > 500}>{saving ? "Saving…" : "Save"}</Button>
      </form>}
      {mode === "reset" && canClassify && !certified && <form onSubmit={submitReset} className="space-y-2.5">
        <p className="text-xs text-[var(--text-secondary)]">Restore automatic category <strong>{resolved.originalCategory}</strong>.</p>
        <Input value={draftReason} onChange={event => setDraftReason(event.target.value)} minLength={3} maxLength={500} required placeholder="Why are you restoring the automatic category?" aria-label={`Classification reset reason for ${item.key}`} />
        {localError ? <p role="alert" className="text-xs text-[var(--status-fail-fg)]">{localError}</p> : null}
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={cancelInline}>Cancel</Button>
        <Button type="submit" variant="outline" size="sm" disabled={saving || draftReason.trim().length < 3 || draftReason.trim().length > 500}>{saving ? "Resetting…" : "Confirm Reset"}</Button>
      </form>}
      {(resolved.evidenceRefs.length > 0 || resolved.attemptClassifications.length > 1) && <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-1.5 text-xs">
        <summary className="cursor-pointer select-none font-medium text-[var(--text-secondary)]">Evidence</summary>
        <div className="mt-2 space-y-2">{resolved.evidenceRefs.map((ref, idx) => <Badge key={`${ref}-${idx}`} variant="muted" className="font-mono text-[10.5px]">{formatCredentialsForDisplay(ref)}</Badge>)}{resolved.attemptClassifications.map(entry => <p key={`attempt-cls-${entry.attempt}`}>Attempt {entry.attempt}: {entry.category} ({entry.source}){entry.reason ? ` — ${formatCredentialsForDisplay(entry.reason)}` : ""}</p>)}</div>
      </details>}
    </section>
  );
}

function QaVerdictOverridePanel({
  caseKey,
  currentStatus,
  override,
  onOverride,
  onClearOverride,
}: {
  caseKey: string;
  currentStatus: OutcomeStatus;
  override?: QaVerdictOverride | undefined;
  onOverride?: ((overrideStatus: QaVerdictOverrideStatus, reason: string) => Promise<void>) | undefined;
  onClearOverride?: (() => Promise<void>) | undefined;
}) {
  const [nextStatus, setNextStatus] = useState<QaVerdictOverrideStatus>(
    override?.overrideStatus ?? (currentStatus === "PASS" ? "FAIL" : "PASS"),
  );
  const [reason, setReason] = useState(override?.reason ?? "");
  const [submitting, setSubmitting] = useState(false);

  if (!override && !onOverride) return null;

  async function submitOverride(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!onOverride || reason.trim().length < 3) return;
    setSubmitting(true);
    try {
      await onOverride(nextStatus, reason.trim());
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-label={`QA verdict override for ${caseKey}`}
      className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-3.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold uppercase tracking-wide text-[var(--text-primary)]">
            QA Verdict Override
          </h3>
          {override ? (
            <Badge variant="default" className="text-[11px]">
              Original: {outcomeLabels[override.originalStatus]} → QA Override: {outcomeLabels[override.overrideStatus]}
            </Badge>
          ) : currentStatus === "NEEDS_REVIEW" ? (
            <Badge variant="gold" className="text-[11px]">
              Needs QA Decision
            </Badge>
          ) : null}
        </div>
        {override && onClearOverride && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={submitting}
            onClick={async () => {
              setSubmitting(true);
              try {
                await onClearOverride();
                setReason("");
              } finally {
                setSubmitting(false);
              }
            }}
          >
            Revert to Automated Verdict
          </Button>
        )}
      </div>

      {override && (
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2 text-xs">
          <p className="text-[var(--text-primary)]">
            <strong>Override reason:</strong> {formatCredentialsForDisplay(override.reason)}
          </p>
          <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
            Recorded by <strong>{override.actorName}</strong> on {formatReportTimestampUtc(override.updatedAt)}
          </p>
        </div>
      )}

      {onOverride && (
        <form onSubmit={submitOverride} className="grid gap-2.5 sm:grid-cols-[150px_minmax(0,1fr)_auto] sm:items-end">
          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
              Override verdict
            </span>
            <SelectField
              aria-label={`Override verdict for ${caseKey}`}
              value={nextStatus}
              onValueChange={(value) => setNextStatus(value as QaVerdictOverrideStatus)}
              className="h-8 text-xs"
              options={qaOverrideStatuses.map((status) => ({
                value: status,
                label: outcomeLabels[status],
              }))}
            />
          </div>
          <div className="space-y-1">
            <span className="block text-[11px] font-medium text-[var(--text-secondary)]">
              Mandatory reason (audited &amp; reported)
            </span>
            <Input
              aria-label={`Override reason for ${caseKey}`}
              className="h-8 text-xs"
              maxLength={1000}
              required
              minLength={3}
              placeholder="Explain why QA is overriding the automated verdict..."
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={submitting || reason.trim().length < 3}
            className="h-8"
          >
            {submitting ? "Saving…" : override ? "Update Override" : "Save Override"}
          </Button>
        </form>
      )}
    </section>
  );
}

function ResultCaseBody({
  item,
  runId,
  input,
  expected,
  manualCategory,
  overrideRecord,
  canClassify,
  certified,
  editUrl,
  onClassify,
  onResetClassification,
  category,
  override,
  onOverride,
  onClearOverride,
  borderedTop = false,
}: {
  item: QaResultCase;
  runId: string;
  input: string;
  expected: string;
  manualCategory?: string | undefined;
  overrideRecord?: FailureClassificationOverrideRecord | undefined;
  canClassify: boolean;
  certified: boolean;
  editUrl?: string | undefined;
  onClassify: (category: FailureCategory, reason: string) => Promise<void>;
  onResetClassification: (reason: string) => Promise<void>;
  category?: string | undefined;
  override?: QaVerdictOverride | undefined;
  onOverride?: ((overrideStatus: QaVerdictOverrideStatus, reason: string) => Promise<void>) | undefined;
  onClearOverride?: (() => Promise<void>) | undefined;
  borderedTop?: boolean;
}) {
  const screenshots = workflowScreenshotPreviews(runId, item.screenshots);
  const conversationAttempts = item.attempts.filter((attempt) => attempt.turns?.length);
  const baseFriendlySummary = formatFriendlyCaseSummary(item);
  const friendlySummary =
    isClassifiableFailureStatus(item.status) && !baseFriendlySummary.hasDetailedReport
      ? { ...baseFriendlySummary, hasDetailedReport: true }
      : baseFriendlySummary;
  const [showDetailedReport, setShowDetailedReport] = useState(false);
  const passedAfterRetry =
    item.passedAfterRetry === true
    || (item.status === "FLAKY" && item.attempts.at(-1)?.status === "PASS");
  const failedAttemptLogs =
    item.attemptFailureReasons && item.attemptFailureReasons.length > 0
      ? item.attemptFailureReasons
      : item.attempts
          .filter((attempt) => attempt.status !== "PASS")
          .map((attempt) => ({
            attempt: attempt.attempt,
            status: attempt.status as "FAIL" | "ERROR",
            reason:
              attempt.failureReason
              || attempt.errors.join(" | ")
              || [...attempt.actions, ...attempt.assertions]
                  .filter((step) => step.status !== "PASS")
                  .map((step) => step.detail)
                  .join(" | ")
              || "Attempt failed without additional details.",
            transient:
              attempt.transientError === true || attempt.runtime?.transientError === true,
          }));

  return (
    <div
      className={cn(
        "space-y-4 px-4 py-4 text-sm",
        borderedTop && "border-t border-[var(--border-subtle)]",
      )}
    >
      <FriendlyCaseSummaryCard
        status={item.status}
        summary={friendlySummary}
        showDetailedReport={showDetailedReport}
        onToggleDetailedReport={() => setShowDetailedReport((prev) => !prev)}
        maskText={(text) => formatCredentialsForDisplay(text)}
        detailedReport={
          <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-3.5 text-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
              Detailed Technical Report
            </p>
            {item.actualResult && item.actualResult.trim() !== friendlySummary.friendlyActual.trim() && (
              <div className="space-y-1">
                <p className="font-semibold text-[var(--text-primary)]">Raw actual result</p>
                <p className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                  {formatCredentialsForDisplay(item.actualResult)}
                </p>
              </div>
            )}
            {item.remarks && (
              <div className="space-y-1">
                <p className="font-semibold text-[var(--text-primary)]">Technical notes &amp; diagnostics</p>
                <p className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                  {formatCredentialsForDisplay(item.remarks)}
                </p>
              </div>
            )}
            {failedAttemptLogs.length > 0 && (
              <div className="space-y-1.5 rounded-md border border-amber-500/35 bg-amber-500/[0.06] p-2.5">
                <p className="font-semibold text-[var(--text-primary)]">
                  {passedAfterRetry
                    ? "Passed After Retry — Failed Attempt Reasons Logged"
                    : "Recorded Failure Reasons by Attempt"}
                </p>
                <ul className="space-y-1 text-[var(--text-secondary)]">
                  {failedAttemptLogs.map((entry) => (
                    <li key={`${item.caseId}-fail-reason-${entry.attempt}`} className="break-words">
                      <span className="font-semibold text-[var(--text-primary)]">
                        Attempt {entry.attempt} ({entry.status}
                        {entry.transient ? " · Transient error" : ""}):
                      </span>{" "}
                      {formatCredentialsForDisplay(entry.reason)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        }
      />

      <QaVerdictOverridePanel
        key={`${item.caseId}-${override?.updatedAt ?? "none"}`}
        caseKey={item.key}
        currentStatus={item.status}
        override={override}
        onOverride={onOverride}
        onClearOverride={onClearOverride}
      />

      {conversationAttempts.length > 0 ? (
        <section aria-label="Conversation turn log" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
              Conversation turn log
            </h3>
            <span className="text-xs text-[var(--text-secondary)]">
              Plain-language turn-by-turn validation results
            </span>
          </div>
          {conversationAttempts.map((attempt) => {
            const attemptCategories = summarizeAttemptValidationCategories(
              attempt.turns ?? [],
              attempt.conversationTrace,
            );
            return (
            <section key={attempt.attempt} className="space-y-2.5" aria-label={`Attempt ${attempt.attempt}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  Attempt {attempt.attempt}
                </h4>
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  aria-label={`Attempt ${attempt.attempt} validation categories`}
                >
                  {attemptCategories.map((cat) => (
                    <Badge
                      key={cat.key}
                      variant="muted"
                      className={cn(
                        "px-2 py-0.5 text-[10px]",
                        validationStatusBadgeClass(cat.status),
                      )}
                      title={`${cat.label}: ${cat.status}`}
                    >
                      {cat.label}: {cat.status}
                    </Badge>
                  ))}
                </div>
              </div>
              {attempt.turns?.map((turn) => {
                const validation = buildTurnValidationSummary(
                  turn,
                  attempt.conversationTrace,
                );
                const categoryPills = [
                  { key: "response", label: "Response", status: validation.response.status },
                  { key: "intent", label: "NLU", status: validation.intent.status },
                  { key: "context", label: "Context", status: validation.context.status },
                  { key: "behavior", label: "Behavior", status: validation.behavior.status },
                  { key: "flow", label: "Flow", status: validation.flow.status },
                ] as const;
                const turnTone =
                  turn.status === "PASS"
                    ? "border-l-[var(--status-pass-fg)] bg-[var(--surface-primary)]"
                    : turn.status === "FAIL" || turn.status === "ERROR"
                      ? "border-l-[var(--status-fail-fg)] bg-[var(--status-fail-bg)]/35"
                      : turn.status === "REVIEW"
                        ? "border-l-[var(--status-flaky-fg)] bg-[var(--status-flaky-bg)]/45"
                        : "border-l-[var(--border-subtle)] bg-[var(--surface-secondary)]/20";
                return (
                  <article
                    key={turn.number}
                    className={cn(
                      "space-y-2.5 rounded-md border border-l-4 border-[var(--border-subtle)] p-3",
                      turnTone,
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h5 className="font-semibold text-[var(--text-primary)]">
                        Turn {turn.number} · {conversationTurnLabels[turn.status]}
                      </h5>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="muted" className="text-[11px]">
                          Method: {turn.method}
                        </Badge>
                        {turn.score !== undefined && (
                          <Badge variant="muted" className="tabular-nums text-[11px]">
                            Match: {turn.score}%
                          </Badge>
                        )}
                        {turn.appliedThresholds && (
                          <Badge variant="muted" className="tabular-nums text-[11px]">
                            Band: &lt;{turn.appliedThresholds.failThreshold}% Fail · {turn.appliedThresholds.failThreshold}–{turn.appliedThresholds.passThreshold - 1}% Review · ≥{turn.appliedThresholds.passThreshold}% Pass
                          </Badge>
                        )}
                        <Badge
                          variant={
                            turn.status === "PASS"
                              ? "emerald"
                              : turn.status === "REVIEW"
                                ? "gold"
                                : "muted"
                          }
                          className={cn(
                            "text-[11px] font-semibold",
                            (turn.status === "FAIL" || turn.status === "ERROR") &&
                              "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]",
                          )}
                        >
                          {conversationTurnLabels[turn.status]}
                        </Badge>
                      </div>
                    </div>
                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      aria-label={`Turn ${turn.number} validation categories`}
                    >
                      {categoryPills.map((pill) => (
                        <Badge
                          key={pill.key}
                          variant="muted"
                          className={cn(
                            "px-2 py-0.5 text-[11px]",
                            validationStatusBadgeClass(pill.status),
                          )}
                          title={`${pill.label}: ${pill.status}`}
                        >
                          <span>{pill.label}</span>
                          <span className="opacity-75">· {pill.status}</span>
                        </Badge>
                      ))}
                    </div>
                    <p className="text-sm text-[var(--text-primary)]">
                      {formatCredentialsForDisplay(turn.explanation)}
                    </p>
                    <dl className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                      <div className="min-w-0 rounded border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-2.5">
                        <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Input</dt>
                        <dd className="mt-1 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                          {formatCredentialsForDisplay(turn.input)}
                        </dd>
                      </div>
                      <div className="min-w-0 rounded border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-2.5">
                        <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                          Expected{turn.expected.length > 1 ? ` (${turn.expected.length} approved)` : ""}
                        </dt>
                        <dd className="mt-1">
                          <ul className="space-y-1 text-[var(--text-primary)]">
                            {turn.expected.map((answer, index) => {
                              const isMatched = Boolean(turn.matchedAnswer && turn.matchedAnswer === answer && turn.expected.length > 1);
                              return (
                                <li key={index} className="whitespace-pre-wrap break-words">
                                  {formatCredentialsForDisplay(answer)}
                                  {isMatched ? (
                                    <span className="ml-1.5 inline-block rounded bg-[var(--status-pass-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-pass-fg)]">
                                      Matched
                                    </span>
                                  ) : null}
                                </li>
                              );
                            })}
                          </ul>
                        </dd>
                      </div>
                      <div className="min-w-0 rounded border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-2.5">
                        <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Actual</dt>
                        <dd className="mt-1 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                          {turn.actual === null ? "No reply captured" : formatCredentialsForDisplay(turn.actual)}
                        </dd>
                      </div>
                      <div className="min-w-0 rounded border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-2.5">
                        <dt className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Check &amp; Method</dt>
                        <dd className="mt-1 space-y-1 text-[var(--text-primary)]">
                          <div>{turn.method}</div>
                          <div className="text-[11px] text-[var(--text-secondary)]">
                            {conversationTurnLabels[turn.status]}
                            {turn.score !== undefined ? ` · Match ${turn.score}%` : ""}
                          </div>
                        </dd>
                      </div>
                    </dl>
                    <details className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/20 px-3 py-2 text-xs">
                      <summary className="cursor-pointer select-none font-semibold text-[var(--text-primary)]">
                        Validation details
                      </summary>
                      <div className="mt-2.5 space-y-3 border-t border-[var(--border-subtle)]/60 pt-2.5">
                        {/* Separate Metrics Row: AIV-02 Match Score & AIV-03 Native NLU Confidence (opt-in Intent Score only when explicitly recorded) */}
                        <dl
                          className={cn(
                            "grid gap-2",
                            validation.intent.hasOptInIntentAlignment
                              ? "sm:grid-cols-3"
                              : "sm:grid-cols-2",
                          )}
                        >
                          <div className="rounded border border-[var(--border-subtle)]/60 bg-[var(--surface-primary)]/70 px-2.5 py-1.5">
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                              Match Score
                            </dt>
                            <dd className="mt-0.5 font-medium tabular-nums text-[var(--text-primary)]">
                              {validation.response.matchScoreLabel}
                            </dd>
                          </div>
                          <div className="rounded border border-[var(--border-subtle)]/60 bg-[var(--surface-primary)]/70 px-2.5 py-1.5">
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                              Native NLU Confidence
                            </dt>
                            <dd className="mt-0.5 font-medium tabular-nums text-[var(--text-primary)]">
                              {validation.intent.nativeNluConfidenceLabel}
                            </dd>
                          </div>
                          {validation.intent.hasOptInIntentAlignment && (
                            <div className="rounded border border-[var(--border-subtle)]/60 bg-[var(--surface-primary)]/70 px-2.5 py-1.5">
                              <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                                Intent Score (Opt-in)
                              </dt>
                              <dd className="mt-0.5 font-medium tabular-nums text-[var(--text-primary)]">
                                {validation.intent.intentScoreLabel}
                              </dd>
                            </div>
                          )}
                        </dl>

                        {/* Optional Opt-in Intent Alignment (shown only when explicitly recorded) */}
                        {validation.intent.hasOptInIntentAlignment && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[var(--text-primary)]">
                                Intent alignment (opt-in):
                              </span>
                              <Badge
                                variant="muted"
                                className={cn(
                                  "px-1.5 py-0 text-[10px]",
                                  validationStatusBadgeClass(validation.intent.status),
                                )}
                              >
                                {validation.intent.status}
                              </Badge>
                              {validation.intent.reusedSemantic && (
                                <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
                                  Reused semantic
                                </Badge>
                              )}
                              {validation.intent.reportingOnly && (
                                <span className="text-[11px] text-[var(--text-secondary)]">
                                  Reporting only (calibration pending)
                                </span>
                              )}
                            </div>
                            {validation.intent.expectedIntent && (
                              <p className="text-[var(--text-secondary)]">
                                Expected intent:{" "}
                                <span className="font-medium text-[var(--text-primary)]">
                                  {formatCredentialsForDisplay(validation.intent.expectedIntent)}
                                </span>
                                {validation.intent.decision ? ` · Decision: ${validation.intent.decision}` : ""}
                              </p>
                            )}
                            {validation.intent.explanation && (
                              <p className="whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                                {formatCredentialsForDisplay(validation.intent.explanation)}
                              </p>
                            )}
                          </div>
                        )}

                        {/* Native NLU Status & Entity Checks */}
                        {(validation.intent.nluStatus !== "Not recorded" ||
                          validation.intent.nluChecks.length > 0) && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[var(--text-primary)]">
                                Native NLU:
                              </span>
                              <Badge
                                variant="muted"
                                className={cn(
                                  "px-1.5 py-0 text-[10px]",
                                  validationStatusBadgeClass(validation.intent.nluStatus),
                                )}
                              >
                                {validation.intent.nluStatus}
                              </Badge>
                              {validation.intent.nluObservedIntent && (
                                <span className="text-[var(--text-secondary)]">
                                  Observed intent:{" "}
                                  <span className="font-medium text-[var(--text-primary)]">
                                    {formatCredentialsForDisplay(validation.intent.nluObservedIntent)}
                                  </span>
                                </span>
                              )}
                            </div>
                            {validation.intent.nluSummary && (
                              <p className="text-[var(--text-secondary)]">
                                {formatCredentialsForDisplay(validation.intent.nluSummary)}
                              </p>
                            )}
                            {validation.intent.nluChecks.length > 0 && (
                              <ul className="space-y-1 pl-3 text-[var(--text-secondary)]">
                                {validation.intent.nluChecks.map((check, idx) => (
                                  <li key={`${check.field}-${check.entityName ?? idx}`} className="break-words">
                                    <span className="font-medium text-[var(--text-primary)]">
                                      {check.field}
                                      {check.entityName ? ` (${formatCredentialsForDisplay(check.entityName)})` : ""}:
                                    </span>{" "}
                                    {check.status} — {formatCredentialsForDisplay(check.reason)}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}

                        {/* Context Recall Checks & Repeated-Question Findings */}
                        {(validation.context.status !== "Not recorded" ||
                          validation.context.recallChecks.length > 0 ||
                          validation.context.findings.length > 0) && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[var(--text-primary)]">
                                Context:
                              </span>
                              <Badge
                                variant="muted"
                                className={cn(
                                  "px-1.5 py-0 text-[10px]",
                                  validationStatusBadgeClass(validation.context.status),
                                )}
                              >
                                {validation.context.status}
                              </Badge>
                              {validation.context.recallSummary && (
                                <span className="text-[var(--text-secondary)]">
                                  {validation.context.recallSummary}
                                </span>
                              )}
                              {validation.context.repeatSummary && (
                                <span className="text-[var(--text-secondary)]">
                                  · {validation.context.repeatSummary}
                                </span>
                              )}
                            </div>
                            {validation.context.recallChecks.length > 0 && (
                              <ul className="space-y-1 pl-3 text-[var(--text-secondary)]">
                                {validation.context.recallChecks.map((check, idx) => (
                                  <li key={`recall-${check.slot}-${idx}`} className="break-words">
                                    <span className="font-medium text-[var(--text-primary)]">
                                      Recall {formatCredentialsForDisplay(check.slot)}
                                    </span>{" "}
                                    ({check.status}): {formatCredentialsForDisplay(check.reason)}
                                  </li>
                                ))}
                              </ul>
                            )}
                            {validation.context.findings.length > 0 && (
                              <ul className="space-y-1 pl-3 text-[var(--text-secondary)]">
                                {validation.context.findings.map((finding, idx) => (
                                  <li key={`repeat-${finding.slot}-${idx}`} className="break-words">
                                    <span className="font-medium text-[var(--text-primary)]">
                                      Slot {formatCredentialsForDisplay(finding.slot)}
                                    </span>{" "}
                                    ({finding.classification}): {formatCredentialsForDisplay(finding.reason)}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}

                        {/* Behavioral Checks (including initial greeting on Turn 1) */}
                        {(validation.behavior.status !== "Not recorded" ||
                          validation.behavior.checks.length > 0) && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[var(--text-primary)]">
                                Behavior:
                              </span>
                              <Badge
                                variant="muted"
                                className={cn(
                                  "px-1.5 py-0 text-[10px]",
                                  validationStatusBadgeClass(validation.behavior.status),
                                )}
                              >
                                {validation.behavior.status}
                              </Badge>
                              {validation.behavior.summary && (
                                <span className="text-[var(--text-secondary)]">
                                  {formatCredentialsForDisplay(validation.behavior.summary)}
                                </span>
                              )}
                            </div>
                            {validation.behavior.checks.length > 0 && (
                              <ul className="space-y-1 pl-3 text-[var(--text-secondary)]">
                                {validation.behavior.checks.map((check, idx) => (
                                  <li key={`behavior-${check.id ?? check.type}-${idx}`} className="break-words">
                                    <span className="font-medium text-[var(--text-primary)]">
                                      {check.stage === "initial_greeting" ? "Initial greeting" : check.type}
                                    </span>{" "}
                                    ({check.status}): {formatCredentialsForDisplay(check.reason)}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}

                        {/* Flow / Branching Decision */}
                        {validation.flow.status !== "Not recorded" && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[var(--text-primary)]">
                                Flow:
                              </span>
                              <Badge
                                variant="muted"
                                className={cn(
                                  "px-1.5 py-0 text-[10px]",
                                  validationStatusBadgeClass(validation.flow.status),
                                )}
                              >
                                {validation.flow.status}
                              </Badge>
                              {validation.flow.matchedRuleId && (
                                <span className="text-[var(--text-secondary)]">
                                  Rule: {formatCredentialsForDisplay(validation.flow.matchedRuleId)}
                                </span>
                              )}
                              {validation.flow.destinationTurnId && (
                                <span className="text-[var(--text-secondary)]">
                                  → {formatCredentialsForDisplay(validation.flow.destinationTurnId)}
                                </span>
                              )}
                            </div>
                            {validation.flow.reason && (
                              <p className="text-[var(--text-secondary)]">
                                {formatCredentialsForDisplay(validation.flow.reason)}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </details>
                  </article>
                );
              })}
            </section>
            );
          })}
        </section>
      ) : <dl className="grid gap-3 md:grid-cols-3">
            <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-3">
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                Test Input
              </dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                {input ? formatCredentialsForDisplay(input) : "No test data supplied."}
              </dd>
            </div>
            <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-3">
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                Expected Result
              </dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                {formatCredentialsForDisplay(expected)}
              </dd>
            </div>
            <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/25 p-3">
              <dt className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                Actual Result
              </dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                {formatCredentialsForDisplay(friendlySummary.friendlyActual)}
              </dd>
            </div>
          </dl>}

          {item.apiValidation?.enabled && (
            <ApiValidationDetailsCard result={item.apiValidation} />
          )}

          {/* DEF-01B Failure Evidence Panel & Expandable Execution Logs (shown inside Detailed Report) */}
          {showDetailedReport && isClassifiableFailureStatus(item.status) && (
            <section
              aria-label="Failure evidence"
              className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
                    Failure Evidence
                  </h3>
                  {item.failureEvidence ? (
                    item.failureEvidence.availability.complete ? (
                      <Badge
                        variant="muted"
                        className="inline-flex items-center gap-1 border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[11px] text-[var(--status-pass-fg)]"
                      >
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Complete
                      </Badge>
                    ) : (
                      <Badge
                        variant="muted"
                        className="inline-flex items-center gap-1 border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[11px] text-[var(--status-flaky-fg)]"
                      >
                        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                        Incomplete
                      </Badge>
                    )
                  ) : (
                    <Badge variant="muted" className="text-[11px]">
                      Not recorded (historical)
                    </Badge>
                  )}
                </div>
                {item.failureEvidence ? (
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {item.failureEvidence.attempt !== null
                      ? `Attempt ${item.failureEvidence.attempt}`
                      : "Preflight / Blocked"}
                  </span>
                ) : null}
              </div>

              {item.failureEvidence ? (
                <>
                  <dl className="grid gap-2.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
                    <div className="sm:col-span-2">
                      <dt className="text-[11px] font-medium text-[var(--text-muted)]">
                        Failed Step ({item.failureEvidence.failedStep.phase}
                        {item.failureEvidence.failedStep.index !== null
                          ? ` #${item.failureEvidence.failedStep.index + 1}`
                          : ""}
                        )
                      </dt>
                      <dd className="mt-0.5 break-words text-[var(--text-primary)]">
                        {item.failureEvidence.failedStep.description}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-[var(--text-muted)]">
                        Target Environment
                      </dt>
                      <dd className="mt-0.5 break-words text-[var(--text-primary)]">
                        {item.failureEvidence.environment ?? "Not configured"}
                        {item.failureEvidence.targetOrigin ? (
                          <span className="block truncate text-[11px] text-[var(--text-muted)]">
                            {item.failureEvidence.targetOrigin}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium text-[var(--text-muted)]">
                        Application Build
                      </dt>
                      <dd className="mt-0.5 break-words font-mono text-[var(--text-primary)]">
                        {item.failureEvidence.applicationBuild ?? "Not configured"}
                      </dd>
                    </div>
                  </dl>

                  {item.failureEvidence.visualOrTranscript.transcript ? (
                    <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-primary)] px-3 py-2 text-xs">
                      <p className="text-[11px] font-medium text-[var(--text-muted)]">
                        Transcript / Assertion Excerpt
                      </p>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-[var(--text-primary)]">
                        {item.failureEvidence.visualOrTranscript.transcript}
                      </p>
                    </div>
                  ) : item.failureEvidence.visualOrTranscript.fallbackSummary ? (
                    <div className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-primary)] px-3 py-2 text-xs">
                      <p className="text-[11px] font-medium text-[var(--text-muted)]">
                        Fallback Evidence Summary
                      </p>
                      <p className="mt-0.5 whitespace-pre-wrap break-words text-[var(--text-secondary)]">
                        {item.failureEvidence.visualOrTranscript.fallbackSummary}
                      </p>
                    </div>
                  ) : null}

                  {(item.failureEvidence.availability.missingFields.length > 0 ||
                    item.failureEvidence.availability.captureErrors.length > 0) && (
                    <div className="space-y-1 rounded-md border border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)]/60 px-3 py-2 text-xs">
                      {item.failureEvidence.availability.missingFields.length > 0 && (
                        <p className="text-[var(--text-primary)]">
                          <span className="font-medium">Missing evidence:</span>{" "}
                          {item.failureEvidence.availability.missingFields
                            .map(formatMissingEvidenceField)
                            .join(", ")}
                        </p>
                      )}
                      {item.failureEvidence.availability.captureErrors.length > 0 && (
                        <p className="text-[var(--status-fail-fg)]">
                          <span className="font-medium">Capture issues:</span>{" "}
                          {item.failureEvidence.availability.captureErrors.join(" | ")}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Task 3 — Expandable Redacted Execution Logs */}
                  <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]/30">
                      <span className="inline-flex items-center gap-1.5">
                        <Terminal className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                        Execution Logs ({item.failureEvidence.logs.length})
                      </span>
                      {item.failureEvidence.logsTruncated > 0 ? (
                        <span className="text-[11px] text-[var(--status-flaky-fg)]">
                          +{item.failureEvidence.logsTruncated} truncated
                        </span>
                      ) : null}
                    </summary>
                    <div className="border-t border-[var(--border-subtle)] px-3 py-2">
                      {item.failureEvidence.logs.length === 0 ? (
                        <p className="text-xs text-[var(--text-muted)]">
                          No execution logs captured for this failure.
                        </p>
                      ) : (
                        <ul className="max-h-60 space-y-1.5 overflow-y-auto font-mono text-[11px]">
                          {item.failureEvidence.logs.map((entry, idx) => (
                            <li
                              key={`${entry.timestamp}-${idx}`}
                              className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded px-1.5 py-1 odd:bg-[var(--surface-secondary)]/20"
                            >
                              <span className="shrink-0 tabular-nums text-[var(--text-muted)]">
                                {entry.timestamp.replace("T", " ").replace(/\.\d+Z$/, "Z")}
                              </span>
                              <span
                                className={cn(
                                  "shrink-0 uppercase font-semibold",
                                  entry.level === "error"
                                    ? "text-[var(--status-fail-fg)]"
                                    : entry.level === "warn"
                                      ? "text-[var(--status-flaky-fg)]"
                                      : "text-[var(--text-secondary)]",
                                )}
                              >
                                [{entry.level}]
                              </span>
                              <span className="shrink-0 text-[var(--text-secondary)]">
                                {entry.source}
                                {entry.stepIndex !== undefined ? `·step ${entry.stepIndex + 1}` : ""}
                              </span>
                              <span className="min-w-0 flex-1 break-words text-[var(--text-primary)]">
                                {entry.message}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {item.failureEvidence.logsTruncated > 0 && (
                        <p className="mt-2 text-[11px] text-[var(--text-muted)]">
                          Showing first {item.failureEvidence.logs.length} redacted entries;{" "}
                          {item.failureEvidence.logsTruncated} additional log{" "}
                          {item.failureEvidence.logsTruncated === 1 ? "entry was" : "entries were"} truncated.
                        </p>
                      )}
                    </div>
                  </details>
                </>
              ) : (
                <p className="text-xs text-[var(--text-secondary)]">
                  Structured DEF-01 evidence was not recorded for this historical run. Review the results and screenshots below.
                </p>
              )}
            </section>
          )}

          {editUrl && (
            <div className="flex flex-wrap items-center gap-4">
              <Button variant="outline" size="sm" asChild>
                <Link href={editUrl}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Edit
                </Link>
              </Button>
            </div>
          )}

          {isClassifiableFailureStatus(item.status) && (
            <FailureClassificationPanel
              key={item.caseId}
              item={item}
              manualCategory={manualCategory}
              overrideRecord={overrideRecord}
              canClassify={canClassify}
              certified={certified}
              onClassify={onClassify}
              onResetClassification={onResetClassification}
            />
          )}

          {item.attempts.map((attempt) => {
            const attemptShots = screenshots.filter(
              (shot) => shot.attempt === attempt.attempt,
            );
            return (
              <section
                className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-3.5"
                key={attempt.attempt}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
                    Attempt {attempt.attempt}
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(attempt.transientError || attempt.runtime?.transientError === true) && (
                      <Badge variant="gold" className="text-[11px]">
                        Transient error · Retried
                      </Badge>
                    )}
                    {attempt.status === "PASS" && attempt.attempt > 1 && (
                      <Badge variant="emerald" className="text-[11px]">
                        Passed after retry
                      </Badge>
                    )}
                    <Badge variant="muted" className="text-[11px]">
                      {attempt.status}
                    </Badge>
                  </div>
                </div>

                {attempt.status !== "PASS" && attempt.failureReason && (
                  <p className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-600 dark:text-rose-300">
                    <span className="font-semibold">Fail reason:</span>{" "}
                    {formatCredentialsForDisplay(attempt.failureReason)}
                  </p>
                )}

                {!attempt.turns?.length && attempt.assertions.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                      Validation Checks ({attempt.assertions.length})
                    </p>
                    <ul className="space-y-2">
                      {attempt.assertions.map((assertion) => (
                        <li
                          key={`assertion-${assertion.index}`}
                          className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium text-[var(--text-primary)]">
                              Check #{assertion.index + 1} · {assertion.status === "PASS" ? "Passed" : assertion.status === "FAIL" ? "Failed" : "Error"}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {assertion.validation?.method && (
                                <Badge variant="muted" className="text-[11px]">
                                  Method: {assertion.validation.method}
                                </Badge>
                              )}
                              {assertion.validation?.score !== undefined && (
                                <Badge variant="muted" className="tabular-nums text-[11px]">
                                  Score: {assertion.validation.score}%
                                </Badge>
                              )}
                            </div>
                          </div>
                          <p className="mt-1 text-[var(--text-primary)]">
                            {formatCredentialsForDisplay(assertion.validation?.explanation || assertion.detail)}
                          </p>
                          {assertion.validation && (
                            <dl className="mt-2 grid gap-2 text-[11px] text-[var(--text-secondary)] sm:grid-cols-2">
                              <div className="min-w-0">
                                <dt className="font-semibold">Expected</dt>
                                <dd className="whitespace-pre-wrap break-words text-[var(--text-primary)]">
                                  {formatCredentialsForDisplay(assertion.validation.expected)}
                                </dd>
                              </div>
                              <div className="min-w-0">
                                <dt className="font-semibold">Observed</dt>
                                <dd className="whitespace-pre-wrap break-words text-[var(--text-primary)]">
                                  {assertion.validation.observed
                                    ? formatCredentialsForDisplay(assertion.validation.observed)
                                    : "No observation"}
                                </dd>
                              </div>
                            </dl>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {(attempt.actions.length > 0 ||
                  attempt.errors.length > 0 ||
                  (attempt.turns?.length && attempt.assertions.length > 0)) && (
                  <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]/30 hover:text-[var(--text-primary)]">
                      <span className="inline-flex items-center gap-1.5">
                        <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                        Technical execution details ({attempt.actions.length} action{attempt.actions.length === 1 ? "" : "s"}
                        {attempt.errors.length > 0 ? ` · ${attempt.errors.length} error${attempt.errors.length === 1 ? "" : "s"}` : ""})
                      </span>
                    </summary>
                    <div className="border-t border-[var(--border-subtle)] px-3 py-2">
                      <ul className="list-inside list-disc space-y-1 text-xs text-[var(--text-primary)]">
                        {attempt.actions.map((action) => (
                          <li key={`action-${action.index}`}>{formatCredentialsForDisplay(action.detail)}</li>
                        ))}
                        {attempt.assertions.map((assertion) => (
                          <li key={`tech-assertion-${assertion.index}`}>
                            {formatCredentialsForDisplay(assertion.detail)}
                            {assertion.validation && (
                              <dl className="ml-5 mt-1 space-y-0.5 text-[11px] text-[var(--text-secondary)]">
                                <div>
                                  Method: {assertion.validation.method}
                                  {assertion.validation.score !== undefined ? ` (${assertion.validation.score}%)` : ""}
                                </div>
                                <div>Expected: {formatCredentialsForDisplay(assertion.validation.expected)}</div>
                                <div>
                                  Observed:{" "}
                                  {assertion.validation.observed
                                    ? formatCredentialsForDisplay(assertion.validation.observed)
                                    : "No observation"}
                                </div>
                              </dl>
                            )}
                          </li>
                        ))}
                        {attempt.errors.map((entry, index) => (
                          <li
                            key={`error-${index}`}
                            className="text-[var(--status-fail-fg)]"
                          >
                            {formatCredentialsForDisplay(entry)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </details>
                )}

                {attemptShots.length > 0 && (
                  <div className="pt-1">
                    <WorkflowScreenshotGallery screenshots={attemptShots} />
                  </div>
                )}

                {attempt.screenshotIssue && (
                  <p className="text-xs text-[var(--text-secondary)]">
                    {attempt.screenshotIssue}
                  </p>
                )}
              </section>
            );
          })}

          {!item.attempts.length && (
            <p className="text-xs text-[var(--text-secondary)]">
              No browser attempt was made. See the details above.
            </p>
          )}
        </div>
  );
}
