"use client";

import { useEffect, useState, type FormEvent } from "react";
import { displayTime } from "@/shared/utils/display-time";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { SelectField } from "@/shared/components/ui/select-field";
import { formatCredentialsForDisplay } from "@/infrastructure/security/qa-credentials";
import type { OutcomeStatus } from "@qa/backend/contracts/qa/contracts";
import {
  outcomeLabels,
  qaOverrideStatuses,
  type QaResultCase,
  type QaVerdictOverride,
  type QaVerdictOverrideStatus,
} from "@/shared/qa/qa-workflow";

export function QaVerdictOverridePanel({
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
            Recorded by <strong>{override.actorName}</strong> on {displayTime(override.updatedAt)}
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

