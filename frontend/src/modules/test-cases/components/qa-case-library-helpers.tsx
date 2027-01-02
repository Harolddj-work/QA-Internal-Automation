"use client";

import { AlertCircle, AlertTriangle, CheckCircle2 } from "lucide-react";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/components/ui/tooltip";
import { extractOriginsFromTexts } from "@qa/backend/contracts/qa/run-helpers";
import { hasPotentialUnvaultedSecret } from "@/modules/test-cases/components/case-details-drawer";
import {
  getProvenanceLabel,
  isReadyImportedDraft,
  READINESS_DISPLAY_LABELS,
} from "../services/case-editor-state";
import {
  outcomeLabels,
  preparationLabels,
  type CasePreparation,
  type LibraryCase,
  type QaCaseContent,
  type QaResultCase,
  type QaReviewCase,
} from "@/shared/qa/qa-workflow";
import {
  credentialReviewMarker,
  formatCredentialsForDisplay,
} from "@/infrastructure/security/qa-credentials";
import type { ParsedWorkbookResult } from "@/shared/types";

export const blank: QaCaseContent = {
  title: "",
  precondition: "",
  testData: "",
  steps: "",
  expected: "",
  method: "exact",
  assertionMethods: {},
  draft: false,
};

export const leftEditorFields = [
  ["precondition", "Preconditions", 4000, 5, "min-h-[124px]"],
  ["testData", "Test Data", 4000, 6, "min-h-[156px]"],
] as const;

export const rightEditorFields = [
  ["steps", "Test Steps", 12000, 9, "min-h-[212px]"],
  ["expected", "Expected Result", 8000, 5, "min-h-[124px]"],
] as const;

export const MANUAL_FILE_FILTER = "__manual__";

export const statusLabels = {
  all: "All statuses",
  ready: "Ready",
  review: "Review",
  needs_attention: "Needs setup",
  passed: "Passed",
  failed: "Failed",
  run_review: "Run review",
  not_run: "Not run",
  retired: "Retired",
} as const;

export type StatusFilter = keyof typeof statusLabels;

export function isFailedResult(status: QaReviewCase["status"] | undefined) {
  return status === "FAIL" || status === "ERROR" || status === "BLOCKED";
}

export interface InlineRunResult {
  runId: string;
  status: "COMPLETED";
  generatedAt: string;
  counts: Record<QaResultCase["status"], number>;
  cases: QaResultCase[];
  workbookUrl: string;
}

export interface WorkbookRunRequest {
  selected: string[];
  requestedIds?: string[];
  label: string;
  initiator: "all" | "selected" | "single";
}

export function extractWorkbookOrigins(parsed: ParsedWorkbookResult): string[] {
  const cells: string[] = [];
  for (const sheet of Object.values(parsed.worksheets)) {
    for (const row of sheet.rows) {
      for (const cell of row) {
        if (cell) cells.push(cell);
      }
    }
  }
  return extractOriginsFromTexts(cells);
}

export function extractCaseOrigins(cases: LibraryCase[]): string[] {
  const texts: string[] = [];
  for (const item of cases) {
    if (item.retired) continue;
    texts.push(
      item.content.title,
      item.content.precondition,
      item.content.testData,
      item.content.steps,
      item.content.expected,
    );
  }
  return extractOriginsFromTexts(texts);
}

export function mergeOriginStrings(existingCsv: string, incoming: string[]): string {
  const existing = existingCsv
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const seen = new Set(existing);
  for (const origin of incoming) {
    if (!seen.has(origin)) {
      seen.add(origin);
      existing.push(origin);
    }
  }
  return existing.join(", ");
}

export function needsCredentialReview(content: QaCaseContent): boolean {
  return [content.title, content.precondition, content.testData, content.steps, content.expected].some(
    (field) => field.includes(credentialReviewMarker),
  );
}

export function getDeleteConfirmationName(item: LibraryCase): string {
  return item.content.title.trim() || item.case_key.trim();
}

export function safeCaseScenarioPreview(rawTitle: string): { text: string; muted: boolean } {
  const normalized = rawTitle.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return { text: "No scenario summary available", muted: true };
  }
  if (hasPotentialUnvaultedSecret(normalized)) {
    return {
      text: "Scenario preview withheld pending credential review",
      muted: true,
    };
  }
  const masked = formatCredentialsForDisplay(normalized, {
    revealed: false,
    decryptedByToken: {},
  });
  return {
    text: masked,
    muted: false,
  };
}

export function formatReadinessTooltip(
  baseTitle: string,
  preparation: CasePreparation,
): string {
  const analysis = preparation.analysis;
  if (!analysis) return baseTitle;
  const parts: string[] = [baseTitle];
  if (analysis.derivedBehaviorCheckTypes.length > 0) {
    parts.push(`Auto checks: ${analysis.derivedBehaviorCheckTypes.join(", ")}`);
  }
  if (analysis.provenance.length > 0) {
    const counts = new Map<string, number>();
    for (const origin of analysis.provenance) {
      const label = getProvenanceLabel(origin);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    const sourceSummary = [...counts.entries()]
      .map(([label, count]) => `${count} ${label}`)
      .join(", ");
    parts.push(`Sources: ${sourceSummary}`);
  }
  if (analysis.warnings.length > 0) {
    parts.push(analysis.warnings[0]!);
  }
  return parts.join(" · ");
}

export function compactPrepBadge(
  item: LibraryCase,
  preparation: CasePreparation | undefined,
): { label: string; title: string; variant: "emerald" | "gold" | "muted" | "default" } {
  if (item.retired) {
    return { label: "Retired", title: "Case is retired from active runs.", variant: "muted" };
  }
  if (item.content.draft && !isReadyImportedDraft(item, preparation)) {
    return needsCredentialReview(item.content)
      ? {
        label: "Review",
        title: "Draft requires credential review before running.",
        variant: "gold",
      }
      : { label: "Draft", title: "Draft test case (incomplete).", variant: "muted" };
  }
  if (preparation) {
    if (preparation.status === "SKIPPED") {
      return { label: "Skipped", title: preparationLabels.SKIPPED, variant: "muted" };
    }
    if (preparation.readiness) {
      const label = READINESS_DISPLAY_LABELS[preparation.readiness];
      const variant: "emerald" | "gold" | "muted" =
        preparation.readiness === "auto_ready"
          ? "emerald"
          : preparation.readiness === "unsupported_or_unavailable"
            ? "muted"
            : "gold";
      const baseTitle =
        preparation.reasons[0] || preparationLabels[preparation.status] || label;
      return {
        label,
        title: formatReadinessTooltip(baseTitle, preparation),
        variant,
      };
    }
    if (preparation.status === "READY") {
      return {
        label: "Ready",
        title: formatReadinessTooltip(preparationLabels.READY, preparation),
        variant: "emerald",
      };
    }
    if (
      preparation.status === "NEEDS_CLARIFICATION" ||
      preparation.status === "CREDENTIAL_REVIEW"
    ) {
      return {
        label: "Review",
        title: formatReadinessTooltip(preparationLabels[preparation.status], preparation),
        variant: "gold",
      };
    }
    if (preparation.status === "UNSUPPORTED") {
      return {
        label: "Unsupported",
        title: formatReadinessTooltip(preparationLabels.UNSUPPORTED, preparation),
        variant: "muted",
      };
    }
    return {
      label: "Invalid",
      title: formatReadinessTooltip(preparationLabels[preparation.status], preparation),
      variant: "gold",
    };
  }
  if (item.content.draft) {
    return needsCredentialReview(item.content)
      ? {
        label: "Review",
        title: "Draft requires credential review before running.",
        variant: "gold",
      }
      : { label: "Draft", title: "Draft test case (incomplete).", variant: "muted" };
  }
  if (item.content.skipReason) {
    return { label: "Skipped", title: "Skip configured for this case.", variant: "muted" };
  }
  return {
    label: "Not prepared",
    title: "Prepare this case to check its readiness for the selected environment.",
    variant: "muted",
  };
}

export function renderCaseOutcomeBadge(status: QaReviewCase["status"]) {
  if (status === "PASS") return <StatusBadge status="PASS" />;
  if (status === "FAIL") return <StatusBadge status="FAIL" />;
  if (status === "NEEDS_REVIEW") return <StatusBadge status="NEEDS_REVIEW" />;
  if (status === "FLAKY") return <StatusBadge status="FLAKY" />;
  if (status === "BLOCKED") return <StatusBadge status="BLOCKED" />;
  if (status === "ERROR") {
    return (
      <Badge
        title="Execution stopped because of a browser, login, or runtime error."
        className="border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]"
      >
        Error
      </Badge>
    );
  }
  if (status === "SKIPPED") return <StatusBadge status="SKIPPED" />;
  return null;
}

