"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  XCircle,
} from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { ReadinessBadge } from "@/modules/workbooks/components/readiness-badge";
import { IMPORT_READINESS_META } from "@/shared/constants/import-constants";
import type { ImportedTestCase, ValidationSeverity } from "@/shared/types";

export interface RecordDetailDialogProps {
  record: ImportedTestCase | null;
  onClose: () => void;
}

const ISSUE_BADGE: Record<
  ValidationSeverity,
  {
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    className: string;
  }
> = {
  error: {
    label: "Error",
    icon: XCircle,
    className:
      "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]",
  },
  warning: {
    label: "Warning",
    icon: AlertTriangle,
    className:
      "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[var(--status-flaky-fg)]",
  },
  info: {
    label: "Info",
    icon: Info,
    className:
      "border-[var(--status-queued-border)] bg-[var(--status-queued-bg)] text-[var(--status-queued-fg)]",
  },
};

function displayOrDash(value: string | undefined): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : "—";
}

function extractContextEntries(
  sourceValues: Record<string, string>,
): Array<[string, string]> {
  return Object.entries(sourceValues).filter(([key, value]) => {
    if (!value.trim()) return false;
    return /url|target|origin|channel|actor|role|environment|browser|account/i.test(
      key,
    );
  });
}

function RecordDetailBody({ record }: { record: ImportedTestCase }) {
  const [showOriginalData, setShowOriginalData] = React.useState(false);

  const sourceEntries = Object.entries(record.sourceValues);
  const contextEntries = extractContextEntries(record.sourceValues);
  const readinessMeta = IMPORT_READINESS_META[record.readiness];

  return (
    <div className="min-w-0 flex-1 space-y-5 overflow-y-auto overflow-x-hidden px-6 py-5">
      {/* 2x2 Grid on desktop, single column on mobile */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Top Left: Test Case Information */}
        <section
          aria-labelledby="detail-info-heading"
          className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/35 p-4"
        >
          <h3
            id="detail-info-heading"
            className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]"
          >
            Test Case Information
          </h3>

          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <DetailField
              label="Test Case ID"
              value={displayOrDash(record.testCaseId)}
              tabular
            />
            <DetailField
              label="Source Row"
              value={`Row ${record.sourceRowNumber}`}
              tabular
            />
            <DetailField
              label="Title"
              value={displayOrDash(record.title)}
              className="sm:col-span-2"
            />
            <DetailField
              label="Priority"
              value={displayOrDash(record.priority)}
            />
            <div>
              <dt className="text-xs font-medium text-[var(--text-muted)]">
                Readiness
              </dt>
              <dd className="mt-1">
                <ReadinessBadge readiness={record.readiness} />
              </dd>
            </div>
            {record.tags.length > 0 ? (
              <DetailField
                label="Tags"
                value={record.tags.join(", ")}
                className="sm:col-span-2"
              />
            ) : null}
          </dl>
        </section>

        {/* Top Right: Preconditions and Test Data */}
        <section
          aria-labelledby="detail-preconditions-heading"
          className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/35 p-4"
        >
          <h3
            id="detail-preconditions-heading"
            className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]"
          >
            Preconditions and Test Data
          </h3>

          <dl className="space-y-3 text-sm">
            <DetailField
              label="Preconditions"
              value={displayOrDash(record.preconditions)}
              preserveLines
            />
            <DetailField
              label="Test Data"
              value={displayOrDash(record.testData)}
              preserveLines
            />
            {contextEntries.length > 0 ? (
              <div className="space-y-2 border-t border-[var(--border-subtle)]/60 pt-2.5">
                <p className="text-xs font-medium text-[var(--text-muted)]">
                  Target URL &amp; Configuration
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {contextEntries.map(([label, val]) => (
                    <DetailField
                      key={label}
                      label={label}
                      value={val}
                      preserveLines
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </dl>
        </section>

        {/* Bottom Left: Test Steps */}
        <section
          aria-labelledby="detail-steps-heading"
          className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/35 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3
              id="detail-steps-heading"
              className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]"
            >
              Test Steps
            </h3>
            {record.steps.length > 0 ? (
              <Badge variant="muted" className="tabular-nums text-[11px]">
                {record.steps.length} step{record.steps.length === 1 ? "" : "s"}
              </Badge>
            ) : null}
          </div>

          {record.steps.length > 0 ? (
            <ol className="space-y-2 text-sm text-[var(--text-primary)]">
              {record.steps.map((step) => (
                <li
                  key={step.id}
                  className="flex items-start gap-2.5 rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-elevated)]/80 px-3 py-2"
                >
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] text-[11px] font-semibold tabular-nums text-[var(--text-secondary)]">
                    {step.order}
                  </span>
                  <span className="min-w-0 break-words leading-snug">
                    {step.text}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="whitespace-pre-line break-words rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-elevated)]/80 p-3 text-sm text-[var(--text-primary)]">
              {displayOrDash(record.stepsOriginal)}
            </p>
          )}
        </section>

        {/* Bottom Right: Expected Results and Validation */}
        <section
          aria-labelledby="detail-expected-heading"
          className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/35 p-4"
        >
          <h3
            id="detail-expected-heading"
            className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]"
          >
            Expected Results and Validation
          </h3>

          <div className="space-y-3 text-sm">
            <div>
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Expected Result
              </p>
              <p className="mt-1 whitespace-pre-line break-words rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-elevated)]/80 p-3 text-sm leading-snug text-[var(--text-primary)]">
                {displayOrDash(record.expectedResult)}
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-[var(--text-muted)]">
                  Validation &amp; Readiness Notes
                </p>
                <span className="text-xs text-[var(--text-secondary)]">
                  {readinessMeta.description}
                </span>
              </div>

              {record.validationIssues.length === 0 ? (
                <div className="flex items-center gap-2 rounded-lg border border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] px-3 py-2 text-xs text-[var(--status-pass-fg)]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>No validation issues detected for this test case.</span>
                </div>
              ) : (
                <ul className="space-y-2">
                  {record.validationIssues.map((issue) => {
                    const badge = ISSUE_BADGE[issue.severity];
                    const Icon = badge.icon;
                    return (
                      <li
                        key={issue.id}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/85 p-3 text-xs"
                      >
                        <div className="flex items-start gap-2">
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                          >
                            <Icon className="h-3 w-3" aria-hidden="true" />
                            {badge.label}
                          </span>
                          <div className="min-w-0 space-y-0.5">
                            <p className="font-medium text-[var(--text-primary)] break-words">
                              {issue.message}
                            </p>
                            {issue.remediation ? (
                              <p className="text-[var(--text-secondary)] break-words">
                                {issue.remediation}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Collapsible Original Workbook Data (collapsed by default) */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25">
        <button
          type="button"
          onClick={() => setShowOriginalData((prev) => !prev)}
          aria-expanded={showOriginalData}
          aria-controls="original-workbook-data-panel"
          className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-4 py-3 text-left transition-colors hover:bg-[var(--surface-secondary)]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
              Original Workbook Data
            </span>
            <Badge variant="muted" className="tabular-nums text-[11px]">
              {sourceEntries.length} column
              {sourceEntries.length === 1 ? "" : "s"}
            </Badge>
          </div>
          {showOriginalData ? (
            <ChevronUp
              className="h-4 w-4 shrink-0 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
          ) : (
            <ChevronDown
              className="h-4 w-4 shrink-0 text-[var(--text-secondary)]"
              aria-hidden="true"
            />
          )}
        </button>

        {showOriginalData ? (
          <div
            id="original-workbook-data-panel"
            className="border-t border-[var(--border-subtle)]/70 p-4"
          >
            <div className="overflow-hidden rounded-lg border border-[var(--border-subtle)]">
              <table className="w-full table-fixed border-collapse text-left text-xs font-normal">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/70 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    <th scope="col" className="w-1/3 px-3 py-2">
                      Source Column
                    </th>
                    <th scope="col" className="w-2/3 px-3 py-2">
                      Original Value
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]/60 font-normal">
                  {sourceEntries.map(([col, val]) => (
                    <tr key={col} className="align-top">
                      <td className="px-3 py-2 break-words font-medium text-[var(--text-primary)]">
                        {col}
                      </td>
                      <td className="px-3 py-2 whitespace-pre-line break-words text-[var(--text-secondary)]">
                        {displayOrDash(val)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}

export function RecordDetailDialog({
  record,
  onClose,
}: RecordDetailDialogProps) {
  return (
    <Dialog open={record !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90vh] w-[92vw] max-w-6xl flex-col gap-0 overflow-hidden p-0">
        {record ? (
          <>
            <DialogHeader className="shrink-0 space-y-2 border-b border-[var(--border-subtle)]/80 px-6 pb-4 pt-5 pr-12">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="muted" className="tabular-nums">
                  Row {record.sourceRowNumber}
                </Badge>
                {record.testCaseId ? (
                  <Badge variant="default" className="tabular-nums">
                    {record.testCaseId}
                  </Badge>
                ) : null}
                <ReadinessBadge readiness={record.readiness} />
              </div>
              <DialogTitle className="leading-snug">
                {record.title || `Imported Record (Row ${record.sourceRowNumber})`}
              </DialogTitle>
              <DialogDescription>
                Structured test-case summary and original spreadsheet columns.
              </DialogDescription>
            </DialogHeader>

            <RecordDetailBody key={record.id} record={record} />

            <DialogFooter className="shrink-0 border-t border-[var(--border-subtle)]/80 px-6 py-3.5">
              <Button type="button" variant="secondary" onClick={onClose}>
                Close
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function DetailField({
  label,
  value,
  className,
  preserveLines = false,
  tabular = false,
}: {
  label: string;
  value: string;
  className?: string;
  preserveLines?: boolean;
  tabular?: boolean;
}) {
  return (
    <div className={className}>
      <dt className="text-xs font-medium text-[var(--text-muted)]">{label}</dt>
      <dd
        className={`mt-0.5 break-words text-sm text-[var(--text-primary)] ${preserveLines ? "whitespace-pre-line" : ""} ${tabular ? "tabular-nums" : ""}`}
      >
        {value}
      </dd>
    </div>
  );
}
