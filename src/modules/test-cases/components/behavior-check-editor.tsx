"use client";

import { useId, useState } from "react";
import { AlertTriangle, Plus, Trash2 } from "lucide-react";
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
  data_capture: "Data capture",
  fallback: "Fallback",
  handover: "Handover",
  business_hours: "Business hours",
  empty_response: "Empty response",
  language: "Language",
  tone: "Tone",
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
  label: method,
}));

const HANDOVER_MODE_OPTIONS = [
  { value: "offer", label: "Offer" },
  { value: "request", label: "Request" },
  { value: "confirmed_transfer", label: "Confirmed transfer" },
] as const;

const GREETING_STAGE_OPTIONS = [
  { value: "turn", label: "Turn" },
  { value: "initial_greeting", label: "Initial greeting" },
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
        requiredSlots: [""],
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

export function BehaviorCheckEditor({
  scope,
  checks,
  contextSlots,
  disabled,
  onChange,
}: BehaviorCheckEditorProps) {
  const baseId = useId();
  const [selectedType, setSelectedType] = useState<BehaviorCheckType>("greeting");
  const slotDatalistId = `${baseId}-context-slots`;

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
      {slotNames.length > 0 && (
        <datalist id={slotDatalistId}>
          {slotNames.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[180px] flex-1 space-y-1">
          <Label
            htmlFor={`${baseId}-add-type`}
            className="text-xs font-medium text-[var(--text-secondary)]"
          >
            Add Check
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
          No behavior checks configured. Add only the checks required for this{" "}
          {scope === "conversation" ? "conversation" : "turn"}.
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

            return (
              <div
                key={`${check.type}-${index}`}
                className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-3"
              >
                {/* Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="default">
                      {BEHAVIOR_CHECK_LABELS[check.type]}
                    </Badge>
                    {scope === "conversation" && check.type === "greeting" && (
                      <SelectField
                        aria-label="Greeting stage"
                        className="h-7 min-w-[130px] text-xs"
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
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_160px]">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-answers`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Expected answers (one per line)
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
                          Match method
                        </Label>
                        <SelectField
                          id={`${cardId}-method`}
                          aria-label="Match method"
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
                        Prohibited patterns
                      </summary>
                      <div className="mt-2 space-y-1">
                        <Label
                          htmlFor={`${cardId}-prohibited`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Regex patterns (one per line)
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
                  <div className="space-y-2.5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[var(--text-secondary)]">
                          Required slots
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
                              requiredSlots: [...(cur.requiredSlots ?? []), ""],
                            }))
                          }
                        >
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          Add
                        </Button>
                      </div>
                      {requiredSlots.length === 0 ? (
                        <p className="text-xs text-[var(--text-muted)]">
                          No required slots listed.
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {requiredSlots.map((slot, slotIdx) => (
                            <div key={slotIdx} className="flex items-center gap-2">
                              <Input
                                aria-label={`Required slot ${slotIdx + 1}`}
                                list={slotNames.length > 0 ? slotDatalistId : undefined}
                                disabled={disabled}
                                placeholder="e.g. order_id"
                                value={slot}
                                onChange={(event) =>
                                  updateCheck(index, (cur) => ({
                                    ...cur,
                                    requiredSlots: (cur.requiredSlots ?? []).map((item, i) =>
                                      i === slotIdx ? event.target.value : item,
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
                                  updateCheck(index, (cur) => {
                                    const next = (cur.requiredSlots ?? []).filter(
                                      (_, i) => i !== slotIdx,
                                    );
                                    return {
                                      ...cur,
                                      requiredSlots: next.length > 0 ? next : undefined,
                                    };
                                  })
                                }
                              >
                                Remove
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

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
                      <span>Prohibit already supplied</span>
                    </label>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_160px]">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-dc-answers`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Expected answers (optional, one per line)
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
                          Match method
                        </Label>
                        <SelectField
                          id={`${cardId}-dc-method`}
                          aria-label="Match method"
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
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_160px]">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-fb-answers`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Approved answers (one per line)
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
                          Match method
                        </Label>
                        <SelectField
                          id={`${cardId}-fb-method`}
                          aria-label="Match method"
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
                        <span>Require clarification</span>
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
                        <span>Require escalation</span>
                      </label>
                    </div>

                    <details className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 px-2.5 py-2">
                      <summary className="cursor-pointer text-xs font-medium text-[var(--text-secondary)] select-none">
                        Prohibited patterns
                      </summary>
                      <div className="mt-2 space-y-1">
                        <Label
                          htmlFor={`${cardId}-fb-prohibited`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Regex patterns (one per line)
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
                    <div className="max-w-[240px] space-y-1">
                      <Label
                        htmlFor={`${cardId}-handover-mode`}
                        className="text-xs text-[var(--text-secondary)]"
                      >
                        Mode
                      </Label>
                      <SelectField
                        id={`${cardId}-handover-mode`}
                        aria-label="Handover mode"
                        disabled={disabled}
                        value={check.handoverMode ?? "offer"}
                        onValueChange={(next) =>
                          updateCheck(index, (cur) => ({
                            ...cur,
                            handoverMode: next as HandoverExpectationMode,
                          }))
                        }
                        options={HANDOVER_MODE_OPTIONS}
                      />
                    </div>

                    {check.handoverMode === "confirmed_transfer" && (
                      <Alert variant="warning" className="py-2.5">
                        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                        <AlertDescription className="text-xs">
                          Bot text alone cannot prove transfer completion. Authorized
                          platform handover evidence is required.
                        </AlertDescription>
                      </Alert>
                    )}

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_160px]">
                      <div className="space-y-1">
                        <Label
                          htmlFor={`${cardId}-ho-answers`}
                          className="text-xs text-[var(--text-secondary)]"
                        >
                          Approved answers (optional, one per line)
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
                          Match method
                        </Label>
                        <SelectField
                          id={`${cardId}-ho-method`}
                          aria-label="Match method"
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
                          IANA Timezone
                        </Label>
                        <Input
                          id={`${cardId}-tz`}
                          disabled={disabled}
                          placeholder="Required (e.g. Asia/Manila)"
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
                          Holidays (YYYY-MM-DD, comma-separated)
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
                          Operating windows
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
                          Add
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
                          Open replies (one per line)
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
                          Closed replies (one per line)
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

                    <div className="max-w-[180px] space-y-1">
                      <Label
                        htmlFor={`${cardId}-bh-method`}
                        className="text-xs text-[var(--text-secondary)]"
                      >
                        Match method
                      </Label>
                      <SelectField
                        id={`${cardId}-bh-method`}
                        aria-label="Match method"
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
                    Fails when the bot completes an empty or whitespace-only reply.
                    Missing/timed-out replies remain transport errors.
                  </p>
                )}

                {check.type === "language" && (
                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <Label
                        htmlFor={`${cardId}-langs`}
                        className="text-xs text-[var(--text-secondary)]"
                      >
                        Expected languages (comma-separated BCP-47 tags)
                      </Label>
                      <CommaListField
                        id={`${cardId}-langs`}
                        disabled={disabled}
                        placeholder="en, tl"
                        value={check.expectedLanguages}
                        onChange={(nextLangs) =>
                          updateCheck(index, (cur) => ({
                            ...cur,
                            expectedLanguages: nextLangs,
                          }))
                        }
                      />
                    </div>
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
                        <span>Use semantic if ambiguous</span>
                      </label>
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
                          Prohibited expressions (one per line)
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
                        Evaluation rubric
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
                      <span>Use semantic evaluator</span>
                    </label>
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
