"use client";

import { useMemo, useState } from "react";
import { Eye, EyeOff, Lock } from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { QaCaseCertificationLink } from "@/modules/test-cases/components/qa-case-certification-link";
import type { CaseRunCertification } from "@/modules/test-cases/services/qa-case-certification";
import {
  collectVaultTokenIdsFromFields,
  containsSensitiveCredentials,
  formatCredentialsForDisplay,
} from "@/infrastructure/security/qa-credentials";
import { qaRequest, type QaCaseContent } from "@/modules/reviews/services/qa-workflow";
import { templateScopeLabels, type TemplateScope } from "../services/qa-case-templates";

export interface CaseVersionRow {
  version: number;
  content: QaCaseContent;
  created_at: string;
  template_source?: { scope: TemplateScope; templateName?: string } | null;
}

export function QaCaseVersionHistory({
  projectId,
  caseId,
  currentVersion,
  versions,
  canReveal,
  certifications,
  certificationsUnavailable,
  focusedVersion,
}: {
  projectId: string;
  caseId: string;
  currentVersion: number;
  versions: CaseVersionRow[];
  canReveal: boolean;
  certifications: CaseRunCertification[];
  certificationsUnavailable: boolean;
  focusedVersion?: number | undefined;
}) {
  const [revealed, setRevealed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [decryptedByToken, setDecryptedByToken] = useState<Record<string, string>>({});

  const allTokens = useMemo(() => {
    const tokens = new Set<string>();
    for (const row of versions) {
      for (const token of collectVaultTokenIdsFromFields(row.content as unknown as Record<string, unknown>)) {
        tokens.add(token);
      }
    }
    return Array.from(tokens);
  }, [versions]);

  const hasAnySensitive = useMemo(
    () =>
      allTokens.length > 0
      || versions.some((row) =>
        [
          row.content.title,
          row.content.precondition,
          row.content.testData,
          row.content.steps,
          row.content.expected,
          row.content.skipReason ?? "",
          row.content.loginGroup ?? "",
        ].some((field) => containsSensitiveCredentials(field)),
      ),
    [allTokens, versions],
  );

  async function handleToggleReveal() {
    if (revealed) {
      setRevealed(false);
      return;
    }
    setError("");
    if (allTokens.length > 0 && Object.keys(decryptedByToken).length === 0) {
      setLoading(true);
      try {
        const res = await qaRequest<{
          credentials?: Record<string, { value: string; label: string }>;
        }>(`/api/projects/${projectId}/qa`, {
          action: "reveal_credentials",
          caseId,
          tokens: allTokens,
        });
        const next: Record<string, string> = {};
        for (const [token, entry] of Object.entries(res.credentials ?? {})) {
          next[token.toLowerCase()] = entry.value;
        }
        setDecryptedByToken(next);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to reveal encrypted credentials.");
        setLoading(false);
        return;
      } finally {
        setLoading(false);
      }
    }
    setRevealed(true);
  }

  const renderField = (value: string) =>
    formatCredentialsForDisplay(value, { revealed, decryptedByToken });

  return (
    <div className="space-y-4">
      {hasAnySensitive && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/15 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Lock className="h-3.5 w-3.5 text-[var(--gold-primary)]" aria-hidden="true" />
            <span>
              Credentials are masked with asterisks by default and stored encrypted in the separate
              vault table.
            </span>
            {allTokens.length > 0 && (
              <Badge variant="muted" className="text-[11px]">
                {allTokens.length} vaulted
              </Badge>
            )}
          </div>
          {canReveal && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={loading}
              onClick={() => void handleToggleReveal()}
            >
              {revealed ? (
                <>
                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                  Hide Credentials
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  {loading ? "Loading…" : "Show Credentials"}
                </>
              )}
            </Button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      {certificationsUnavailable && (
        <p role="status" className="text-sm text-[var(--text-secondary)]">
          Run certification history is unavailable. Refresh the page to try again.
        </p>
      )}

      {versions.map((row) => {
        const content = row.content;
        const certification = certifications.find(({ version }) => version === row.version);
        const fields = [
          ["Saved (UTC)", `${historyTimestamp(row.created_at)} UTC`],
          ["Default matching method", content.method],
          ["Preconditions", content.precondition ? renderField(content.precondition) : ""],
          ["Test data", content.testData ? renderField(content.testData) : ""],
          ["Steps", content.steps ? renderField(content.steps) : ""],
          ["Expected result", content.expected ? renderField(content.expected) : ""],
          ["Skip reason", content.skipReason ? renderField(content.skipReason) : ""],
          ["Login dependency group", content.loginGroup ? renderField(content.loginGroup) : ""],
        ].filter(([, value]) => Boolean(value));

        return (
          <details
            id={`version-${row.version}`}
            open={row.version === (focusedVersion || currentVersion)}
            className="rounded-lg border p-4"
            key={row.version}
          >
            <summary className="cursor-pointer font-medium">
              <span className="inline-flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 align-middle">
                <span>Version {row.version} · {renderField(content.title)}</span>
                {certification && (
                  <QaCaseCertificationLink projectId={projectId} certification={certification} />
                )}
              </span>
            </summary>
            {row.template_source && (
              <p className="mt-2 text-sm text-muted-foreground">
                {row.version === 1 ? "Created from" : "Applied"} {row.template_source.scope === "personal" ? "a personal template" : (
                  <>{row.template_source.templateName ?? "a template"} · {templateScopeLabels[row.template_source.scope]}</>
                )}
              </p>
            )}
            <dl className="mt-3 grid gap-4 text-sm md:grid-cols-2">
              {fields.map(([label, value]) => (
                <div key={label}>
                  <dt className="font-medium">{label}</dt>
                  <dd className="whitespace-pre-wrap break-words text-muted-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          </details>
        );
      })}
    </div>
  );
}
