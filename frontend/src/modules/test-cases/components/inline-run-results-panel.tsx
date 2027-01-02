"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Download, Eye, EyeOff, Loader2, X } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { Pagination } from "@/shared/components/ui/pagination";
import { displayTime } from "@/shared/utils/display-time";
import {
  ApiValidationBadge,
  ApiValidationDetailsCard,
} from "@/modules/automation/components/api-validation-result-view";
import { FriendlyCaseSummaryCard } from "@/modules/automation/components/friendly-case-summary";
import { WorkflowScreenshotGallery } from "@/shared/components/ui/workflow-screenshot-gallery";
import { formatFriendlyCaseSummary } from "@/modules/automation/services/case-summary-formatter";
import { workflowScreenshotPreviews } from "@/shared/qa/workflow-results";
import {
  collectVaultTokenIdsFromFields,
  containsSensitiveCredentials,
  formatCredentialsForDisplay,
} from "@/infrastructure/security/qa-credentials";
import { conversationTurnLabels } from "@qa/backend/contracts/qa/contracts";
import { outcomeLabels, outcomeStatuses, type LibraryCase } from "@/shared/qa/qa-workflow";
import { paginateItems } from "@/shared/utils/pagination";
import { renderCaseOutcomeBadge, type InlineRunResult } from "./qa-case-library-helpers";

export function InlineRunResultsPanel({
  projectId,
  run,
  casesById,
  decryptedByToken,
  onRevealTokens,
  canEdit,
  onDismiss,
}: {
  projectId: string;
  run: InlineRunResult;
  casesById: ReadonlyMap<string, LibraryCase>;
  decryptedByToken: Readonly<Record<string, string>>;
  onRevealTokens: (tokens: string[], caseId?: string) => Promise<Record<string, string>>;
  canEdit: boolean;
  onDismiss: () => void;
}) {
  const [showCredentials, setShowCredentials] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [resultPage, setResultPage] = useState(1);
  const [resultPageSize, setResultPageSize] = useState(10);
  const pagedResults = paginateItems(run.cases, resultPage, resultPageSize);

  const resultVaultTokens = useMemo(() => {
    const tokens = new Set<string>();
    for (const row of run.cases) {
      const source = casesById.get(row.caseId);
      if (source) {
        for (const token of collectVaultTokenIdsFromFields(
          source.content as unknown as Record<string, unknown>,
        )) {
          tokens.add(token);
        }
      }
    }
    return Array.from(tokens);
  }, [run.cases, casesById]);

  const hasSensitive = useMemo(
    () =>
      resultVaultTokens.length > 0
      || run.cases.some((row) => {
        const source = casesById.get(row.caseId);
        return (
          containsSensitiveCredentials(row.actualResult)
          || containsSensitiveCredentials(source?.content.testData ?? "")
          || containsSensitiveCredentials(source?.content.expected ?? "")
        );
      }),
    [resultVaultTokens, run.cases, casesById],
  );

  const [detailedCaseIds, setDetailedCaseIds] = useState<Set<string>>(() => new Set());
  const toggleDetailedCase = (caseId: string) => {
    setDetailedCaseIds((prev) => {
      const next = new Set(prev);
      if (next.has(caseId)) next.delete(caseId);
      else next.add(caseId);
      return next;
    });
  };

  const maskText = (value: string) =>
    formatCredentialsForDisplay(value, { revealed: showCredentials, decryptedByToken });

  async function handleToggle() {
    if (showCredentials) {
      setShowCredentials(false);
      return;
    }
    if (resultVaultTokens.length > 0) {
      setRevealing(true);
      try {
        await onRevealTokens(resultVaultTokens);
      } catch {
        setRevealing(false);
        return;
      } finally {
        setRevealing(false);
      }
    }
    setShowCredentials(true);
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-base">Latest Test Run Results</CardTitle>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Completed {displayTime(run.generatedAt)} · {run.cases.length}{" "}
            {run.cases.length === 1 ? "case" : "cases"} executed
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasSensitive && canEdit && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={revealing}
              onClick={() => void handleToggle()}
            >
              {showCredentials ? (
                <>
                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                  Hide Credentials
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  {revealing ? "Loading…" : "Show Credentials"}
                </>
              )}
            </Button>
          )}
          <Button asChild size="sm" variant="outline">
            <a href={run.workbookUrl} download={`qa-results-${run.runId.slice(0, 8)}.xlsx`}>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Download Excel Results
            </a>
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href={`/projects/${projectId}/runs/${run.runId}`}>Open Full Run</Link>
          </Button>
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {outcomeStatuses.map((status) => (
            <div className="rounded-md border p-2.5" key={status}>
              <dt className="text-xs text-muted-foreground">{outcomeLabels[status]}</dt>
              <dd className="text-lg font-semibold tabular-nums">{run.counts[status] ?? 0}</dd>
            </div>
          ))}
        </dl>

        {/* Conditional Summary Table with Separate API Validation Column when enabled on any case */}
        {run.cases.some((c) => c.apiValidation?.enabled) && (
          <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)]">
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 font-semibold text-[var(--text-secondary)]">
                <tr>
                  <th className="px-3 py-2">Case</th>
                  <th className="px-3 py-2">UI Result</th>
                  <th className="px-3 py-2">
                    <span className="inline-flex items-center gap-1.5">
                      API Validation
                      <Badge variant="gold" className="px-1 py-0 text-[9.5px]">
                        Beta
                      </Badge>
                    </span>
                  </th>
                  <th className="px-3 py-2">API Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {pagedResults.map((row) => (
                  <tr key={`api-summary-${row.caseId}`}>
                    <td className="px-3 py-2 font-medium text-[var(--text-primary)]">
                      {row.key}
                    </td>
                    <td className="px-3 py-2">{renderCaseOutcomeBadge(row.status)}</td>
                    <td className="px-3 py-2">
                      <ApiValidationBadge result={row.apiValidation} compact />
                    </td>
                    <td className="px-3 py-2 text-[var(--text-secondary)]">
                      {row.apiValidation?.enabled
                        ? maskText(row.apiValidation.summary)
                        : "Not enabled for this case"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="space-y-2.5">
          {pagedResults.map((item) => {
            const sourceCase = casesById.get(item.caseId);
            const screenshots = workflowScreenshotPreviews(run.runId, item.screenshots);
            const conversationAttempts = item.attempts.filter((attempt) => attempt.turns?.length);
            const friendlySummary = formatFriendlyCaseSummary(item);
            const showDetailed = detailedCaseIds.has(item.caseId);
            return (
              <details key={item.caseId} className="rounded-lg border p-3.5" open={item.status !== "PASS"}>
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-medium">
                  <span>{item.key}</span>
                  <span>·</span>
                  <span>{maskText(item.title)}</span>
                  {sourceCase?.content.method && (
                    <Badge variant="muted" className="text-[11px]">
                      {sourceCase.content.method}
                    </Badge>
                  )}
                  {renderCaseOutcomeBadge(item.status)}
                  {item.apiValidation?.enabled && (
                    <ApiValidationBadge result={item.apiValidation} compact />
                  )}
                </summary>
                <div className="mt-3 space-y-3 text-sm">
                  <FriendlyCaseSummaryCard
                    compact
                    status={item.status}
                    summary={friendlySummary}
                    showDetailedReport={showDetailed}
                    onToggleDetailedReport={() => toggleDetailedCase(item.caseId)}
                    maskText={maskText}
                  />

                  {conversationAttempts.length > 0 ? (
                    <section aria-label="Conversation turn log" className="space-y-2.5">
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-primary)]">
                        Conversation turn log
                      </h4>
                      {conversationAttempts.map((attempt) => (
                        <div key={attempt.attempt} className="space-y-2">
                          <p className="text-xs font-medium text-muted-foreground">
                            Attempt {attempt.attempt}
                          </p>
                          {attempt.turns?.map((turn) => (
                            <article
                              key={turn.number}
                              className="space-y-2 rounded-md border border-[var(--border-subtle)] p-2.5 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-[var(--text-primary)]">
                                  Turn {turn.number} · {conversationTurnLabels[turn.status]}
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Badge variant="muted" className="text-[11px]">
                                    Method: {turn.method}
                                  </Badge>
                                  {turn.score !== undefined && (
                                    <Badge variant="muted" className="tabular-nums text-[11px]">
                                      Score: {turn.score}%
                                    </Badge>
                                  )}
                                </div>
                              </div>
                              <p className="text-[var(--text-primary)]">
                                {maskText(turn.explanation)}
                              </p>
                              <dl className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                                <div className="min-w-0">
                                  <dt className="font-medium text-muted-foreground">Input</dt>
                                  <dd className="whitespace-pre-wrap break-words">
                                    {maskText(turn.input)}
                                  </dd>
                                </div>
                                <div className="min-w-0">
                                  <dt className="font-medium text-muted-foreground">Expected</dt>
                                  <dd>
                                    <ul className="space-y-0.5">
                                      {turn.expected.map((answer, idx) => (
                                        <li key={idx} className="whitespace-pre-wrap break-words">
                                          {maskText(answer)}
                                        </li>
                                      ))}
                                    </ul>
                                  </dd>
                                </div>
                                <div className="min-w-0">
                                  <dt className="font-medium text-muted-foreground">Actual</dt>
                                  <dd className="whitespace-pre-wrap break-words">
                                    {turn.actual === null ? "No reply captured" : maskText(turn.actual)}
                                  </dd>
                                </div>
                                <div className="min-w-0">
                                  <dt className="font-medium text-muted-foreground">Method &amp; Check</dt>
                                  <dd>
                                    {turn.method} · {conversationTurnLabels[turn.status]}
                                    {turn.score !== undefined ? ` (${turn.score}%)` : ""}
                                  </dd>
                                </div>
                              </dl>
                            </article>
                          ))}
                        </div>
                      ))}
                    </section>
                  ) : (
                    <dl className="grid gap-3 md:grid-cols-3">
                      <div>
                        <dt className="font-medium">Test input</dt>
                        <dd className="whitespace-pre-wrap break-words text-muted-foreground">
                          {sourceCase?.content.testData
                            ? maskText(sourceCase.content.testData)
                            : "No test data supplied."}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-medium">Expected result</dt>
                        <dd className="whitespace-pre-wrap break-words text-muted-foreground">
                          {sourceCase?.content.expected ? maskText(sourceCase.content.expected) : "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-medium">Actual result</dt>
                        <dd className="whitespace-pre-wrap break-words text-muted-foreground">
                          {maskText(friendlySummary.friendlyActual)}
                        </dd>
                      </div>
                    </dl>
                  )}

                  {item.apiValidation?.enabled && (
                    <ApiValidationDetailsCard result={item.apiValidation} maskText={maskText} />
                  )}

                  {!showDetailed && screenshots.length > 0 && (
                    <WorkflowScreenshotGallery screenshots={screenshots} />
                  )}

                  {showDetailed && (
                    <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                        Detailed Technical Report
                      </p>
                      {item.actualResult && item.actualResult.trim() !== friendlySummary.friendlyActual.trim() && (
                        <div className="space-y-1 text-xs">
                          <p className="font-medium text-[var(--text-primary)]">Raw actual result</p>
                          <p className="whitespace-pre-wrap break-words text-muted-foreground">
                            {maskText(item.actualResult)}
                          </p>
                        </div>
                      )}
                      {item.remarks && (
                        <div className="space-y-1 text-xs">
                          <p className="font-medium text-[var(--text-primary)]">Technical notes &amp; diagnostics</p>
                          <p className="whitespace-pre-wrap break-words text-muted-foreground">
                            {maskText(item.remarks)}
                          </p>
                        </div>
                      )}
                      {item.attempts.map((attempt) => (
                        <section className="space-y-2 rounded border bg-[var(--surface-primary)] p-3" key={attempt.attempt}>
                          <h4 className="text-xs font-semibold">
                            Attempt {attempt.attempt} · {attempt.status}
                          </h4>
                          {!attempt.turns?.length && attempt.assertions.length > 0 && (
                            <ul className="space-y-1.5 text-xs">
                              {attempt.assertions.map((assertion) => (
                                <li
                                  key={`check-${assertion.index}`}
                                  className="rounded border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-2"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <span className="font-medium">
                                      Check #{assertion.index + 1} · {assertion.status}
                                    </span>
                                    <div className="flex flex-wrap items-center gap-1">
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
                                  <p className="mt-1 text-muted-foreground">
                                    {maskText(assertion.validation?.explanation || assertion.detail)}
                                  </p>
                                </li>
                              ))}
                            </ul>
                          )}
                          {(attempt.actions.length > 0 || attempt.errors.length > 0) && (
                            <details className="text-xs text-muted-foreground">
                              <summary className="cursor-pointer font-medium hover:text-[var(--text-primary)]">
                                Technical execution details ({attempt.actions.length} action
                                {attempt.actions.length === 1 ? "" : "s"}
                                {attempt.errors.length > 0 ? ` · ${attempt.errors.length} error${attempt.errors.length === 1 ? "" : "s"}` : ""})
                              </summary>
                              <ul className="mt-1.5 list-inside list-disc space-y-1">
                                {attempt.actions.map((action) => (
                                  <li key={`action-${action.index}`}>{maskText(action.detail)}</li>
                                ))}
                                {attempt.assertions.map((assertion) => (
                                  <li key={`assertion-${assertion.index}`}>{maskText(assertion.detail)}</li>
                                ))}
                                {attempt.errors.map((entry, idx) => (
                                  <li key={`err-${idx}`} className="text-[var(--status-fail-fg)]">
                                    {maskText(entry)}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                          {screenshots.some((shot) => shot.attempt === attempt.attempt) && (
                            <div className="mt-2">
                              <WorkflowScreenshotGallery
                                screenshots={screenshots.filter((shot) => shot.attempt === attempt.attempt)}
                              />
                            </div>
                          )}
                        </section>
                      ))}
                    </div>
                  )}
                </div>
              </details>
            );
          })}
        </div>
        {(run.cases.length > 10 || resultPageSize !== 10) && (
          <Pagination
            currentPage={resultPage}
            totalItems={run.cases.length}
            pageSize={resultPageSize}
            itemLabel="case results"
            ariaLabel="Latest test run results pagination"
            onPageChange={setResultPage}
            onPageSizeChange={(size) => {
              setResultPageSize(size);
              setResultPage(1);
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}

