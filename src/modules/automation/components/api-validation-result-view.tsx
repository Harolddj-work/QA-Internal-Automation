"use client";

import { CheckCircle2, Info, ShieldAlert, XCircle } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { formatCredentialsForDisplay } from "@/infrastructure/security/qa-credentials";
import type { ApiValidationResult } from "@/modules/reviews/services/qa-workflow";

export function ApiValidationBadge({
  result,
  compact = false,
}: {
  result: ApiValidationResult | undefined;
  compact?: boolean;
}) {
  if (!result?.enabled) {
    return (
      <span className="text-xs text-[var(--text-muted)]" aria-label="API validation not enabled">
        —
      </span>
    );
  }

  if (result.status === "PASSED") {
    return (
      <div className="inline-flex flex-wrap items-center gap-1">
        <Badge
          variant="emerald"
          className="inline-flex items-center gap-1 text-[11px]"
          title={`${result.summary} (Beta — does not affect UI verdict)`}
        >
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          {compact ? "API Pass" : "API Passed"}
        </Badge>
        {result.ticketId && (
          <span className="font-mono text-[11px] text-[var(--text-secondary)]">
            #{result.ticketId}
          </span>
        )}
      </div>
    );
  }

  if (result.status === "FAILED") {
    return (
      <div className="inline-flex flex-wrap items-center gap-1">
        <Badge
          variant="gold"
          className="inline-flex items-center gap-1 text-[11px]"
          title={`${result.summary} (Beta — does not affect UI verdict)`}
        >
          <XCircle className="h-3 w-3" aria-hidden="true" />
          {compact ? "API Mismatch" : "API Mismatch (Beta)"}
        </Badge>
        {result.ticketId && (
          <span className="font-mono text-[11px] text-[var(--text-secondary)]">
            #{result.ticketId}
          </span>
        )}
      </div>
    );
  }

  return (
    <Badge
      variant="muted"
      className="inline-flex items-center gap-1 text-[11px]"
      title={result.guardrailReason ?? result.summary}
    >
      <ShieldAlert className="h-3 w-3" aria-hidden="true" />
      {compact ? "Skipped" : "API Skipped"}
    </Badge>
  );
}

export function ApiValidationDetailsCard({
  result,
  maskText = formatCredentialsForDisplay,
}: {
  result: ApiValidationResult | undefined;
  maskText?: (text: string) => string;
}) {
  if (!result?.enabled) return null;

  return (
    <section
      aria-label="API validation result (Beta)"
      className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-3.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
            API Validation Result
          </h3>
          <Badge variant="gold" className="px-1.5 py-0 text-[10px]">
            Beta · Informational
          </Badge>
          {result.subdomain && (
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              {result.subdomain}.zendesk.com
            </span>
          )}
        </div>
        <ApiValidationBadge result={result} />
      </div>

      <p className="text-[var(--text-secondary)]">{maskText(result.summary)}</p>

      {result.guardrailReason && result.status === "SKIPPED" && (
        <div className="flex items-start gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-2 text-[11.5px] text-[var(--text-secondary)]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--gold-primary)]" aria-hidden="true" />
          <span>
            <strong className="text-[var(--text-primary)]">Guardrail applied:</strong>{" "}
            {maskText(result.guardrailReason)}
          </span>
        </div>
      )}

      {result.checks.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
          <table className="w-full min-w-[420px] text-left text-[11.5px]">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 text-[11px] font-semibold text-[var(--text-secondary)]">
              <tr>
                <th className="px-2.5 py-1.5">Field</th>
                <th className="px-2.5 py-1.5">Expected</th>
                <th className="px-2.5 py-1.5">Observed</th>
                <th className="px-2.5 py-1.5 text-right">Check</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {result.checks.map((chk, idx) => (
                <tr key={`${chk.key}-${idx}`}>
                  <td className="px-2.5 py-1.5 font-medium text-[var(--text-primary)]">
                    {chk.label}
                  </td>
                  <td className="px-2.5 py-1.5 font-mono text-[var(--text-secondary)]">
                    {maskText(chk.expected)}
                  </td>
                  <td className="px-2.5 py-1.5 font-mono text-[var(--text-primary)]">
                    {maskText(chk.observed)}
                  </td>
                  <td className="px-2.5 py-1.5 text-right">
                    {chk.passed ? (
                      <span className="inline-flex items-center gap-1 font-medium text-[var(--status-pass-fg)]">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Match
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-medium text-[var(--status-flaky-fg)]">
                        <XCircle className="h-3 w-3" aria-hidden="true" />
                        Mismatch
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-[11px] text-[var(--text-muted)]">
        Beta feature: API validation runs separately after Playwright UI steps and does not affect
        whether this test case Passed or Failed.
      </p>
    </section>
  );
}
