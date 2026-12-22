"use client";

import { useId, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Plus,
  Settings2,
  Trash2,
} from "lucide-react";
import type { CaseEnvironmentVariable } from "@/modules/projects/services/project-environment-settings";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { SelectField } from "@/shared/components/ui/select-field";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/shared/components/ui/tabs";
import { Textarea } from "@/shared/components/ui/textarea";
import {
  branchAmbiguityPolicies,
  branchMatchMethods,
  conversationBranchEndTarget,
  matchingMethods,
  maxApprovedAnswers,
  maxConversationTurns,
  maxExecutedConversationTurns,
  type BranchAmbiguityPolicy,
  type BranchMatchMethod,
  type BrowserConversation,
  type ContextValidationPolicy,
  type ConversationBranchRule,
  type ConversationContextSlotDefinition,
  type ConversationContextSupply,
  type ConversationTurn,
  type MatchingMethod,
  type NluEntityExpectationValue,
  type NluExpectation,
  type NluMetadataPolicy,
} from "../../../../apps/worker/src/qa/contracts.ts";
import {
  findTurnBranchReferences,
  generateNextTurnId,
  reorderConversationTurns,
  validateConversationDraft,
} from "../services/case-editor-state";
import { BehaviorCheckEditor } from "./behavior-check-editor";

export interface ConversationBuilderPanelProps {
  conversation: BrowserConversation;
  environmentVariables?: readonly CaseEnvironmentVariable[] | undefined;
  disabled?: boolean | undefined;
  onChange: (next: BrowserConversation) => void;
  onDisableBuilder?: (() => void) | undefined;
}

interface NormalizedEntityRow {
  name: string;
  values: string[];
  presenceOnly: boolean;
  sensitive: boolean;
}

function normalizeEntities(
  entities: Record<string, NluEntityExpectationValue> | undefined,
): NormalizedEntityRow[] {
  if (!entities) return [];
  return Object.entries(entities).map(([name, raw]) => {
    if (typeof raw === "string") {
      return { name, values: [raw], presenceOnly: false, sensitive: false };
    }
    if (Array.isArray(raw)) {
      return {
        name,
        values: raw.map((v) => String(v)),
        presenceOnly: false,
        sensitive: false,
      };
    }
    const obj = raw as {
      values?: readonly string[] | undefined;
      presenceOnly?: boolean | undefined;
      sensitive?: boolean | undefined;
    };
    return {
      name,
      values: obj.values ? [...obj.values] : [],
      presenceOnly: Boolean(obj.presenceOnly),
      sensitive: Boolean(obj.sensitive),
    };
  });
}

function serializeEntities(
  rows: readonly NormalizedEntityRow[],
): Record<string, NluEntityExpectationValue> | undefined {
  if (rows.length === 0) return undefined;
  const record: Record<string, NluEntityExpectationValue> = {};
  for (const row of rows) {
    const key = row.name;
    record[key] = {
      ...(row.presenceOnly ? { presenceOnly: true } : { values: row.values }),
      ...(row.sensitive ? { sensitive: true } : {}),
    };
  }
  return record;
}

function hasStructuredMetadata(conversation: BrowserConversation): boolean {
  if (
    conversation.startTurnId
    || conversation.maxExecutedTurns !== undefined
    || conversation.multiBubbleSettleMs !== undefined
    || (conversation.contextSlots?.length ?? 0) > 0
    || conversation.contextValidation !== undefined
    || (conversation.behaviorChecks?.length ?? 0) > 0
  ) {
    return true;
  }
  return conversation.turns.some(
    (turn) =>
      Boolean(turn.nlu)
      || (turn.branches?.length ?? 0) > 0
      || Boolean(turn.defaultNextTurnId)
      || Boolean(turn.branchAmbiguityPolicy)
      || (turn.suppliesContext?.length ?? 0) > 0
      || Boolean(turn.contextValidation)
      || (turn.behaviorChecks?.length ?? 0) > 0,
  );
}

function formatTurnLabel(turn: ConversationTurn, index: number): string {
  const idPart = turn.id?.trim() ? ` — ${turn.id.trim()}` : "";
  const preview = turn.input.trim();
  const shortPreview =
    preview.length > 28 ? `${preview.slice(0, 28)}…` : preview;
  return `Turn ${index + 1}${idPart}${shortPreview ? `: ${shortPreview}` : ""}`;
}

function CommaInput({
  id,
  ariaLabel,
  value,
  placeholder,
  disabled,
  onChange,
}: {
  id?: string;
  ariaLabel?: string;
  value: readonly string[] | undefined;
  placeholder?: string;
  disabled?: boolean | undefined;
  onChange: (next: string[] | undefined) => void;
}) {
  const joined = (value ?? []).join(", ");
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <Input
      id={id}
      aria-label={ariaLabel}
      disabled={disabled}
      placeholder={placeholder}
      value={draft ?? joined}
      onFocus={() => setDraft(joined)}
      onChange={(event) => {
        const raw = event.target.value;
        setDraft(raw);
        const parsed = raw
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean);
        onChange(parsed.length > 0 ? parsed : undefined);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

const MATCH_METHOD_OPTIONS = matchingMethods.map((method) => ({
  value: method,
  label: method,
}));

const BRANCH_MATCH_OPTIONS = [
  { value: "", label: "None" },
  ...branchMatchMethods.map((method) => ({ value: method, label: method })),
];

const AMBIGUITY_POLICY_LABELS: Record<BranchAmbiguityPolicy, string> = {
  review: "Review",
  fail: "Fail",
  priority: "Priority",
};

const AMBIGUITY_POLICY_OPTIONS: readonly {
  value: BranchAmbiguityPolicy;
  label: string;
}[] = branchAmbiguityPolicies.map((value) => ({
  value,
  label: AMBIGUITY_POLICY_LABELS[value],
}));

const POLICY_OPTIONS = [
  { value: "required", label: "Required" },
  { value: "optional", label: "Optional" },
] as const;

const SUBMIT_KEY_OPTIONS = [
  { value: "", label: "Click send button" },
  { value: "Enter", label: "Press Enter" },
] as const;

const REPEAT_OVERRIDE_OPTIONS = [
  { value: "inherit", label: "Inherit" },
  { value: "enabled", label: "Enabled" },
  { value: "disabled", label: "Disabled" },
] as const;

export function ConversationBuilderPanel({
  conversation,
  environmentVariables,
  disabled,
  onChange,
  onDisableBuilder,
}: ConversationBuilderPanelProps) {
  const baseId = useId();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [activeTab, setActiveTab] = useState("response");
  const [deleteBlockedWarning, setDeleteBlockedWarning] = useState<string | null>(
    null,
  );

  const safeIndex = Math.min(
    Math.max(selectedIndex, 0),
    Math.max(conversation.turns.length - 1, 0),
  );
  const selectedTurn = conversation.turns[safeIndex];

  const validationErrors = useMemo(
    () => validateConversationDraft(conversation),
    [conversation],
  );

  const canDisableBuilder = Boolean(
    onDisableBuilder && !hasStructuredMetadata(conversation),
  );

  const hasBaseUrlVar = useMemo(
    () =>
      (environmentVariables ?? []).some(
        (variable) => variable.token === "{{BASE_URL}}",
      ),
    [environmentVariables],
  );

  const slotNames = useMemo(
    () =>
      (conversation.contextSlots ?? [])
        .map((slot) => slot.name.trim())
        .filter(Boolean),
    [conversation.contextSlots],
  );
  const slotDatalistId = `${baseId}-slot-names`;

  const turnDestinationOptions = useMemo(
    () =>
      conversation.turns
        .map((turn, idx) => ({
          value: turn.id?.trim() ?? "",
          label: formatTurnLabel(turn, idx),
        }))
        .filter((opt) => Boolean(opt.value)),
    [conversation.turns],
  );

  const settingsSummaryBadges = useMemo(() => {
    const items: string[] = [];
    if (conversation.maxExecutedTurns !== undefined) {
      items.push(`Max ${conversation.maxExecutedTurns}`);
    }
    const slotCount = conversation.contextSlots?.length ?? 0;
    if (slotCount > 0) {
      items.push(`${slotCount} ${slotCount === 1 ? "slot" : "slots"}`);
    }
    const behaviorCount = conversation.behaviorChecks?.length ?? 0;
    if (behaviorCount > 0) {
      items.push(
        `${behaviorCount} ${behaviorCount === 1 ? "behavior" : "behaviors"}`,
      );
    }
    if (conversation.contextValidation?.detectRepeatedRequests) {
      items.push("Repeat check");
    }
    return items;
  }, [conversation]);

  function updateTurn(
    index: number,
    updater: (turn: ConversationTurn) => ConversationTurn,
  ) {
    setDeleteBlockedWarning(null);
    onChange({
      ...conversation,
      turns: conversation.turns.map((turn, idx) =>
        idx === index ? updater(turn) : turn,
      ),
    });
  }

  function handleAddTurn() {
    if (conversation.turns.length >= maxConversationTurns) return;
    setDeleteBlockedWarning(null);
    const nextId = generateNextTurnId(conversation.turns);
    const nextTurn: ConversationTurn = {
      id: nextId,
      input: "",
      method: "contains",
      answers: [""],
    };
    const nextTurns = [...conversation.turns, nextTurn];
    onChange({ ...conversation, turns: nextTurns });
    setSelectedIndex(nextTurns.length - 1);
  }

  function handleMoveTurn(fromIndex: number, toIndex: number) {
    setDeleteBlockedWarning(null);
    const reordered = reorderConversationTurns(
      conversation.turns,
      fromIndex,
      toIndex,
    );
    onChange({ ...conversation, turns: reordered });
    if (safeIndex === fromIndex) {
      setSelectedIndex(toIndex);
    } else if (safeIndex === toIndex) {
      setSelectedIndex(fromIndex);
    }
  }

  function handleRemoveTurn(index: number) {
    if (conversation.turns.length <= 1) {
      setDeleteBlockedWarning(
        "A conversation must keep at least 1 turn.",
      );
      return;
    }
    const target = conversation.turns[index];
    if (target?.id?.trim()) {
      const refs = findTurnBranchReferences(conversation, target.id);
      if (refs.length > 0) {
        setDeleteBlockedWarning(
          `Cannot remove "${target.id}" while referenced by: ${refs.join("; ")}. Update those references first.`,
        );
        return;
      }
    }
    setDeleteBlockedWarning(null);
    const nextTurns = conversation.turns.filter((_, idx) => idx !== index);
    onChange({ ...conversation, turns: nextTurns });
    if (safeIndex >= nextTurns.length) {
      setSelectedIndex(nextTurns.length - 1);
    } else if (index < safeIndex) {
      setSelectedIndex(safeIndex - 1);
    }
  }

  // NLU helpers for selected turn
  const nluEnabled = Boolean(selectedTurn?.nlu);
  const entityRows = useMemo(
    () => normalizeEntities(selectedTurn?.nlu?.entities),
    [selectedTurn?.nlu?.entities],
  );

  function updateSelectedNlu(updater: (cur: NluExpectation) => NluExpectation) {
    if (!selectedTurn) return;
    updateTurn(safeIndex, (turn) => ({
      ...turn,
      nlu: updater(turn.nlu ?? { metadataPolicy: "required" }),
    }));
  }

  const repeatOverrideValue =
    selectedTurn?.contextValidation?.detectRepeatedRequests === true
      ? "enabled"
      : selectedTurn?.contextValidation?.detectRepeatedRequests === false
        ? "disabled"
        : "inherit";

  return (
    <div className="space-y-4">
      {slotNames.length > 0 && (
        <datalist id={slotDatalistId}>
          {slotNames.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      )}

      {/* Validation summary */}
      {validationErrors.length > 0 && (
        <Alert variant="destructive" role="alert" className="py-3">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription className="space-y-1 text-xs">
            <p className="font-medium">
              Resolve {validationErrors.length} conversation{" "}
              {validationErrors.length === 1 ? "issue" : "issues"} before saving:
            </p>
            <ul className="list-disc space-y-0.5 pl-4">
              {validationErrors.slice(0, 5).map((err, idx) => (
                <li key={idx}>{err}</li>
              ))}
            </ul>
            {validationErrors.length > 5 && (
              <p className="text-[11px] opacity-80">
                +{validationErrors.length - 5} more{" "}
                {validationErrors.length - 5 === 1 ? "issue" : "issues"}
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}

      {/* Turn delete reference warning */}
      {deleteBlockedWarning && (
        <Alert variant="warning" role="alert" className="py-2.5">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription className="text-xs">
            {deleteBlockedWarning}
          </AlertDescription>
        </Alert>
      )}

      {/* Collapsible Conversation Settings */}
      <details
        open={!conversation.url.trim()}
        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)]"
      >
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-medium text-[var(--text-primary)] select-none hover:bg-[var(--surface-secondary)]/40">
          <span className="inline-flex items-center gap-2">
            <Settings2
              className="h-3.5 w-3.5 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <span>Settings</span>
            {conversation.url.trim() && (
              <span className="max-w-[260px] truncate font-mono text-[11px] font-normal text-[var(--text-muted)]">
                {conversation.url}
              </span>
            )}
          </span>
          <span className="flex flex-wrap items-center gap-1.5">
            {settingsSummaryBadges.map((label) => (
              <Badge key={label} variant="muted" className="text-[11px]">
                {label}
              </Badge>
            ))}
            {canDisableBuilder && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-[11px]"
                disabled={disabled}
                onClick={(event) => {
                  event.preventDefault();
                  onDisableBuilder?.();
                }}
              >
                Raw text
              </Button>
            )}
          </span>
        </summary>

        <div className="space-y-4 border-t border-[var(--border-subtle)] p-3.5">
          {/* Chat URL */}
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label
                htmlFor={`${baseId}-chat-url`}
                className="text-xs font-medium text-[var(--text-secondary)]"
              >
                Chat URL
              </Label>
              {hasBaseUrlVar && (
                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                  Supports {"{{BASE_URL}}"}
                </span>
              )}
            </div>
            <Input
              id={`${baseId}-chat-url`}
              disabled={disabled}
              placeholder="{{BASE_URL}}/chat or https://example.com/chat"
              value={conversation.url}
              onChange={(event) =>
                onChange({ ...conversation, url: event.target.value })
              }
            />
          </div>

          {/* Nested Selectors */}
          <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium text-[var(--text-secondary)] select-none">
              Selectors
            </summary>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <Label
                  htmlFor={`${baseId}-sel-input`}
                  className="text-[11px] text-[var(--text-secondary)]"
                >
                  Input selector
                </Label>
                <Input
                  id={`${baseId}-sel-input`}
                  disabled={disabled}
                  className="font-mono text-xs"
                  value={conversation.inputSelector}
                  onChange={(event) =>
                    onChange({
                      ...conversation,
                      inputSelector: event.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label
                  htmlFor={`${baseId}-sel-send`}
                  className="text-[11px] text-[var(--text-secondary)]"
                >
                  Send selector
                </Label>
                <Input
                  id={`${baseId}-sel-send`}
                  disabled={disabled}
                  className="font-mono text-xs"
                  value={conversation.sendSelector}
                  onChange={(event) =>
                    onChange({
                      ...conversation,
                      sendSelector: event.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label
                  htmlFor={`${baseId}-sel-reply`}
                  className="text-[11px] text-[var(--text-secondary)]"
                >
                  Reply selector
                </Label>
                <Input
                  id={`${baseId}-sel-reply`}
                  disabled={disabled}
                  className="font-mono text-xs"
                  value={conversation.replySelector}
                  onChange={(event) =>
                    onChange({
                      ...conversation,
                      replySelector: event.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label
                  htmlFor={`${baseId}-sel-submit`}
                  className="text-[11px] text-[var(--text-secondary)]"
                >
                  Submit key
                </Label>
                <SelectField
                  id={`${baseId}-sel-submit`}
                  aria-label="Submit key"
                  disabled={disabled}
                  value={conversation.submitKey ?? ""}
                  onValueChange={(next) =>
                    onChange({
                      ...conversation,
                      submitKey: next === "Enter" ? "Enter" : undefined,
                    })
                  }
                  options={SUBMIT_KEY_OPTIONS}
                />
              </div>
              <div className="space-y-1">
                <Label
                  htmlFor={`${baseId}-sel-launcher-frame`}
                  className="text-[11px] text-[var(--text-secondary)]"
                >
                  Launcher frame selector (optional)
                </Label>
                <Input
                  id={`${baseId}-sel-launcher-frame`}
                  disabled={disabled}
                  className="font-mono text-xs"
                  value={conversation.launcherFrameSelector ?? ""}
                  onChange={(event) =>
                    onChange({
                      ...conversation,
                      launcherFrameSelector: event.target.value || undefined,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label
                  htmlFor={`${baseId}-sel-launcher`}
                  className="text-[11px] text-[var(--text-secondary)]"
                >
                  Launcher button selector (optional)
                </Label>
                <Input
                  id={`${baseId}-sel-launcher`}
                  disabled={disabled}
                  className="font-mono text-xs"
                  value={conversation.launcherSelector ?? ""}
                  onChange={(event) =>
                    onChange({
                      ...conversation,
                      launcherSelector: event.target.value || undefined,
                    })
                  }
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label
                  htmlFor={`${baseId}-sel-frame`}
                  className="text-[11px] text-[var(--text-secondary)]"
                >
                  Chat frame selector (optional)
                </Label>
                <Input
                  id={`${baseId}-sel-frame`}
                  disabled={disabled}
                  className="font-mono text-xs"
                  value={conversation.frameSelector ?? ""}
                  onChange={(event) =>
                    onChange({
                      ...conversation,
                      frameSelector: event.target.value || undefined,
                    })
                  }
                />
              </div>
            </div>
          </details>

          {/* Execution controls */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label
                htmlFor={`${baseId}-start-turn`}
                className="text-xs text-[var(--text-secondary)]"
              >
                Start turn
              </Label>
              <SelectField
                id={`${baseId}-start-turn`}
                aria-label="Start turn"
                disabled={disabled}
                value={conversation.startTurnId ?? ""}
                onValueChange={(next) =>
                  onChange({
                    ...conversation,
                    startTurnId: next || undefined,
                  })
                }
                options={[
                  { value: "", label: "First turn (default)" },
                  ...turnDestinationOptions,
                ]}
              />
            </div>
            <div className="space-y-1">
              <Label
                htmlFor={`${baseId}-max-turns`}
                className="text-xs text-[var(--text-secondary)]"
              >
                Max executed turns
              </Label>
              <Input
                id={`${baseId}-max-turns`}
                type="number"
                min={1}
                max={maxExecutedConversationTurns}
                disabled={disabled}
                placeholder={`Default (${maxConversationTurns})`}
                value={conversation.maxExecutedTurns ?? ""}
                onChange={(event) => {
                  const raw = event.target.value.trim();
                  onChange({
                    ...conversation,
                    maxExecutedTurns: raw === "" ? undefined : Number(raw),
                  });
                }}
              />
            </div>
            <div className="space-y-1">
              <Label
                htmlFor={`${baseId}-settle-ms`}
                className="text-xs text-[var(--text-secondary)]"
              >
                Multi-bubble settle (ms)
              </Label>
              <Input
                id={`${baseId}-settle-ms`}
                type="number"
                min={0}
                max={3000}
                disabled={disabled}
                placeholder="0 – 3000"
                value={conversation.multiBubbleSettleMs ?? ""}
                onChange={(event) => {
                  const raw = event.target.value.trim();
                  onChange({
                    ...conversation,
                    multiBubbleSettleMs: raw === "" ? undefined : Number(raw),
                  });
                }}
              />
            </div>
          </div>

          {/* Context slots */}
          <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                Context slots
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                disabled={disabled}
                onClick={() =>
                  onChange({
                    ...conversation,
                    contextSlots: [
                      ...(conversation.contextSlots ?? []),
                      { name: "", sensitive: false, allowReverification: false },
                    ],
                  })
                }
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                Add
              </Button>
            </div>

            {(conversation.contextSlots ?? []).length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No context slots declared.
              </p>
            ) : (
              <div className="space-y-2">
                {(conversation.contextSlots ?? []).map(
                  (slot: ConversationContextSlotDefinition, sIdx: number) => (
                    <div
                      key={sIdx}
                      className="grid grid-cols-1 gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-2 sm:grid-cols-[140px_minmax(0,1fr)_auto]"
                    >
                      <Input
                        aria-label={`Context slot ${sIdx + 1} name`}
                        disabled={disabled}
                        placeholder="Slot name"
                        value={slot.name}
                        onChange={(event) =>
                          onChange({
                            ...conversation,
                            contextSlots: (conversation.contextSlots ?? []).map(
                              (item, i) =>
                                i === sIdx
                                  ? { ...item, name: event.target.value }
                                  : item,
                            ),
                          })
                        }
                      />
                      <CommaInput
                        ariaLabel={`Context slot ${sIdx + 1} aliases`}
                        disabled={disabled}
                        placeholder="Aliases (comma-separated)"
                        value={slot.aliases}
                        onChange={(aliases) =>
                          onChange({
                            ...conversation,
                            contextSlots: (conversation.contextSlots ?? []).map(
                              (item, i) =>
                                i === sIdx ? { ...item, aliases } : item,
                            ),
                          })
                        }
                      />
                      <div className="flex flex-wrap items-center gap-2.5">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-primary)] select-none">
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                            disabled={disabled}
                            checked={Boolean(slot.sensitive)}
                            onChange={(event) =>
                              onChange({
                                ...conversation,
                                contextSlots: (
                                  conversation.contextSlots ?? []
                                ).map((item, i) =>
                                  i === sIdx
                                    ? {
                                        ...item,
                                        sensitive: event.currentTarget.checked,
                                      }
                                    : item,
                                ),
                              })
                            }
                          />
                          <span>Sensitive</span>
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-primary)] select-none">
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                            disabled={disabled}
                            checked={Boolean(slot.allowReverification)}
                            onChange={(event) =>
                              onChange({
                                ...conversation,
                                contextSlots: (
                                  conversation.contextSlots ?? []
                                ).map((item, i) =>
                                  i === sIdx
                                    ? {
                                        ...item,
                                        allowReverification:
                                          event.currentTarget.checked,
                                      }
                                    : item,
                                ),
                              })
                            }
                          />
                          <span>Allow re-verification</span>
                        </label>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={disabled}
                          onClick={() => {
                            const next = (
                              conversation.contextSlots ?? []
                            ).filter((_, i) => i !== sIdx);
                            onChange({
                              ...conversation,
                              contextSlots: next.length > 0 ? next : undefined,
                            });
                          }}
                        >
                          Remove
                        </Button>
                      </div>
                    </div>
                  ),
                )}
              </div>
            )}
          </div>

          {/* Default repeated-request check */}
          <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
            <span className="block text-xs font-medium text-[var(--text-secondary)]">
              Default repeated-request check
            </span>
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)] select-none">
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                  disabled={disabled}
                  checked={Boolean(
                    conversation.contextValidation?.detectRepeatedRequests,
                  )}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    onChange({
                      ...conversation,
                      contextValidation: checked
                        ? {
                            policy: "required",
                            ...conversation.contextValidation,
                            detectRepeatedRequests: true,
                          }
                        : {
                            ...conversation.contextValidation,
                            detectRepeatedRequests: false,
                          },
                    });
                  }}
                />
                <span>Detect repeated requests</span>
              </label>

              {conversation.contextValidation?.detectRepeatedRequests && (
                <>
                  <SelectField
                    aria-label="Repeated-request policy"
                    className="h-7 min-w-[110px] text-xs"
                    disabled={disabled}
                    value={conversation.contextValidation.policy ?? "required"}
                    onValueChange={(next) =>
                      onChange({
                        ...conversation,
                        contextValidation: {
                          ...conversation.contextValidation,
                          policy: next as ContextValidationPolicy,
                        },
                      })
                    }
                    options={POLICY_OPTIONS}
                  />
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)] select-none">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                      disabled={disabled}
                      checked={Boolean(
                        conversation.contextValidation.useSemanticForAmbiguous,
                      )}
                      onChange={(event) =>
                        onChange({
                          ...conversation,
                          contextValidation: {
                            ...conversation.contextValidation,
                            useSemanticForAmbiguous: event.currentTarget.checked,
                          },
                        })
                      }
                    />
                    <span>Use semantic for ambiguous</span>
                  </label>
                </>
              )}
            </div>
          </div>

          {/* Conversation-level behavior checks */}
          <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
            <span className="block text-xs font-medium text-[var(--text-secondary)]">
              Conversation behaviors
            </span>
            <BehaviorCheckEditor
              scope="conversation"
              checks={conversation.behaviorChecks ?? []}
              contextSlots={conversation.contextSlots}
              disabled={disabled}
              onChange={(nextChecks) =>
                onChange({
                  ...conversation,
                  behaviorChecks: nextChecks.length > 0 ? nextChecks : undefined,
                })
              }
            />
          </div>
        </div>
      </details>

      {/* Two-column Turn Navigator + Turn Editor */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        {/* Left: Conversation Navigator */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Turns ({conversation.turns.length}/{maxConversationTurns})
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              disabled={
                disabled || conversation.turns.length >= maxConversationTurns
              }
              onClick={handleAddTurn}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add
            </Button>
          </div>

          <div className="space-y-1.5">
            {conversation.turns.map((turn, idx) => {
              const isSelected = idx === safeIndex;
              const hasResponse =
                Boolean(turn.setupTurn)
                || turn.answers.some((ans) => Boolean(ans.trim()));
              const hasIntent = Boolean(turn.nlu);
              const hasContext =
                (turn.suppliesContext?.length ?? 0) > 0
                || turn.contextValidation?.detectRepeatedRequests !== undefined;
              const hasBranch =
                (turn.branches?.length ?? 0) > 0
                || Boolean(turn.defaultNextTurnId);
              const hasBehavior = (turn.behaviorChecks?.length ?? 0) > 0;

              return (
                <div
                  key={`${turn.id ?? "turn"}-${idx}`}
                  className={`rounded-lg border transition-colors ${
                    isSelected
                      ? "border-[var(--primary)] bg-[var(--nav-active-bg)]"
                      : "border-[var(--border-subtle)] bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)]/40"
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    className="w-full px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]/40 rounded-t-lg"
                    onClick={() => setSelectedIndex(idx)}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        Turn {idx + 1}
                      </span>
                      {turn.id?.trim() && (
                        <span className="max-w-[130px] truncate rounded bg-[var(--surface-secondary)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                          {turn.id}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-xs text-[var(--text-secondary)]">
                      {turn.input.trim() || "No customer message yet"}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {hasResponse && (
                        <Badge
                          variant="muted"
                          className="px-1.5 py-0 text-[10px]"
                        >
                          Response
                        </Badge>
                      )}
                      {hasIntent && (
                        <Badge
                          variant="gold"
                          className="px-1.5 py-0 text-[10px]"
                        >
                          Intent
                        </Badge>
                      )}
                      {hasContext && (
                        <Badge
                          variant="default"
                          className="px-1.5 py-0 text-[10px]"
                        >
                          Context
                        </Badge>
                      )}
                      {hasBranch && (
                        <Badge
                          variant="emerald"
                          className="px-1.5 py-0 text-[10px]"
                        >
                          Branch
                        </Badge>
                      )}
                      {hasBehavior && (
                        <Badge
                          variant="default"
                          className="px-1.5 py-0 text-[10px]"
                        >
                          Behavior
                        </Badge>
                      )}
                    </div>
                  </button>

                  <div className="flex items-center justify-end gap-1 border-t border-[var(--border-subtle)]/70 px-2 py-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 text-[11px]"
                      aria-label={`Move turn ${idx + 1} up`}
                      disabled={disabled || idx === 0}
                      onClick={() => handleMoveTurn(idx, idx - 1)}
                    >
                      <ArrowUp className="h-3 w-3" aria-hidden="true" />
                      Up
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 text-[11px]"
                      aria-label={`Move turn ${idx + 1} down`}
                      disabled={
                        disabled || idx === conversation.turns.length - 1
                      }
                      onClick={() => handleMoveTurn(idx, idx + 1)}
                    >
                      <ArrowDown className="h-3 w-3" aria-hidden="true" />
                      Down
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 text-[11px]"
                      aria-label={`Remove turn ${idx + 1}`}
                      disabled={disabled || conversation.turns.length <= 1}
                      onClick={() => handleRemoveTurn(idx)}
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                      Remove
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Selected Turn Editor */}
        {selectedTurn && (
          <div className="min-w-0 space-y-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[170px_minmax(0,1fr)]">
              <div className="space-y-1">
                <Label
                  htmlFor={`${baseId}-turn-id`}
                  className="text-xs font-medium text-[var(--text-secondary)]"
                >
                  Turn ID
                </Label>
                <Input
                  id={`${baseId}-turn-id`}
                  disabled={disabled}
                  className="font-mono text-xs"
                  placeholder={`turn_${safeIndex + 1}`}
                  value={selectedTurn.id ?? ""}
                  onChange={(event) =>
                    updateTurn(safeIndex, (turn) => ({
                      ...turn,
                      id: event.target.value,
                    }))
                  }
                />
              </div>
              <div className="space-y-1">
                <Label
                  htmlFor={`${baseId}-turn-input`}
                  className="text-xs font-medium text-[var(--text-secondary)]"
                >
                  Customer message
                </Label>
                <Textarea
                  id={`${baseId}-turn-input`}
                  rows={2}
                  disabled={disabled}
                  placeholder="Enter the message sent by the customer"
                  value={selectedTurn.input}
                  onChange={(event) =>
                    updateTurn(safeIndex, (turn) => ({
                      ...turn,
                      input: event.target.value,
                    }))
                  }
                />
              </div>
            </div>

            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <TabsList className="w-full justify-start">
                <TabsTrigger value="response">Response</TabsTrigger>
                <TabsTrigger value="intent">Intent</TabsTrigger>
                <TabsTrigger value="context">Context</TabsTrigger>
                <TabsTrigger value="behavior">Behavior</TabsTrigger>
              </TabsList>

              {/* Tab 1: Response */}
              <TabsContent value="response" className="mt-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)] select-none">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                      disabled={disabled}
                      checked={Boolean(selectedTurn.setupTurn)}
                      onChange={(event) =>
                        updateTurn(safeIndex, (turn) => ({
                          ...turn,
                          setupTurn: event.currentTarget.checked || undefined,
                        }))
                      }
                    />
                    <span>Setup turn (accept any non-empty bot reply)</span>
                  </label>

                  {!selectedTurn.setupTurn && (
                    <div className="flex items-center gap-2">
                      <Label
                        htmlFor={`${baseId}-turn-method`}
                        className="text-xs text-[var(--text-secondary)]"
                      >
                        Method
                      </Label>
                      <SelectField
                        id={`${baseId}-turn-method`}
                        aria-label="Response match method"
                        className="h-8 min-w-[130px] text-xs"
                        disabled={disabled}
                        value={selectedTurn.method}
                        onValueChange={(next) => {
                          const method = next as MatchingMethod;
                          updateTurn(safeIndex, (turn) => ({
                            ...turn,
                            method,
                            answers:
                              method === "semantic"
                                ? turn.answers.length > 0
                                  ? turn.answers
                                  : [""]
                                : [turn.answers[0] ?? ""],
                          }));
                        }}
                        options={MATCH_METHOD_OPTIONS}
                      />
                    </div>
                  )}
                </div>

                {selectedTurn.setupTurn ? (
                  <p className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 px-3 py-2 text-xs text-[var(--text-secondary)]">
                    Setup turns advance the conversation as long as the bot
                    returns a non-empty reply.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--text-secondary)]">
                        Approved expected{" "}
                        {selectedTurn.method === "semantic"
                          ? `replies (${selectedTurn.answers.length}/${maxApprovedAnswers})`
                          : "reply"}
                      </span>
                      {selectedTurn.method === "semantic" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          disabled={
                            disabled
                            || selectedTurn.answers.length >= maxApprovedAnswers
                          }
                          onClick={() =>
                            updateTurn(safeIndex, (turn) => ({
                              ...turn,
                              answers: [...turn.answers, ""],
                            }))
                          }
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          Add
                        </Button>
                      )}
                    </div>

                    <div className="space-y-2">
                      {(selectedTurn.answers.length > 0
                        ? selectedTurn.answers
                        : [""]
                      ).map((answer, ansIdx) => (
                        <div key={ansIdx} className="flex items-start gap-2">
                          <Textarea
                            aria-label={`Expected reply ${ansIdx + 1}`}
                            rows={2}
                            disabled={disabled}
                            placeholder="Expected bot reply"
                            value={answer}
                            onChange={(event) =>
                              updateTurn(safeIndex, (turn) => {
                                const list =
                                  turn.answers.length > 0
                                    ? [...turn.answers]
                                    : [""];
                                list[ansIdx] = event.target.value;
                                return { ...turn, answers: list };
                              })
                            }
                          />
                          {selectedTurn.method === "semantic"
                            && selectedTurn.answers.length > 1 && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={disabled}
                                onClick={() =>
                                  updateTurn(safeIndex, (turn) => ({
                                    ...turn,
                                    answers: turn.answers.filter(
                                      (_, i) => i !== ansIdx,
                                    ),
                                  }))
                                }
                              >
                                Remove
                              </Button>
                            )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </TabsContent>

              {/* Tab 2: Intent (AIV-03) */}
              <TabsContent value="intent" className="mt-3 space-y-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-primary)] select-none">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                    disabled={disabled}
                    checked={nluEnabled}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      updateTurn(safeIndex, (turn) => ({
                        ...turn,
                        nlu: checked
                          ? turn.nlu ?? { metadataPolicy: "required" }
                          : undefined,
                      }));
                    }}
                  />
                  <span>Enable intent validation</span>
                </label>

                <p className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 px-3 py-2 text-xs text-[var(--text-secondary)]">
                  Required marks the turn Blocked if platform metadata is
                  unavailable. Optional records it as unverified without
                  failing. Platforms only supply metadata when an approved
                  source is configured.
                </p>

                {nluEnabled && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${baseId}-nlu-intent`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Expected intent
                        </Label>
                        <Input
                          id={`${baseId}-nlu-intent`}
                          disabled={disabled}
                          placeholder="e.g. billing_refund"
                          value={selectedTurn.nlu?.intent ?? ""}
                          onChange={(event) =>
                            updateSelectedNlu((cur) => ({
                              ...cur,
                              intent: event.target.value || undefined,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${baseId}-nlu-conf`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Min confidence
                        </Label>
                        <Input
                          id={`${baseId}-nlu-conf`}
                          type="number"
                          step="0.01"
                          min={0}
                          max={1}
                          disabled={disabled}
                          placeholder="Optional (0.00–1.00)"
                          value={selectedTurn.nlu?.minConfidence ?? ""}
                          onChange={(event) => {
                            const raw = event.target.value.trim();
                            updateSelectedNlu((cur) => ({
                              ...cur,
                              minConfidence:
                                raw === "" ? undefined : Number(raw),
                            }));
                          }}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${baseId}-nlu-policy`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Metadata policy
                        </Label>
                        <SelectField
                          id={`${baseId}-nlu-policy`}
                          aria-label="Metadata policy"
                          disabled={disabled}
                          value={selectedTurn.nlu?.metadataPolicy ?? "required"}
                          onValueChange={(next) =>
                            updateSelectedNlu((cur) => ({
                              ...cur,
                              metadataPolicy: next as NluMetadataPolicy,
                            }))
                          }
                          options={POLICY_OPTIONS}
                        />
                      </div>
                    </div>

                    {/* Expected entities */}
                    <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--text-secondary)]">
                          Expected entities
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          disabled={disabled}
                          onClick={() => {
                            const nextRows: NormalizedEntityRow[] = [
                              ...entityRows,
                              {
                                name: "",
                                values: [],
                                presenceOnly: false,
                                sensitive: false,
                              },
                            ];
                            updateSelectedNlu((cur) => ({
                              ...cur,
                              entities: serializeEntities(nextRows),
                            }));
                          }}
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          Add
                        </Button>
                      </div>

                      {entityRows.length === 0 ? (
                        <p className="text-xs text-[var(--text-muted)]">
                          No expected entities configured.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {entityRows.map((row, eIdx) => (
                            <div
                              key={eIdx}
                              className="grid grid-cols-1 gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-2 sm:grid-cols-[140px_minmax(0,1fr)_auto]"
                            >
                              <Input
                                aria-label={`Entity ${eIdx + 1} name`}
                                disabled={disabled}
                                placeholder="Entity name"
                                value={row.name}
                                onChange={(event) => {
                                  const nextRows = entityRows.map((item, i) =>
                                    i === eIdx
                                      ? { ...item, name: event.target.value }
                                      : item,
                                  );
                                  updateSelectedNlu((cur) => ({
                                    ...cur,
                                    entities: serializeEntities(nextRows),
                                  }));
                                }}
                              />
                              {row.presenceOnly ? (
                                <div className="flex items-center text-xs text-[var(--text-muted)]">
                                  Presence only (any non-empty value)
                                </div>
                              ) : (
                                <CommaInput
                                  ariaLabel={`Entity ${eIdx + 1} values`}
                                  disabled={disabled}
                                  placeholder="Expected values (comma-separated)"
                                  value={row.values}
                                  onChange={(values) => {
                                    const nextRows = entityRows.map((item, i) =>
                                      i === eIdx
                                        ? { ...item, values: values ?? [] }
                                        : item,
                                    );
                                    updateSelectedNlu((cur) => ({
                                      ...cur,
                                      entities: serializeEntities(nextRows),
                                    }));
                                  }}
                                />
                              )}
                              <div className="flex flex-wrap items-center gap-2.5">
                                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-primary)] select-none">
                                  <input
                                    type="checkbox"
                                    className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                                    disabled={disabled}
                                    checked={row.presenceOnly}
                                    onChange={(event) => {
                                      const nextRows = entityRows.map(
                                        (item, i) =>
                                          i === eIdx
                                            ? {
                                                ...item,
                                                presenceOnly:
                                                  event.currentTarget.checked,
                                              }
                                            : item,
                                      );
                                      updateSelectedNlu((cur) => ({
                                        ...cur,
                                        entities: serializeEntities(nextRows),
                                      }));
                                    }}
                                  />
                                  <span>Presence only</span>
                                </label>
                                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-primary)] select-none">
                                  <input
                                    type="checkbox"
                                    className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                                    disabled={disabled}
                                    checked={row.sensitive}
                                    onChange={(event) => {
                                      const nextRows = entityRows.map(
                                        (item, i) =>
                                          i === eIdx
                                            ? {
                                                ...item,
                                                sensitive:
                                                  event.currentTarget.checked,
                                              }
                                            : item,
                                      );
                                      updateSelectedNlu((cur) => ({
                                        ...cur,
                                        entities: serializeEntities(nextRows),
                                      }));
                                    }}
                                  />
                                  <span>Sensitive</span>
                                </label>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={disabled}
                                  onClick={() => {
                                    const nextRows = entityRows.filter(
                                      (_, i) => i !== eIdx,
                                    );
                                    updateSelectedNlu((cur) => ({
                                      ...cur,
                                      entities: serializeEntities(nextRows),
                                    }));
                                  }}
                                >
                                  Remove
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </TabsContent>

              {/* Tab 3: Context & Branching (AIV-04) */}
              <TabsContent value="context" className="mt-3 space-y-4">
                {/* Supplied data */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      Supplied data
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      disabled={disabled}
                      onClick={() =>
                        updateTurn(safeIndex, (turn) => ({
                          ...turn,
                          suppliesContext: [
                            ...(turn.suppliesContext ?? []),
                            { slot: "", value: "" },
                          ],
                        }))
                      }
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      Add
                    </Button>
                  </div>

                  {(selectedTurn.suppliesContext ?? []).length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)]">
                      No context slots supplied on this turn.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {(selectedTurn.suppliesContext ?? []).map(
                        (supply: ConversationContextSupply, cIdx: number) => (
                          <div
                            key={cIdx}
                            className="grid grid-cols-1 gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-2 sm:grid-cols-[140px_minmax(0,1fr)_auto]"
                          >
                            <Input
                              aria-label={`Supplied slot ${cIdx + 1}`}
                              list={
                                slotNames.length > 0
                                  ? slotDatalistId
                                  : undefined
                              }
                              disabled={disabled}
                              placeholder="Slot"
                              value={supply.slot}
                              onChange={(event) =>
                                updateTurn(safeIndex, (turn) => ({
                                  ...turn,
                                  suppliesContext: (
                                    turn.suppliesContext ?? []
                                  ).map((item, i) =>
                                    i === cIdx
                                      ? { ...item, slot: event.target.value }
                                      : item,
                                  ),
                                }))
                              }
                            />
                            <Input
                              aria-label={`Supplied value ${cIdx + 1}`}
                              disabled={disabled}
                              placeholder="Synthetic value"
                              value={supply.value}
                              onChange={(event) =>
                                updateTurn(safeIndex, (turn) => ({
                                  ...turn,
                                  suppliesContext: (
                                    turn.suppliesContext ?? []
                                  ).map((item, i) =>
                                    i === cIdx
                                      ? { ...item, value: event.target.value }
                                      : item,
                                  ),
                                }))
                              }
                            />
                            <div className="flex flex-wrap items-center gap-2.5">
                              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-primary)] select-none">
                                <input
                                  type="checkbox"
                                  className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                                  disabled={disabled}
                                  checked={Boolean(supply.update)}
                                  onChange={(event) =>
                                    updateTurn(safeIndex, (turn) => ({
                                      ...turn,
                                      suppliesContext: (
                                        turn.suppliesContext ?? []
                                      ).map((item, i) =>
                                        i === cIdx
                                          ? {
                                              ...item,
                                              update:
                                                event.currentTarget.checked ||
                                                undefined,
                                            }
                                          : item,
                                      ),
                                    }))
                                  }
                                />
                                <span>Update</span>
                              </label>
                              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-primary)] select-none">
                                <input
                                  type="checkbox"
                                  className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                                  disabled={disabled}
                                  checked={Boolean(supply.sensitive)}
                                  onChange={(event) =>
                                    updateTurn(safeIndex, (turn) => ({
                                      ...turn,
                                      suppliesContext: (
                                        turn.suppliesContext ?? []
                                      ).map((item, i) =>
                                        i === cIdx
                                          ? {
                                              ...item,
                                              sensitive:
                                                event.currentTarget.checked ||
                                                undefined,
                                            }
                                          : item,
                                      ),
                                    }))
                                  }
                                />
                                <span>Sensitive</span>
                              </label>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={disabled}
                                onClick={() =>
                                  updateTurn(safeIndex, (turn) => {
                                    const next = (
                                      turn.suppliesContext ?? []
                                    ).filter((_, i) => i !== cIdx);
                                    return {
                                      ...turn,
                                      suppliesContext:
                                        next.length > 0 ? next : undefined,
                                    };
                                  })
                                }
                              >
                                Remove
                              </Button>
                            </div>
                          </div>
                        ),
                      )}
                    </div>
                  )}
                </div>

                {/* Repeated-request override */}
                <div className="grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-3 sm:grid-cols-[180px_minmax(0,1fr)]">
                  <div className="space-y-1">
                    <Label
                      htmlFor={`${baseId}-repeat-override`}
                      className="text-xs text-[var(--text-secondary)]"
                    >
                      Repeated-request override
                    </Label>
                    <SelectField
                      id={`${baseId}-repeat-override`}
                      aria-label="Repeated-request override"
                      disabled={disabled}
                      value={repeatOverrideValue}
                      onValueChange={(next) =>
                        updateTurn(safeIndex, (turn) => {
                          if (next === "inherit") {
                            const allowSlots =
                              turn.contextValidation?.allowReverificationSlots;
                            return {
                              ...turn,
                              contextValidation: allowSlots?.length
                                ? { allowReverificationSlots: allowSlots }
                                : undefined,
                            };
                          }
                          return {
                            ...turn,
                            contextValidation: {
                              ...turn.contextValidation,
                              detectRepeatedRequests: next === "enabled",
                            },
                          };
                        })
                      }
                      options={REPEAT_OVERRIDE_OPTIONS}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor={`${baseId}-allow-reverify`}
                      className="text-xs text-[var(--text-secondary)]"
                    >
                      Allowed re-verification slots (comma-separated)
                    </Label>
                    <CommaInput
                      id={`${baseId}-allow-reverify`}
                      disabled={disabled}
                      placeholder="e.g. account_email, phone"
                      value={
                        selectedTurn.contextValidation?.allowReverificationSlots
                      }
                      onChange={(slots) =>
                        updateTurn(safeIndex, (turn) => {
                          const existing = turn.contextValidation;
                          if (
                            !slots
                            && existing?.detectRepeatedRequests === undefined
                          ) {
                            return { ...turn, contextValidation: undefined };
                          }
                          return {
                            ...turn,
                            contextValidation: {
                              ...existing,
                              allowReverificationSlots: slots,
                            },
                          };
                        })
                      }
                    />
                  </div>
                </div>

                {/* Branching */}
                <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label
                        htmlFor={`${baseId}-default-next`}
                        className="text-xs text-[var(--text-secondary)]"
                      >
                        Default next turn
                      </Label>
                      <SelectField
                        id={`${baseId}-default-next`}
                        aria-label="Default next turn"
                        disabled={disabled}
                        value={selectedTurn.defaultNextTurnId ?? ""}
                        onValueChange={(next) =>
                          updateTurn(safeIndex, (turn) => ({
                            ...turn,
                            defaultNextTurnId: next || undefined,
                          }))
                        }
                        options={[
                          { value: "", label: "Next sequential turn" },
                          {
                            value: conversationBranchEndTarget,
                            label: "End conversation",
                          },
                          ...turnDestinationOptions,
                        ]}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label
                        htmlFor={`${baseId}-ambiguity`}
                        className="text-xs text-[var(--text-secondary)]"
                      >
                        Ambiguity policy
                      </Label>
                      <SelectField
                        id={`${baseId}-ambiguity`}
                        aria-label="Branch ambiguity policy"
                        disabled={disabled}
                        value={selectedTurn.branchAmbiguityPolicy ?? "review"}
                        onValueChange={(next) =>
                          updateTurn(safeIndex, (turn) => ({
                            ...turn,
                            branchAmbiguityPolicy:
                              next as BranchAmbiguityPolicy,
                          }))
                        }
                        options={AMBIGUITY_POLICY_OPTIONS}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--text-secondary)]">
                        Conditional branch rules
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        disabled={disabled}
                        onClick={() =>
                          updateTurn(safeIndex, (turn) => ({
                            ...turn,
                            branches: [
                              ...(turn.branches ?? []),
                              {
                                when: {
                                  replyMatch: {
                                    method: "contains",
                                    expected: "",
                                  },
                                },
                                nextTurnId: conversationBranchEndTarget,
                              },
                            ],
                          }))
                        }
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                        Add
                      </Button>
                    </div>

                    {(selectedTurn.branches ?? []).length === 0 ? (
                      <p className="text-xs text-[var(--text-muted)]">
                        No conditional branches configured.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {(selectedTurn.branches ?? []).map(
                          (rule: ConversationBranchRule, rIdx: number) => (
                            <div
                              key={rIdx}
                              className="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-2.5"
                            >
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[120px_minmax(0,1fr)_90px_auto]">
                                <Input
                                  aria-label={`Branch ${rIdx + 1} ID`}
                                  disabled={disabled}
                                  className="font-mono text-xs"
                                  placeholder="ID (optional)"
                                  value={rule.id ?? ""}
                                  onChange={(event) =>
                                    updateTurn(safeIndex, (turn) => ({
                                      ...turn,
                                      branches: (turn.branches ?? []).map(
                                        (item, i) =>
                                          i === rIdx
                                            ? {
                                                ...item,
                                                id:
                                                  event.target.value.trim() ||
                                                  undefined,
                                              }
                                            : item,
                                      ),
                                    }))
                                  }
                                />
                                <SelectField
                                  aria-label={`Branch ${rIdx + 1} destination`}
                                  disabled={disabled}
                                  value={rule.nextTurnId}
                                  onValueChange={(next) =>
                                    updateTurn(safeIndex, (turn) => ({
                                      ...turn,
                                      branches: (turn.branches ?? []).map(
                                        (item, i) =>
                                          i === rIdx
                                            ? { ...item, nextTurnId: next }
                                            : item,
                                      ),
                                    }))
                                  }
                                  options={[
                                    {
                                      value: conversationBranchEndTarget,
                                      label: "End conversation",
                                    },
                                    ...turnDestinationOptions,
                                  ]}
                                />
                                <Input
                                  aria-label={`Branch ${rIdx + 1} priority`}
                                  type="number"
                                  disabled={disabled}
                                  placeholder="Priority"
                                  value={rule.priority ?? ""}
                                  onChange={(event) => {
                                    const raw = event.target.value.trim();
                                    updateTurn(safeIndex, (turn) => ({
                                      ...turn,
                                      branches: (turn.branches ?? []).map(
                                        (item, i) =>
                                          i === rIdx
                                            ? {
                                                ...item,
                                                priority:
                                                  raw === ""
                                                    ? undefined
                                                    : Number(raw),
                                              }
                                            : item,
                                      ),
                                    }));
                                  }}
                                />
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={disabled}
                                  onClick={() =>
                                    updateTurn(safeIndex, (turn) => {
                                      const next = (
                                        turn.branches ?? []
                                      ).filter((_, i) => i !== rIdx);
                                      return {
                                        ...turn,
                                        branches:
                                          next.length > 0 ? next : undefined,
                                      };
                                    })
                                  }
                                >
                                  Remove
                                </Button>
                              </div>

                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[120px_minmax(0,1fr)_160px]">
                                <SelectField
                                  aria-label={`Branch ${rIdx + 1} reply match method`}
                                  disabled={disabled}
                                  value={rule.when.replyMatch?.method ?? ""}
                                  onValueChange={(next) =>
                                    updateTurn(safeIndex, (turn) => ({
                                      ...turn,
                                      branches: (turn.branches ?? []).map(
                                        (item, i) =>
                                          i === rIdx
                                            ? {
                                                ...item,
                                                when: {
                                                  ...item.when,
                                                  replyMatch: next
                                                    ? {
                                                        method:
                                                          next as BranchMatchMethod,
                                                        expected:
                                                          item.when.replyMatch
                                                            ?.expected ?? "",
                                                      }
                                                    : undefined,
                                                },
                                              }
                                            : item,
                                      ),
                                    }))
                                  }
                                  options={BRANCH_MATCH_OPTIONS}
                                />
                                <Input
                                  aria-label={`Branch ${rIdx + 1} expected reply`}
                                  disabled={disabled || !rule.when.replyMatch}
                                  placeholder={
                                    rule.when.replyMatch
                                      ? "Expected reply text"
                                      : "Select a match method"
                                  }
                                  value={rule.when.replyMatch?.expected ?? ""}
                                  onChange={(event) =>
                                    updateTurn(safeIndex, (turn) => ({
                                      ...turn,
                                      branches: (turn.branches ?? []).map(
                                        (item, i) =>
                                          i === rIdx && item.when.replyMatch
                                            ? {
                                                ...item,
                                                when: {
                                                  ...item.when,
                                                  replyMatch: {
                                                    ...item.when.replyMatch,
                                                    expected:
                                                      event.target.value,
                                                  },
                                                },
                                              }
                                            : item,
                                      ),
                                    }))
                                  }
                                />
                                <Input
                                  aria-label={`Branch ${rIdx + 1} verified intent`}
                                  disabled={disabled}
                                  placeholder="Verified intent (optional)"
                                  value={rule.when.nluIntent ?? ""}
                                  onChange={(event) =>
                                    updateTurn(safeIndex, (turn) => ({
                                      ...turn,
                                      branches: (turn.branches ?? []).map(
                                        (item, i) =>
                                          i === rIdx
                                            ? {
                                                ...item,
                                                when: {
                                                  ...item.when,
                                                  nluIntent:
                                                    event.target.value ||
                                                    undefined,
                                                },
                                              }
                                            : item,
                                      ),
                                    }))
                                  }
                                />
                              </div>
                            </div>
                          ),
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </TabsContent>

              {/* Tab 4: Behavior (AIV-05) */}
              <TabsContent value="behavior" className="mt-3">
                <BehaviorCheckEditor
                  scope="turn"
                  checks={selectedTurn.behaviorChecks ?? []}
                  contextSlots={conversation.contextSlots}
                  disabled={disabled}
                  onChange={(nextChecks) =>
                    updateTurn(safeIndex, (turn) => ({
                      ...turn,
                      behaviorChecks:
                        nextChecks.length > 0 ? nextChecks : undefined,
                    }))
                  }
                />
              </TabsContent>
            </Tabs>
          </div>
        )}
      </div>
    </div>
  );
}
