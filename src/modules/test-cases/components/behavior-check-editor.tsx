"use client";

import { useId, useState } from "react";
import { AlertTriangle, Plus, Trash2, X } from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { SelectField } from "@/shared/components/ui/select-field";
import { Textarea } from "@/shared/components/ui/textarea";
import {
  behaviorCheckTypes,
  behaviorDaysOfWeek,
  matchingMethods,
  type BehaviorCheckConfig,
  type BehaviorCheckPolicy,
  type BehaviorCheckType,
  type BehaviorDayOfWeek,
  type BusinessHoursWindow,
  type ConversationContextSlotDefinition,
  type HandoverExpectationMode,
  type MatchingMethod,
} from "../../../../apps/worker/src/qa/contracts.ts";

export interface BehaviorCheckEditorProps {
  scope: "conversation" | "turn";
  checks: BehaviorCheckConfig[];
  contextSlots?: readonly ConversationContextSlotDefinition[] | undefined;
  disabled?: boolean | undefined;
  onChange: (checks: BehaviorCheckConfig[]) => void;
}

export const BEHAVIOR_CHECK_LABELS: Record<BehaviorCheckType, string> = {
  greeting: "Greeting",
  data_capture: "Data collection",
  fallback: "Unknown inquiry",
  handover: "Agent transfer",
  business_hours: "Business hours",
  empty_response: "Empty reply",
  language: "Language",
  tone: "Tone",
};

export const BEHAVIOR_CHECK_DESCRIPTIONS: Record<BehaviorCheckType, string> = {
  greeting: "Verify the chatbot greets the customer with an approved welcome message.",
  data_capture: "Verify the chatbot asks for required customer details without repeating shared ones.",
  fallback: "Verify how the chatbot responds when it cannot answer an inquiry.",
  handover: "Verify how the chatbot offers, requests, or completes transfer to a human agent.",
  business_hours: "Verify the chatbot gives open-hours or closed-hours replies based on schedule.",
  empty_response: "Fail the test if the chatbot sends a blank or whitespace-only reply.",
  language: "Verify the chatbot replies in the expected language.",
  tone: "Verify the chatbot avoids disallowed phrasing and follows tone guidelines.",
};

export const MATCH_METHOD_LABELS: Record<MatchingMethod, string> = {
  contains: "Contains text",
  exact: "Exact text",
  keyword: "Keywords",
  semantic: "Meaning (AI)",
  regex: "Pattern (Regex)",
};

const DAY_LABELS: Record<BehaviorDayOfWeek, string> = {
  mon: "Mon",
  tue: "Tue",
  wed: "Wed",
  thu: "Thu",
  fri: "Fri",
  sat: "Sat",
  sun: "Sun",
};

const ORDERED_DAYS: readonly BehaviorDayOfWeek[] = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
];

const POLICY_OPTIONS = [
  { value: "required", label: "Required" },
  { value: "optional", label: "Optional" },
] as const;

const MATCH_METHOD_OPTIONS = matchingMethods.map((method) => ({
  value: method,
  label: MATCH_METHOD_LABELS[method],
}));

const HANDOVER_MODE_OPTIONS = [
  { value: "offer", label: "Offer transfer" },
  { value: "request", label: "Request transfer" },
  { value: "confirmed_transfer", label: "Confirmed transfer" },
] as const;

const HANDOVER_MODE_DESCRIPTIONS: Record<HandoverExpectationMode, string> = {
  offer: "Chatbot offers to connect the customer to a human agent.",
  request: "Chatbot acknowledges a transfer request or starts the handover process.",
  confirmed_transfer:
    "Requires authorized platform transfer evidence. A chatbot message promising a transfer is not proof.",
};

const GREETING_STAGE_OPTIONS = [
  { value: "initial_greeting", label: "Initial greeting" },
  { value: "turn", label: "During message" },
] as const;

function createDefaultBehaviorCheck(
  type: BehaviorCheckType,
  scope: "conversation" | "turn",
): BehaviorCheckConfig {
  switch (type) {
    case "greeting":
      return {
        type,
        policy: "required",
        ...(scope === "conversation" ? { stage: "initial_greeting" as const } : {}),
        answerMatchMethod: "contains",
        approvedAnswers: [],
      };
    case "data_capture":
      return {
        type,
        policy: "required",
        requiredSlots: [],
        prohibitAlreadySupplied: false,
      };
    case "fallback":
      return {
        type,
        policy: "required",
        answerMatchMethod: "contains",
        approvedAnswers: [],
        requireClarification: false,
        requireEscalation: false,
      };
    case "handover":
      return {
        type,
        policy: "required",
        handoverMode: "offer",
        answerMatchMethod: "contains",
      };
    case "business_hours":
      return {
        type,
        policy: "required",
        schedule: {
          timezone: "",
          windows: [
            {
              days: ["mon", "tue", "wed", "thu", "fri"],
              start: "09:00",
              end: "17:00",
            },
          ],
        },
        answerMatchMethod: "contains",
      };
    case "empty_response":
      return {
        type,
        policy: "required",
      };
    case "language":
      return {
        type,
        policy: "required",
        expectedLanguages: [],
        allowMixedLanguage: false,
        useSemantic: false,
      };
    case "tone":
      return {
        type,
        policy: "required",
        prohibitedPatterns: [],
        approvedAnswers: [],
        rubric: "",
        useSemantic: false,
      };
  }
}

function linesToArray(text: string): string[] | undefined {
  if (!text) return undefined;
  return text.split("\n");
}

function cleanLines(values: readonly string[] | undefined): string[] | undefined {
  if (!values) return undefined;
  const cleaned = values.map((line) => line.trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned : undefined;
}

function CommaListField({
  id,
  value,
  placeholder,
  disabled,
  onChange,
}: {
  id: string;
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
      disabled={disabled}
      placeholder={placeholder}
      value={draft ?? joined}
      onFocus={() => setDraft(joined)}
      onChange={(event) => {
        const raw = event.target.value;
        setDraft(raw);
        const parsed = raw
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
        onChange(parsed.length > 0 ? parsed : undefined);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

function DataCaptureSlotPicker({
  cardId,
  slotNames,
  requiredSlots,
  disabled,
  onChange,
}: {
  cardId: string;
  slotNames: readonly string[];
  requiredSlots: readonly string[];
  disabled?: boolean | undefined;
  onChange: (next: string[] | undefined) => void;
}) {
  const [customSlot, setCustomSlot] = useState("");
  const normalizedSelected = requiredSlots.map((s) => s.trim()).filter(Boolean);
  const selectedSet = new Set(normalizedSelected);
  const definedSet = new Set(slotNames);
  const customOnly = normalizedSelected.filter((s) => !definedSet.has(s));

  function toggleSlot(name: string) {
    const next = selectedSet.has(name)
      ? normalizedSelected.filter((item) => item !== name)
      : [...normalizedSelected, name];
    onChange(next.length > 0 ? next : undefined);
  }

  function addCustomSlot() {
    const trimmed = customSlot.trim();
    if (!trimmed) return;
    if (!selectedSet.has(trimmed)) {
      onChange([...normalizedSelected, trimmed]);
    }
    setCustomSlot("");
  }

  return (
    <div className="space-y-2.5">
      <div className="space-y-1.5">
        <span className="block text-xs font-medium text-[var(--text-secondary)]">
          Required customer details
        </span>
        {slotNames.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {slotNames.map((name) => {
              const checked = selectedSet.has(name);
              return (
                <label
                  key={name}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors select-none ${
                    checked
                      ? "border-[var(--primary)] bg-[var(--nav-active-bg)] font-medium text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]/60"
                  }`}
                >
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                    disabled={disabled}
                    checked={checked}
                    onChange={() => toggleSlot(name)}
                  />
                  <span>{name}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {customOnly.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {customOnly.map((name) => (
            <span
              key={name}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/50 px-2 py-0.5 text-xs text-[var(--text-primary)]"
            >
              <span>{name}</span>
              <button
                type="button"
                aria-label={`Remove ${name}`}
                disabled={disabled}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                onClick={() => toggleSlot(name)}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2">
        <Input
          id={`${cardId}-custom-slot`}
          aria-label="Add custom customer detail"
          disabled={disabled}
          placeholder={
            slotNames.length > 0
              ? "Add another detail name (e.g. reference_number)"
              : "Enter detail name (e.g. order_id, email)"
          }
          value={customSlot}
          onChange={(event) => setCustomSlot(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              addCustomSlot();
            }
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || !customSlot.trim()}
          onClick={addCustomSlot}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add
        </Button>
      </div>
    </div>
  );
}

export function BehaviorCheckEditor({
  scope,
  checks,
  contextSlots,
  disabled,
  onChange,
}: BehaviorCheckEditorProps) {
  const baseId = useId();
  const [selectedType, setSelectedType] = useState<BehaviorCheckType>("greeting");

  const slotNames = (contextSlots ?? [])
    .map((slot) => slot.name.trim())
    .filter(Boolean);

  function addCheck() {
    onChange([...checks, createDefaultBehaviorCheck(selectedType, scope)]);
  }

  function updateCheck(
    index: number,
    updater: (check: BehaviorCheckConfig) => BehaviorCheckConfig,
  ) {
    onChange(checks.map((check, i) => (i === index ? updater(check) : check)));
  }

  function removeCheck(index: number) {
    onChange(checks.filter((_, i) => i !== index));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[200px] flex-1 space-y-1">
          <Label
            htmlFor={`${baseId}-add-type`}
            className="text-xs font-medium text-[var(--text-secondary)]"
          >
            Add check
          </Label>
          <SelectField
            id={`${baseId}-add-type`}
            aria-label="Behavior check type"
            disabled={disabled}
            value={selectedType}
            onValueChange={(next) => setSelectedType(next as BehaviorCheckType)}
            options={behaviorCheckTypes.map((type) => ({
              value: type,
              label: BEHAVIOR_CHECK_LABELS[type],
            }))}
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={addCheck}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add
        </Button>
      </div>

      {checks.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[var(--border-subtle)] px-3 py-2.5 text-xs text-[var(--text-muted)]">
          No behavior checks added yet. Add only the checks needed for this{" "}
          {scope === "conversation" ? "conversation" : "message"}.
        </p>
      ) : (
        <div className="space-y-3">
          {checks.map((check, index) => {
            const cardId = `${baseId}-check-${index}`;
            const schedule = check.schedule ?? {
              timezone: "",
              windows: [],
            };
            const requiredSlots = check.requiredSlots ?? [];
            const handoverMode = check.handoverMode ?? "offer";

            return (
              <div
                key={`${check.type}-${index}`}
                className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3.5"
              >
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="default">
                        {BEHAVIOR_CHECK_LABELS[check.type]}
                      </Badge>
                      {scope === "conversation" && check.type === "greeting" && (
                        <SelectField
                          aria-label="Greeting stage"
                          className="h-7 min-w-[140px] text-xs"
                          disabled={disabled}
                          value={check.stage ?? "turn"}
                          onValueChange={(next) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              stage: next as "initial_greeting" | "turn",
                            }))
                          }
                          options={GREETING_STAGE_OPTIONS}
                        />
                      )}
                      <SelectField
                        aria-label="Behavior check policy"
                        className="h-7 min-w-[105px] text-xs"
                        disabled={disabled}
                        value={check.policy ?? "required"}
                        onValueChange={(next) =>
                          updateCheck(index, (cur) => ({
                            ...cur,
                            policy: next as BehaviorCheckPolicy,
                          }))
                        }
                        options={POLICY_OPTIONS}
                      />
                    </div>
                    <p className="text-xs text-[var(--text-muted)]">
                      {BEHAVIOR_CHECK_DESCRIPTIONS[check.type]}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => removeCheck(index)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove
                  </Button>
                </div>

                {/* Type-specific fields */}
                {check.type === "greeting" && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_175px]">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-answers`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Approved replies (one per line)
                        </Label>
                        <Textarea
                          id={`${cardId}-answers`}
                          rows={2}
                          disabled={disabled}
                          placeholder="Welcome! How can I help you today?"
                          value={(check.approvedAnswers ?? []).join("\n")}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              approvedAnswers: linesToArray(event.target.value),
                            }))
                          }
                          onBlur={() =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              approvedAnswers: cleanLines(cur.approvedAnswers),
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-method`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Response matching
                        </Label>
                        <SelectField
                          id={`${cardId}-method`}
                          aria-label="Response matching"
                          disabled={disabled}
                          value={check.answerMatchMethod ?? "contains"}
                          onValueChange={(next) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              answerMatchMethod: next as MatchingMethod,
                            }))
                          }
                          options={MATCH_METHOD_OPTIONS}
                        />
                      </div>
                    </div>
                    <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 px-2.5 py-2">
                      <summary className="cursor-pointer text-xs font-medium text-[var(--text-secondary)] select-none">
                        Disallowed replies
                      </summary>
                      <div className="mt-2 space-y-1">
                        <Label
                          htmlFor={`${cardId}-prohibited`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Patterns not allowed in the reply (one per line)
                        </Label>
                        <Textarea
                          id={`${cardId}-prohibited`}
                          rows={2}
                          disabled={disabled}
                          className="font-mono text-xs"
                          value={(check.prohibitedPatterns ?? []).join("\n")}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              prohibitedPatterns: linesToArray(event.target.value),
                            }))
                          }
                          onBlur={() =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              prohibitedPatterns: cleanLines(cur.prohibitedPatterns),
                            }))
                          }
                        />
                      </div>
                    </details>
                  </div>
                )}

                {check.type === "data_capture" && (
                  <div className="space-y-3">
                    <DataCaptureSlotPicker
                      cardId={cardId}
                      slotNames={slotNames}
                      requiredSlots={requiredSlots}
                      disabled={disabled}
                      onChange={(nextSlots) =>
                        updateCheck(index, (cur) => ({
                          ...cur,
                          requiredSlots: nextSlots,
                        }))
                      }
                    />

                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)] select-none">
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                        disabled={disabled}
                        checked={Boolean(check.prohibitAlreadySupplied)}
                        onChange={(event) =>
                          updateCheck(index, (cur) => ({
                            ...cur,
                            prohibitAlreadySupplied: event.currentTarget.checked,
                          }))
                        }
                      />
                      <span>Do not re-ask for already shared details</span>
                    </label>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_175px]">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-dc-answers`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Approved replies (optional, one per line)
                        </Label>
                        <Textarea
                          id={`${cardId}-dc-answers`}
                          rows={2}
                          disabled={disabled}
                          value={(check.approvedAnswers ?? []).join("\n")}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              approvedAnswers: linesToArray(event.target.value),
                            }))
                          }
                          onBlur={() =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              approvedAnswers: cleanLines(cur.approvedAnswers),
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-dc-method`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Response matching
                        </Label>
                        <SelectField
                          id={`${cardId}-dc-method`}
                          aria-label="Response matching"
                          disabled={disabled}
                          value={check.answerMatchMethod ?? "contains"}
                          onValueChange={(next) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              answerMatchMethod: next as MatchingMethod,
                            }))
                          }
                          options={MATCH_METHOD_OPTIONS}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {check.type === "fallback" && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_175px]">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-fb-answers`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Approved replies (one per line)
                        </Label>
                        <Textarea
                          id={`${cardId}-fb-answers`}
                          rows={2}
                          disabled={disabled}
                          value={(check.approvedAnswers ?? []).join("\n")}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              approvedAnswers: linesToArray(event.target.value),
                            }))
                          }
                          onBlur={() =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              approvedAnswers: cleanLines(cur.approvedAnswers),
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-fb-method`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Response matching
                        </Label>
                        <SelectField
                          id={`${cardId}-fb-method`}
                          aria-label="Response matching"
                          disabled={disabled}
                          value={check.answerMatchMethod ?? "contains"}
                          onValueChange={(next) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              answerMatchMethod: next as MatchingMethod,
                            }))
                          }
                          options={MATCH_METHOD_OPTIONS}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)] select-none">
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                          disabled={disabled}
                          checked={Boolean(check.requireClarification)}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              requireClarification: event.currentTarget.checked,
                            }))
                          }
                        />
                        <span>Ask customer to clarify</span>
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)] select-none">
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                          disabled={disabled}
                          checked={Boolean(check.requireEscalation)}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              requireEscalation: event.currentTarget.checked,
                            }))
                          }
                        />
                        <span>Offer human agent</span>
                      </label>
                    </div>

                    <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 px-2.5 py-2">
                      <summary className="cursor-pointer text-xs font-medium text-[var(--text-secondary)] select-none">
                        Disallowed replies
                      </summary>
                      <div className="mt-2 space-y-1">
                        <Label
                          htmlFor={`${cardId}-fb-prohibited`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Patterns not allowed in the reply (one per line)
                        </Label>
                        <Textarea
                          id={`${cardId}-fb-prohibited`}
                          rows={2}
                          disabled={disabled}
                          className="font-mono text-xs"
                          value={(check.prohibitedPatterns ?? []).join("\n")}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              prohibitedPatterns: linesToArray(event.target.value),
                            }))
                          }
                          onBlur={() =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              prohibitedPatterns: cleanLines(cur.prohibitedPatterns),
                            }))
                          }
                        />
                      </div>
                    </details>
                  </div>
                )}

                {check.type === "handover" && (
                  <div className="space-y-2.5">
                    <div className="max-w-[260px] space-y-1">
                      <Label
                        htmlFor={`${cardId}-handover-mode`}
                        className="text-xs text-[var(--text-secondary)]"
                      >
                        Transfer expectation
                      </Label>
                      <SelectField
                        id={`${cardId}-handover-mode`}
                        aria-label="Transfer expectation"
                        disabled={disabled}
                        value={handoverMode}
                        onValueChange={(next) =>
                          updateCheck(index, (cur) => ({
                            ...cur,
                            handoverMode: next as HandoverExpectationMode,
                          }))
                        }
                        options={HANDOVER_MODE_OPTIONS}
                      />
                    </div>

                    {handoverMode === "confirmed_transfer" ? (
                      <Alert variant="warning" className="py-2.5">
                        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                        <AlertDescription className="text-xs">
                          Requires authorized platform transfer evidence. A chatbot
                          message promising a transfer is not proof.
                        </AlertDescription>
                      </Alert>
                    ) : (
                      <p className="text-xs text-[var(--text-muted)]">
                        {HANDOVER_MODE_DESCRIPTIONS[handoverMode]}
                      </p>
                    )}

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_175px]">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-ho-answers`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Approved replies (optional, one per line)
                        </Label>
                        <Textarea
                          id={`${cardId}-ho-answers`}
                          rows={2}
                          disabled={disabled}
                          value={(check.approvedAnswers ?? []).join("\n")}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              approvedAnswers: linesToArray(event.target.value),
                            }))
                          }
                          onBlur={() =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              approvedAnswers: cleanLines(cur.approvedAnswers),
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-ho-method`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Response matching
                        </Label>
                        <SelectField
                          id={`${cardId}-ho-method`}
                          aria-label="Response matching"
                          disabled={disabled}
                          value={check.answerMatchMethod ?? "contains"}
                          onValueChange={(next) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              answerMatchMethod: next as MatchingMethod,
                            }))
                          }
                          options={MATCH_METHOD_OPTIONS}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {check.type === "business_hours" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-tz`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Timezone (IANA)
                        </Label>
                        <Input
                          id={`${cardId}-tz`}
                          disabled={disabled}
                          placeholder="e.g. Asia/Manila or UTC"
                          value={schedule.timezone}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              schedule: {
                                timezone: event.target.value,
                                windows: cur.schedule?.windows ?? [],
                                holidays: cur.schedule?.holidays,
                              },
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-holidays`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Holidays (optional, YYYY-MM-DD)
                        </Label>
                        <CommaListField
                          id={`${cardId}-holidays`}
                          disabled={disabled}
                          placeholder="2026-12-25, 2027-01-01"
                          value={schedule.holidays}
                          onChange={(nextHolidays) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              schedule: {
                                timezone: cur.schedule?.timezone ?? "",
                                windows: cur.schedule?.windows ?? [],
                                holidays: nextHolidays,
                              },
                            }))
                          }
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--text-secondary)]">
                          Operating hours windows
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          disabled={disabled}
                          onClick={() =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              schedule: {
                                timezone: cur.schedule?.timezone ?? "",
                                holidays: cur.schedule?.holidays,
                                windows: [
                                  ...(cur.schedule?.windows ?? []),
                                  {
                                    days: ["mon", "tue", "wed", "thu", "fri"],
                                    start: "09:00",
                                    end: "17:00",
                                  },
                                ],
                              },
                            }))
                          }
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          Add window
                        </Button>
                      </div>

                      {schedule.windows.map((win: BusinessHoursWindow, wIdx: number) => (
                        <div
                          key={wIdx}
                          className="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2.5">
                              {ORDERED_DAYS.filter((day) =>
                                behaviorDaysOfWeek.includes(day),
                              ).map((day) => {
                                const checked = win.days.includes(day);
                                return (
                                  <label
                                    key={day}
                                    className="inline-flex cursor-pointer items-center gap-1 text-xs text-[var(--text-primary)] select-none"
                                  >
                                    <input
                                      type="checkbox"
                                      className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                                      disabled={disabled}
                                      checked={checked}
                                      onChange={(event) => {
                                        const nextDays = event.currentTarget.checked
                                          ? [...win.days, day]
                                          : win.days.filter((d) => d !== day);
                                        updateCheck(index, (cur) => ({
                                          ...cur,
                                          schedule: {
                                            timezone: cur.schedule?.timezone ?? "",
                                            holidays: cur.schedule?.holidays,
                                            windows: (cur.schedule?.windows ?? []).map(
                                              (item, i) =>
                                                i === wIdx
                                                  ? { ...item, days: nextDays }
                                                  : item,
                                            ),
                                          },
                                        }));
                                      }}
                                    />
                                    <span>{DAY_LABELS[day]}</span>
                                  </label>
                                );
                              })}
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={disabled}
                              onClick={() =>
                                updateCheck(index, (cur) => ({
                                  ...cur,
                                  schedule: {
                                    timezone: cur.schedule?.timezone ?? "",
                                    holidays: cur.schedule?.holidays,
                                    windows: (cur.schedule?.windows ?? []).filter(
                                      (_, i) => i !== wIdx,
                                    ),
                                  },
                                }))
                              }
                            >
                              Remove
                            </Button>
                          </div>

                          <div className="grid grid-cols-2 gap-2 sm:max-w-[280px]">
                            <div className="space-y-1">
                              <Label
                                htmlFor={`${cardId}-win-${wIdx}-start`}
                                className="text-[11px] text-[var(--text-muted)]"
                              >
                                Start (HH:MM)
                              </Label>
                              <Input
                                id={`${cardId}-win-${wIdx}-start`}
                                disabled={disabled}
                                className="font-mono text-xs"
                                placeholder="09:00"
                                value={win.start}
                                onChange={(event) =>
                                  updateCheck(index, (cur) => ({
                                    ...cur,
                                    schedule: {
                                      timezone: cur.schedule?.timezone ?? "",
                                      holidays: cur.schedule?.holidays,
                                      windows: (cur.schedule?.windows ?? []).map(
                                        (item, i) =>
                                          i === wIdx
                                            ? { ...item, start: event.target.value }
                                            : item,
                                      ),
                                    },
                                  }))
                                }
                              />
                            </div>
                            <div className="space-y-1">
                              <Label
                                htmlFor={`${cardId}-win-${wIdx}-end`}
                                className="text-[11px] text-[var(--text-muted)]"
                              >
                                End (HH:MM)
                              </Label>
                              <Input
                                id={`${cardId}-win-${wIdx}-end`}
                                disabled={disabled}
                                className="font-mono text-xs"
                                placeholder="17:00"
                                value={win.end}
                                onChange={(event) =>
                                  updateCheck(index, (cur) => ({
                                    ...cur,
                                    schedule: {
                                      timezone: cur.schedule?.timezone ?? "",
                                      holidays: cur.schedule?.holidays,
                                      windows: (cur.schedule?.windows ?? []).map(
                                        (item, i) =>
                                          i === wIdx
                                            ? { ...item, end: event.target.value }
                                            : item,
                                      ),
                                    },
                                  }))
                                }
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-open-replies`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Open-hours replies (one per line)
                        </Label>
                        <Textarea
                          id={`${cardId}-open-replies`}
                          rows={2}
                          disabled={disabled}
                          value={(check.openExpectedAnswers ?? []).join("\n")}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              openExpectedAnswers: linesToArray(event.target.value),
                            }))
                          }
                          onBlur={() =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              openExpectedAnswers: cleanLines(cur.openExpectedAnswers),
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-closed-replies`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Closed-hours replies (one per line)
                        </Label>
                        <Textarea
                          id={`${cardId}-closed-replies`}
                          rows={2}
                          disabled={disabled}
                          value={(check.closedExpectedAnswers ?? []).join("\n")}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              closedExpectedAnswers: linesToArray(event.target.value),
                            }))
                          }
                          onBlur={() =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              closedExpectedAnswers: cleanLines(cur.closedExpectedAnswers),
                            }))
                          }
                        />
                      </div>
                    </div>

                    <div className="max-w-[200px] space-y-1">
                      <Label
                        htmlFor={`${cardId}-bh-method`}
                        className="text-xs text-[var(--text-secondary)]"
                      >
                        Response matching
                      </Label>
                      <SelectField
                        id={`${cardId}-bh-method`}
                        aria-label="Response matching"
                        disabled={disabled}
                        value={check.answerMatchMethod ?? "contains"}
                        onValueChange={(next) =>
                          updateCheck(index, (cur) => ({
                            ...cur,
                            answerMatchMethod: next as MatchingMethod,
                          }))
                        }
                        options={MATCH_METHOD_OPTIONS}
                      />
                    </div>
                  </div>
                )}

                {check.type === "empty_response" && (
                  <p className="text-xs text-[var(--text-secondary)]">
                    Fails if the chatbot sends a blank or whitespace-only reply.
                    Missing replies remain execution errors.
                  </p>
                )}

                {check.type === "language" && (
                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <Label
                        htmlFor={`${cardId}-langs`}
                        className="text-xs text-[var(--text-secondary)]"
                      >
                        Expected languages (comma-separated codes)
                      </Label>
                      <CommaListField
                        id={`${cardId}-langs`}
                        disabled={disabled}
                        placeholder="e.g. en, tl"
                        value={check.expectedLanguages}
                        onChange={(nextLangs) =>
                          updateCheck(index, (cur) => ({
                            ...cur,
                            expectedLanguages: nextLangs,
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-4">
                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)] select-none">
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                            disabled={disabled}
                            checked={Boolean(check.allowMixedLanguage)}
                            onChange={(event) =>
                              updateCheck(index, (cur) => ({
                                ...cur,
                                allowMixedLanguage: event.currentTarget.checked,
                              }))
                            }
                          />
                          <span>Allow mixed language</span>
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)] select-none">
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                            disabled={disabled}
                            checked={Boolean(check.useSemantic)}
                            onChange={(event) =>
                              updateCheck(index, (cur) => ({
                                ...cur,
                                useSemantic: event.currentTarget.checked,
                              }))
                            }
                          />
                          <span>Use AI meaning check if language is unclear</span>
                        </label>
                      </div>
                      {check.useSemantic && (
                        <p className="text-[11px] text-[var(--text-muted)]">
                          When language detection is uncertain, AI evaluation will be
                          used to classify the reply language.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {check.type === "tone" && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-tone-prohibited`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Disallowed replies (one per line)
                        </Label>
                        <Textarea
                          id={`${cardId}-tone-prohibited`}
                          rows={2}
                          disabled={disabled}
                          className="font-mono text-xs"
                          value={(check.prohibitedPatterns ?? []).join("\n")}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              prohibitedPatterns: linesToArray(event.target.value),
                            }))
                          }
                          onBlur={() =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              prohibitedPatterns: cleanLines(cur.prohibitedPatterns),
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-tone-approved`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Approved examples (one per line)
                        </Label>
                        <Textarea
                          id={`${cardId}-tone-approved`}
                          rows={2}
                          disabled={disabled}
                          value={(check.approvedAnswers ?? []).join("\n")}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              approvedAnswers: linesToArray(event.target.value),
                            }))
                          }
                          onBlur={() =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              approvedAnswers: cleanLines(cur.approvedAnswers),
                            }))
                          }
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label
                        htmlFor={`${cardId}-tone-rubric`}
                        className="text-xs text-[var(--text-secondary)]"
                      >
                        Tone guideline (rubric)
                      </Label>
                      <Textarea
                        id={`${cardId}-tone-rubric`}
                        rows={2}
                        disabled={disabled}
                        placeholder="Polite, empathetic, and concise."
                        value={check.rubric ?? ""}
                        onChange={(event) =>
                          updateCheck(index, (cur) => ({
                            ...cur,
                            rubric: event.target.value || undefined,
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-primary)] select-none">
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 rounded border-[var(--border-subtle)] accent-[var(--primary)]"
                          disabled={disabled}
                          checked={Boolean(check.useSemantic)}
                          onChange={(event) =>
                            updateCheck(index, (cur) => ({
                              ...cur,
                              useSemantic: event.currentTarget.checked,
                            }))
                          }
                        />
                        <span>Use AI meaning evaluation</span>
                      </label>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {check.useSemantic
                          ? "AI meaning evaluation will grade the reply against your tone guideline and approved examples."
                          : "Only disallowed reply checks run unless AI meaning evaluation is enabled."}
                      </p>
                    </div>
                  </div>
                )}

                {/* Optional metadata label/ID */}
                <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 px-2.5 py-1.5">
                  <summary className="cursor-pointer text-[11px] font-medium text-[var(--text-muted)] select-none">
                    Check ID &amp; note (optional)
                  </summary>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[160px_minmax(0,1fr)]">
                    <div className="space-y-1">
                      <Label
                        htmlFor={`${cardId}-id`}
                        className="text-[11px] text-[var(--text-secondary)]"
                      >
                        ID
                      </Label>
                      <Input
                        id={`${cardId}-id`}
                        disabled={disabled}
                        className="font-mono text-xs"
                        placeholder="check_1"
                        value={check.id ?? ""}
                        onChange={(event) =>
                          updateCheck(index, (cur) => ({
                            ...cur,
                            id: event.target.value.trim() || undefined,
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label
                        htmlFor={`${cardId}-note`}
                        className="text-[11px] text-[var(--text-secondary)]"
                      >
                        Expected behavior note
                      </Label>
                      <Input
                        id={`${cardId}-note`}
                        disabled={disabled}
                        placeholder="Short description for reports"
                        value={check.expectedBehavior ?? ""}
                        onChange={(event) =>
                          updateCheck(index, (cur) => ({
                            ...cur,
                            expectedBehavior: event.target.value || undefined,
                          }))
                        }
                      />
                    </div>
                  </div>
                </details>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
