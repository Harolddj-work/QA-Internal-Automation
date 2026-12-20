"use client";

import { useMemo, useState } from "react";
import { AlertCircle, Eye, EyeOff, Lock, ShieldAlert } from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { SelectField } from "@/shared/components/ui/select-field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/components/ui/tabs";
import { hasPotentialUnvaultedSecret } from "@/modules/test-cases/components/case-details-drawer";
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

function splitNumberedSteps(rawSteps: string): string[] {
  return rawSteps
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function formatTemplateProvenance(row: CaseVersionRow): string | null {
  if (!row.template_source) return null;
  const verb = row.version === 1 ? "Created from" : "Applied";
  if (row.template_source.scope === "personal") {
    return `${verb} a personal template`;
  }
  const name = row.template_source.templateName ?? "a template";
  const scopeLabel = templateScopeLabels[row.template_source.scope];
  return `${verb} ${name} · ${scopeLabel}`;
}

function WithheldHistoricalNotice() {
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-lg bg-[var(--status-flaky-bg)]/70 p-3 text-xs text-[var(--text-primary)]"
    >
      <ShieldAlert
        className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-flaky-fg)]"
        aria-hidden="true"
      />
      <div className="space-y-0.5">
        <p className="font-medium">Content withheld pending credential hardening</p>
        <p className="text-[var(--text-secondary)]">
          A potential unvaulted plaintext credential was detected in this historical field.
          Display is temporarily withheld until server-side vault remediation is applied.
        </p>
      </div>
    </div>
  );
}

export function resolveInitialVersionSelection(
  versions: readonly CaseVersionRow[],
  currentVersion: number,
  focusedVersion?: number,
): { selectedVersion: number | null; requestedMissing: boolean } {
  const first = versions[0];
  if (!first) {
    return {
      selectedVersion: null,
      requestedMissing: focusedVersion !== undefined,
    };
  }
  if (focusedVersion !== undefined) {
    const match = versions.find((row) => row.version === focusedVersion);
    if (match) {
      return { selectedVersion: match.version, requestedMissing: false };
    }
    const fallback = versions.find((row) => row.version === currentVersion) ?? first;
    return { selectedVersion: fallback.version, requestedMissing: true };
  }
  const currentMatch = versions.find((row) => row.version === currentVersion) ?? first;
  return { selectedVersion: currentMatch.version, requestedMissing: false };
}

export function QaCaseVersionHistory({
  projectId,
  caseId,
  caseKey,
  retired = false,
  currentVersion,
  versions,
  canReveal,
  certifications,
  certificationsUnavailable,
  focusedVersion,
  requestedVersionInvalid = false,
}: {
  projectId: string;
  caseId: string;
  caseKey: string;
  retired?: boolean;
  currentVersion: number;
  versions: CaseVersionRow[];
  canReveal: boolean;
  certifications: CaseRunCertification[];
  certificationsUnavailable: boolean;
  focusedVersion?: number | undefined;
  requestedVersionInvalid?: boolean;
}) {
  const initialSelection = useMemo(
    () => resolveInitialVersionSelection(versions, currentVersion, focusedVersion),
    [versions, currentVersion, focusedVersion],
  );

  const [selectedVersion, setSelectedVersion] = useState<number | null>(
    initialSelection.selectedVersion,
  );
  const [revealed, setRevealed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [decryptedByToken, setDecryptedByToken] = useState<Record<string, string>>({});

  const allTokens = useMemo(() => {
    const tokens = new Set<string>();
    for (const row of versions) {
      for (const token of collectVaultTokenIdsFromFields(
        row.content as unknown as Record<string, unknown>,
      )) {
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
        setError(
          err instanceof Error ? err.message : "Unable to reveal encrypted credentials.",
        );
        setLoading(false);
        return;
      } finally {
        setLoading(false);
      }
    }
    setRevealed(true);
  }

  function handleSelectVersion(version: number) {
    setSelectedVersion(version);
    if (typeof window !== "undefined") {
      const nextUrl = new URL(window.location.href);
      nextUrl.searchParams.set("version", String(version));
      window.history.replaceState(null, "", nextUrl.toString());
    }
  }

  const renderField = (value: string) =>
    formatCredentialsForDisplay(value, { revealed, decryptedByToken });

  const currentRow =
    versions.find((row) => row.version === currentVersion) ?? versions[0] ?? null;
  const selectedRow =
    versions.find((row) => row.version === selectedVersion) ?? currentRow;

  const currentCertification = certifications.find(
    ({ version }) => version === currentVersion,
  );
  const selectedCertification = selectedRow
    ? certifications.find(({ version }) => version === selectedRow.version)
    : undefined;

  const currentTitleWithheld = currentRow
    ? hasPotentialUnvaultedSecret(currentRow.content.title)
    : false;
  const currentTitleDisplay = currentRow
    ? currentTitleWithheld
      ? "Scenario title withheld pending credential review"
      : renderField(currentRow.content.title) || "Untitled test case"
    : "No historical revisions available";

  const showInvalidVersionNotice =
    requestedVersionInvalid || initialSelection.requestedMissing;

  if (!selectedRow) {
    return (
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-6 text-center">
        <p className="text-sm font-medium text-[var(--text-primary)]">
          No version history records found
        </p>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Historical snapshots for {caseKey} are currently unavailable.
        </p>
      </div>
    );
  }

  const selectedContent = selectedRow.content;
  const selectedIsCurrent = selectedRow.version === currentVersion;
  const selectedProvenance = formatTemplateProvenance(selectedRow);
  const selectedOverrides = Object.entries(selectedContent.assertionMethods ?? {});

  const titleWithheld = hasPotentialUnvaultedSecret(selectedContent.title);
  const preconditionWithheld = hasPotentialUnvaultedSecret(selectedContent.precondition);
  const testDataWithheld = hasPotentialUnvaultedSecret(selectedContent.testData);
  const stepsWithheld = hasPotentialUnvaultedSecret(selectedContent.steps);
  const expectedWithheld = hasPotentialUnvaultedSecret(selectedContent.expected);
  const loginGroupWithheld = hasPotentialUnvaultedSecret(selectedContent.loginGroup ?? "");
  const skipReasonWithheld = hasPotentialUnvaultedSecret(selectedContent.skipReason ?? "");

  const parsedSteps = stepsWithheld
    ? []
    : splitNumberedSteps(renderField(selectedContent.steps));

  return (
    <div className="space-y-4">
      {/* Compact Test Case Summary Card (Subtle Teal-Tinted Outline) */}
      <section
        aria-label="Test case summary"
        className="rounded-xl border border-[var(--primary)]/25 bg-[var(--surface-elevated)] p-3.5 shadow-xs sm:p-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="workbook-case-badge">{caseKey}</span>
              <span className="workbook-version-badge">v{currentVersion}</span>
              <Badge variant="muted" className="tabular-nums">
                {versions.length} {versions.length === 1 ? "version" : "versions"}
              </Badge>
              {retired && <Badge variant="muted">Retired</Badge>}
            </div>
            <p
              className={
                currentTitleWithheld
                  ? "text-sm italic text-[var(--text-muted)]"
                  : "break-words text-sm font-medium leading-snug text-[var(--text-primary)]"
              }
            >
              {currentTitleDisplay}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {certificationsUnavailable ? (
              <span className="text-xs text-[var(--text-secondary)]">
                Certification unavailable
              </span>
            ) : currentCertification ? (
              <QaCaseCertificationLink
                projectId={projectId}
                certification={currentCertification}
              />
            ) : (
              <Badge variant="muted">Not certified</Badge>
            )}
          </div>
        </div>
      </section>

      {/* Credential Protection Bar (Masked by Default) */}
      {hasAnySensitive && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 px-3.5 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-[var(--text-secondary)]">
            <Lock
              className="h-3.5 w-3.5 shrink-0 text-[var(--gold-primary)]"
              aria-hidden="true"
            />
            <span>
              Credentials are masked by default and stored encrypted in the separate vault.
            </span>
            {allTokens.length > 0 && (
              <Badge variant="muted" className="shrink-0 text-[11px]">
                {allTokens.length} vaulted
              </Badge>
            )}
          </div>
          {canReveal && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 shrink-0 text-xs"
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

      {showInvalidVersionNotice && (
        <Alert variant="warning">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            The requested version was not found in accessible history. Showing Version{" "}
            {selectedRow.version} instead.
          </AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {certificationsUnavailable && (
        <p role="status" className="text-xs text-[var(--text-secondary)]">
          Run certification history is currently unavailable. Refresh the page to try again.
        </p>
      )}

      {/* Mobile / Tablet Compact Version Selector */}
      <div className="space-y-1.5 lg:hidden">
        <span className="block text-xs font-medium text-[var(--text-secondary)]">
          Select revision ({versions.length})
        </span>
        <SelectField
          aria-label="Select test case revision"
          value={String(selectedRow.version)}
          onValueChange={(next) => {
            const parsed = Number(next);
            if (Number.isSafeInteger(parsed)) handleSelectVersion(parsed);
          }}
          options={versions.map((row) => ({
            value: String(row.version),
            label: `v${row.version} — Version ${row.version}${row.version === currentVersion ? " (Current)" : ""} · ${historyTimestamp(row.created_at)} UTC`,
          }))}
        />
      </div>

      {/* Master-Detail Workspace (28% / 72% on Desktop) */}
      <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-xs lg:grid lg:grid-cols-[minmax(260px,308px)_minmax(0,1fr)]">
        {/* Left Panel: Version List (Desktop) */}
        <aside
          aria-label="Test case versions"
          className="hidden border-r border-[var(--border-subtle)] lg:flex lg:min-w-0 lg:flex-col"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Versions
            </h3>
            <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
              {versions.length}
            </span>
          </div>

          <div className="qa-scrollbar max-h-[640px] divide-y divide-[var(--border-subtle)]/70 overflow-y-auto">
            {versions.map((row) => {
              const isSelected = row.version === selectedRow.version;
              const isCurrent = row.version === currentVersion;
              const rowCert = certifications.find(({ version }) => version === row.version);
              const rowProvenance = formatTemplateProvenance(row);

              return (
                <button
                  key={row.version}
                  type="button"
                  aria-current={isSelected ? "true" : undefined}
                  onClick={() => handleSelectVersion(row.version)}
                  className={
                    isSelected
                      ? "flex min-h-[68px] w-full cursor-pointer flex-col items-start gap-1 border-l-2 border-l-[var(--primary)] bg-[var(--primary)]/[0.08] px-3.5 py-3 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
                      : "flex min-h-[68px] w-full cursor-pointer flex-col items-start gap-1 border-l-2 border-l-transparent px-3.5 py-3 text-left transition-colors duration-150 hover:bg-[var(--surface-secondary)]/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
                  }
                >
                  <div className="flex w-full min-w-0 flex-wrap items-center gap-1.5">
                    <span className="workbook-version-badge">v{row.version}</span>
                    <span
                      className={
                        isSelected
                          ? "text-xs font-semibold text-[var(--text-primary)]"
                          : "text-xs font-medium text-[var(--text-primary)]"
                      }
                    >
                      Version {row.version}
                    </span>
                    {isCurrent && (
                      <Badge variant="emerald" className="text-[10.5px]">
                        Current
                      </Badge>
                    )}
                    {rowCert && (
                      <Badge variant="muted" className="text-[10.5px]">
                        Certified
                      </Badge>
                    )}
                  </div>
                  <span className="text-[11.5px] tabular-nums text-[var(--text-secondary)]">
                    {historyTimestamp(row.created_at)} UTC
                  </span>
                  {rowProvenance && (
                    <span className="w-full truncate text-[11px] text-[var(--text-muted)]">
                      {rowProvenance}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Panel: Selected Revision Details */}
        <section
          aria-label={`Version ${selectedRow.version} details`}
          className="min-w-0 flex-1"
        >
          {/* Selected Version Header */}
          <div className="flex flex-col gap-2.5 border-b border-[var(--border-subtle)] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="workbook-version-badge">v{selectedRow.version}</span>
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Version {selectedRow.version}
                </h3>
                {selectedIsCurrent ? (
                  <Badge variant="emerald" className="text-[11px]">
                    Current revision
                  </Badge>
                ) : (
                  <Badge variant="muted" className="text-[11px]">
                    Historical revision
                  </Badge>
                )}
                {selectedContent.draft && (
                  <Badge variant="gold" className="text-[11px]">
                    Draft
                  </Badge>
                )}
              </div>
              <p className="text-xs tabular-nums text-[var(--text-secondary)]">
                Saved {historyTimestamp(selectedRow.created_at)} UTC
                {selectedProvenance ? ` · ${selectedProvenance}` : ""}
              </p>
            </div>
            {selectedCertification && (
              <div className="shrink-0">
                <QaCaseCertificationLink
                  projectId={projectId}
                  certification={selectedCertification}
                />
              </div>
            )}
          </div>

          {/* One-Word Content Tabs: Details | Steps */}
          <Tabs defaultValue="details" className="min-w-0">
            <div className="border-b border-[var(--border-subtle)] px-5">
              <TabsList
                aria-label="Revision sections"
                className="h-auto w-full justify-start gap-5 rounded-none border-0 bg-transparent p-0"
              >
                <TabsTrigger
                  value="details"
                  className="rounded-none border-b-2 border-transparent px-0.5 py-2.5 text-xs font-medium text-[var(--text-secondary)] shadow-none data-[state=active]:border-[var(--primary)] data-[state=active]:bg-transparent data-[state=active]:text-[var(--text-primary)] data-[state=active]:shadow-none"
                >
                  Details
                </TabsTrigger>
                <TabsTrigger
                  value="steps"
                  className="rounded-none border-b-2 border-transparent px-0.5 py-2.5 text-xs font-medium text-[var(--text-secondary)] shadow-none data-[state=active]:border-[var(--primary)] data-[state=active]:bg-transparent data-[state=active]:text-[var(--text-primary)] data-[state=active]:shadow-none"
                >
                  Steps
                </TabsTrigger>
              </TabsList>
            </div>

            {/* Tab 1: Details */}
            <TabsContent value="details" className="mt-0 space-y-4 p-5">
              {/* Full-Width Scenario / Title */}
              <div className="space-y-1.5">
                <h4 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                  Scenario
                </h4>
                {titleWithheld ? (
                  <WithheldHistoricalNotice />
                ) : (
                  <p className="whitespace-pre-wrap break-words rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-sm leading-relaxed text-[var(--text-primary)]">
                    {selectedContent.title
                      ? renderField(selectedContent.title)
                      : "No scenario title recorded."}
                  </p>
                )}
              </div>

              {/* Two-Column Desktop Content Grid */}
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                {/* Left Column: Preconditions + Test Data */}
                <div className="min-w-0 space-y-4">
                  <div className="space-y-1.5">
                    <h4 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      Preconditions
                    </h4>
                    {preconditionWithheld ? (
                      <WithheldHistoricalNotice />
                    ) : (
                      <p className="whitespace-pre-wrap break-words rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs leading-relaxed text-[var(--text-primary)]">
                        {selectedContent.precondition
                          ? renderField(selectedContent.precondition)
                          : "No preconditions recorded."}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <h4 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      Test Data
                    </h4>
                    {testDataWithheld ? (
                      <WithheldHistoricalNotice />
                    ) : (
                      <p className="whitespace-pre-wrap break-words rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs leading-relaxed text-[var(--text-primary)]">
                        {selectedContent.testData
                          ? renderField(selectedContent.testData)
                          : "No test data recorded."}
                      </p>
                    )}
                  </div>
                </div>

                {/* Right Column: Expected Result + Revision Metadata */}
                <div className="min-w-0 space-y-4">
                  <div className="space-y-1.5">
                    <h4 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      Expected Result
                    </h4>
                    {expectedWithheld ? (
                      <WithheldHistoricalNotice />
                    ) : (
                      <p className="whitespace-pre-wrap break-words rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs leading-relaxed text-[var(--text-primary)]">
                        {selectedContent.expected
                          ? renderField(selectedContent.expected)
                          : "No expected result recorded."}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <h4 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      Metadata
                    </h4>
                    <dl className="space-y-2 rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs">
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-[var(--text-secondary)]">Saved (UTC)</dt>
                        <dd className="font-medium tabular-nums text-[var(--text-primary)]">
                          {historyTimestamp(selectedRow.created_at)} UTC
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-[var(--text-secondary)]">State</dt>
                        <dd className="font-medium text-[var(--text-primary)]">
                          {selectedContent.draft ? "Draft" : "Active"}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-[var(--text-secondary)]">Certification</dt>
                        <dd className="text-right">
                          {selectedCertification ? (
                            <QaCaseCertificationLink
                              projectId={projectId}
                              certification={selectedCertification}
                            />
                          ) : (
                            <span className="text-[var(--text-muted)]">Not certified</span>
                          )}
                        </dd>
                      </div>
                      {selectedProvenance && (
                        <div className="flex items-start justify-between gap-3 border-t border-[var(--border-subtle)]/60 pt-2">
                          <dt className="shrink-0 text-[var(--text-secondary)]">Template</dt>
                          <dd className="min-w-0 break-words text-right text-[var(--text-primary)]">
                            {selectedProvenance}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                </div>
              </div>
            </TabsContent>

            {/* Tab 2: Steps & Execution Configuration */}
            <TabsContent value="steps" className="mt-0 space-y-5 p-5">
              {/* Full-Width Historical Test Steps */}
              <div className="space-y-1.5">
                <h4 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                  Test Steps
                </h4>
                {stepsWithheld ? (
                  <WithheldHistoricalNotice />
                ) : parsedSteps.length > 0 ? (
                  <ol className="space-y-2 rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs leading-relaxed text-[var(--text-primary)]">
                    {parsedSteps.map((line, index) => (
                      <li key={index} className="flex items-start gap-2.5">
                        <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[var(--surface-elevated)] text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">
                          {index + 1}
                        </span>
                        <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
                          {line}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs text-[var(--text-muted)]">
                    No test steps recorded for this revision.
                  </p>
                )}
              </div>

              {/* Historical Execution & Matching Configuration */}
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <div className="space-y-1.5">
                  <h4 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    Matching Configuration
                  </h4>
                  <div className="rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--text-secondary)]">Default method</span>
                      <Badge variant="muted" className="capitalize">
                        {selectedContent.method}
                      </Badge>
                    </div>
                    {selectedOverrides.length > 0 ? (
                      <ul className="mt-2.5 space-y-1.5 border-t border-[var(--border-subtle)]/60 pt-2.5">
                        {selectedOverrides.map(([assertionKey, method]) => (
                          <li
                            key={assertionKey}
                            className="flex items-center justify-between gap-2 text-[var(--text-secondary)]"
                          >
                            <span className="font-mono text-[11px]">
                              Assertion #{assertionKey}
                            </span>
                            <Badge variant="muted" className="text-[11px] capitalize">
                              {method}
                            </Badge>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-[var(--text-muted)]">
                        No assertion overrides configured.
                      </p>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <h4 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    Execution Settings
                  </h4>
                  <dl className="space-y-2.5 rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs">
                    <div className="space-y-0.5">
                      <dt className="text-[var(--text-secondary)]">Login dependency group</dt>
                      <dd className="break-words text-[var(--text-primary)]">
                        {loginGroupWithheld ? (
                          <span className="italic text-[var(--text-muted)]">
                            Withheld pending credential review
                          </span>
                        ) : selectedContent.loginGroup?.trim() ? (
                          renderField(selectedContent.loginGroup)
                        ) : (
                          <span className="text-[var(--text-muted)]">None</span>
                        )}
                      </dd>
                    </div>
                    <div className="space-y-0.5 border-t border-[var(--border-subtle)]/60 pt-2.5">
                      <dt className="text-[var(--text-secondary)]">Execution skip reason</dt>
                      <dd className="whitespace-pre-wrap break-words text-[var(--text-primary)]">
                        {skipReasonWithheld ? (
                          <span className="italic text-[var(--text-muted)]">
                            Withheld pending credential review
                          </span>
                        ) : selectedContent.skipReason?.trim() ? (
                          renderField(selectedContent.skipReason)
                        ) : (
                          <span className="text-[var(--text-muted)]">None</span>
                        )}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </section>
      </div>
    </div>
  );
}
