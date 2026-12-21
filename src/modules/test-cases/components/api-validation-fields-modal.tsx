"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, Layers, Plus, Sparkles, Trash2 } from "lucide-react";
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
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { SelectField } from "@/shared/components/ui/select-field";
import {
  apiValidationFieldKeys,
  apiValidationFieldLabels,
  type ApiValidationFieldKey,
  type ApiValidationFieldRule,
  type LibraryCase,
  type QaCaseApiValidationConfig,
} from "@/modules/reviews/services/qa-workflow";
import { detectPredefinedApiFieldHints } from "@/modules/test-cases/services/api-validation-hints";

const QUICK_ADD_KEYS: ApiValidationFieldKey[] = [
  "trigger_id",
  "brand_id",
  "group_id",
  "sla_policy_id",
  "ticket_form_id",
  "priority",
  "status",
  "tags",
];

interface DraftFieldRow {
  rowId: string;
  key: ApiValidationFieldKey;
  customPath: string;
  expected: string;
  match: "equals" | "contains";
}

function toDraftRows(rules: readonly ApiValidationFieldRule[]): DraftFieldRow[] {
  return rules.map((rule, idx) => ({
    rowId: `rule-${idx}-${rule.key}`,
    key: rule.key,
    customPath: rule.customPath ?? "",
    expected: rule.expected,
    match: rule.match ?? (rule.key === "tags" ? "contains" : "equals"),
  }));
}

export interface ApiValidationFieldsModalProps {
  open: boolean;
  targetCase: LibraryCase | null;
  /** Table-selected active test cases that ALSO have API validation enabled */
  selectedApiEnabledCases: LibraryCase[];
  /** All active test cases in the project that currently have API validation enabled */
  allApiEnabledCases: LibraryCase[];
  detectedSubdomain: string | null;
  busy?: boolean;
  onClose: () => void;
  onSave: (params: {
    caseIds: string[];
    config: QaCaseApiValidationConfig;
  }) => Promise<void>;
}

export function ApiValidationFieldsModal({
  open,
  targetCase,
  selectedApiEnabledCases,
  allApiEnabledCases,
  detectedSubdomain,
  busy = false,
  onClose,
  onSave,
}: ApiValidationFieldsModalProps) {
  return (
    <Dialog
      open={open && targetCase !== null}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) onClose();
      }}
    >
      {targetCase ? (
        <ApiValidationFieldsModalInner
          key={`${targetCase.id}-v${targetCase.current_version}`}
          targetCase={targetCase}
          selectedApiEnabledCases={selectedApiEnabledCases}
          allApiEnabledCases={allApiEnabledCases}
          detectedSubdomain={detectedSubdomain}
          busy={busy}
          onClose={onClose}
          onSave={onSave}
        />
      ) : null}
    </Dialog>
  );
}

function ApiValidationFieldsModalInner({
  targetCase,
  selectedApiEnabledCases,
  allApiEnabledCases,
  detectedSubdomain,
  busy,
  onClose,
  onSave,
}: Omit<ApiValidationFieldsModalProps, "open" | "targetCase"> & {
  targetCase: LibraryCase;
  busy: boolean;
}) {
  const hints = useMemo(
    () => detectPredefinedApiFieldHints(targetCase.content),
    [targetCase.content],
  );

  const initialConfig = targetCase.content.apiValidation;
  const [rows, setRows] = useState<DraftFieldRow[]>(() => {
    if (initialConfig?.fields && initialConfig.fields.length > 0) {
      return toDraftRows(initialConfig.fields);
    }
    if (hints.suggestedRules.length > 0) {
      return toDraftRows(hints.suggestedRules);
    }
    const firstKey: ApiValidationFieldKey = hints.neededKeys[0] ?? "brand_id";
    return [
      {
        rowId: "rule-initial-0",
        key: firstKey,
        customPath: "",
        expected: "",
        match: firstKey === "tags" ? "contains" : "equals",
      },
    ];
  });

  const [subdomain, setSubdomain] = useState<string>(
    initialConfig?.subdomain ?? "",
  );

  // Other selected cases with API validation enabled (excluding targetCase)
  const otherSelectedEnabled = useMemo(
    () => selectedApiEnabledCases.filter((c) => c.id !== targetCase.id),
    [selectedApiEnabledCases, targetCase.id],
  );
  // Other project cases with API validation enabled
  const otherAllEnabled = useMemo(
    () => allApiEnabledCases.filter((c) => c.id !== targetCase.id),
    [allApiEnabledCases, targetCase.id],
  );

  const [applyScope, setApplyScope] = useState<"single" | "selected" | "all_enabled">(
    "single",
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const addRow = (presetKey: ApiValidationFieldKey = "brand_id", presetExpected = "") => {
    setRows((current) => [
      ...current,
      {
        rowId: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        key: presetKey,
        customPath: "",
        expected: presetExpected,
        match: presetKey === "tags" ? "contains" : "equals",
      },
    ]);
    setLocalError(null);
  };

  const handleAutoFillSuggested = () => {
    if (hints.suggestedRules.length === 0) return;
    setRows((current) => {
      const nonEmpty = current.filter((r) => r.expected.trim().length > 0);
      const existingSigs = new Set(nonEmpty.map((r) => `${r.key}::${r.expected.trim()}`));
      const additions = toDraftRows(
        hints.suggestedRules.filter(
          (rule) => !existingSigs.has(`${rule.key}::${rule.expected.trim()}`),
        ),
      );
      return [...nonEmpty, ...additions];
    });
    setLocalError(null);
  };

  const targetIdsForScope = useMemo(() => {
    if (applyScope === "selected" && otherSelectedEnabled.length > 0) {
      return [targetCase.id, ...otherSelectedEnabled.map((c) => c.id)];
    }
    if (applyScope === "all_enabled" && otherAllEnabled.length > 0) {
      return [targetCase.id, ...otherAllEnabled.map((c) => c.id)];
    }
    return [targetCase.id];
  }, [applyScope, otherSelectedEnabled, otherAllEnabled, targetCase.id]);

  const handleSubmit = async () => {
    setLocalError(null);
    const cleanedRules: ApiValidationFieldRule[] = [];
    for (const row of rows) {
      const expected = row.expected.trim();
      if (!expected) continue;
      if (row.key === "custom") {
        const customPath = row.customPath.trim();
        if (!customPath || !/^[a-zA-Z0-9_.\[\]-]+$/.test(customPath)) {
          setLocalError("Enter a valid JSON field path for Custom Field (e.g. via.channel).");
          return;
        }
        cleanedRules.push({
          key: "custom",
          customPath,
          expected,
          match: row.match,
        });
      } else {
        cleanedRules.push({
          key: row.key,
          expected,
          match: row.match,
        });
      }
    }

    const cleanedSubdomain = subdomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//i, "")
      .split("/")[0]!
      .replace(/\.zendesk\.com$/i, "")
      .trim();
    if (cleanedSubdomain && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(cleanedSubdomain)) {
      setLocalError("Enter a valid Zendesk site name (for example: con-blinkcx1).");
      return;
    }

    setSaving(true);
    try {
      await onSave({
        caseIds: targetIdsForScope,
        config: {
          enabled: true,
          ...(cleanedSubdomain ? { subdomain: cleanedSubdomain } : {}),
          fields: cleanedRules,
        },
      });
      onClose();
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : "Unable to save predefined API fields.",
      );
    } finally {
      setSaving(false);
    }
  };

  const isDisabled = busy || saving;

  return (
    <DialogContent
      size="xl"
      className="max-h-[88dvh] w-[min(94vw,740px)] max-w-[740px] overflow-x-hidden overflow-y-auto qa-scrollbar"
    >
      <DialogHeader className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <DialogTitle>API Validation Predefined Fields</DialogTitle>
          <Badge variant="gold" className="text-[10.5px]">
            Beta
          </Badge>
        </div>
        <DialogDescription className="text-xs leading-relaxed">
          <strong className="text-[var(--text-primary)]">{targetCase.case_key}</strong> — Ticket ID
          is captured automatically upon ticket submission. Add predefined fields (such as Trigger
          ID or Brand ID) to verify on the submitted ticket. Beta results appear in a separate
          column and do not affect Pass/Fail judgement.
        </DialogDescription>
      </DialogHeader>

      <div className="min-w-0 space-y-4 pt-1">
        {/* Quick-add chips + Auto-fill from Test Data */}
        <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Quick-add predefined field:
            </span>
            {hints.suggestedRules.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isDisabled}
                onClick={handleAutoFillSuggested}
                className="h-7 text-xs"
              >
                <Sparkles className="h-3 w-3 text-[var(--gold-primary)]" aria-hidden="true" />
                Auto-fill from Test Data ({hints.suggestedRules.length})
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_ADD_KEYS.map((fieldKey) => {
              const isDetected = hints.neededKeys.includes(fieldKey);
              return (
                <button
                  key={fieldKey}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => addRow(fieldKey)}
                  className={
                    isDetected
                      ? "inline-flex items-center gap-1 rounded-full border border-[var(--primary)]/50 bg-[var(--primary)]/10 px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--primary)]/20"
                      : "inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
                  }
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  {apiValidationFieldLabels[fieldKey]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Editable Field Lines */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <Label className="text-xs font-semibold text-[var(--text-primary)]">
              Fields to verify on captured ticket
            </Label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isDisabled || rows.length >= 30}
              onClick={() => addRow("brand_id")}
              className="h-7 text-xs"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add line
            </Button>
          </div>

          {rows.length === 0 ? (
            <p className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-4 text-center text-xs text-[var(--text-muted)]">
              No extra predefined fields added — API validation will confirm that the submitted
              ticket exists in Zendesk. Click a chip above to add Trigger ID, Brand ID, or other
              checks.
            </p>
          ) : (
            <div className="space-y-2">
              {rows.map((row, idx) => (
                <div
                  key={row.rowId}
                  className="grid min-w-0 grid-cols-1 gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3 sm:grid-cols-[minmax(0,175px)_minmax(0,120px)_minmax(0,1fr)_32px] sm:items-start"
                >
                  <div className="min-w-0">
                    <SelectField
                      aria-label={`Predefined field ${idx + 1}`}
                      value={row.key}
                      disabled={isDisabled}
                      onValueChange={(val) => {
                        const nextKey = val as ApiValidationFieldKey;
                        setRows((current) =>
                          current.map((item) =>
                            item.rowId === row.rowId
                              ? {
                                  ...item,
                                  key: nextKey,
                                  match: nextKey === "tags" ? "contains" : item.match,
                                }
                              : item,
                          ),
                        );
                      }}
                      className="h-8 w-full min-w-0 text-xs"
                      options={apiValidationFieldKeys.map((k) => ({
                        value: k,
                        label: apiValidationFieldLabels[k],
                      }))}
                    />
                  </div>

                  <div className="min-w-0">
                    <SelectField
                      aria-label={`Comparison mode ${idx + 1}`}
                      value={row.match}
                      disabled={isDisabled}
                      onValueChange={(val) => {
                        const nextMatch = val === "contains" ? "contains" : "equals";
                        setRows((current) =>
                          current.map((item) =>
                            item.rowId === row.rowId ? { ...item, match: nextMatch } : item,
                          ),
                        );
                      }}
                      className="h-8 w-full min-w-0 text-xs"
                      options={[
                        { value: "equals", label: "Equals" },
                        { value: "contains", label: "Contains" },
                      ]}
                    />
                  </div>

                  <div className="flex min-w-0 flex-col gap-1.5">
                    {row.key === "custom" && (
                      <Input
                        type="text"
                        value={row.customPath}
                        disabled={isDisabled}
                        onChange={(e) => {
                          const v = e.target.value;
                          setRows((current) =>
                            current.map((item) =>
                              item.rowId === row.rowId ? { ...item, customPath: v } : item,
                            ),
                          );
                        }}
                        placeholder="JSON path (e.g. via.channel)"
                        aria-label={`Custom JSON field path ${idx + 1}`}
                        className="h-8 w-full min-w-0 font-mono text-xs"
                      />
                    )}
                    <Input
                      type="text"
                      value={row.expected}
                      disabled={isDisabled}
                      onChange={(e) => {
                        const v = e.target.value;
                        setRows((current) =>
                          current.map((item) =>
                            item.rowId === row.rowId ? { ...item, expected: v } : item,
                          ),
                        );
                      }}
                      placeholder={
                        row.key === "brand_id"
                          ? "e.g. 18624861136399"
                          : row.key === "trigger_id"
                            ? "e.g. 18627468438031"
                            : row.key === "group_id"
                              ? "e.g. 18624973870735"
                              : row.key === "priority"
                                ? "e.g. urgent"
                                : "Expected value"
                      }
                      aria-label={`Expected value ${idx + 1}`}
                      className="h-8 w-full min-w-0 text-xs"
                    />
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isDisabled}
                    aria-label={`Remove field line ${idx + 1}`}
                    onClick={() =>
                      setRows((current) => current.filter((item) => item.rowId !== row.rowId))
                    }
                    className="h-8 w-8 shrink-0 p-0 text-[var(--text-muted)] hover:text-[var(--status-fail-fg)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Optional Subdomain Override */}
        <div className="grid gap-1.5 rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/20 p-3 sm:grid-cols-[1fr_220px] sm:items-center">
          <div>
            <Label htmlFor="api-val-subdomain" className="text-xs font-medium text-[var(--text-primary)]">
              Zendesk API Site (Optional)
            </Label>
            <p className="text-[11px] text-[var(--text-muted)]">
              Auto-detected from your connected Zendesk session
              {detectedSubdomain ? ` (${detectedSubdomain}.zendesk.com)` : ""}. Override only if
              your API subdomain differs from the Help Center URL.
            </p>
          </div>
          <div className="flex items-center">
            <Input
              id="api-val-subdomain"
              type="text"
              value={subdomain}
              disabled={isDisabled}
              onChange={(e) => setSubdomain(e.target.value)}
              placeholder={detectedSubdomain ?? "con-blinkcx1"}
              className="h-8 rounded-r-none font-mono text-xs"
            />
            <span className="inline-flex h-8 shrink-0 items-center rounded-r-md border border-l-0 border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 text-[11px] text-[var(--text-muted)]">
              .zendesk.com
            </span>
          </div>
        </div>

        {/* Bulk Apply Option: Apply to selected or all API-validation-enabled test cases */}
        {(otherSelectedEnabled.length > 0 || otherAllEnabled.length > 0) && (
          <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <Layers className="h-3.5 w-3.5 text-[var(--primary)]" aria-hidden="true" />
              Apply predefined fields to multiple cases
            </div>
            <div className="space-y-1.5 text-xs">
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="radio"
                  name="api-val-apply-scope"
                  checked={applyScope === "single"}
                  disabled={isDisabled}
                  onChange={() => setApplyScope("single")}
                  className="accent-[var(--primary)]"
                />
                <span>
                  Only <strong className="text-[var(--text-primary)]">{targetCase.case_key}</strong>
                </span>
              </label>

              {otherSelectedEnabled.length > 0 && (
                <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                  <input
                    type="radio"
                    name="api-val-apply-scope"
                    checked={applyScope === "selected"}
                    disabled={isDisabled}
                    onChange={() => setApplyScope("selected")}
                    className="accent-[var(--primary)]"
                  />
                  <span>
                    Apply to all <strong className="text-[var(--text-primary)]">selected</strong>{" "}
                    test cases with API validation enabled ({otherSelectedEnabled.length + 1} cases)
                  </span>
                </label>
              )}

              {otherAllEnabled.length > 0 &&
                otherAllEnabled.length !== otherSelectedEnabled.length && (
                  <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                    <input
                      type="radio"
                      name="api-val-apply-scope"
                      checked={applyScope === "all_enabled"}
                      disabled={isDisabled}
                      onChange={() => setApplyScope("all_enabled")}
                      className="accent-[var(--primary)]"
                    />
                    <span>
                      Apply to <strong className="text-[var(--text-primary)]">all</strong> test
                      cases in project with API validation enabled ({otherAllEnabled.length + 1}{" "}
                      cases)
                    </span>
                  </label>
                )}
            </div>
          </div>
        )}

        {localError && (
          <p className="rounded-md border border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] px-3 py-2 text-xs text-[var(--status-fail-fg)]">
            {localError}
          </p>
        )}
      </div>

      <DialogFooter className="gap-2 pt-2">
        <Button type="button" variant="outline" size="sm" disabled={isDisabled} onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" size="sm" disabled={isDisabled} onClick={() => void handleSubmit()}>
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          {saving
            ? "Saving…"
            : targetIdsForScope.length > 1
              ? `Save & Apply (${targetIdsForScope.length} cases)`
              : "Save Fields"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
