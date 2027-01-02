"use client";

import * as React from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Circle,
  FileSpreadsheet,
  FileText,
  FileWarning,
  Loader2,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Button, IconButton } from "@/shared/components/ui/button";
import { Progress } from "@/shared/components/ui/progress";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip";
import { cn } from "@/shared/utils/utils";
import {
  detectFormatFromFileName,
  formatFileSize,
} from "@/modules/workbooks/services";

export type UploadedFileStatus =
  | "selected"
  | "reading"
  | "parsing"
  | "validating"
  | "ready"
  | "needs_attention"
  | "failed";

export interface UploadedFileCardProps {
  fileName: string;
  fileSize: number;
  status: UploadedFileStatus;
  readProgress: number | null;
  statusDetail: string;
  canRetry?: boolean;
  onRetry?: () => void;
  onRemove: () => void;
}

const LOADING_STAGES: readonly {
  key: "reading" | "parsing" | "validating" | "ready";
  label: string;
}[] = [
  { key: "reading", label: "Reading your file" },
  { key: "parsing", label: "Opening workbook" },
  { key: "validating", label: "Preparing test cases" },
  { key: "ready", label: "Ready for review" },
] as const;

const STAGE_ORDER: Record<UploadedFileStatus, number> = {
  selected: 0,
  reading: 0,
  parsing: 1,
  validating: 2,
  ready: 4,
  needs_attention: 4,
  failed: -1,
};

const STATUS_META: Record<
  UploadedFileStatus,
  {
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badgeClass: string;
    spin?: boolean;
  }
> = {
  selected: {
    label: "Selected",
    icon: FileText,
    badgeClass:
      "border-[var(--status-queued-border)] bg-[var(--status-queued-bg)] text-[var(--status-queued-fg)]",
  },
  reading: {
    label: "Reading your file",
    icon: Loader2,
    badgeClass:
      "border-[var(--status-running-border)] bg-[var(--status-running-bg)] text-[var(--status-running-fg)]",
    spin: true,
  },
  parsing: {
    label: "Opening workbook",
    icon: Loader2,
    badgeClass:
      "border-[var(--status-running-border)] bg-[var(--status-running-bg)] text-[var(--status-running-fg)]",
    spin: true,
  },
  validating: {
    label: "Preparing test cases",
    icon: Loader2,
    badgeClass:
      "border-[var(--status-running-border)] bg-[var(--status-running-bg)] text-[var(--status-running-fg)]",
    spin: true,
  },
  ready: {
    label: "Ready for review",
    icon: CheckCircle2,
    badgeClass:
      "border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[var(--status-pass-fg)]",
  },
  needs_attention: {
    label: "Needs attention",
    icon: AlertTriangle,
    badgeClass:
      "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[var(--status-flaky-fg)]",
  },
  failed: {
    label: "Failed",
    icon: FileWarning,
    badgeClass:
      "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]",
  },
};

export function UploadedFileCard({
  fileName,
  fileSize,
  status,
  readProgress,
  statusDetail,
  canRetry = false,
  onRetry,
  onRemove,
}: UploadedFileCardProps) {
  const detectedFormat = detectFormatFromFileName(fileName);
  const meta = STATUS_META[status];
  const StatusIcon = meta.icon;

  const isBusy =
    status === "reading" || status === "parsing" || status === "validating";
  const showMeasurableProgress =
    status === "reading" && readProgress !== null && Number.isFinite(readProgress);

  const FileIcon =
    status === "failed"
      ? FileWarning
      : detectedFormat === "csv"
        ? FileText
        : FileSpreadsheet;

  const fileExtensionLabel = detectedFormat
    ? detectedFormat.toUpperCase()
    : fileName.includes(".")
      ? fileName.split(".").pop()?.toUpperCase() ?? "FILE"
      : "FILE";

  const activeStageIndex = STAGE_ORDER[status];

  return (
    <div
      className={cn(
        "rounded-xl border bg-[var(--surface-elevated)] p-4 shadow-[var(--card-shadow)] transition-all duration-200 sm:p-5",
        isBusy && "qa-upload-glow border-[var(--primary)]/70",
        status === "failed"
          ? "border-[var(--status-fail-border)]"
          : status === "ready"
            ? "border-[var(--status-pass-border)]/75"
            : status === "needs_attention"
              ? "border-[var(--status-flaky-border)]/75"
              : !isBusy && "border-[var(--border-subtle)]",
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-3.5 sm:items-center">
          <span
            className={cn(
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors",
              status === "failed"
                ? "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]"
                : status === "ready"
                  ? "border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[var(--status-pass-fg)]"
                  : "border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] text-[var(--nav-active-fg)]",
            )}
          >
            <FileIcon
              className={cn("h-5 w-5", isBusy && "animate-pulse")}
              aria-hidden="true"
            />
          </span>

          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <p
                title={fileName}
                className="max-w-full truncate text-sm font-semibold text-[var(--text-primary)]"
              >
                {fileName}
              </p>
              <Badge variant="muted" className="shrink-0 text-[11px]">
                {fileExtensionLabel}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
              <span className="tabular-nums text-[var(--text-primary)]">
                {formatFileSize(fileSize)}
              </span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">
                ·
              </span>
              <span>{statusDetail}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 sm:shrink-0 sm:justify-end">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium",
              meta.badgeClass,
            )}
            aria-label={`File status: ${meta.label}`}
          >
            <StatusIcon
              className={cn("h-3.5 w-3.5 shrink-0", meta.spin && "animate-spin")}
              aria-hidden="true"
            />
            <span>{meta.label}</span>
          </span>

          <div className="flex items-center gap-1.5">
            {status === "failed" && canRetry && onRetry ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onRetry}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Try Again
              </Button>
            ) : null}

            <Tooltip>
              <TooltipTrigger asChild>
                <IconButton
                  size="icon-sm"
                  variant="ghost"
                  disabled={isBusy}
                  onClick={onRemove}
                  aria-label="Remove selected file"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </IconButton>
              </TooltipTrigger>
              <TooltipContent side="top">Remove file</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>

      {isBusy ? (
        <div className="mt-4 space-y-3 border-t border-[var(--border-subtle)]/70 pt-3.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span>{meta.label}…</span>
              {showMeasurableProgress ? (
                <span className="font-medium tabular-nums text-[var(--text-primary)]">
                  {readProgress}%
                </span>
              ) : null}
            </div>
            <Progress
              value={showMeasurableProgress ? readProgress : undefined}
              indeterminate={!showMeasurableProgress}
              aria-label="Workbook upload and parsing progress"
            />
          </div>

          <ol
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
            aria-label="Workbook import stages"
          >
            {LOADING_STAGES.map((stage, idx) => {
              const isCompleted = activeStageIndex > idx;
              const isActive = activeStageIndex === idx;
              return (
                <li
                  key={stage.key}
                  className={cn(
                    "flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors",
                    isActive
                      ? "border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] font-semibold text-[var(--nav-active-fg)]"
                      : isCompleted
                        ? "border-[var(--status-pass-border)]/60 bg-[var(--status-pass-bg)]/60 text-[var(--status-pass-fg)]"
                        : "border-[var(--border-subtle)]/60 bg-[var(--surface-secondary)]/30 text-[var(--text-muted)]",
                  )}
                >
                  {isCompleted ? (
                    <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : isActive ? (
                    <Loader2
                      className="h-3.5 w-3.5 shrink-0 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Circle className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
                  )}
                  <span className="truncate">{stage.label}</span>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
