"use client";

import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  RotateCcw,
  X,
  XCircle,
} from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent } from "@/shared/components/ui/card";
import { Label } from "@/shared/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import { formatFileSize } from "@/modules/workbooks/services";
import {
  resolveImportStatusDisplay,
  type WorkbookImportLifecycleStatus,
} from "@/modules/workbooks/services/import-lifecycle";
import type { ImportProcessingResult, ParsedWorkbookResult } from "@/shared/types";

export interface ImportSummaryBarProps {
  fileName: string;
  fileSize: number;
  parsed: ParsedWorkbookResult;
  result: ImportProcessingResult;
  showMetrics?: boolean;
  showWorksheetSelector?: boolean;
  subtitle?: string;
  importStatus?: WorkbookImportLifecycleStatus;
  onRetryImport?: () => void;
  retryDisabled?: boolean;
  onSelectSheet?: (sheetName: string) => void;
  onReplaceFile: () => void;
  onDismiss?: () => void;
  dismissDisabled?: boolean;
}

export function ImportSummaryBar({
  fileName,
  fileSize,
  parsed,
  result,
  showMetrics = true,
  showWorksheetSelector = true,
  subtitle,
  importStatus,
  onRetryImport,
  retryDisabled = false,
  onSelectSheet,
  onReplaceFile,
  onDismiss,
  dismissDisabled = false,
}: ImportSummaryBarProps) {
  const { summary } = result;
  const isCsv = parsed.format === "csv";
  const hasMultipleSheets = !isCsv && parsed.sheetNames.length > 1;

  const statusDisplay = resolveImportStatusDisplay(importStatus, summary);
  const statusStyles: Record<typeof statusDisplay.tone, string> = {
    pass: "border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[var(--status-pass-fg)]",
    warning: "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[var(--status-flaky-fg)]",
    fail: "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]",
    info: "border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]",
    neutral: "border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]",
  };
  const ParseIcon =
    statusDisplay.tone === "fail"
      ? XCircle
      : statusDisplay.tone === "warning"
        ? AlertTriangle
        : statusDisplay.tone === "info"
          ? Loader2
          : CheckCircle2;
  const parseOutcome = {
    label: statusDisplay.label,
    className: statusStyles[statusDisplay.tone],
    spinning: statusDisplay.tone === "info",
  };

  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div className={`flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between${showMetrics ? " border-b border-[var(--border-subtle)]/70 pb-4" : ""}`}>
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <p
                title={fileName}
                className="truncate text-sm font-semibold text-[var(--text-primary)]"
              >
                {fileName}
              </p>
              <Badge variant="default">{parsed.format.toUpperCase()}</Badge>
              <Badge variant="muted" className="tabular-nums">
                {formatFileSize(fileSize)}
              </Badge>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${parseOutcome.className}`}
              >
                <ParseIcon
                  className={`h-3.5 w-3.5${parseOutcome.spinning ? " animate-spin" : ""}`}
                  aria-hidden="true"
                />
                {parseOutcome.label}
              </span>
            </div>

            {!showMetrics && subtitle ? (
              <p
                className={`flex items-center gap-1.5 text-xs ${
                  importStatus === "failed"
                    ? "text-[var(--status-fail-fg)]"
                    : "text-[var(--text-secondary)]"
                }`}
              >
                <FileSpreadsheet
                  className={`h-3.5 w-3.5 shrink-0 ${
                    importStatus === "failed"
                      ? "text-[var(--status-fail-fg)]"
                      : "text-[var(--primary)]"
                  }`}
                  aria-hidden="true"
                />
                <span>{subtitle}</span>
              </p>
            ) : null}

            {showMetrics && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
              <span>
                {summary.totalDataRecords} test case
                {summary.totalDataRecords === 1 ? "" : "s"} imported
              </span>
              {!isCsv ? (
                <>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <FileSpreadsheet className="h-3.5 w-3.5 text-[var(--primary)]" aria-hidden="true" />
                    Worksheet: {result.sheetName}
                  </span>
                </>
              ) : null}
              {summary.skippedEmptyRowCount > 0 ? (
                <>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">
                    ·
                  </span>
                  <span>
                    {summary.skippedEmptyRowCount} empty row
                    {summary.skippedEmptyRowCount === 1 ? "" : "s"} skipped
                  </span>
                </>
              ) : null}
            </div>}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {showWorksheetSelector && hasMultipleSheets && onSelectSheet ? (
              <div className="flex items-center gap-2">
                <Label
                  htmlFor="worksheet-select"
                  className="text-xs font-medium text-[var(--text-secondary)]"
                >
                  Worksheet
                </Label>
                <Select
                  value={result.sheetName}
                  onValueChange={onSelectSheet}
                >
                  <SelectTrigger
                    id="worksheet-select"
                    className="h-9 w-[190px]"
                    aria-label="Select worksheet"
                  >
                    <SelectValue placeholder="Choose worksheet" />
                  </SelectTrigger>
                  <SelectContent>
                    {parsed.sheetNames.map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            {importStatus === "failed" && onRetryImport ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={retryDisabled}
                onClick={onRetryImport}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry Import
              </Button>
            ) : null}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onReplaceFile}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Replace File
            </Button>

            {onDismiss ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={dismissDisabled}
                onClick={onDismiss}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Dismiss
              </Button>
            ) : null}
          </div>
        </div>

        {showMetrics && <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <SummaryStat
            label="Total Imported"
            value={summary.totalDataRecords}
          />
          <SummaryStat
            label="Ready for Review"
            value={summary.readyForReviewCount}
            tone="pass"
          />
          <SummaryStat
            label="Needs Clarification"
            value={summary.incompleteCount}
            tone="warning"
          />
          <SummaryStat
            label="Invalid Cases"
            value={summary.invalidCount}
            tone="error"
          />
        </div>}
      </CardContent>
    </Card>
  );
}

function SummaryStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "pass" | "warning" | "error";
}) {
  const valueColor =
    tone === "pass"
      ? "text-[var(--status-pass-fg)]"
      : tone === "warning"
        ? "text-[var(--status-flaky-fg)]"
        : tone === "error"
          ? "text-[var(--status-fail-fg)]"
          : "text-[var(--text-primary)]";

  return (
    <div className="rounded-lg border border-[var(--border-subtle)]/80 bg-[var(--surface-secondary)]/35 px-3.5 py-2.5">
      <p className="text-xs font-medium text-[var(--text-muted)]">{label}</p>
      <p className={`mt-0.5 text-xl font-bold tabular-nums tracking-tight ${valueColor}`}>
        {value}
      </p>
    </div>
  );
}
