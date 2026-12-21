import {
  apiValidationFieldLabels,
  type ApiValidationFieldKey,
  type ApiValidationFieldRule,
  type QaCaseApiValidationConfig,
  type QaCaseContent,
} from "@/modules/reviews/services/qa-workflow";

const PLACEHOLDER_VALUE = /^(?:<[^<>]+>|\{\{[^}]+\}\}|tbd|n\/a)$/i;

const TEST_DATA_KEY_MAP: Array<{
  pattern: RegExp;
  fieldKey: ApiValidationFieldKey;
}> = [
  { pattern: /^BRAND_ID$/i, fieldKey: "brand_id" },
  { pattern: /^(?:TRIGGER_ID|ASSIGNEE_TRIGGER_ID|COMMENT_TRIGGER_ID|APPROVAL_TRIGGER_ID|QUALTRICS_CSAT_TRIGGER_ID|SOLVED_CSAT_TRIGGER_ID)$/i, fieldKey: "trigger_id" },
  { pattern: /^(?:GROUP_ID|ESCALATION_GROUP_ID)$/i, fieldKey: "group_id" },
  { pattern: /^SLA_POLICY_ID$/i, fieldKey: "sla_policy_id" },
  { pattern: /^(?:FORM_ID|TICKET_FORM_ID)$/i, fieldKey: "ticket_form_id" },
  { pattern: /^AUTOMATION_ID$/i, fieldKey: "automation_id" },
  { pattern: /^(?:CUSTOM_STATUS_ID|STATUS_SOLVED_ID|STATUS_FOR_APPROVAL_ID|STATUS_OPEN_ID|STATUS_PENDING_ID)$/i, fieldKey: "custom_status_id" },
  { pattern: /^(?:EXPECTED_PRIORITY|PRIORITY)$/i, fieldKey: "priority" },
  { pattern: /^(?:EXPECTED_STATUS|TICKET_STATUS)$/i, fieldKey: "status" },
  { pattern: /^(?:REQUIRED_TAG|EXPECTED_TAG|TAG)$/i, fieldKey: "tags" },
];

const TEXT_SIGNAL_PATTERNS: Array<{
  pattern: RegExp;
  fieldKey: ApiValidationFieldKey;
}> = [
  { pattern: /\btrigger(?:[_\s-]*id)?\b/i, fieldKey: "trigger_id" },
  { pattern: /\bbrand(?:[_\s-]*id)?\b/i, fieldKey: "brand_id" },
  { pattern: /\bgroup(?:[_\s-]*id)?\b|\brout(?:e|es|ed|ing)\s+to\b/i, fieldKey: "group_id" },
  { pattern: /\bsla(?:[_\s-]*polic(?:y|ies))?\b|\bfirst[\s_-]*reply[\s_-]*time\b/i, fieldKey: "sla_policy_id" },
  { pattern: /\bticket[_\s-]*form(?:[_\s-]*id)?\b|\bform[_\s-]*id\b/i, fieldKey: "ticket_form_id" },
  { pattern: /\bautomation(?:[_\s-]*id)?\b/i, fieldKey: "automation_id" },
  { pattern: /\bcustom[_\s-]*status(?:[_\s-]*id)?\b/i, fieldKey: "custom_status_id" },
  { pattern: /\b(?:urgent|high|normal|low)\s+priority\b|\bpriority\b/i, fieldKey: "priority" },
];

export interface PredefinedFieldHints {
  neededKeys: ApiValidationFieldKey[];
  neededLabels: string[];
  suggestedRules: ApiValidationFieldRule[];
}

/**
 * Inspects a test case's scenario, preconditions, test data, steps, and expected
 * result to detect which predefined API validation fields (Trigger ID, Brand ID,
 * Group ID, SLA Policy ID, etc.) may be needed and extracts concrete values from
 * Test Data when present.
 */
export function detectPredefinedApiFieldHints(
  content: Pick<QaCaseContent, "title" | "precondition" | "testData" | "steps" | "expected">,
): PredefinedFieldHints {
  const neededKeySet = new Set<ApiValidationFieldKey>();
  const suggestedRules: ApiValidationFieldRule[] = [];
  const seenRuleSig = new Set<string>();

  const testData = content.testData ?? "";
  for (const rawLine of testData.split(/\r?\n/)) {
    const match = rawLine.match(/^\s*([A-Za-z0-9_]+)\s*[:=]\s*(.+?)\s*$/);
    if (!match?.[1] || !match[2]) continue;
    const rawKey = match[1].trim();
    const rawVal = match[2].trim().replace(/^["']|["']$/g, "");
    if (!rawVal || PLACEHOLDER_VALUE.test(rawVal)) continue;

    for (const mapping of TEST_DATA_KEY_MAP) {
      if (mapping.pattern.test(rawKey)) {
        neededKeySet.add(mapping.fieldKey);
        const sig = `${mapping.fieldKey}::${rawVal}`;
        if (!seenRuleSig.has(sig)) {
          seenRuleSig.add(sig);
          suggestedRules.push({
            key: mapping.fieldKey,
            expected: rawVal,
            match: mapping.fieldKey === "tags" ? "contains" : "equals",
          });
        }
        break;
      }
    }
  }

  const combined = [
    content.title,
    content.precondition,
    content.steps,
    content.expected,
  ].join("\n");

  for (const signal of TEXT_SIGNAL_PATTERNS) {
    if (signal.pattern.test(combined)) {
      neededKeySet.add(signal.fieldKey);
    }
  }

  const neededKeys = Array.from(neededKeySet);
  const neededLabels = neededKeys.map((key) => apiValidationFieldLabels[key]);

  return {
    neededKeys,
    neededLabels,
    suggestedRules,
  };
}

/**
 * Generates compact, non-overcrowded helper link text shown directly below a
 * test case's API validation checkbox.
 */
export function formatApiValidationSubtext(
  config: QaCaseApiValidationConfig | undefined,
  hints: PredefinedFieldHints,
): { text: string; highlightNeeded: boolean; tooltip: string } {
  const configuredCount = config?.fields?.length ?? 0;
  if (configuredCount > 0) {
    const labels = config!.fields.map((f) =>
      f.key === "custom" && f.customPath ? f.customPath : apiValidationFieldLabels[f.key],
    );
    const preview = labels.slice(0, 2).join(", ") + (labels.length > 2 ? ` +${labels.length - 2}` : "");
    return {
      text: `${configuredCount} field${configuredCount === 1 ? "" : "s"} (${preview})`,
      highlightNeeded: false,
      tooltip: `Configured predefined fields: ${labels.join(", ")}. Click to edit or apply to selected cases.`,
    };
  }

  if (hints.neededLabels.length > 0) {
    const shortList =
      hints.neededLabels.slice(0, 2).join(", ")
      + (hints.neededLabels.length > 2 ? "…" : "");
    return {
      text: `+ Add ${shortList}`,
      highlightNeeded: true,
      tooltip: `Predefined fields detected (${hints.neededLabels.join(", ")}). Click to configure.`,
    };
  }

  return {
    text: "+ Predefined fields",
    highlightNeeded: false,
    tooltip: "Optional: add Trigger ID, Brand ID, Group ID, or other predefined fields to verify via API.",
  };
}
