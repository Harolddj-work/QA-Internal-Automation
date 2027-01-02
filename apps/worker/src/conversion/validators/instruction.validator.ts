import type { PlannerResult } from "../types/conversion.types.js";

export type AdapterName = "playwright" | "conversation" | "semantic_evaluator" | "zendesk_api" | "cognigy_api";

export interface ValidationResult {
  status: "READY" | "NEEDS_CLARIFICATION" | "UNSUPPORTED" | "INVALID";
  issues: string[];
  requiredAdapters: AdapterName[];
}

const BROWSER_ACTIONS = new Set(["navigate", "click", "fill", "select", "check", "uncheck", "press", "hover", "scroll", "sendEmail", "waitForEmailReply", "waitFor", "reload", "extract", "openInstagramDmInZendesk", "openZendeskTicketEvents", "applyZendeskMacro", "submitZendeskTicket", "submitInstagramFcrReply", "verifyLinkedInstagramReply", "verifyLinkedInstagramClosed"]);
const BROWSER_ASSERTIONS = new Set(["visible", "hidden", "text", "url", "enabled", "disabled", "value"]);
const ADAPTER_ORDER: AdapterName[] = ["playwright", "conversation", "semantic_evaluator", "zendesk_api", "cognigy_api"];

function getRequiredAdapters(adapters: Set<AdapterName>): AdapterName[] {
  return ADAPTER_ORDER.filter((adapter) => adapters.has(adapter));
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.trim().toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function validatePlan(plan: PlannerResult, expectedOutput: string | null, channel: string | null = null, hasTopicCheck = false): ValidationResult {
  const issues: string[] = [];
  const adapters = new Set<AdapterName>();

  const channelValue = channel?.toLowerCase() ?? "";
  const isWebRtcChannel = /\bweb\s*rtc\b/.test(channelValue);
  const hasConversationWork = plan.actions.some((action) => action.type === "sendMessage" || action.type === "expectResponse")
    || plan.assertions.some((assertion) => assertion.type === "conversationResponse" || assertion.type === "conversationBehavior");

  for (const action of plan.actions) {
    if (action.type === "socialTicket") {
      adapters.add("playwright");
      adapters.add("zendesk_api");
    }
    if (action.type === "dynamicWorkflow") {
      adapters.add("playwright");
      if (action.usesZendesk) adapters.add("zendesk_api");
    }
    if (BROWSER_ACTIONS.has(action.type)) adapters.add("playwright");
    if (action.type === "sendMessage" || action.type === "expectResponse") {
      adapters.add("conversation");
      if (action.type === "sendMessage" && action.transport === "unknown") {
        issues.push(`Conversation transport is not defined: ${action.description}`);
      }
    }
    if (action.type === "unsupported") {
      // Classified below as genuinely unsupported.
    }
  }

  for (const assertion of plan.assertions) {
    if (assertion.type === "dynamicCheck") adapters.add("playwright");
    if (BROWSER_ASSERTIONS.has(assertion.type)) adapters.add("playwright");
    if (assertion.type === "conversationResponse") adapters.add("conversation");
    if (assertion.type === "conversationBehavior") {
      adapters.add("conversation");
      adapters.add("semantic_evaluator");
    }
    if (assertion.type === "external") {
      adapters.add(assertion.target);
      if (["exists", "not_exists"].includes(assertion.operation) && !assertion.correlation?.trim()) {
        issues.push(`External assertion requires a correlation strategy: ${assertion.description}`);
      }
      if (["equals", "contains"].includes(assertion.operation) && (!assertion.field?.trim() || assertion.expected === undefined)) {
        issues.push(`External ${assertion.operation} assertion requires both field and expected value: ${assertion.description}`);
      }
    }
  }

  // A WebRTC conversation is browser-backed even when its action list contains
  // only conversation operations. The execution contract requires both adapters.
  if (hasConversationWork && isWebRtcChannel) {
    adapters.add("conversation");
    adapters.add("playwright");
  }

  for (const requirement of plan.verificationRequirements) {
    if (requirement.target === "zendesk_api" || requirement.target === "cognigy_api") adapters.add(requirement.target);
    issues.push(`Unresolved ${requirement.target} verification (${requirement.capability}): ${requirement.description}`);
    issues.push(requirement.clarificationQuestion);
  }

  if (plan.actions.length === 0) issues.push("No executable actions were generated.");
  if (plan.actions.some((action) => action.type === "unsupported")) {
    return {
      status: "UNSUPPORTED",
      issues: unique([...issues, "One or more actions require a genuinely unsupported capability."]),
      requiredAdapters: getRequiredAdapters(adapters),
    };
  }
  if (plan.unmappableSteps.length > 0) {
    for (const item of plan.unmappableSteps) issues.push(`Unmapped step: ${item.step}. ${item.reason}`);
  }
  if (plan.clarificationQuestions.length > 0) issues.push("QA clarification is required.");
  if (!expectedOutput?.trim()) issues.push("Expected Output is missing; no default passing assertion will be invented.");
  if (!hasTopicCheck && plan.assertions.length === 0 && plan.verificationRequirements.length === 0) {
    issues.push("No measurable assertion or explicit verification requirement was generated.");
  }

  const finalIssues = unique(issues);
  return {
    status: finalIssues.length > 0 ? "NEEDS_CLARIFICATION" : "READY",
    issues: finalIssues,
    requiredAdapters: getRequiredAdapters(adapters),
  };
}
