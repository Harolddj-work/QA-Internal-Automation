"use client";

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  MessageSquare,
  Settings2,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { SelectField } from "@/shared/components/ui/select-field";
import { hasPotentialUnvaultedSecret } from "@/modules/test-cases/components/case-details-drawer";
import type { CaseEnvironmentVariable } from "@/modules/projects/services/project-environment-settings";
import { AdvancedExecutionPanel } from "@/modules/test-cases/components/advanced-execution-panel";
import {
  detectPredefinedApiFieldHints,
  formatApiValidationSubtext,
} from "@/modules/test-cases/services/api-validation-hints";
import { CaseTemplateDialog } from "./qa-case-templates";
import { QaCaseInputField, QaCaseTextField } from "./qa-case-text-field";
import { ConversationBuilderPanel } from "./conversation-builder-panel";
import { PreparationDetails } from "./preparation-details-view";
import {
  buildMaskedEditorState,
  buildOutgoingCaseContent,
  createDefaultConversationFromContent,
  validateConversationDraft,
  type EditableTextFieldName,
  type EditorTokenMaps,
} from "../services/case-editor-state";
import {
  matchingMethods,
  preparationLabels,
  type CaseAnalysisRequirement,
  type CasePreparation,
  type LibraryCase,
  type QaCaseApiValidationConfig,
  type QaCaseContent,
} from "@/shared/qa/qa-workflow";
import {
  collectVaultTokenIdsFromFields,
  containsSensitiveCredentials,
  credentialReviewMarker,
  formatCredentialsForDisplay,
  formatVaultPlaceholder,
  maskFieldForHiddenEditing,
  restoreHiddenMasksToTokens,
} from "@/infrastructure/security/qa-credentials";
import {
  blank,
  leftEditorFields,
  needsCredentialReview,
  rightEditorFields,
} from "./qa-case-library-helpers";

export function CaseEditor({
  projectId,
  environmentVariables,
  availableCases,
  item,
  busy,
  error,
  onCancel,
  onSave,
  preparation,
  initialFocusRequirement,
  decryptedByToken,
  isRevealing,
  onRevealTokens,
}: {
  projectId: string;
  environmentVariables: readonly CaseEnvironmentVariable[];
  availableCases: readonly LibraryCase[];
  item: LibraryCase | null;
  busy: boolean;
  error?: string;
  onCancel: () => void;
  onSave: (key: string, content: QaCaseContent, templateId?: string) => void;
  preparation?: CasePreparation | undefined;
  initialFocusRequirement?: CaseAnalysisRequirement | undefined;
  decryptedByToken: Readonly<Record<string, string>>;
  isRevealing: boolean;
  onRevealTokens: (tokens: string[], caseId?: string) => Promise<Record<string, string>>;
}) {
  const fieldId = useId();
  const baseContent = item?.content ?? blank;
  const vaultTokens = useMemo(
    () => collectVaultTokenIdsFromFields(baseContent as unknown as Record<string, unknown>),
    [baseContent],
  );

  const [initialEditorState] = useState(() => buildMaskedEditorState(baseContent));
  const [key, setKey] = useState(item?.case_key ?? "");
  const [content, setContent] = useState<QaCaseContent>(initialEditorState.maskedContent);
  const [templateId, setTemplateId] = useState<string>();
  const [tokenMaps, setTokenMaps] = useState<EditorTokenMaps>(initialEditorState.tokenMaps);
  const [showCredentials, setShowCredentials] = useState(false);
  const [overrides, setOverrides] = useState(Object.entries(baseContent.assertionMethods));

  const hasConversation = Boolean(content.conversation);
  const conversationErrors = useMemo(
    () => (content.conversation ? validateConversationDraft(content.conversation) : []),
    [content.conversation],
  );

  const [advancedOpen, setAdvancedOpen] = useState(false);

  const hasDuplicateOverride = new Set(overrides.map(([index]) => index)).size !== overrides.length;
  const hasEmptyOverrideIndex = overrides.some(([index]) => !index.trim());
  const hasAdvancedValidationError = hasDuplicateOverride || hasEmptyOverrideIndex;
  const isAdvancedExpanded = advancedOpen || hasAdvancedValidationError;

  const advancedConfiguredCount =
    (content.method !== "exact" ? 1 : 0)
    + (content.loginGroup?.trim() ? 1 : 0)
    + (content.skipReason?.trim() ? 1 : 0)
    + (overrides.length > 0 ? 1 : 0)
    + (content.dependencies?.requires?.length || content.dependencies?.outputs?.length ? 1 : 0)
    + (content.identity?.primary || content.identity?.observer ? 1 : 0)
    + (content.mutation && content.mutation.mode !== "read_only" ? 1 : 0)
    + (content.asyncVerification ? 1 : 0)
    + (content.semanticEvaluation?.enabled ? 1 : 0);

  const hasPreparationInfo = Boolean(
    preparation
    && (preparation.reasons.length > 0 || preparation.actions?.length || preparation.assertions?.length),
  );

  async function handleToggleCredentials() {
    const fields: EditableTextFieldName[] = [
      "title",
      "precondition",
      "testData",
      "steps",
      "expected",
      "loginGroup",
      "skipReason",
    ];

    if (!showCredentials) {
      let resolvedMap: Readonly<Record<string, string>> = decryptedByToken;
      if (vaultTokens.length > 0) {
        try {
          resolvedMap = await onRevealTokens(vaultTokens, item?.id);
        } catch {
          return;
        }
      }
      setContent((current) => {
        const next: QaCaseContent = { ...current };
        for (const field of fields) {
          const val = current[field];
          if (typeof val !== "string") continue;
          const withTokens = restoreHiddenMasksToTokens(val, tokenMaps[field] ?? []);
          (next as unknown as Record<string, unknown>)[field] = formatCredentialsForDisplay(
            withTokens,
            { revealed: true, decryptedByToken: resolvedMap },
          );
        }
        return next;
      });
      setShowCredentials(true);
      return;
    }

    // Re-mask known vaulted values back to `••••••••` without discarding edits to other text.
    const nextTokenMaps = { ...tokenMaps };
    setContent((current) => {
      const next: QaCaseContent = { ...current };
      for (const field of fields) {
        const val = current[field];
        if (typeof val !== "string") continue;
        let withTokens = val;
        // Replace any revealed vaulted secret value back to its placeholder before re-masking
        const entries = Object.entries(decryptedByToken)
          .filter(([token, secret]) => vaultTokens.includes(token) && secret.length > 0)
          .sort((a, b) => b[1].length - a[1].length);
        for (const [token, secret] of entries) {
          if (withTokens.includes(secret)) {
            withTokens = withTokens.split(secret).join(formatVaultPlaceholder(token));
          }
        }
        const { maskedText, tokenMap } = maskFieldForHiddenEditing(withTokens);
        (next as unknown as Record<string, unknown>)[field] = maskedText;
        nextTokenMaps[field] = tokenMap;
      }
      return next;
    });
    setTokenMaps(nextTokenMaps);
    setShowCredentials(false);
  }

  function submitCase(draftOverride?: boolean) {
    if (conversationErrors.length > 0) {
      return;
    }
    const outgoing = buildOutgoingCaseContent({
      content,
      overrides,
      showCredentials,
      tokenMaps,
      draftOverride,
    });
    onSave(key, outgoing, templateId);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitCase();
  }

  return (
    <form
      onSubmit={submit}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* Persistent Modal Header */}
      <DialogHeader className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-6 py-4 pr-12">
        <div className="flex flex-wrap items-center gap-2.5">
          <DialogTitle className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
            {item ? "Edit Case" : "Add Case"}
          </DialogTitle>
          {item && (
            <>
              <span className="workbook-case-badge">{item.case_key}</span>
              <span className="workbook-version-badge">v{item.current_version}</span>
            </>
          )}
        </div>
        <DialogDescription className="text-xs text-[var(--text-secondary)]">
          {item
            ? "Saving creates a new version in the project library while keeping version history intact."
            : "Create a custom test case for this project."}
        </DialogDescription>
      </DialogHeader>

      {/* Single Scrollable Dialog Body */}
      <div className="qa-scrollbar min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="space-y-5">
          <CaseTemplateDialog
            projectId={projectId}
            disabled={busy || isRevealing}
            editContext={item ? {
              content: { ...content, assertionMethods: Object.fromEntries(overrides) },
              knownSecrets: Object.values(decryptedByToken),
            } : undefined}
            onApply={(changes, sourceId) => {
              setTemplateId(sourceId);
              setContent(current => ({ ...current, ...changes }));
              if (!item || changes.expected !== undefined) setOverrides([]);
              setTokenMaps(current => ({
                ...current,
                ...Object.fromEntries(Object.keys(changes).filter(field => field !== "method").map(field => [field, []])),
              }));
            }}
          />
          {/* Compact Credential Protection Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/55 px-3.5 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-2 text-[var(--text-secondary)]">
              <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--gold-primary)]" aria-hidden="true" />
              <span className="leading-snug">
                {vaultTokens.length > 0
                  ? `${vaultTokens.length} encrypted ${vaultTokens.length === 1 ? "credential is" : "credentials are"} stored in the vault and masked by default.`
                  : "Inline passwords, API keys, and tokens are automatically extracted and encrypted on save."}
              </span>
            </div>
            {vaultTokens.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 shrink-0 text-xs"
                disabled={isRevealing || busy}
                onClick={() => void handleToggleCredentials()}
              >
                {showCredentials ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    Hide Credentials
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    {isRevealing ? "Loading…" : "Show Credentials"}
                  </>
                )}
              </Button>
            )}
          </div>

          {error && (
            <Alert variant="destructive" role="alert">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {needsCredentialReview(content) && (
            <Alert variant="warning">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>
                Review fields marked <code className="font-mono text-xs">{credentialReviewMarker}</code>. Replace the marked value
                with the credential (it will be automatically encrypted in the vault on save) or a
                supported runtime placeholder before clearing the draft status.
              </AlertDescription>
            </Alert>
          )}

          {preparation && hasPreparationInfo && (
            <details className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/35 px-3.5 py-2.5 text-sm">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-[var(--text-secondary)] select-none">
                <span>Preparation notes</span>
                <Badge variant={preparation.status === "READY" ? "emerald" : "gold"}>
                  {preparationLabels[preparation.status]}
                </Badge>
              </summary>
              <div className="mt-3 border-t border-[var(--border-subtle)] pt-3">
                <PreparationDetails preparation={preparation} />
              </div>
            </details>
          )}

          {/* Case Information Row + Template Integration */}
          <section aria-label="Case information" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Case Information
              </h3>
              <CaseTemplateDialog
                projectId={projectId}
                disabled={busy || isRevealing}
                editContext={item ? {
                  content: { ...content, assertionMethods: Object.fromEntries(overrides) },
                  knownSecrets: Object.values(decryptedByToken),
                } : undefined}
                onApply={(changes, sourceId) => {
                  setTemplateId(sourceId);
                  setContent(current => ({ ...current, ...changes }));
                  if (!item || changes.expected !== undefined) setOverrides([]);
                  setTokenMaps(current => ({
                    ...current,
                    ...Object.fromEntries(Object.keys(changes).filter(field => field !== "method").map(field => [field, []])),
                  }));
                }}
              />
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[minmax(180px,240px)_minmax(0,1fr)]">
              <div className="space-y-1.5">
                <Label htmlFor={`${fieldId}-case-key`} className="text-xs font-medium text-[var(--text-secondary)]">
                  Case ID
                </Label>
                <Input
                  id={`${fieldId}-case-key`}
                  required
                  maxLength={150}
                  readOnly={Boolean(item)}
                  className={item ? "bg-[var(--surface-secondary)]/60 font-mono text-xs text-[var(--text-secondary)]" : "font-mono text-xs"}
                  value={key}
                  onChange={(event) => setKey(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${fieldId}-title`} className="text-xs font-medium text-[var(--text-secondary)]">
                  Title
                </Label>
                <Input
                  id={`${fieldId}-title`}
                  required
                  maxLength={240}
                  value={content.title}
                  onChange={(event) =>
                    setContent((current) => ({ ...current, title: event.target.value }))
                  }
                />
              </div>
            </div>
          </section>

          {/* Test Case Definition */}
          <section aria-label="Test case definition" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {hasConversation ? "Chat Conversation" : "Test Case Definition"}
                </h3>
                {hasConversation && content.conversation && (
                  <Badge variant="default">
                    {content.conversation.turns.length}{" "}
                    {content.conversation.turns.length === 1 ? "message" : "messages"}
                  </Badge>
                )}
              </div>
              {!hasConversation && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  disabled={busy || isRevealing}
                  onClick={() =>
                    setContent((current) => ({
                      ...current,
                      conversation: createDefaultConversationFromContent(
                        current,
                        Object.fromEntries(overrides),
                      ),
                    }))
                  }
                >
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  Chat Builder
                </Button>
              )}
            </div>

            {hasConversation && content.conversation ? (
              <div className="space-y-4">
                <QaCaseTextField
                  id={`${fieldId}-precondition`}
                  label="Preconditions"
                  rows={2}
                  textareaClassName="min-h-[60px]"
                  maxLength={4000}
                  value={content.precondition}
                  required={false}
                  maskedCount={showCredentials ? 0 : tokenMaps.precondition?.length ?? 0}
                  variables={environmentVariables.filter((variable) => !variable.credential)}
                  busy={busy}
                  onValueChange={(value) =>
                    setContent((current) => ({ ...current, precondition: value }))
                  }
                />
                <ConversationBuilderPanel
                  conversation={content.conversation}
                  caseContent={content}
                  analysis={preparation?.analysis}
                  initialFocusRequirement={initialFocusRequirement}
                  environmentVariables={environmentVariables}
                  disabled={busy || isRevealing}
                  onChange={(nextConv) =>
                    setContent((current) => ({ ...current, conversation: nextConv }))
                  }
                  onDisableBuilder={() =>
                    setContent((current) => {
                      const next = { ...current };
                      delete next.conversation;
                      return next;
                    })
                  }
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                {/* Left Column: Preconditions + Test Data */}
                <div className="min-w-0 space-y-4">
                  {leftEditorFields.map(([field, label, limit, rows, heightClass]) => (
                    <QaCaseTextField
                      key={field}
                      id={`${fieldId}-${field}`}
                      label={label}
                      rows={rows}
                      textareaClassName={heightClass}
                      maxLength={limit}
                      value={content[field]}
                      required={!content.draft && !content.skipReason?.trim() && field !== "testData"}
                      maskedCount={showCredentials ? 0 : tokenMaps[field]?.length ?? 0}
                      variables={field === "testData"
                        ? environmentVariables
                        : environmentVariables.filter((variable) => !variable.credential)}
                      busy={busy}
                      onValueChange={(value) => setContent((current) => ({ ...current, [field]: value }))}
                    />
                  ))}
                </div>

                {/* Right Column: Test Steps + Expected Result */}
                <div className="min-w-0 space-y-4">
                  {rightEditorFields.map(([field, label, limit, rows, heightClass]) => (
                    <QaCaseTextField
                      key={field}
                      id={`${fieldId}-${field}`}
                      label={label}
                      rows={rows}
                      textareaClassName={heightClass}
                      maxLength={limit}
                      value={content[field]}
                      required={!content.draft && !content.skipReason?.trim()}
                      maskedCount={showCredentials ? 0 : tokenMaps[field]?.length ?? 0}
                      variables={field === "steps"
                        ? environmentVariables
                        : environmentVariables.filter((variable) => !variable.credential)}
                      busy={busy}
                      onValueChange={(value) => setContent((current) => ({ ...current, [field]: value }))}
                    />
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Collapsible Advanced Settings */}
          <section
            aria-label="Advanced settings"
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)]"
          >
            <button
              type="button"
              aria-expanded={isAdvancedExpanded}
              aria-controls={`${fieldId}-advanced-panel`}
              onClick={() => setAdvancedOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-secondary)]/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]/40 rounded-lg"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <Settings2 className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-[var(--text-primary)]">
                      Advanced
                    </span>
                    {advancedConfiguredCount > 0 && (
                      <Badge variant="default">
                        {advancedConfiguredCount} configured
                      </Badge>
                    )}
                    {hasDuplicateOverride && (
                      <Badge variant="gold">Duplicate override</Badge>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-muted)]">
                    Matching method, login dependency group, skip reason, and assertion overrides
                  </p>
                </div>
              </div>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${isAdvancedExpanded ? "rotate-180" : ""
                  }`}
                aria-hidden="true"
              />
            </button>

            {isAdvancedExpanded && (
              <div
                id={`${fieldId}-advanced-panel`}
                className="space-y-4 border-t border-[var(--border-subtle)] px-4 py-4"
              >
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium text-[var(--text-secondary)]">
                      Default matching method
                    </span>
                    <SelectField
                      aria-label="Default matching method"
                      value={content.method}
                      onValueChange={(next) =>
                        setContent((current) => ({
                          ...current,
                          method: next as QaCaseContent["method"],
                        }))
                      }
                      options={matchingMethods.map((method) => ({
                        value: method,
                        label: method,
                      }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${fieldId}-login-group`} className="text-xs font-medium text-[var(--text-secondary)]">
                      Login dependency group (optional)
                    </Label>
                    <Input
                      id={`${fieldId}-login-group`}
                      maxLength={100}
                      placeholder="Same value for cases that depend on the same login"
                      value={content.loginGroup ?? ""}
                      onChange={(event) =>
                        setContent((current) => ({ ...current, loginGroup: event.target.value }))
                      }
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${fieldId}-skip-reason`} className="text-xs font-medium text-[var(--text-secondary)]">
                    Reason to skip this case during execution (optional)
                  </Label>
                  <Input
                    id={`${fieldId}-skip-reason`}
                    maxLength={1000}
                    value={content.skipReason ?? ""}
                    onChange={(event) =>
                      setContent((current) => ({ ...current, skipReason: event.target.value }))
                    }
                  />
                </div>

                <fieldset className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5">
                  <legend className="px-1 text-xs font-semibold text-[var(--text-primary)]">
                    Assertion overrides
                  </legend>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Matching methods apply to text, value, and URL assertions. Visibility and element-state
                    checks keep their own behavior.
                  </p>
                  {hasDuplicateOverride && (
                    <p role="alert" className="text-xs text-[var(--status-fail-fg)]">
                      Each assertion override must use a unique assertion number.
                    </p>
                  )}
                  {overrides.map(([index, method], row) => (
                    <div className="flex flex-wrap items-center gap-2" key={row}>
                      <Input
                        className="w-28"
                        type="number"
                        min={1}
                        max={99}
                        required
                        aria-label="Assertion number"
                        placeholder="#"
                        value={index}
                        onChange={(event) =>
                          setOverrides((current) =>
                            current.map((entry, i) => (i === row ? [event.target.value, entry[1]] : entry)),
                          )
                        }
                      />
                      <SelectField
                        className="w-36"
                        aria-label="Assertion matching method"
                        value={method}
                        onValueChange={(next) =>
                          setOverrides((current) =>
                            current.map((entry, i) =>
                              i === row
                                ? [entry[0], next as QaCaseContent["method"]]
                                : entry,
                            ),
                          )
                        }
                        options={matchingMethods.map((option) => ({
                          value: option,
                          label: option,
                        }))}
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setOverrides((current) => current.filter((_, i) => i !== row))}
                      >
                        Remove Override
                      </Button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={overrides.length >= 99}
                    onClick={() => setOverrides((current) => [...current, ["", "exact"]])}
                  >
                    Add Override
                  </Button>
                </fieldset>

                <AdvancedExecutionPanel
                  content={content}
                  currentCaseKey={key}
                  availableCases={availableCases}
                  onChange={(patch) =>
                    setContent((current) => {
                      const next = { ...current, ...patch };
                      if (patch.dependencies === undefined && "dependencies" in patch) delete next.dependencies;
                      if (patch.identity === undefined && "identity" in patch) delete next.identity;
                      if (patch.mutation === undefined && "mutation" in patch) delete next.mutation;
                      if (patch.asyncVerification === undefined && "asyncVerification" in patch) delete next.asyncVerification;
                      if (patch.semanticEvaluation === undefined && "semanticEvaluation" in patch) delete next.semanticEvaluation;
                      return next;
                    })
                  }
                />
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Persistent Modal Footer */}
      <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-6 py-3.5 sm:justify-between">
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-[var(--text-primary)] select-none">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
            checked={content.draft}
            onChange={(event) => {
              const draft = event.currentTarget.checked;
              setContent((current) => ({ ...current, draft }));
            }}
          />
          <span>Save as draft</span>
        </label>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          {content.draft && !needsCredentialReview(content) && (
            <Button
              type="button"
              disabled={busy || hasDuplicateOverride || conversationErrors.length > 0}
              onClick={() => submitCase(false)}
            >
              {busy ? "Saving…" : "Save & Mark Ready"}
            </Button>
          )}
          <Button
            type="submit"
            variant={content.draft && !needsCredentialReview(content) ? "outline" : "default"}
            disabled={busy || hasDuplicateOverride || conversationErrors.length > 0}
          >
            {busy
              ? "Saving…"
              : content.draft
                ? "Save Draft"
                : item
                  ? "Save Case"
                  : "Add Case"}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

