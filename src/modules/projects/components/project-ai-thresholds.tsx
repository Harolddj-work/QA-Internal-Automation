"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import {
  DEFAULT_QA_THRESHOLDS,
  qaRequest,
  type QaThresholdAuditEntry,
  type QaThresholdConfig,
} from "@/modules/reviews/services/qa-workflow";
import { formatReportTimestampUtc } from "@/modules/automation/services/run-report";

export function ProjectAiThresholds({
  projectId,
  initialThresholds,
  initialHistory,
  canManage,
  migrationRequired = false,
}: {
  projectId: string;
  initialThresholds: QaThresholdConfig;
  initialHistory: QaThresholdAuditEntry[];
  canManage: boolean;
  migrationRequired?: boolean;
}) {
  const router = useRouter();
  const [passInput, setPassInput] = useState(String(initialThresholds.passThreshold));
  const [failInput, setFailInput] = useState(String(initialThresholds.failThreshold));
  const [reason, setReason] = useState("");
  const [history, setHistory] = useState<QaThresholdAuditEntry[]>(initialHistory);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function normalizeIntegerInput(raw: string): string {
    const digitsOnly = raw.replace(/\D/g, "");
    if (!digitsOnly) return "";
    return String(Number(digitsOnly));
  }

  const passThreshold = passInput === "" ? NaN : Number(passInput);
  const failThreshold = failInput === "" ? NaN : Number(failInput);

  const isRangeValid =
    passInput !== ""
    && failInput !== ""
    && Number.isInteger(passThreshold)
    && Number.isInteger(failThreshold)
    && failThreshold >= 0
    && passThreshold <= 100
    && failThreshold < passThreshold;

  const displayFail = Number.isInteger(failThreshold) ? Math.max(0, Math.min(99, failThreshold)) : DEFAULT_QA_THRESHOLDS.failThreshold;
  const displayPass = Number.isInteger(passThreshold) ? Math.max(1, Math.min(100, passThreshold)) : DEFAULT_QA_THRESHOLDS.passThreshold;

  const failWidth = isRangeValid ? failThreshold : DEFAULT_QA_THRESHOLDS.failThreshold;
  const reviewWidth = isRangeValid
    ? passThreshold - failThreshold
    : DEFAULT_QA_THRESHOLDS.passThreshold - DEFAULT_QA_THRESHOLDS.failThreshold;
  const passWidth = isRangeValid ? 100 - passThreshold : 100 - DEFAULT_QA_THRESHOLDS.passThreshold;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (!isRangeValid) {
      setError("Fail threshold must be lower than Pass threshold (0–99 and 1–100) so a Needs Review band exists.");
      return;
    }
    if (reason.trim().length < 3) {
      setError("Enter a brief audit reason for changing the thresholds (at least 3 characters).");
      return;
    }
    setSaving(true);
    try {
      const response = await qaRequest<{
        data: QaThresholdConfig;
        history: QaThresholdAuditEntry[];
      }>(`/api/projects/${projectId}/thresholds`, {
        passThreshold,
        failThreshold,
        reason: reason.trim(),
      });
      setPassInput(String(response.data.passThreshold));
      setFailInput(String(response.data.failThreshold));
      setHistory(response.history);
      setReason("");
      setNotice(
        `Saved audited thresholds: Fail < ${response.data.failThreshold}%, Needs Review ${response.data.failThreshold}–${response.data.passThreshold - 1}%, Pass ≥ ${response.data.passThreshold}%.`,
      );
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save AI thresholds.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Audited AI Validation Thresholds</CardTitle>
            <Badge variant="default" className="tabular-nums">
              {isRangeValid
                ? `Fail < ${failThreshold}% · Review ${failThreshold}–${passThreshold - 1}% · Pass ≥ ${passThreshold}%`
                : `Fail < ${displayFail}% · Review ${displayFail}–${Math.max(displayFail, displayPass - 1)}% · Pass ≥ ${displayPass}%`}
            </Badge>
          </div>
          <CardDescription>
            Control the semantic similarity score bands used to assign Pass, Needs Review, and Fail verdicts.
            Every threshold update requires a reason and is recorded in the project audit trail.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {migrationRequired && (
          <Alert variant="warning">
            <AlertDescription>
              The database migration for audited AI thresholds has not been applied yet. Run{" "}
              <code className="font-mono text-xs">supabase/migrations/20261222000001_aiv06_audited_thresholds_and_overrides.sql</code>{" "}
              to persist threshold changes and audit logs. Default thresholds (Fail &lt; 50%, Needs Review 50–79%, Pass ≥ 80%) apply in the meantime.
            </AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {notice && (
          <Alert>
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        )}

        {/* Live 3-Band Visual Gauge */}
        <div className="space-y-1.5">
          <div className="flex h-3 w-full overflow-hidden rounded-full border border-[var(--border-subtle)] bg-[var(--surface-secondary)]">
            <div
              className="bg-[var(--status-fail-fg)]/80 transition-all"
              style={{ width: `${failWidth}%` }}
              title={`Fail: 0% to ${Math.max(0, failWidth - 1)}%`}
            />
            <div
              className="bg-[var(--status-flaky-fg)]/80 transition-all"
              style={{ width: `${reviewWidth}%` }}
              title={`Needs Review: ${failWidth}% to ${Math.max(failWidth, failWidth + reviewWidth - 1)}%`}
            />
            <div
              className="bg-[var(--status-pass-fg)]/80 transition-all"
              style={{ width: `${passWidth}%` }}
              title={`Pass: ${failWidth + reviewWidth}% to 100%`}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
            <span>
              <strong className="text-[var(--status-fail-fg)]">Fail:</strong> 0%–{Math.max(0, displayFail - 1)}%
            </span>
            <span>
              <strong className="text-[var(--status-flaky-fg)]">Needs Review:</strong>{" "}
              {isRangeValid ? `${failThreshold}%–${passThreshold - 1}%` : "Invalid range"}
            </span>
            <span>
              <strong className="text-[var(--status-pass-fg)]">Pass:</strong> {displayPass}%–100%
            </span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <fieldset disabled={saving || !canManage || migrationRequired} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="aiv06-fail-threshold">Fail threshold (scores below this Fail)</Label>
                <Input
                  id="aiv06-fail-threshold"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={3}
                  value={failInput}
                  onChange={(event) => setFailInput(normalizeIntegerInput(event.target.value))}
                  placeholder="50"
                  required
                />
                <p className="text-xs text-[var(--text-secondary)]">
                  Scores strictly below {displayFail}% fail automatically (default: 50%).
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="aiv06-pass-threshold">Pass threshold (scores at or above this Pass)</Label>
                <Input
                  id="aiv06-pass-threshold"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={3}
                  value={passInput}
                  onChange={(event) => setPassInput(normalizeIntegerInput(event.target.value))}
                  placeholder="80"
                  required
                />
                <p className="text-xs text-[var(--text-secondary)]">
                  Scores at or above {displayPass}% pass automatically when all hard checks pass (default: 80%).
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="aiv06-threshold-reason">Audit reason for change (required)</Label>
              <Input
                id="aiv06-threshold-reason"
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="e.g., Calibrated after 100-response pilot review to tighten Needs Review band"
                required
              />
            </div>

            {canManage ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" disabled={saving || migrationRequired || !isRangeValid}>
                  {saving ? "Saving…" : "Save Audited Thresholds"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => {
                    setPassInput(String(DEFAULT_QA_THRESHOLDS.passThreshold));
                    setFailInput(String(DEFAULT_QA_THRESHOLDS.failThreshold));
                  }}
                >
                  Restore defaults (50% / 80%)
                </Button>
              </div>
            ) : (
              <p className="text-xs text-[var(--text-secondary)]">
                Only project members, QA Managers, or administrators can update AI thresholds.
              </p>
            )}
          </fieldset>
        </form>

        {/* Threshold Audit History */}
        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
            Threshold Audit History ({history.length})
          </h3>
          {history.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">
              No threshold changes recorded yet. Default thresholds (Fail &lt; 50%, Pass ≥ 80%) are active.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-[var(--border-subtle)]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--surface-secondary)]/60 text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-3 py-2 font-medium">When (UTC)</th>
                    <th className="px-3 py-2 font-medium">Changed by</th>
                    <th className="px-3 py-2 font-medium">Previous → New</th>
                    <th className="px-3 py-2 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {history.map((entry) => (
                    <tr key={entry.id}>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums text-[var(--text-secondary)]">
                        {formatReportTimestampUtc(entry.createdAt)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-medium text-[var(--text-primary)]">
                        {entry.actorName}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums text-[var(--text-primary)]">
                        {entry.previous
                          ? `${entry.previous.failThreshold}% / ${entry.previous.passThreshold}%`
                          : "Default"}{" "}
                        → <strong>{entry.next.failThreshold}% / {entry.next.passThreshold}%</strong>
                      </td>
                      <td className="px-3 py-2 text-[var(--text-primary)]">{entry.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
