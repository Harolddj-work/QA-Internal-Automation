"use client";

import * as React from "react";
import Link from "next/link";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Pencil,
  Play,
  ShieldAlert,
  X,
} from "lucide-react";
import { createSupabaseBrowserClient } from "@/infrastructure/supabase/client";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/components/ui/tabs";
import { QaCaseCertificationLink } from "@/modules/test-cases/components/qa-case-certification-link";
import { BEHAVIOR_CHECK_LABELS } from "@/modules/test-cases/components/behavior-check-editor";
import { summarizeConversationValidations } from "@/modules/test-cases/services/case-editor-state";
import { templateScopeLabels, type TemplateScope } from "@/modules/test-cases/services/qa-case-templates";
import type { CaseRunCertification } from "@/modules/test-cases/services/qa-case-certification";
import type { LibraryCase, QaReviewCase } from "@/modules/reviews/services/qa-workflow";
import { cn } from "@/shared/utils/utils";

interface DrawerVersionPreviewRow {
  version: number;
  created_at: string;
  template_source?: { scope: TemplateScope; templateName?: string } | null;
}

function formatDrawerTemplateNote(row: DrawerVersionPreviewRow): string | null {
  if (!row.template_source) return null;
  const verb = row.version === 1 ? "Created from" : "Applied";
  if (row.template_source.scope === "personal") {
    return `${verb} personal template`;
  }
  const name = row.template_source.templateName ?? "template";
  return `${verb} ${name} (${templateScopeLabels[row.template_source.scope]})`;
}

export interface CaseDetailsDrawerProps {
  projectId: string;
  item: LibraryCase | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  readinessBadge: {
    label: string;
    variant: "emerald" | "gold" | "muted" | "default";
    title: string;
  } | null;
  latestOutcome?: { runId?: string | null; status: QaReviewCase["status"] } | undefined;
  renderOutcomeBadge?: ((status: QaReviewCase["status"]) => React.ReactNode) | undefined;
  currentCertification?: CaseRunCertification | undefined;
  previousCertification?: CaseRunCertification | undefined;
  certificationsUnavailable?: boolean;
  displayField: (value: string) => string;
  vaultTokenCount: number;
  isRevealed: boolean;
  isRevealing: boolean;
  onToggleReveal?: (() => void) | undefined;
  canEdit: boolean;
  canRun: boolean;
  isBusy: boolean;
  isRunningThisCase: boolean;
  onEdit: (item: LibraryCase) => void;
  onRun: (item: LibraryCase) => void;
}

const SAFE_PLACEHOLDER_VALUE =
  /^(?:\{\{\s*(?:VAULT_CRED_[a-f0-9]{12,36}|ENV_USERNAME|ENV_PASSWORD|ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY|2FA_CODE|OTP_CODE|OTP|MFA_CODE|CREDENTIAL_REVIEW_REQUIRED)\s*\}\}|[•*]{4,}|[\w -]+ from Test Data\.?)$/i;

/**
 * Temporary presentation-side containment check for potential unvaulted
 * plaintext credentials in free-text fields (e.g. "Enter password '...'" or
 * "Type '...' into password") while Package S1 backend hardening is pending.
 * Does NOT replace server-side extraction or vault remediation.
 */
export function hasPotentialUnvaultedSecret(text: string): boolean {
  if (!text) return false;
  const freeTextVerbPattern =
    /\b(?:enter|type|input|provide|set|use|fill|submit|log\s*in\s+with)\b[^\r\n]*?\b(?:password|passcode|pin|secret|api[_ -]?key|access[_ -]?token|private[_ -]?key)\b[^\r\n]*?(?:[:=\s]+(?:with|as|is)?\s*)?(?:"([^"\r\n]{2,})"|'([^'\r\n]{2,})'|:\s*([^\s,\r\n]{3,}))/gi;

  for (const match of text.matchAll(freeTextVerbPattern)) {
    const candidate = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (candidate && !SAFE_PLACEHOLDER_VALUE.test(candidate)) {
      return true;
    }
  }
  return false;
}

function splitNumberedSteps(rawSteps: string): string[] {
  return rawSteps
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function WithheldCredentialNotice() {
  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-lg bg-[var(--status-flaky-bg)]/70 p-3.5 text-xs text-[var(--text-primary)]"
    >
      <ShieldAlert
        className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-flaky-fg)]"
        aria-hidden="true"
      />
      <div className="space-y-0.5">
        <p className="font-medium">
          Content withheld pending credential hardening
        </p>
        <p className="text-[var(--text-secondary)]">
          A potential unvaulted plaintext credential was detected in this field.
          Display is temporarily withheld until Package S1 server-side vault
          remediation is applied.
        </p>
      </div>
    </div>
  );
}

/**
 * Right-side Case Details Drawer built on Radix Dialog primitives.
 * Provides progressive disclosure of full case metadata, formatted steps,
 * and version history access without leaving the Workbook table state.
 */
export function CaseDetailsDrawer({
  projectId,
  item,
  open,
  onOpenChange,
  readinessBadge,
  latestOutcome,
  renderOutcomeBadge,
  currentCertification,
  previousCertification,
  certificationsUnavailable = false,
  displayField,
  vaultTokenCount,
  isRevealed,
  isRevealing,
  onToggleReveal,
  canEdit,
  canRun,
  isBusy,
  isRunningThisCase,
  onEdit,
  onRun,
}: CaseDetailsDrawerProps) {
  const caseId = item?.id ?? null;
  const historyCacheKey = item ? `${item.id}:${item.current_version}` : null;
  const [tabState, setTabState] = React.useState<{
    caseId: string | null;
    tab: "details" | "steps" | "history";
  }>({ caseId: null, tab: "details" });
  const activeTab = tabState.caseId === caseId ? tabState.tab : "details";

  const [historyCache, setHistoryCache] = React.useState<
    Record<string, { rows: DrawerVersionPreviewRow[]; totalCount: number }>
  >({});
  const [historyStatus, setHistoryStatus] = React.useState<{
    key: string | null;
    loading: boolean;
    error: string;
  }>({ key: null, loading: false, error: "" });
  const historyRequestId = React.useRef(0);

  async function loadHistoryPreview(targetCaseId: string, cacheKey: string, force = false) {
    if (!force && historyCache[cacheKey]) return;
    const reqId = ++historyRequestId.current;
    setHistoryStatus({ key: cacheKey, loading: true, error: "" });
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, count, error } = await supabase
        .from("qa_case_versions")
        .select("version,created_at,template_source", { count: "exact" })
        .eq("case_id", targetCaseId)
        .order("version", { ascending: false })
        .limit(5);
      if (historyRequestId.current !== reqId) return;
      if (error) {
        setHistoryStatus({
          key: cacheKey,
          loading: false,
          error: "Unable to load version history preview.",
        });
        return;
      }
      const rows = (data ?? []) as DrawerVersionPreviewRow[];
      const totalCount = typeof count === "number" ? count : rows.length;
      setHistoryCache((prev) => ({
        ...prev,
        [cacheKey]: { rows, totalCount },
      }));
      setHistoryStatus({ key: cacheKey, loading: false, error: "" });
    } catch {
      if (historyRequestId.current !== reqId) return;
      setHistoryStatus({
        key: cacheKey,
        loading: false,
        error: "Unable to load version history preview.",
      });
    }
  }

  const cachedHistory = historyCacheKey ? historyCache[historyCacheKey] : undefined;
  const isHistoryLoading = Boolean(
    historyCacheKey && historyStatus.key === historyCacheKey && historyStatus.loading,
  );
  const historyError =
    historyCacheKey && historyStatus.key === historyCacheKey ? historyStatus.error : "";

  const assertionOverrides = item?.content.assertionMethods
    ? Object.entries(item.content.assertionMethods)
    : [];
  const versionHistoryHref = item ? `/projects/${projectId}/cases/${item.id}` : "#";

  const preconditionWithheld = Boolean(
    item && !isRevealed && hasPotentialUnvaultedSecret(item.content.precondition),
  );
  const testDataWithheld = Boolean(
    item && !isRevealed && hasPotentialUnvaultedSecret(item.content.testData),
  );
  const stepsWithheld = Boolean(
    item && !isRevealed && hasPotentialUnvaultedSecret(item.content.steps),
  );
  const expectedWithheld = Boolean(
    item && !isRevealed && hasPotentialUnvaultedSecret(item.content.expected),
  );

  const stepLines =
    item && !stepsWithheld ? splitNumberedSteps(displayField(item.content.steps)) : [];

  return (
    <DialogPrimitive.Root open={open && item !== null} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="qa-drawer-overlay fixed inset-0 z-50 transition-opacity" />
        <DialogPrimitive.Content
          aria-describedby={item ? "case-drawer-description" : undefined}
          className={cn(
            "qa-drawer-panel fixed inset-y-0 right-0 z-50 flex h-dvh w-full flex-col border-l border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-2xl focus:outline-none sm:w-[min(92vw,680px)]",
          )}
        >
          {item ? (
            <>
              {/* Persistent Drawer Header — Case ID Primary Heading, Full Title Underneath */}
              <div className="shrink-0 space-y-2.5 border-b border-[var(--border-subtle)] px-6 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <DialogPrimitive.Title className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                        {item.case_key}
                      </DialogPrimitive.Title>
                      <Link
                        href={versionHistoryHref}
                        className="workbook-version-badge"
                        title="View version history"
                        aria-label={`View version history for ${item.case_key} (v${item.current_version})`}
                      >
                        v{item.current_version}
                      </Link>
                      {readinessBadge ? (
                        <Badge
                          variant={readinessBadge.variant}
                          title={readinessBadge.title}
                        >
                          {readinessBadge.label}
                        </Badge>
                      ) : null}
                    </div>

                    <p className="break-words text-sm font-normal leading-relaxed text-[var(--text-secondary)]">
                      {displayField(item.content.title)}
                    </p>

                    <DialogPrimitive.Description
                      id="case-drawer-description"
                      className="sr-only"
                    >
                      Detailed inspection drawer for test case {item.case_key} version{" "}
                      {item.current_version}.
                    </DialogPrimitive.Description>
                  </div>

                  <DialogPrimitive.Close
                    aria-label="Close case details drawer"
                    className="shrink-0 rounded-md p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </DialogPrimitive.Close>
                </div>

                {/* Compact Outcome & Certification Summary Row */}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-0.5 text-xs text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-[var(--text-muted)]">Result:</span>
                    {latestOutcome?.runId && renderOutcomeBadge ? (
                      <Link
                        href={`/projects/${projectId}/runs/${latestOutcome.runId}#${encodeURIComponent(item.case_key)}`}
                        className="inline-flex items-center gap-1 hover:underline"
                      >
                        {renderOutcomeBadge(latestOutcome.status)}
                      </Link>
                    ) : (
                      <span className="text-[var(--text-muted)]">—</span>
                    )}
                  </span>

                  <span className="inline-flex items-center gap-1.5">
                    <span className="text-[var(--text-muted)]">Certification:</span>
                    {certificationsUnavailable ? (
                      <span>Unavailable</span>
                    ) : currentCertification ? (
                      <QaCaseCertificationLink
                        projectId={projectId}
                        certification={currentCertification}
                      />
                    ) : (
                      <Badge variant="muted" className="text-[11px] font-normal">
                        Not certified
                      </Badge>
                    )}
                  </span>
                </div>
              </div>

              {/* Persistent Tab Navigation + Single Scrollable Body */}
              <Tabs
                value={activeTab}
                onValueChange={(next) => {
                  const nextTab = next as "details" | "steps" | "history";
                  setTabState({
                    caseId,
                    tab: nextTab,
                  });
                  if (nextTab === "history" && item && historyCacheKey) {
                    void loadHistoryPreview(item.id, historyCacheKey);
                  }
                }}
                className="flex min-h-0 flex-1 flex-col space-y-0"
              >
                <div className="shrink-0 border-b border-[var(--border-subtle)] px-6">
                  <TabsList
                    aria-label="Case details sections"
                    className="border-b-0"
                  >
                    <TabsTrigger value="details">Details</TabsTrigger>
                    <TabsTrigger value="steps">Steps</TabsTrigger>
                    <TabsTrigger value="history">History</TabsTrigger>
                  </TabsList>
                </div>

                <div className="qa-scrollbar min-h-0 flex-1 overflow-y-auto px-6 py-5">
                  {/* Tab 1: Details */}
                  <TabsContent value="details" className="mt-0 space-y-5">
                    {vaultTokenCount > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-secondary)]/55 px-3.5 py-2.5 text-xs">
                        <span className="flex items-center gap-2 text-[var(--text-secondary)]">
                          <Lock
                            className="h-3.5 w-3.5 shrink-0 text-[var(--gold-primary)]"
                            aria-hidden="true"
                          />
                          <span>
                            {vaultTokenCount} vaulted credential
                            {vaultTokenCount === 1 ? "" : "s"} masked by default
                          </span>
                        </span>
                        {canEdit && onToggleReveal ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-xs"
                            disabled={isRevealing}
                            onClick={onToggleReveal}
                          >
                            {isRevealed ? (
                              <>
                                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                                Hide
                              </>
                            ) : (
                              <>
                                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                {isRevealing ? "Loading…" : "Reveal"}
                              </>
                            )}
                          </Button>
                        ) : null}
                      </div>
                    )}

                    {/* Clean Metadata Grid */}
                    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg bg-[var(--surface-secondary)]/40 p-4 text-xs sm:grid-cols-2">
                      {item.content.sourceFile ? (
                        <div className="sm:col-span-2">
                          <dt className="font-medium text-[var(--text-muted)]">
                            Workbook
                          </dt>
                          <dd
                            className="mt-0.5 break-all text-[var(--text-primary)]"
                            title={item.content.sourceFile}
                          >
                            {item.content.sourceFile}
                          </dd>
                        </div>
                      ) : null}
                      {item.content.sourceSheet ? (
                        <div>
                          <dt className="font-medium text-[var(--text-muted)]">
                            Worksheet
                          </dt>
                          <dd className="mt-0.5 break-words text-[var(--text-primary)]">
                            {item.content.sourceSheet}
                          </dd>
                        </div>
                      ) : null}
                      <div>
                        <dt className="font-medium text-[var(--text-muted)]">
                          Matching method
                        </dt>
                        <dd className="mt-0.5 capitalize text-[var(--text-primary)]">
                          {item.content.method}
                        </dd>
                      </div>
                      {item.content.loginGroup ? (
                        <div>
                          <dt className="font-medium text-[var(--text-muted)]">
                            Login dependency group
                          </dt>
                          <dd className="mt-0.5 break-words font-mono text-[var(--text-primary)]">
                            {item.content.loginGroup}
                          </dd>
                        </div>
                      ) : null}
                      {item.content.skipReason ? (
                        <div className="sm:col-span-2">
                          <dt className="font-medium text-[var(--text-muted)]">
                            Skip reason
                          </dt>
                          <dd className="mt-0.5 break-words text-[var(--status-flaky-fg)]">
                            {item.content.skipReason}
                          </dd>
                        </div>
                      ) : null}
                    </dl>

                    {(() => {
                      const summary = summarizeConversationValidations(
                        item.content.conversation,
                      );
                      if (!summary) return null;
                      return (
                        <section
                          aria-label="Conversation validations"
                          className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 p-3.5"
                        >
                          <h3 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                            Conversation validations
                          </h3>
                          <div className="flex flex-wrap gap-1.5">
                            <Badge variant="default">
                              {summary.turnCount}{" "}
                              {summary.turnCount === 1 ? "turn" : "turns"}
                            </Badge>
                            {summary.hasStableIds && (
                              <Badge variant="muted">Stable IDs</Badge>
                            )}
                            {summary.intentTurnCount > 0 && (
                              <Badge variant="gold">
                                Intent ({summary.intentTurnCount})
                              </Badge>
                            )}
                            {summary.branchTurnCount > 0 && (
                              <Badge variant="emerald">
                                Branching ({summary.branchTurnCount})
                              </Badge>
                            )}
                            {summary.contextSlotCount > 0 && (
                              <Badge variant="default">
                                Context ({summary.contextSlotCount}{" "}
                                {summary.contextSlotCount === 1 ? "slot" : "slots"})
                              </Badge>
                            )}
                            {summary.hasRepeatedRequestCheck && (
                              <Badge variant="default">Repeated-request</Badge>
                            )}
                            {summary.hasInitialGreeting && (
                              <Badge variant="default">Initial greeting</Badge>
                            )}
                            {summary.behaviorTypes.map((type) => (
                              <Badge key={type} variant="muted">
                                {BEHAVIOR_CHECK_LABELS[type]}
                              </Badge>
                            ))}
                          </div>
                        </section>
                      );
                    })()}

                    {item.content.precondition ? (
                      <section className="space-y-1.5">
                        <h3 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                          Preconditions
                        </h3>
                        {preconditionWithheld ? (
                          <WithheldCredentialNotice />
                        ) : (
                          <p className="whitespace-pre-wrap break-words rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs leading-relaxed text-[var(--text-primary)]">
                            {displayField(item.content.precondition)}
                          </p>
                        )}
                      </section>
                    ) : null}

                    {item.content.testData ? (
                      <section className="space-y-1.5">
                        <h3 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                          Test data
                        </h3>
                        {testDataWithheld ? (
                          <WithheldCredentialNotice />
                        ) : (
                          <p className="whitespace-pre-wrap break-words rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 font-mono text-xs leading-relaxed text-[var(--text-primary)]">
                            {displayField(item.content.testData)}
                          </p>
                        )}
                      </section>
                    ) : null}
                  </TabsContent>

                  {/* Tab 2: Steps */}
                  <TabsContent value="steps" className="mt-0 space-y-5">
                    <section className="space-y-2">
                      <h3 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                        Test steps
                      </h3>
                      {stepsWithheld ? (
                        <WithheldCredentialNotice />
                      ) : stepLines.length > 0 ? (
                        <ol className="divide-y divide-[var(--border-subtle)]/50 rounded-lg bg-[var(--surface-secondary)]/40">
                          {stepLines.map((line, index) => (
                            <li
                              key={`${index}-${line.slice(0, 24)}`}
                              className="flex items-start gap-3 px-4 py-2.5 text-xs leading-relaxed text-[var(--text-primary)]"
                            >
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
                        <p className="text-xs text-[var(--text-muted)]">
                          No test steps recorded.
                        </p>
                      )}
                    </section>

                    <section className="space-y-1.5">
                      <h3 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                        Expected result
                      </h3>
                      {expectedWithheld ? (
                        <WithheldCredentialNotice />
                      ) : (
                        <p className="whitespace-pre-wrap break-words rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs leading-relaxed text-[var(--text-primary)]">
                          {item.content.expected
                            ? displayField(item.content.expected)
                            : "No expected result recorded."}
                        </p>
                      )}
                    </section>

                    <section className="space-y-1.5">
                      <h3 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                        Matching configuration
                      </h3>
                      <div className="rounded-lg bg-[var(--surface-secondary)]/40 p-3.5 text-xs">
                        <p className="text-[var(--text-secondary)]">
                          Default method:{" "}
                          <span className="font-medium capitalize text-[var(--text-primary)]">
                            {item.content.method}
                          </span>
                        </p>
                        {assertionOverrides.length > 0 ? (
                          <ul className="mt-2.5 space-y-1.5 border-t border-[var(--border-subtle)]/60 pt-2.5">
                            {assertionOverrides.map(([key, method]) => (
                              <li
                                key={key}
                                className="flex items-center justify-between gap-2 text-[var(--text-secondary)]"
                              >
                                <span className="font-mono text-[11px]">
                                  Assertion #{Number(key) + 1}
                                </span>
                                <Badge variant="muted" className="text-[11px] capitalize">
                                  {method}
                                </Badge>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    </section>
                  </TabsContent>

                  {/* Tab 3: History (Compact 5-Version Preview) */}
                  <TabsContent value="history" className="mt-0 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                        Version History
                      </h3>
                      {cachedHistory && (
                        <span className="text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                          {cachedHistory.totalCount}{" "}
                          {cachedHistory.totalCount === 1 ? "version" : "versions"}
                        </span>
                      )}
                    </div>

                    {isHistoryLoading ? (
                      <div
                        aria-busy="true"
                        aria-label="Loading version history"
                        className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]"
                      >
                        {[0, 1, 2].map((idx) => (
                          <div
                            key={idx}
                            className="flex min-h-[60px] items-center justify-between gap-3 px-4 py-3"
                          >
                            <div className="flex items-center gap-3">
                              <span className="h-6 w-9 animate-pulse rounded-md bg-[var(--surface-secondary)]" />
                              <div className="space-y-1.5">
                                <span className="block h-3.5 w-24 animate-pulse rounded bg-[var(--surface-secondary)]" />
                                <span className="block h-3 w-36 animate-pulse rounded bg-[var(--surface-secondary)]" />
                              </div>
                            </div>
                            <span className="h-4 w-4 animate-pulse rounded bg-[var(--surface-secondary)]" />
                          </div>
                        ))}
                      </div>
                    ) : historyError ? (
                      <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/35 p-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p role="alert" className="text-[var(--status-fail-fg)]">
                            {historyError}
                          </p>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => {
                              if (item && historyCacheKey) {
                                void loadHistoryPreview(item.id, historyCacheKey, true);
                              }
                            }}
                          >
                            Retry
                          </Button>
                        </div>
                        <p className="text-[var(--text-secondary)]">
                          Current revision:{" "}
                          <span className="font-medium text-[var(--text-primary)]">
                            Version {item.current_version}
                          </span>
                          .
                        </p>
                      </div>
                    ) : cachedHistory && cachedHistory.rows.length > 0 ? (
                      <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]">
                        {cachedHistory.rows.slice(0, 5).map((row) => {
                          const isCurrent = row.version === item.current_version;
                          const templateNote = formatDrawerTemplateNote(row);
                          return (
                            <Link
                              key={row.version}
                              href={`/projects/${projectId}/cases/${item.id}?version=${row.version}`}
                              onClick={() => onOpenChange(false)}
                              aria-label={`Open Version ${row.version}${isCurrent ? " (current)" : ""} in Version History`}
                              className={
                                isCurrent
                                  ? "group flex min-h-[60px] items-center justify-between gap-3 bg-[var(--primary)]/[0.06] px-4 py-3 transition-colors duration-150 hover:bg-[var(--primary)]/[0.11] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
                                  : "group flex min-h-[60px] items-center justify-between gap-3 px-4 py-3 transition-colors duration-150 hover:bg-[var(--surface-secondary)]/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ring)]"
                              }
                            >
                              <div className="flex min-w-0 items-center gap-3">
                                <span className="workbook-version-badge shrink-0">
                                  v{row.version}
                                </span>
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-medium text-[var(--text-primary)]">
                                      Version {row.version}
                                    </span>
                                    {isCurrent && (
                                      <Badge variant="emerald" className="text-[11px]">
                                        Current
                                      </Badge>
                                    )}
                                  </div>
                                  <p className="truncate text-xs tabular-nums text-[var(--text-secondary)]">
                                    {historyTimestamp(row.created_at)} UTC
                                    {templateNote ? ` · ${templateNote}` : ""}
                                  </p>
                                </div>
                              </div>
                              <ArrowRight
                                className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-[var(--text-primary)] motion-reduce:transform-none"
                                aria-hidden="true"
                              />
                            </Link>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/35 p-4 text-center text-xs text-[var(--text-secondary)]">
                        No version history records are available for this test case.
                      </div>
                    )}

                    {previousCertification ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 px-3.5 py-2.5 text-xs">
                        <span className="text-[var(--text-secondary)]">
                          Prior certified revision
                        </span>
                        <QaCaseCertificationLink
                          projectId={projectId}
                          certification={previousCertification}
                        />
                      </div>
                    ) : null}

                    <div className="flex justify-center pt-1">
                      <Link
                        href={versionHistoryHref}
                        onClick={() => onOpenChange(false)}
                        className="group inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-[var(--primary)] transition-colors duration-150 hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
                      >
                        <span>View full version history</span>
                        <ArrowRight
                          className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transform-none"
                          aria-hidden="true"
                        />
                      </Link>
                    </div>
                  </TabsContent>
                </div>
              </Tabs>

              {/* Persistent Drawer Footer */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-6 py-3.5">
                <DialogPrimitive.Close asChild>
                  <Button type="button" variant="outline" size="sm">
                    Close
                  </Button>
                </DialogPrimitive.Close>

                <div className="flex items-center gap-2">
                  {canEdit && !item.retired ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => {
                        onOpenChange(false);
                        onEdit(item);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </Button>
                  ) : null}

                  {canRun ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => {
                        onOpenChange(false);
                        onRun(item);
                      }}
                    >
                      {isRunningThisCase ? (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {isRunningThisCase ? "Running…" : "Run"}
                    </Button>
                  ) : null}
                </div>
              </div>
            </>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
