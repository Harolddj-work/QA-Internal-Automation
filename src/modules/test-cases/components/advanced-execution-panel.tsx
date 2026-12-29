"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { SelectField } from "@/shared/components/ui/select-field";
import type { DependencyConfig } from "../../../../apps/worker/src/qa/dependencies.ts";
import type { CaseIdentityConfig } from "../../../../apps/worker/src/qa/identities.ts";
import {
  cleanupPolicies,
  mutationModes,
  type CaseMutationConfig,
  type CleanupPolicy,
  type MutationMode,
} from "../../../../apps/worker/src/qa/mutations.ts";
import {
  asyncApprovedFields,
  asyncVerificationSources,
  type AsyncApprovedField,
  type AsyncVerificationSource,
  type CaseAsyncVerificationConfig,
} from "../../../../apps/worker/src/qa/async-verification.ts";
import {
  browserSemanticMethods,
  type BrowserSemanticMethod,
  type CaseSemanticEvaluationConfig,
} from "../../../../apps/worker/src/qa/browser-semantic-schema.ts";
import type { LibraryCase, QaCaseContent } from "@/modules/reviews/services/qa-workflow";

const OUTPUT_SOURCE_TYPES = {
  correlation: "string",
  attempt: "number",
  passed: "boolean",
  ticketId: "identifier",
  origin: "url",
  receipt: "json",
  fixtureId: "identifier",
  fixtureName: "string",
  parentId: "identifier",
  recordStatus: "string",
  mutationReceipt: "json",
  extractedValue: "string",
} as const;

type OutputSourceKey = keyof typeof OUTPUT_SOURCE_TYPES;

export function AdvancedExecutionPanel({
  content,
  currentCaseKey,
  availableCases,
  onChange,
}: {
  content: QaCaseContent;
  currentCaseKey: string;
  availableCases: readonly LibraryCase[];
  onChange: (
    patch: Partial<Pick<QaCaseContent, "dependencies" | "identity" | "mutation" | "asyncVerification" | "semanticEvaluation">>,
  ) => void;
}) {
  const deps: DependencyConfig = content.dependencies ?? {};
  const requires = deps.requires ?? [];
  const outputs = deps.outputs ?? [];
  const identity: CaseIdentityConfig = content.identity ?? {};
  const mutation: CaseMutationConfig | undefined = content.mutation;
  const asyncCfg: CaseAsyncVerificationConfig | undefined = content.asyncVerification;
  const semCfg: CaseSemanticEvaluationConfig | undefined = content.semanticEvaluation;

  const selectablePrereqs = availableCases.filter(
    (c) => !c.retired && c.case_key.trim().toLowerCase() !== currentCaseKey.trim().toLowerCase(),
  );

  const updateDeps = (next: DependencyConfig) => {
    const cleanReq = next.requires?.length ? next.requires : undefined;
    const cleanOut = next.outputs?.length ? next.outputs : undefined;
    if (!cleanReq && !cleanOut) {
      onChange({ dependencies: undefined });
      return;
    }
    onChange({
      dependencies: {
        ...(cleanReq ? { requires: cleanReq } : {}),
        ...(cleanOut ? { outputs: cleanOut } : {}),
      },
    });
  };

  const updateIdentity = (patch: Partial<CaseIdentityConfig>) => {
    const merged: CaseIdentityConfig = { ...identity, ...patch };
    const cleaned: CaseIdentityConfig = {
      ...(merged.primary?.trim() ? { primary: merged.primary.trim() } : {}),
      ...(merged.observer?.trim() ? { observer: merged.observer.trim() } : {}),
      ...(merged.domain?.trim() ? { domain: merged.domain.trim() } : {}),
      ...(merged.observerCheck ? { observerCheck: merged.observerCheck } : {}),
    };
    onChange({
      identity: Object.keys(cleaned).length > 0 ? cleaned : undefined,
    });
  };

  const updateMutation = (nextMode: MutationMode | "") => {
    if (!nextMode || nextMode === "read_only") {
      onChange({ mutation: undefined });
      return;
    }
    onChange({
      mutation: {
        mode: nextMode,
        resourceType: mutation?.resourceType || "record",
        ...(mutation?.uniqueNamePrefix ? { uniqueNamePrefix: mutation.uniqueNamePrefix } : {}),
        requiresOwnershipVerification: mutation?.requiresOwnershipVerification ?? true,
        reconcileOnUncertainOutcome: mutation?.reconcileOnUncertainOutcome ?? true,
        cleanup: mutation?.cleanup ?? { policy: "defer_until_dependents_complete", verifyRestoration: true },
      },
    });
  };

  return (
    <div className="space-y-4">
      {/* Dependencies & Runtime Outputs (G2) */}
      <fieldset className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5">
        <legend className="px-1 text-xs font-semibold text-[var(--text-primary)]">
          Dependencies &amp; Runtime Outputs
        </legend>
        <p className="text-xs text-[var(--text-secondary)]">
          Pin prerequisite cases and versions, declare validated runtime outputs, and bind typed inputs to exact assertions.
        </p>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">Prerequisites</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const first = selectablePrereqs[0];
                const nextReq = [
                  ...requires,
                  {
                    caseKey: first?.case_key ?? "",
                    version: first?.current_version ?? 1,
                  },
                ];
                updateDeps({ ...deps, requires: nextReq });
              }}
            >
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Add prerequisite
            </Button>
          </div>
          {requires.map((req, idx) => (
            <div key={idx} className="grid grid-cols-1 gap-2 rounded-md border border-[var(--border-subtle)] p-2.5 md:grid-cols-12">
              <div className="md:col-span-5">
                <Label className="text-[11px] text-[var(--text-muted)]">Prerequisite Case Key</Label>
                {selectablePrereqs.length > 0 ? (
                  <SelectField
                    aria-label="Prerequisite case"
                    value={req.caseKey}
                    onValueChange={(val) => {
                      const match = selectablePrereqs.find((c) => c.case_key === val);
                      const nextReq = requires.map((entry, i) =>
                        i === idx
                          ? { ...entry, caseKey: val, version: match?.current_version ?? entry.version }
                          : entry,
                      );
                      updateDeps({ ...deps, requires: nextReq });
                    }}
                    options={[
                      ...(req.caseKey && !selectablePrereqs.some((c) => c.case_key === req.caseKey)
                        ? [{ value: req.caseKey, label: req.caseKey }]
                        : []),
                      ...selectablePrereqs.map((c) => ({
                        value: c.case_key,
                        label: `${c.case_key} (v${c.current_version})`,
                      })),
                    ]}
                  />
                ) : (
                  <Input
                    placeholder="e.g. REG-S5-003"
                    value={req.caseKey}
                    onChange={(e) => {
                      const nextReq = requires.map((entry, i) =>
                        i === idx ? { ...entry, caseKey: e.target.value } : entry,
                      );
                      updateDeps({ ...deps, requires: nextReq });
                    }}
                  />
                )}
              </div>
              <div className="md:col-span-2">
                <Label className="text-[11px] text-[var(--text-muted)]">Pinned v#</Label>
                <Input
                  type="number"
                  min={1}
                  value={req.version}
                  onChange={(e) => {
                    const parsed = Math.max(1, Number.parseInt(e.target.value, 10) || 1);
                    const nextReq = requires.map((entry, i) =>
                      i === idx ? { ...entry, version: parsed } : entry,
                    );
                    updateDeps({ ...deps, requires: nextReq });
                  }}
                />
              </div>
              <div className="md:col-span-4">
                <Label className="text-[11px] text-[var(--text-muted)]">Bind output to assertion # (optional)</Label>
                <div className="flex gap-1.5">
                  <Input
                    placeholder="outputName"
                    value={req.inputs?.[0]?.output ?? ""}
                    onChange={(e) => {
                      const outName = e.target.value.trim();
                      const nextReq = requires.map((entry, i) =>
                        i === idx
                          ? {
                              ...entry,
                              inputs: outName
                                ? [{ output: outName, type: "string" as const, assertion: entry.inputs?.[0]?.assertion ?? 1 }]
                                : undefined,
                            }
                          : entry,
                      );
                      updateDeps({ ...deps, requires: nextReq });
                    }}
                  />
                  <Input
                    className="w-16"
                    type="number"
                    min={1}
                    max={99}
                    placeholder="#"
                    value={req.inputs?.[0]?.assertion ?? ""}
                    onChange={(e) => {
                      const num = Number.parseInt(e.target.value, 10);
                      const existingOut = req.inputs?.[0]?.output;
                      if (!existingOut) return;
                      const nextReq = requires.map((entry, i) =>
                        i === idx
                          ? {
                              ...entry,
                              inputs: [{ output: existingOut, type: "string" as const, ...(Number.isInteger(num) && num >= 1 ? { assertion: num } : {}) }],
                            }
                          : entry,
                      );
                      updateDeps({ ...deps, requires: nextReq });
                    }}
                  />
                </div>
              </div>
              <div className="flex items-end justify-end md:col-span-1">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Remove prerequisite"
                  onClick={() => updateDeps({ ...deps, requires: requires.filter((_, i) => i !== idx) })}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">Declared Runtime Outputs</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const nextOut = [
                  ...outputs,
                  { name: `output_${outputs.length + 1}`, source: "extractedValue" as const, type: "string" as const },
                ];
                updateDeps({ ...deps, outputs: nextOut });
              }}
            >
              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Add output
            </Button>
          </div>
          {outputs.map((out, idx) => (
            <div key={idx} className="flex flex-wrap items-center gap-2">
              <Input
                className="w-44"
                placeholder="outputName"
                value={out.name}
                onChange={(e) => {
                  const nextOut = outputs.map((entry, i) =>
                    i === idx ? { ...entry, name: e.target.value } : entry,
                  );
                  updateDeps({ ...deps, outputs: nextOut });
                }}
              />
              <SelectField
                className="w-44"
                aria-label="Output source"
                value={out.source}
                onValueChange={(src) => {
                  const source = src as OutputSourceKey;
                  const type = OUTPUT_SOURCE_TYPES[source];
                  const nextOut = outputs.map((entry, i) =>
                    i === idx ? { ...entry, source, type } : entry,
                  );
                  updateDeps({ ...deps, outputs: nextOut });
                }}
                options={Object.keys(OUTPUT_SOURCE_TYPES).map((src) => ({
                  value: src,
                  label: `${src} (${OUTPUT_SOURCE_TYPES[src as OutputSourceKey]})`,
                }))}
              />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label="Remove output"
                onClick={() => updateDeps({ ...deps, outputs: outputs.filter((_, i) => i !== idx) })}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>
      </fieldset>

      {/* Authorized Execution Identities (G3) */}
      <fieldset className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5">
        <legend className="px-1 text-xs font-semibold text-[var(--text-primary)]">
          Authorized Execution Identities
        </legend>
        <p className="text-xs text-[var(--text-secondary)]">
          Assign authorized connection aliases (e.g. primary creator and secondary observer). Leave blank for the default connection.
        </p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="space-y-1">
            <Label className="text-xs text-[var(--text-secondary)]">Primary Identity Alias</Label>
            <Input
              placeholder="default"
              value={identity.primary ?? ""}
              onChange={(e) => updateIdentity({ primary: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-[var(--text-secondary)]">Observer Identity Alias</Label>
            <Input
              placeholder="optional secondary alias"
              value={identity.observer ?? ""}
              onChange={(e) => updateIdentity({ observer: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-[var(--text-secondary)]">Target Domain (optional)</Label>
            <Input
              placeholder="subdomain.zendesk.com"
              value={identity.domain ?? ""}
              onChange={(e) => updateIdentity({ domain: e.target.value })}
            />
          </div>
        </div>
        {identity.observer?.trim() && (
          <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-2.5">
            <span className="block text-xs font-medium text-[var(--text-secondary)]">
              Observer Visibility / Privacy Check (optional)
            </span>
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-[11px] text-[var(--text-muted)]">Observer Navigation URL</Label>
                <Input
                  placeholder="https://subdomain.zendesk.com/qa/conversations"
                  value={identity.observerCheck?.url ?? ""}
                  onChange={(e) => {
                    const url = e.target.value;
                    if (!url.trim() && !identity.observerCheck?.locator.value && !identity.observerCheck?.workspaceReadySelector) {
                      updateIdentity({ observerCheck: undefined });
                      return;
                    }
                    updateIdentity({
                      observerCheck: {
                        url,
                        locator: identity.observerCheck?.locator ?? { strategy: "text", value: "" },
                        expect: identity.observerCheck?.expect ?? "absent",
                        workspaceReadySelector: identity.observerCheck?.workspaceReadySelector ?? "#workspace-root",
                      },
                    });
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] text-[var(--text-muted)]">Workspace Ready CSS Selector</Label>
                <Input
                  placeholder="#workspace-root"
                  value={identity.observerCheck?.workspaceReadySelector ?? ""}
                  onChange={(e) =>
                    updateIdentity({
                      observerCheck: {
                        url: identity.observerCheck?.url ?? "",
                        locator: identity.observerCheck?.locator ?? { strategy: "text", value: "" },
                        expect: identity.observerCheck?.expect ?? "absent",
                        workspaceReadySelector: e.target.value,
                      },
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] text-[var(--text-muted)]">Target Text / Locator Value</Label>
                <Input
                  placeholder="Exact private item name"
                  value={identity.observerCheck?.locator.value ?? ""}
                  onChange={(e) =>
                    updateIdentity({
                      observerCheck: {
                        url: identity.observerCheck?.url ?? "",
                        locator: {
                          strategy: identity.observerCheck?.locator.strategy ?? "text",
                          value: e.target.value,
                        },
                        expect: identity.observerCheck?.expect ?? "absent",
                        workspaceReadySelector: identity.observerCheck?.workspaceReadySelector ?? "#workspace-root",
                      },
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] text-[var(--text-muted)]">Expected Visibility</Label>
                <SelectField
                  aria-label="Observer expected visibility"
                  value={identity.observerCheck?.expect ?? "absent"}
                  onValueChange={(val) =>
                    updateIdentity({
                      observerCheck: {
                        url: identity.observerCheck?.url ?? "",
                        locator: identity.observerCheck?.locator ?? { strategy: "text", value: "" },
                        expect: val as "absent" | "visible",
                        workspaceReadySelector: identity.observerCheck?.workspaceReadySelector ?? "#workspace-root",
                      },
                    })
                  }
                  options={[
                    { value: "absent", label: "absent (private)" },
                    { value: "visible", label: "visible (shared)" },
                  ]}
                />
              </div>
            </div>
          </div>
        )}
      </fieldset>

      {/* Safe Mutation & Cleanup Policy (G4) */}
      <fieldset className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5">
        <legend className="px-1 text-xs font-semibold text-[var(--text-primary)]">
          Mutation &amp; Cleanup Policy
        </legend>
        <p className="text-xs text-[var(--text-secondary)]">
          Declare state-changing operations so the runner enforces ownership checks, disables unsafe automatic retries, and defers cleanup until dependent cases finish.
        </p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="space-y-1">
            <Label className="text-xs text-[var(--text-secondary)]">Operation Mode</Label>
            <SelectField
              aria-label="Mutation mode"
              value={mutation?.mode ?? "read_only"}
              onValueChange={(val) => updateMutation(val as MutationMode)}
              options={mutationModes.map((m) => ({ value: m, label: m }))}
            />
          </div>
          {mutation && mutation.mode !== "read_only" && (
            <>
              <div className="space-y-1">
                <Label className="text-xs text-[var(--text-secondary)]">Resource Type</Label>
                <Input
                  placeholder="e.g. private_filter, hierarchy, topic"
                  value={mutation.resourceType ?? ""}
                  onChange={(e) =>
                    onChange({
                      mutation: { ...mutation, resourceType: e.target.value },
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-[var(--text-secondary)]">Cleanup Policy</Label>
                <SelectField
                  aria-label="Cleanup policy"
                  value={mutation.cleanup?.policy ?? "defer_until_dependents_complete"}
                  onValueChange={(val) =>
                    onChange({
                      mutation: {
                        ...mutation,
                        cleanup: { policy: val as CleanupPolicy, verifyRestoration: true },
                      },
                    })
                  }
                  options={cleanupPolicies.map((p) => ({ value: p, label: p }))}
                />
              </div>
            </>
          )}
        </div>
      </fieldset>

      {/* Asynchronous Verification (G6) */}
      <fieldset className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5">
        <legend className="px-1 text-xs font-semibold text-[var(--text-primary)]">
          Verification (Async Polling)
        </legend>
        <p className="text-xs text-[var(--text-secondary)]">
          Optionally poll an approved read-only verification adapter for delayed backend state transitions (e.g. topic classification).
        </p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="space-y-1">
            <Label className="text-xs text-[var(--text-secondary)]">Verification Source</Label>
            <SelectField
              aria-label="Verification source"
              value={asyncCfg?.source ?? "none"}
              onValueChange={(val) => {
                if (val === "none") {
                  onChange({ asyncVerification: undefined });
                  return;
                }
                onChange({
                  asyncVerification: {
                    source: val as AsyncVerificationSource,
                    target: asyncCfg?.target ?? "ticket_state",
                    expectedField: asyncCfg?.expectedField ?? "status",
                    expectedState: asyncCfg?.expectedState ?? "open",
                    match: asyncCfg?.match ?? "exact",
                    pollIntervalMs: asyncCfg?.pollIntervalMs ?? 2000,
                    maxWaitMs: asyncCfg?.maxWaitMs ?? 30000,
                    maxAttempts: asyncCfg?.maxAttempts ?? 15,
                    missingDataPolicy: asyncCfg?.missingDataPolicy ?? "retry_until_timeout",
                  },
                });
              }}
              options={[
                { value: "none", label: "Disabled" },
                ...asyncVerificationSources.map((s) => ({ value: s, label: s })),
              ]}
            />
          </div>
          {asyncCfg && (
            <>
              <div className="space-y-1">
                <Label className="text-xs text-[var(--text-secondary)]">Expected Field</Label>
                <SelectField
                  aria-label="Expected field"
                  value={asyncCfg.expectedField}
                  onValueChange={(val) =>
                    onChange({
                      asyncVerification: { ...asyncCfg, expectedField: val as AsyncApprovedField },
                    })
                  }
                  options={asyncApprovedFields.map((f) => ({ value: f, label: f }))}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-[var(--text-secondary)]">Expected State</Label>
                <Input
                  placeholder="e.g. FCR - Credit Card"
                  value={asyncCfg.expectedState}
                  onChange={(e) =>
                    onChange({
                      asyncVerification: { ...asyncCfg, expectedState: e.target.value },
                    })
                  }
                />
              </div>
            </>
          )}
        </div>
      </fieldset>

      {/* Semantic Evaluation (G7) */}
      <fieldset className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5">
        <legend className="px-1 text-xs font-semibold text-[var(--text-primary)]">
          Evaluation (Semantic / Hybrid)
        </legend>
        <p className="text-xs text-[var(--text-secondary)]">
          Evaluate AI-generated browser text using deterministic hard checks plus optional semantic similarity. Thresholds remain uncalibrated until formal QA calibration.
        </p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="space-y-1">
            <Label className="text-xs text-[var(--text-secondary)]">Evaluation Method</Label>
            <SelectField
              aria-label="Evaluation method"
              value={semCfg?.enabled ? semCfg.method : "disabled"}
              onValueChange={(val) => {
                if (val === "disabled") {
                  onChange({ semanticEvaluation: undefined });
                  return;
                }
                onChange({
                  semanticEvaluation: {
                    enabled: true,
                    locator: semCfg?.locator ?? { strategy: "css", value: "#generated-output" },
                    method: val as BrowserSemanticMethod,
                    referenceAnswer: semCfg?.referenceAnswer ?? "",
                    maxCaptureChars: semCfg?.maxCaptureChars ?? 2000,
                    thresholds: semCfg?.thresholds ?? { passMin: 85, reviewMin: 65, calibrated: false },
                  },
                });
              }}
              options={[
                { value: "disabled", label: "Disabled" },
                ...browserSemanticMethods.map((m) => ({ value: m, label: m })),
              ]}
            />
          </div>
          {semCfg?.enabled && (
            <>
              <div className="space-y-1">
                <Label className="text-xs text-[var(--text-secondary)]">Target CSS Selector</Label>
                <Input
                  placeholder="#generated-summary"
                  value={semCfg.locator.value}
                  onChange={(e) =>
                    onChange({
                      semanticEvaluation: {
                        ...semCfg,
                        locator: { ...semCfg.locator, strategy: "css", value: e.target.value },
                      },
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-[var(--text-secondary)]">Approved Reference Answer</Label>
                <Input
                  placeholder="Expected meaning or summary"
                  value={semCfg.referenceAnswer ?? ""}
                  onChange={(e) =>
                    onChange({
                      semanticEvaluation: { ...semCfg, referenceAnswer: e.target.value },
                    })
                  }
                />
              </div>
            </>
          )}
        </div>
      </fieldset>
    </div>
  );
}
