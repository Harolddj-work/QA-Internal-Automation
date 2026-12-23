"use client";

import { useId, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Plus,
  RotateCcw,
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
  type AutomationReadinessStatus,
  type BranchAmbiguityPolicy,
  type BranchMatchMethod,
  type BrowserConversation,
  type CaseAnalysisRequirement,
  type CaseAnalysisSummary,
  type ContextValidationPolicy,
  type ConversationBranchRule,
  type ConversationContextSlotDefinition,
  type ConversationContextSupply,
  type ConversationTurn,
  type MatchingMethod,
  type NluEntityExpectationValue,
  type NluExpectation,
  type NluMetadataPolicy,
  type QaCaseContent,
} from "../../../../apps/worker/src/qa/contracts.ts";
import {
  classifyExceptionRequirement,
  findTurnBranchReferences,
  generateNextTurnId,
  getProvenanceLabel,
  hasManualConversationOverrides,
  READINESS_DISPLAY_LABELS,
  reorderConversationTurns,
  resetConversationOverridesToAuto,
  reviewConversationConfiguration,
} from "../services/case-editor-state";
import {
  BehaviorCheckEditor,
  MATCH_METHOD_LABELS,
} from "./behavior-check-editor";

export interface ConversationBuilderPanelProps {
  conversation: BrowserConversation;
  caseContent?:
    | Pick<
        QaCaseContent,
        | "title"
        | "precondition"
        | "testData"
        | "steps"
        | "expected"
        | "method"
        | "assertionMethods"
        | "conversation"
        | "channel"
        | "actorRole"
      >
    | undefined;
  analysis?: CaseAnalysisSummary | undefined;
  initialFocusRequirement?: CaseAnalysisRequirement | undefined;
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

const CUSTOM_DETAIL_VALUE = "__CUSTOM_DETAIL__";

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

function formatMessageDestinationLabel(
  turn: ConversationTurn,
  index: number,
): string {
  const preview = turn.input.trim();
  const shortPreview =
    preview.length > 32 ? `${preview.slice(0, 32)}…` : preview;
  return shortPreview
    ? `Message ${index + 1}: ${shortPreview}`
    : `Message ${index + 1}`;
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
  label: MATCH_METHOD_LABELS[method],
}));

const MATCH_METHOD_DESCRIPTIONS: Record<MatchingMethod, string> = {
  contains: "Passes if the chatbot reply contains the expected text anywhere.",
  exact: "Passes only if the chatbot reply matches the expected text exactly.",
  keyword: "Passes if all required keywords appear in the chatbot reply.",
  semantic:
    "Uses AI evaluation to check whether the chatbot reply matches the meaning of any approved reply.",
  regex: "Passes if the chatbot reply matches the regular expression pattern.",
};

const BRANCH_MATCH_OPTIONS = [
  { value: "", label: "Any reply" },
  ...branchMatchMethods.map((method) => ({
    value: method,
    label: MATCH_METHOD_LABELS[method],
  })),
];

const AMBIGUITY_POLICY_LABELS: Record<BranchAmbiguityPolicy, string> = {
  review: "Require review",
  fail: "Fail test",
  priority: "Use priority",
};

const AMBIGUITY_POLICY_OPTIONS: readonly {
  value: BranchAmbiguityPolicy;
  label: string;
}[] = branchAmbiguityPolicies.map((value) => ({
  value,
  label: AMBIGUITY_POLICY_LABELS[value],
}));

const NLU_POLICY_OPTIONS = [
  { value: "required", label: "Required" },
  { value: "optional", label: "Optional" },
] as const;

const CONTEXT_POLICY_OPTIONS = [
  { value: "required", label: "Require review" },
  { value: "optional", label: "Record only" },
] as const;

const SUBMIT_KEY_OPTIONS = [
  { value: "", label: "Click send button" },
  { value: "Enter", label: "Press Enter" },
] as const;

const REPEAT_OVERRIDE_OPTIONS = [
  { value: "inherit", label: "Use conversation setting" },
  { value: "enabled", label: "Always check" },
  { value: "disabled", label: "Skip on this message" },
] as const;

export function ConversationBuilderPanel({
  conversation,
  analysis,
  initialFocusRequirement,
  environmentVariables,
  disabled,
  onChange,
  onDisableBuilder,
}: ConversationBuilderPanelProps) {
  const baseId = useId();
  const initialFocus = initialFocusRequirement
    ? classifyExceptionRequirement(initialFocusRequirement)
    : null;
  const [sectionTab, setSectionTab] = useState<string>(
    initialFocus?.targetTab ?? "conversation",
  );
  const [focusedSection, setFocusedSection] = useState<string | null>(
    initialFocus?.targetSection ?? null,
  );
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(!conversation.url.trim());
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [deleteBlockedWarning, setDeleteBlockedWarning] = useState<
    string | null
  >(null);

  const safeIndex = Math.min(
    Math.max(selectedIndex, 0),
    Math.max(conversation.turns.length - 1, 0),
  );
  const selectedTurn = conversation.turns[safeIndex];

  const review = useMemo(
    () => reviewConversationConfiguration(conversation),
    [conversation],
  );

  const hasOverrides = useMemo(
    () => hasManualConversationOverrides(conversation),
    [conversation],
  );

  const effectiveReadiness: AutomationReadinessStatus = useMemo(() => {
    if (review.blockingErrors.length > 0) return "invalid";
    if (analysis?.readiness) return analysis.readiness;
    if (review.warnings.length > 0) return "auto_ready_with_warnings";
    return "auto_ready";
  }, [review.blockingErrors.length, review.warnings.length, analysis]);

  const readinessBadgeVariant: "emerald" | "gold" | "muted" =
    effectiveReadiness === "auto_ready"
      ? "emerald"
      : effectiveReadiness === "unsupported_or_unavailable"
        ? "muted"
        : "gold";

  const provenanceChips = useMemo(() => {
    const counts = new Map<string, number>();
    if (analysis?.provenance?.length) {
      for (const origin of analysis.provenance) {
        const label = getProvenanceLabel(origin);
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
    } else {
      counts.set("Workbook", conversation.turns.length);
      if (hasOverrides) {
        counts.set("Custom", 1);
      }
    }
    const order = ["Auto", "Workbook", "Policy", "Custom", "Disabled"];
    return [...counts.entries()]
      .sort((a, b) => {
        const ai = order.indexOf(a[0]);
        const bi = order.indexOf(b[0]);
        return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      })
      .map(([label, count]) => ({ label, count }));
  }, [analysis, conversation.turns.length, hasOverrides]);

  const nluStatusChip = useMemo(() => {
    const nluUnavailable =
      Boolean(
        analysis?.missingRequirements.some(
          (req) => req.code === "REQUIRED_NLU_METADATA_UNAVAILABLE",
        ),
      )
      || Boolean(
        analysis?.requiredUnavailableChecks.some((entry) =>
          entry.toLowerCase().includes("nlu"),
        ),
      )
      || Boolean(
        analysis?.optionalUnavailableChecks.some((entry) =>
          entry.toLowerCase().includes("nlu"),
        ),
      );
    if (nluUnavailable) {
      return {
        label: "Native NLU unavailable",
        variant: "muted" as const,
      };
    }
    if (review.intentCheckCount > 0) {
      return {
        label: "Native NLU configured",
        variant: "default" as const,
      };
    }
    return null;
  }, [analysis, review.intentCheckCount]);

  function handleJumpToRequirement(req: CaseAnalysisRequirement) {
    const classified = classifyExceptionRequirement(req);
    setSectionTab(classified.targetTab);
    setFocusedSection(classified.targetSection ?? null);
    if (classified.targetSection) {
      window.setTimeout(() => {
        const el = document.getElementById(
          `${baseId}-section-${classified.targetSection}`,
        );
        el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 40);
    }
  }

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
  const slotNameSet = useMemo(() => new Set(slotNames), [slotNames]);

  const turnDestinationOptions = useMemo(
    () =>
      conversation.turns
        .map((turn, idx) => ({
          value: turn.id?.trim() ?? "",
          label: formatMessageDestinationLabel(turn, idx),
        }))
        .filter((opt) => Boolean(opt.value)),
    [conversation.turns],
  );

  const conversationRuleCount =
    (conversation.contextSlots?.length ?? 0)
    + (conversation.contextValidation?.detectRepeatedRequests ? 1 : 0)
    + (conversation.behaviorChecks?.length ?? 0);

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

  function handleAddMessage() {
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

  function handleMoveMessage(fromIndex: number, toIndex: number) {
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

  function handleRemoveMessage(index: number) {
    if (conversation.turns.length <= 1) {
      setDeleteBlockedWarning(
        "A conversation must keep at least 1 message.",
      );
      return;
    }
    const target = conversation.turns[index];
    if (target?.id?.trim()) {
      const refs = findTurnBranchReferences(conversation, target.id);
      if (refs.length > 0) {
        setDeleteBlockedWarning(
          `Cannot remove Message ${index + 1} while referenced by: ${refs.join("; ")}. Update those flow targets first.`,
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

  // NLU helpers for selected message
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

  const selectedMessageKey = `${selectedTurn?.id ?? "msg"}-${safeIndex}`;

  const selectedHasIntent = Boolean(selectedTurn?.nlu);
  const selectedHasMemory =
    (selectedTurn?.suppliesContext?.length ?? 0) > 0
    || selectedTurn?.contextValidation?.detectRepeatedRequests !== undefined
    || (selectedTurn?.contextValidation?.allowReverificationSlots?.length ?? 0) > 0;
  const selectedHasBehavior = (selectedTurn?.behaviorChecks?.length ?? 0) > 0;
  const selectedHasFlow =
    (selectedTurn?.branches?.length ?? 0) > 0
    || Boolean(selectedTurn?.defaultNextTurnId);

  const selectedAllowConfirmSlots =
    selectedTurn?.contextValidation?.allowReverificationSlots ?? [];
  const selectedAllowConfirmCustom = selectedAllowConfirmSlots.filter(
    (name) => !slotNameSet.has(name),
  );

  function updateAllowConfirmSlots(nextSlots: string[] | undefined) {
    updateTurn(safeIndex, (turn) => {
      const existing = turn.contextValidation;
      const cleaned = nextSlots?.map((s) => s.trim()).filter(Boolean);
      const finalSlots = cleaned && cleaned.length > 0 ? cleaned : undefined;
      if (!finalSlots && existing?.detectRepeatedRequests === undefined) {
        return { ...turn, contextValidation: undefined };
      }
      return {
        ...turn,
        contextValidation: {
          ...existing,
          allowReverificationSlots: finalSlots,
        },
      };
    });
  }

  return (
    <div className="space-y-4">
      {/* Compact Automation Summary Bar */}
      <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={readinessBadgeVariant} className="text-[11px]">
              {READINESS_DISPLAY_LABELS[effectiveReadiness]}
            </Badge>
            {provenanceChips.map((chip) => (
              <Badge
                key={chip.label}
                variant={chip.label === "Custom" ? "gold" : "muted"}
                className="px-2 py-0 text-[10.5px]"
              >
                {chip.label}
                {chip.count > 1 ? ` (${chip.count})` : ""}
              </Badge>
            ))}
            {nluStatusChip && (
              <Badge
                variant={nluStatusChip.variant}
                className="px-2 py-0 text-[10.5px]"
              >
                {nluStatusChip.label}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {confirmResetOpen ? (
              <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2 py-1 text-xs">
                <span className="text-[var(--text-secondary)]">
                  Reset custom overrides to Auto?
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-6 px-2 text-[11px]"
                  disabled={disabled}
                  onClick={() => {
                    onChange(resetConversationOverridesToAuto(conversation));
                    setConfirmResetOpen(false);
                  }}
                >
                  Confirm
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[11px]"
                  onClick={() => setConfirmResetOpen(false)}
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1 px-2.5 text-xs"
                disabled={disabled || !hasOverrides}
                title={
                  hasOverrides
                    ? "Clear optional manual overrides and return to automatic configuration"
                    : "No custom overrides to reset"
                }
                onClick={() => setConfirmResetOpen(true)}
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Reset to Auto
              </Button>
            )}
          </div>
        </div>
        <p className="text-[11px] text-[var(--text-muted)]">
          Configuration preview — results are verified during execution.
        </p>
      </div>

      {/* Targeted Exception Banner */}
      {analysis && analysis.missingRequirements.length > 0 && (
        <Alert variant="warning" className="py-3">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription className="space-y-2 text-xs">
            <p className="font-semibold text-[var(--text-primary)]">
              Targeted exceptions ({analysis.missingRequirements.length})
            </p>
            <ul className="space-y-1.5">
              {analysis.missingRequirements.map((req, idx) => {
                const classified = classifyExceptionRequirement(req);
                const isPlatformLimitation =
                  classified.kind === "platform_limitation";
                return (
                  <li
                    key={`${req.code}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 py-2"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isPlatformLimitation ? (
                          <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
                            Environment / platform limitation
                          </Badge>
                        ) : (
                          <Badge variant="gold" className="px-1.5 py-0 text-[10px]">
                            {classified.kind === "structural_error"
                              ? "Configuration error"
                              : "Action needed"}
                          </Badge>
                        )}
                      </div>
                      <p className="text-[var(--text-primary)]">{req.message}</p>
                    </div>
                    {!isPlatformLimitation && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 shrink-0 px-2.5 text-xs"
                        onClick={() => handleJumpToRequirement(req)}
                      >
                        Resolve
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <Tabs
        value={sectionTab}
        onValueChange={(next) => {
          setSectionTab(next);
          setFocusedSection(null);
        }}
        className="space-y-4"
      >
        {/* Top Bar: 3 non-blocking sections + Chat settings toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
          <TabsList className="h-9">
            <TabsTrigger value="conversation" className="gap-1.5 text-xs">
              <span>Conversation</span>
              <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
                {conversation.turns.length}
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="validation" className="gap-1.5 text-xs">
              <span>Validation</span>
              {conversationRuleCount > 0 && (
                <Badge variant="muted" className="px-1.5 py-0 text-[10px]">
                  {conversationRuleCount}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="review" className="gap-1.5 text-xs">
              <span>Review</span>
              {review.blockingErrors.length > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-1.5 py-0 text-[10px] font-medium text-red-600 dark:text-red-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-red-500" aria-hidden="true" />
                  {review.blockingErrors.length}
                </span>
              ) : review.warnings.length > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0 text-[10px] font-medium text-amber-700 dark:text-amber-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                  {review.warnings.length}
                </span>
              ) : null}
            </TabsTrigger>
          </TabsList>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={settingsOpen ? "secondary" : "outline"}
              className="h-8 gap-1.5 text-xs"
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((prev) => !prev)}
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Chat settings</span>
              {settingsOpen ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </Button>
            {canDisableBuilder && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 px-2.5 text-xs"
                disabled={disabled}
                onClick={() => onDisableBuilder?.()}
              >
                Plain text
              </Button>
            )}
          </div>
        </div>

        {/* Collapsible Chat Settings Strip */}
        {settingsOpen && (
          <div className="space-y-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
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
                placeholder="https://chat.example.com or {{BASE_URL}}/chat"
                value={conversation.url}
                onChange={(event) =>
                  onChange({ ...conversation, url: event.target.value })
                }
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label
                  htmlFor={`${baseId}-start-turn`}
                  className="text-xs text-[var(--text-secondary)]"
                >
                  Starting message
                </Label>
                <SelectField
                  id={`${baseId}-start-turn`}
                  aria-label="Starting message"
                  disabled={disabled}
                  value={conversation.startTurnId ?? ""}
                  onValueChange={(next) =>
                    onChange({
                      ...conversation,
                      startTurnId: next || undefined,
                    })
                  }
                  options={[
                    { value: "", label: "Message 1 (default)" },
                    ...turnDestinationOptions,
                  ]}
                />
              </div>
              <div className="space-y-1">
                <Label
                  htmlFor={`${baseId}-max-turns`}
                  className="text-xs text-[var(--text-secondary)]"
                >
                  Maximum messages (1–{maxExecutedConversationTurns})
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
                  Multi-bubble wait (ms)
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

            <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 px-3 py-2">
              <summary className="cursor-pointer text-xs font-medium text-[var(--text-secondary)] select-none">
                Chatbot selectors
              </summary>
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label
                    htmlFor={`${baseId}-sel-input`}
                    className="text-[11px] text-[var(--text-secondary)]"
                  >
                    Message input selector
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
                    Send button selector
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
                    Chatbot reply selector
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
                    Submit action
                  </Label>
                  <SelectField
                    id={`${baseId}-sel-submit`}
                    aria-label="Submit action"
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
          </div>
        )}

        {/* Section 1: Conversation */}
        <TabsContent value="conversation" className="mt-0 space-y-3">
          {deleteBlockedWarning && (
            <Alert variant="warning" role="alert" className="py-2.5">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription className="text-xs">
                {deleteBlockedWarning}
              </AlertDescription>
            </Alert>
          )}

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[272px_minmax(0,1fr)]">
            {/* Left: Message Navigator */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Messages ({conversation.turns.length}/{maxConversationTurns})
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs"
                  disabled={
                    disabled || conversation.turns.length >= maxConversationTurns
                  }
                  onClick={handleAddMessage}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add
                </Button>
              </div>

              <div className="space-y-2">
                {conversation.turns.map((turn, idx) => {
                  const isSelected = idx === safeIndex;
                  const indicators: string[] = [];
                  if (turn.nlu) indicators.push("Intent");
                  if (
                    (turn.suppliesContext?.length ?? 0) > 0
                    || turn.contextValidation?.detectRepeatedRequests !== undefined
                    || (turn.contextValidation?.allowReverificationSlots?.length ?? 0) > 0
                  ) {
                    indicators.push("Memory");
                  }
                  if ((turn.behaviorChecks?.length ?? 0) > 0) {
                    indicators.push("Behavior");
                  }
                  if (
                    (turn.branches?.length ?? 0) > 0
                    || Boolean(turn.defaultNextTurnId)
                  ) {
                    indicators.push("Flow");
                  }

                  return (
                    <div
                      key={`${turn.id ?? "msg"}-${idx}`}
                      className={`rounded-lg border transition-colors ${
                        isSelected
                          ? "border-[var(--primary)] bg-[var(--nav-active-bg)]"
                          : "border-[var(--border-subtle)] bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)]/40"
                      }`}
                    >
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        className="w-full rounded-t-lg px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]/40"
                        onClick={() => setSelectedIndex(idx)}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--text-primary)]">
                            Message {idx + 1}
                          </span>
                          {turn.setupTurn && (
                            <span className="text-[10px] text-[var(--text-muted)]">
                              Any reply
                            </span>
                          )}
                        </div>
                        <p className="mt-1 truncate text-xs text-[var(--text-secondary)]">
                          {turn.input.trim() || "No message entered yet"}
                        </p>
                        {indicators.length > 0 && (
                          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-[var(--text-muted)]">
                            {indicators.map((label) => (
                              <span
                                key={label}
                                className="inline-flex items-center gap-1"
                              >
                                <span
                                  className="h-1.5 w-1.5 rounded-full bg-[var(--primary)]/70"
                                  aria-hidden="true"
                                />
                                {label}
                              </span>
                            ))}
                          </p>
                        )}
                      </button>

                      <div className="flex items-center justify-end gap-1 border-t border-[var(--border-subtle)]/70 px-2 py-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-1.5 text-[11px]"
                          aria-label={`Move message ${idx + 1} up`}
                          disabled={disabled || idx === 0}
                          onClick={() => handleMoveMessage(idx, idx - 1)}
                        >
                          <ArrowUp className="h-3 w-3" aria-hidden="true" />
                          Up
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-1.5 text-[11px]"
                          aria-label={`Move message ${idx + 1} down`}
                          disabled={
                            disabled || idx === conversation.turns.length - 1
                          }
                          onClick={() => handleMoveMessage(idx, idx + 1)}
                        >
                          <ArrowDown className="h-3 w-3" aria-hidden="true" />
                          Down
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-1.5 text-[11px]"
                          aria-label={`Remove message ${idx + 1}`}
                          disabled={disabled || conversation.turns.length <= 1}
                          onClick={() => handleRemoveMessage(idx)}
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

            {/* Right: Selected Message Workspace */}
            {selectedTurn && (
              <div className="min-w-0 space-y-5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4 sm:p-5">
                {/* Core Message & Reply Fields (always visible) */}
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-[var(--text-primary)]">
                      Message {safeIndex + 1}
                    </h4>
                  </div>

                  <div className="space-y-1.5">
                    <Label
                      htmlFor={`${baseId}-msg-input`}
                      className="text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Customer message
                    </Label>
                    <Textarea
                      id={`${baseId}-msg-input`}
                      rows={2}
                      disabled={disabled}
                      placeholder="Enter what the customer sends to the chatbot"
                      value={selectedTurn.input}
                      onChange={(event) =>
                        updateTurn(safeIndex, (turn) => ({
                          ...turn,
                          input: event.target.value,
                        }))
                      }
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-primary)] select-none">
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
                      <span>Accept any reply</span>
                    </label>
                    <p className="pl-5 text-[11px] text-[var(--text-muted)]">
                      Continue the conversation as long as the chatbot sends any
                      non-empty reply.
                    </p>
                  </div>

                  {!selectedTurn.setupTurn && (
                    <div className="space-y-3 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-3.5">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Label
                            htmlFor={`${baseId}-msg-method`}
                            className="text-xs font-medium text-[var(--text-secondary)]"
                          >
                            Response matching
                          </Label>
                          <SelectField
                            id={`${baseId}-msg-method`}
                            aria-label="Response matching"
                            className="h-8 min-w-[170px] text-xs"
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
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {MATCH_METHOD_DESCRIPTIONS[selectedTurn.method]}
                        </p>
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[var(--text-secondary)]">
                            {selectedTurn.method === "semantic"
                              ? `Approved chatbot replies (${selectedTurn.answers.length}/${maxApprovedAnswers})`
                              : "Expected chatbot reply"}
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
                              Add reply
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
                                aria-label={`Expected chatbot reply ${ansIdx + 1}`}
                                rows={2}
                                disabled={disabled}
                                placeholder="Enter what the chatbot should reply"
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
                    </div>
                  )}
                </div>

                {/* Optional Progressive-Disclosure Validation Sections */}
                <div key={selectedMessageKey} className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
                  <p className="text-xs font-medium text-[var(--text-muted)]">
                    Optional validations for Message {safeIndex + 1}
                  </p>

                  {/* 1. Intent */}
                  <details
                    open={selectedHasIntent}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/15"
                  >
                    <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 select-none hover:bg-[var(--surface-secondary)]/40">
                      <div className="space-y-0.5">
                        <span className="block text-xs font-semibold text-[var(--text-primary)]">
                          Intent
                        </span>
                        <span className="block text-[11px] text-[var(--text-muted)]">
                          Check what the chatbot understood.
                        </span>
                      </div>
                      <Badge
                        variant={nluEnabled ? "gold" : "muted"}
                        className="text-[10px]"
                      >
                        {nluEnabled
                          ? "Configured — platform availability unverified"
                          : "Not configured"}
                      </Badge>
                    </summary>

                    <div className="space-y-3 border-t border-[var(--border-subtle)] p-3.5">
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
                        <span>Enable intent check</span>
                      </label>

                      <p className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        Intent checks require metadata exposed by the connected
                        chatbot platform. An OAuth connection alone does not
                        confirm availability; Verified or Unavailable status is
                        recorded during execution.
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
                                Minimum confidence (0.00–1.00)
                              </Label>
                              <Input
                                id={`${baseId}-nlu-conf`}
                                type="number"
                                step="0.01"
                                min={0}
                                max={1}
                                disabled={disabled}
                                placeholder="Optional"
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
                                If metadata is unavailable
                              </Label>
                              <SelectField
                                id={`${baseId}-nlu-policy`}
                                aria-label="Metadata policy"
                                disabled={disabled}
                                value={
                                  selectedTurn.nlu?.metadataPolicy ?? "required"
                                }
                                onValueChange={(next) =>
                                  updateSelectedNlu((cur) => ({
                                    ...cur,
                                    metadataPolicy: next as NluMetadataPolicy,
                                  }))
                                }
                                options={NLU_POLICY_OPTIONS}
                              />
                            </div>
                          </div>

                          <p className="text-[11px] text-[var(--text-muted)]">
                            {(selectedTurn.nlu?.metadataPolicy ?? "required") ===
                            "required"
                              ? "Required: blocks the run for manual review if platform metadata is unavailable."
                              : "Optional: records metadata as unavailable without passing or failing."}
                          </p>

                          {/* Extracted details */}
                          <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-[var(--text-secondary)]">
                                Extracted details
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
                                No extracted details required.
                              </p>
                            ) : (
                              <div className="space-y-2">
                                {entityRows.map((row, eIdx) => (
                                  <div
                                    key={eIdx}
                                    className="grid grid-cols-1 gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2 sm:grid-cols-[140px_minmax(0,1fr)_auto]"
                                  >
                                    <Input
                                      aria-label={`Extracted detail ${eIdx + 1} name`}
                                      disabled={disabled}
                                      placeholder="Detail name"
                                      value={row.name}
                                      onChange={(event) => {
                                        const nextRows = entityRows.map(
                                          (item, i) =>
                                            i === eIdx
                                              ? {
                                                  ...item,
                                                  name: event.target.value,
                                                }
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
                                        Any non-empty value accepted
                                      </div>
                                    ) : (
                                      <CommaInput
                                        ariaLabel={`Extracted detail ${eIdx + 1} expected values`}
                                        disabled={disabled}
                                        placeholder="Expected values (comma-separated)"
                                        value={row.values}
                                        onChange={(values) => {
                                          const nextRows = entityRows.map(
                                            (item, i) =>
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
                                                        event.currentTarget
                                                          .checked,
                                                    }
                                                  : item,
                                            );
                                            updateSelectedNlu((cur) => ({
                                              ...cur,
                                              entities:
                                                serializeEntities(nextRows),
                                            }));
                                          }}
                                        />
                                        <span>Check presence only</span>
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
                                                        event.currentTarget
                                                          .checked,
                                                    }
                                                  : item,
                                            );
                                            updateSelectedNlu((cur) => ({
                                              ...cur,
                                              entities:
                                                serializeEntities(nextRows),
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
                                            entities:
                                              serializeEntities(nextRows),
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
                    </div>
                  </details>

                  {/* 2. Memory */}
                  <details
                    open={selectedHasMemory}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/15"
                  >
                    <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 select-none hover:bg-[var(--surface-secondary)]/40">
                      <div className="space-y-0.5">
                        <span className="block text-xs font-semibold text-[var(--text-primary)]">
                          Memory
                        </span>
                        <span className="block text-[11px] text-[var(--text-muted)]">
                          Track customer-provided information and prevent
                          repeated questions.
                        </span>
                      </div>
                      {selectedHasMemory && (
                        <Badge variant="default" className="text-[10px]">
                          Configured
                        </Badge>
                      )}
                    </summary>

                    <div className="space-y-4 border-t border-[var(--border-subtle)] p-3.5">
                      {/* Shared details */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[var(--text-secondary)]">
                            Shared details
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
                                  {
                                    slot: slotNames[0] ?? "",
                                    value: "",
                                  },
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
                            No customer details shared on this message.
                          </p>
                        ) : (
                          <div className="space-y-2">
                            {(selectedTurn.suppliesContext ?? []).map(
                              (supply: ConversationContextSupply, cIdx: number) => {
                                const isDefinedSlot =
                                  slotNames.length > 0
                                  && slotNameSet.has(supply.slot);
                                const selectValue =
                                  slotNames.length > 0
                                    ? isDefinedSlot
                                      ? supply.slot
                                      : CUSTOM_DETAIL_VALUE
                                    : CUSTOM_DETAIL_VALUE;

                                return (
                                  <div
                                    key={cIdx}
                                    className="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2.5"
                                  >
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[170px_minmax(0,1fr)_auto]">
                                      {slotNames.length > 0 ? (
                                        <SelectField
                                          aria-label={`Shared detail ${cIdx + 1}`}
                                          disabled={disabled}
                                          value={selectValue}
                                          onValueChange={(next) =>
                                            updateTurn(safeIndex, (turn) => ({
                                              ...turn,
                                              suppliesContext: (
                                                turn.suppliesContext ?? []
                                              ).map((item, i) =>
                                                i === cIdx
                                                  ? {
                                                      ...item,
                                                      slot:
                                                        next ===
                                                        CUSTOM_DETAIL_VALUE
                                                          ? isDefinedSlot
                                                            ? ""
                                                            : item.slot
                                                          : next,
                                                    }
                                                  : item,
                                              ),
                                            }))
                                          }
                                          options={[
                                            ...slotNames.map((name) => ({
                                              value: name,
                                              label: name,
                                            })),
                                            {
                                              value: CUSTOM_DETAIL_VALUE,
                                              label: "Custom detail…",
                                            },
                                          ]}
                                        />
                                      ) : (
                                        <Input
                                          aria-label={`Shared detail ${cIdx + 1} name`}
                                          disabled={disabled}
                                          placeholder="Detail name"
                                          value={supply.slot}
                                          onChange={(event) =>
                                            updateTurn(safeIndex, (turn) => ({
                                              ...turn,
                                              suppliesContext: (
                                                turn.suppliesContext ?? []
                                              ).map((item, i) =>
                                                i === cIdx
                                                  ? {
                                                      ...item,
                                                      slot: event.target.value,
                                                    }
                                                  : item,
                                              ),
                                            }))
                                          }
                                        />
                                      )}

                                      <Input
                                        aria-label={`Shared detail ${cIdx + 1} value`}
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
                                                ? {
                                                    ...item,
                                                    value: event.target.value,
                                                  }
                                                : item,
                                            ),
                                          }))
                                        }
                                      />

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
                                                next.length > 0
                                                  ? next
                                                  : undefined,
                                            };
                                          })
                                        }
                                      >
                                        Remove
                                      </Button>
                                    </div>

                                    {slotNames.length > 0
                                      && selectValue === CUSTOM_DETAIL_VALUE && (
                                        <Input
                                          aria-label={`Custom detail ${cIdx + 1} name`}
                                          disabled={disabled}
                                          placeholder="Enter custom detail name (e.g. account_number)"
                                          value={supply.slot}
                                          onChange={(event) =>
                                            updateTurn(safeIndex, (turn) => ({
                                              ...turn,
                                              suppliesContext: (
                                                turn.suppliesContext ?? []
                                              ).map((item, i) =>
                                                i === cIdx
                                                  ? {
                                                      ...item,
                                                      slot: event.target.value,
                                                    }
                                                  : item,
                                              ),
                                            }))
                                          }
                                        />
                                      )}

                                    <div className="flex flex-wrap items-center gap-4">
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
                                                        event.currentTarget
                                                          .checked || undefined,
                                                    }
                                                  : item,
                                              ),
                                            }))
                                          }
                                        />
                                        <span>Updates earlier detail</span>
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
                                                        event.currentTarget
                                                          .checked || undefined,
                                                    }
                                                  : item,
                                              ),
                                            }))
                                          }
                                        />
                                        <span>Sensitive</span>
                                      </label>
                                    </div>
                                  </div>
                                );
                              },
                            )}
                          </div>
                        )}
                      </div>

                      {/* Prevent repeated questions override */}
                      <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
                        <div className="max-w-[260px] space-y-1">
                          <Label
                            htmlFor={`${baseId}-repeat-override`}
                            className="text-xs text-[var(--text-secondary)]"
                          >
                            Prevent repeated questions
                          </Label>
                          <SelectField
                            id={`${baseId}-repeat-override`}
                            aria-label="Prevent repeated questions override"
                            disabled={disabled}
                            value={repeatOverrideValue}
                            onValueChange={(next) =>
                              updateTurn(safeIndex, (turn) => {
                                if (next === "inherit") {
                                  const allowSlots =
                                    turn.contextValidation
                                      ?.allowReverificationSlots;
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

                        {/* Allow confirmation */}
                        <div className="space-y-2">
                          <Label
                            htmlFor={`${baseId}-allow-confirm-extra`}
                            className="text-xs text-[var(--text-secondary)]"
                          >
                            Allow confirmation
                          </Label>
                          {slotNames.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {slotNames.map((name) => {
                                const checked =
                                  selectedAllowConfirmSlots.includes(name);
                                return (
                                  <label
                                    key={name}
                                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors select-none ${
                                      checked
                                        ? "border-[var(--primary)] bg-[var(--nav-active-bg)] font-medium text-[var(--text-primary)]"
                                        : "border-[var(--border-subtle)] bg-[var(--surface-primary)] text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]/50"
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                                      disabled={disabled}
                                      checked={checked}
                                      onChange={() => {
                                        const next = checked
                                          ? selectedAllowConfirmSlots.filter(
                                              (item) => item !== name,
                                            )
                                          : [
                                              ...selectedAllowConfirmSlots,
                                              name,
                                            ];
                                        updateAllowConfirmSlots(next);
                                      }}
                                    />
                                    <span>{name}</span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                          <CommaInput
                            id={`${baseId}-allow-confirm-extra`}
                            disabled={disabled}
                            placeholder={
                              slotNames.length > 0
                                ? "Additional detail names (optional, comma-separated)"
                                : "Detail names the chatbot may confirm (comma-separated)"
                            }
                            value={
                              slotNames.length > 0
                                ? selectedAllowConfirmCustom
                                : selectedAllowConfirmSlots
                            }
                            onChange={(extra) => {
                              if (slotNames.length === 0) {
                                updateAllowConfirmSlots(extra);
                              } else {
                                const keptDefined =
                                  selectedAllowConfirmSlots.filter((name) =>
                                    slotNameSet.has(name),
                                  );
                                const merged = Array.from(
                                  new Set([...keptDefined, ...(extra ?? [])]),
                                );
                                updateAllowConfirmSlots(merged);
                              }
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </details>

                  {/* 3. Behavior */}
                  <details
                    open={selectedHasBehavior}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/15"
                  >
                    <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 select-none hover:bg-[var(--surface-secondary)]/40">
                      <div className="space-y-0.5">
                        <span className="block text-xs font-semibold text-[var(--text-primary)]">
                          Behavior
                        </span>
                        <span className="block text-[11px] text-[var(--text-muted)]">
                          Validate how the chatbot responds.
                        </span>
                      </div>
                      {selectedHasBehavior && (
                        <Badge variant="default" className="text-[10px]">
                          {selectedTurn.behaviorChecks?.length}{" "}
                          {selectedTurn.behaviorChecks?.length === 1
                            ? "check"
                            : "checks"}
                        </Badge>
                      )}
                    </summary>

                    <div className="border-t border-[var(--border-subtle)] p-3.5">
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
                    </div>
                  </details>

                  {/* 4. Flow */}
                  <details
                    open={selectedHasFlow}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/15"
                  >
                    <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 select-none hover:bg-[var(--surface-secondary)]/40">
                      <div className="space-y-0.5">
                        <span className="block text-xs font-semibold text-[var(--text-primary)]">
                          Flow
                        </span>
                        <span className="block text-[11px] text-[var(--text-muted)]">
                          Control the next conversation message based on the
                          chatbot reply.
                        </span>
                      </div>
                      {selectedHasFlow && (
                        <Badge variant="emerald" className="text-[10px]">
                          {(selectedTurn.branches?.length ?? 0) > 0
                            ? `${selectedTurn.branches?.length} ${selectedTurn.branches?.length === 1 ? "rule" : "rules"}`
                            : "Custom next"}
                        </Badge>
                      )}
                    </summary>

                    <div className="space-y-4 border-t border-[var(--border-subtle)] p-3.5">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label
                            htmlFor={`${baseId}-default-next`}
                            className="text-xs text-[var(--text-secondary)]"
                          >
                            Next message
                          </Label>
                          <SelectField
                            id={`${baseId}-default-next`}
                            aria-label="Next message"
                            disabled={disabled}
                            value={selectedTurn.defaultNextTurnId ?? ""}
                            onValueChange={(next) =>
                              updateTurn(safeIndex, (turn) => ({
                                ...turn,
                                defaultNextTurnId: next || undefined,
                              }))
                            }
                            options={[
                              {
                                value: "",
                                label: "Continue to next message",
                              },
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
                            If multiple rules match
                          </Label>
                          <SelectField
                            id={`${baseId}-ambiguity`}
                            aria-label="If multiple rules match"
                            disabled={disabled}
                            value={
                              selectedTurn.branchAmbiguityPolicy ?? "review"
                            }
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
                            Response-based flow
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
                            Add rule
                          </Button>
                        </div>

                        {(selectedTurn.branches ?? []).length === 0 ? (
                          <p className="text-xs text-[var(--text-muted)]">
                            No response-based flow rules added.
                          </p>
                        ) : (
                          <div className="space-y-2.5">
                            {(selectedTurn.branches ?? []).map(
                              (rule: ConversationBranchRule, rIdx: number) => (
                                <div
                                  key={rIdx}
                                  className="space-y-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3"
                                >
                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[150px_minmax(0,1fr)]">
                                    <div className="space-y-1">
                                      <Label className="text-[11px] text-[var(--text-muted)]">
                                        When reply matches
                                      </Label>
                                      <SelectField
                                        aria-label={`Flow rule ${rIdx + 1} reply matching`}
                                        disabled={disabled}
                                        value={
                                          rule.when.replyMatch?.method ?? ""
                                        }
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
                                                                item.when
                                                                  .replyMatch
                                                                  ?.expected ??
                                                                "",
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
                                    </div>
                                    <div className="space-y-1">
                                      <Label className="text-[11px] text-[var(--text-muted)]">
                                        Expected reply text
                                      </Label>
                                      <Input
                                        aria-label={`Flow rule ${rIdx + 1} expected reply`}
                                        disabled={
                                          disabled || !rule.when.replyMatch
                                        }
                                        placeholder={
                                          rule.when.replyMatch
                                            ? "Text or pattern to match"
                                            : "Choose a match method first"
                                        }
                                        value={
                                          rule.when.replyMatch?.expected ?? ""
                                        }
                                        onChange={(event) =>
                                          updateTurn(safeIndex, (turn) => ({
                                            ...turn,
                                            branches: (turn.branches ?? []).map(
                                              (item, i) =>
                                                i === rIdx
                                                && item.when.replyMatch
                                                  ? {
                                                      ...item,
                                                      when: {
                                                        ...item.when,
                                                        replyMatch: {
                                                          ...item.when
                                                            .replyMatch,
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
                                    </div>
                                  </div>

                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_90px_minmax(0,1fr)_auto] sm:items-end">
                                    <div className="space-y-1">
                                      <Label className="text-[11px] text-[var(--text-muted)]">
                                        When verified intent is
                                      </Label>
                                      <Input
                                        aria-label={`Flow rule ${rIdx + 1} verified intent`}
                                        disabled={disabled}
                                        placeholder="Optional intent name"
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
                                    <div className="space-y-1">
                                      <Label className="text-[11px] text-[var(--text-muted)]">
                                        Priority
                                      </Label>
                                      <Input
                                        aria-label={`Flow rule ${rIdx + 1} priority`}
                                        type="number"
                                        disabled={disabled}
                                        placeholder="1"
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
                                    </div>
                                    <div className="space-y-1">
                                      <Label className="text-[11px] text-[var(--text-muted)]">
                                        Go to
                                      </Label>
                                      <SelectField
                                        aria-label={`Flow rule ${rIdx + 1} destination`}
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
                                    </div>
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
                                              next.length > 0
                                                ? next
                                                : undefined,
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
                    </div>
                  </details>
                </div>

                {/* Subtle collapsible Advanced message ID */}
                <details className="rounded-md border border-[var(--border-subtle)]/70 bg-[var(--surface-secondary)]/15 px-3 py-2">
                  <summary className="cursor-pointer text-[11px] font-medium text-[var(--text-muted)] select-none">
                    Advanced message ID ({selectedTurn.id?.trim() || `turn_${safeIndex + 1}`})
                  </summary>
                  <div className="mt-2 max-w-[260px] space-y-1">
                    <Label
                      htmlFor={`${baseId}-msg-id`}
                      className="text-[11px] text-[var(--text-secondary)]"
                    >
                      Stable message ID
                    </Label>
                    <Input
                      id={`${baseId}-msg-id`}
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
                </details>
              </div>
            )}
          </div>
        </TabsContent>

        {/* Section 2: Validation (Conversation-Wide Rules) */}
        <TabsContent value="validation" className="mt-0 space-y-5">
          {/* Customer details */}
          <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                  Customer details
                </h4>
                <p className="text-xs text-[var(--text-muted)]">
                  Define details customers may share so messages and data
                  collection checks can reference them consistently.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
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
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add detail
              </Button>
            </div>

            {(conversation.contextSlots ?? []).length === 0 ? (
              <p className="rounded-md border border-dashed border-[var(--border-subtle)] px-3 py-2.5 text-xs text-[var(--text-muted)]">
                No customer details defined yet.
              </p>
            ) : (
              <div className="space-y-2">
                {(conversation.contextSlots ?? []).map(
                  (slot: ConversationContextSlotDefinition, sIdx: number) => (
                    <div
                      key={sIdx}
                      className="grid grid-cols-1 gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-2.5 sm:grid-cols-[160px_minmax(0,1fr)_auto]"
                    >
                      <Input
                        aria-label={`Customer detail ${sIdx + 1} name`}
                        disabled={disabled}
                        placeholder="Name (e.g. order_id)"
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
                        ariaLabel={`Customer detail ${sIdx + 1} alternate phrasings`}
                        disabled={disabled}
                        placeholder="Alternate phrasings (comma-separated)"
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
                      <div className="flex flex-wrap items-center gap-3">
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
                          <span>Allow confirmation</span>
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

          {/* Prevent repeated questions default */}
          <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
            <div className="space-y-0.5">
              <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                Prevent repeated questions
              </h4>
              <p className="text-xs text-[var(--text-muted)]">
                Flag when the chatbot asks again for customer details that were
                already shared earlier in the conversation.
              </p>
            </div>

            <div className="space-y-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--text-primary)] select-none">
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
                <span>Enable repeated-question detection across all messages</span>
              </label>

              {conversation.contextValidation?.detectRepeatedRequests && (
                <div className="space-y-3 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-3">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2">
                      <Label
                        htmlFor={`${baseId}-ctx-policy`}
                        className="text-xs text-[var(--text-secondary)]"
                      >
                        If unclear
                      </Label>
                      <SelectField
                        id={`${baseId}-ctx-policy`}
                        aria-label="Repeated question policy"
                        className="h-8 min-w-[140px] text-xs"
                        disabled={disabled}
                        value={
                          conversation.contextValidation.policy ?? "required"
                        }
                        onValueChange={(next) =>
                          onChange({
                            ...conversation,
                            contextValidation: {
                              ...conversation.contextValidation,
                              policy: next as ContextValidationPolicy,
                            },
                          })
                        }
                        options={CONTEXT_POLICY_OPTIONS}
                      />
                    </div>

                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)] select-none">
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                        disabled={disabled}
                        checked={Boolean(
                          conversation.contextValidation
                            .useSemanticForAmbiguous,
                        )}
                        onChange={(event) =>
                          onChange({
                            ...conversation,
                            contextValidation: {
                              ...conversation.contextValidation,
                              useSemanticForAmbiguous:
                                event.currentTarget.checked,
                            },
                          })
                        }
                      />
                      <span>Use AI meaning check when unclear</span>
                    </label>
                  </div>

                  {conversation.contextValidation.useSemanticForAmbiguous && (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      When a chatbot reply is ambiguous, AI evaluation will help
                      determine whether it is re-asking for a previously shared
                      detail.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Conversation-wide behaviors */}
          <div
            id={`${baseId}-section-behavior`}
            className={
              focusedSection === "behavior"
                ? "space-y-3 rounded-lg border border-[var(--gold-primary)] bg-[var(--surface-primary)] p-4 ring-1 ring-[var(--gold-primary)]/30"
                : "space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4"
            }
          >
            <div className="space-y-0.5">
              <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                Conversation-wide behaviors
              </h4>
              <p className="text-xs text-[var(--text-muted)]">
                Apply checks across the entire conversation or verify the
                chatbot&apos;s initial greeting before the first customer message.
              </p>
            </div>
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

          {/* Intent metadata status reference */}
          <div
            id={`${baseId}-section-intent`}
            className={
              focusedSection === "intent"
                ? "space-y-2.5 rounded-lg border border-[var(--gold-primary)] bg-[var(--surface-secondary)]/20 p-4 ring-1 ring-[var(--gold-primary)]/30"
                : "space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 p-4"
            }
          >
            <h4 className="text-xs font-semibold text-[var(--text-primary)]">
              Intent metadata status reference
            </h4>
            <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2.5">
                <dt className="font-medium text-[var(--text-primary)]">
                  Not configured
                </dt>
                <dd className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  No intent check is enabled for the message.
                </dd>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2.5">
                <dt className="font-medium text-[var(--text-primary)]">
                  Configured — platform availability unverified
                </dt>
                <dd className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  Intent check is saved, but platform metadata exposure is only
                  confirmed when a test runs.
                </dd>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2.5">
                <dt className="font-medium text-[var(--text-primary)]">
                  Unavailable during execution
                </dt>
                <dd className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  The connected chatbot platform did not expose NLU metadata
                  during the run.
                </dd>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-2.5">
                <dt className="font-medium text-[var(--text-primary)]">
                  Verified during execution
                </dt>
                <dd className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  Platform metadata was received and evaluated against your
                  expected intent and extracted details.
                </dd>
              </div>
            </dl>
          </div>
        </TabsContent>

        {/* Section 3: Review (Pre-Save Configuration Summary) */}
        <TabsContent value="review" className="mt-0 space-y-4">
          {/* 6-metric summary grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
              <p className="text-[11px] text-[var(--text-muted)]">Messages</p>
              <p className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                {review.messageCount}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
              <p className="text-[11px] text-[var(--text-muted)]">
                Response checks
              </p>
              <p className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                {review.responseCheckCount}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
              <p className="text-[11px] text-[var(--text-muted)]">
                Intent checks
              </p>
              <p className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                {review.intentCheckCount}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
              <p className="text-[11px] text-[var(--text-muted)]">
                Customer details
              </p>
              <p className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                {review.trackedDetails.length}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
              <p className="text-[11px] text-[var(--text-muted)]">
                Behavior checks
              </p>
              <p className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                {review.behaviorCheckCount}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3">
              <p className="text-[11px] text-[var(--text-muted)]">Flow rules</p>
              <p className="mt-1 text-lg font-semibold text-[var(--text-primary)]">
                {review.flowRuleCount}
              </p>
            </div>
          </div>

          {/* Blocking errors */}
          {review.blockingErrors.length > 0 ? (
            <Alert variant="destructive" role="alert" className="py-3">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription className="space-y-1.5 text-xs">
                <p className="font-semibold">
                  Blocking errors ({review.blockingErrors.length}) — fix before
                  saving:
                </p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {review.blockingErrors.map((err, idx) => (
                    <li key={idx}>{err}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>No blocking configuration errors. Ready to save.</span>
            </div>
          )}

          {/* Informational warnings */}
          {review.warnings.length > 0 && (
            <Alert variant="warning" className="py-3">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription className="space-y-1.5 text-xs">
                <p className="font-semibold">
                  Informational notices ({review.warnings.length}) — does not
                  block saving:
                </p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {review.warnings.map((warning, idx) => (
                    <li key={idx}>{warning}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          {/* Expected conversation flow */}
          <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
            <h4 className="text-xs font-semibold text-[var(--text-primary)]">
              Expected conversation flow
            </h4>
            <ol className="space-y-2">
              {review.flowSummary.map((item) => (
                <li
                  key={`${item.id}-${item.index}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/20 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="font-semibold text-[var(--text-primary)] hover:underline"
                        onClick={() => {
                          setSelectedIndex(item.index);
                          setSectionTab("conversation");
                        }}
                      >
                        Message {item.index + 1}
                      </button>
                      <span className="truncate text-[var(--text-secondary)]">
                        {item.inputPreview}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {item.checks.map((checkLabel) => (
                        <Badge
                          key={checkLabel}
                          variant="muted"
                          className="px-1.5 py-0 text-[10px]"
                        >
                          {checkLabel}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <div className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{item.nextLabel}</span>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
