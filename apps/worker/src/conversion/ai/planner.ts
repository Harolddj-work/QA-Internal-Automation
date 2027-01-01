import OpenAI from "openai";
import { createJsonChatCompletion } from "./model-params.ts";
import { computeAiCacheKey, readAiPlanCache, writeAiPlanCache } from "./plan-cache.ts";
import { createUsageRecorder } from "./usage.ts";
import { LocatorSchema, PlannerResultSchema, type MappingSource, type PlannerResult } from "../types/conversion.types.ts";

export const PLANNER_PROMPT_VERSION = "planner.v2";

const SYSTEM_PROMPT = `You are a senior QA automation architect. Convert one supplied test case into a deterministic, source-traceable execution plan for a separate QA worker. Return one JSON object only.

Return exactly these keys: actions, assertions, verificationRequirements, unmappableSteps, clarificationQuestions, notes. Always return arrays, including empty arrays. Every action and assertion MUST include a concise, non-empty description. Every action mapped to a supplied Test Step MUST include sourceStep containing the exact relevant source step text. sourceStep is traceability metadata, not a replacement for description. The supplied Test Steps may be a subset of the original case; do not infer or recreate omitted steps.
When planningScope is "expectedOutputOnly", the source steps were already mapped. Return no actions or unmappable steps. Do not request the original steps or report them missing. Review only Expected Output.

ACTION TYPES:
- Browser: navigate, click, fill, select, check, uncheck, press, hover, waitFor.
- Conversation: sendMessage {type, description, message, transport, interfaceHint?}; transport must be "webrtc", "text", or "unknown". The application channel is authoritative; use "unknown" if it does not establish a transport.
- Conversation: expectResponse only when the source explicitly provides literal expected wording.
- unsupported {type, description, reason, sourceStep} only for a genuinely unsupported capability, never merely because an adapter is not configured.

LOCATOR: {strategy, value, name?, exact?}; strategy: role, label, placeholder, text, testId, css, xpath. Never invent selectors or URLs.

ASSERTION TYPES:
- Browser: visible/hidden/enabled/disabled {type, locator, description}; text {type:"text", locator, expected, match:"contains"|"exact", description}; url {type:"url", expected, match:"contains"|"exact", description}; value {type:"value", locator, expected, description}. Use "match" (never "operator").
- conversationResponse: literal expected text only when the source explicitly quotes/provides that wording.
- conversationBehavior: {type, expectedBehavior, evaluator:"semantic", evidence:"conversation_transcript", passCriteria:[...], failCriteria:[...], description}. It must be evaluable from the transcript alone. Never use it to prove backend events.
- external: {type:"external", target:"zendesk_api"|"cognigy_api", resource, correlation?, operation:"exists"|"not_exists"|"equals"|"contains", field?, expected?, description}. An exists/not_exists assertion MUST have a source-defined correlation strategy. equals/contains MUST have source-defined field and expected value.

VERIFICATION REQUIREMENT (blocking; never executable by itself):
{target:"zendesk_api"|"cognigy_api"|"manual", capability:"ticket_exists"|"protected_lookup_absent"|"handover_initiated"|"reference_value_verified"|"custom", description, expectedOutcome, evidenceNeeded, correlationStrategy?, status:"NEEDS_CLARIFICATION", clarificationQuestion, blocking:true}.

CRITICAL RULES:
1. Generate actions ONLY from Test Steps, in their exact order. Expected Output is never an additional user action.
2. Use Test Data only to supply values needed by a stated Test Step. Do not send unrelated owner/contact details. For a generic inquiry step, use only the relevant inquiry text from Test Data.
3. Translate every independently testable expected outcome into a conversation assertion, browser assertion, external assertion, or blocking verification requirement. Never silently omit an expected outcome.
4. Semantic conversation assertions require passCriteria and failCriteria. Do not fabricate exact bot wording.
5. A transcript may verify that the bot does not disclose protected MIC status or treat a representative as the owner. A transcript CANNOT prove that no protected backend lookup occurred; that requires a Cognigy/backend evidence requirement.
6. Actual live-agent handover requires a Cognigy/WebRTC handover event or state. Do not assert handover based on the bot saying it will transfer.
7. Zendesk ticket creation requires a source-defined correlation strategy. If none exists, create a blocking ticket_exists requirement and ask how to correlate the ticket to the interaction.
8. If a reference/confirmed number must be shared but no expected value or authoritative source is supplied, create a transcript behavior assertion that a number is communicated AND a blocking manual reference_value_verified requirement. Do not invent the number.
9. For Email/Agent workflows, map explicit UI steps to Playwright actions. Never invent URLs, selectors, credentials, macro names, or values. Ask for missing locators when needed.
10. Missing adapter implementation is not an unmappable action. Section 3 performs adapter preflight. Missing source information or evidence mechanism is NEEDS_CLARIFICATION.
11. Use unmappableSteps only when a stated action cannot be represented or lacks essential details. Never classify an otherwise supported action as UNSUPPORTED just because an integration is absent.
12. No arbitrary code, endpoints, selectors, credentials, waits, IDs, correlation keys, or expected values.
13. Every unmappableSteps item must contain non-empty step and reason.
14. A source step may map to an action, an assertion, both, or context used by another step. Assertion-only steps are fully represented when their sourceStep is attached to the assertion; do not also mark them unmappable.
15. Distinguish element identification, interaction, observation, and verification. "Locate" establishes locator context; it is not automatically a waitFor action. "Read" or "check whether" generally produces an assertion, not an action.
16. Prefer an explicit selector in source text, including CSS such as [data-test='...']. Preserve it exactly. Never replace a source selector with an inferred label or role locator.
17. A generic instruction to wait for a page to load does not require a separate waitFor action when navigation is followed by a destination URL, heading, or other page-ready assertion. In that case omit the wait action and explain that the following assertion provides synchronization.
18. Do not request clarification merely because a source step produces an assertion rather than an action, or because a later assertion already synchronizes page navigation. Request clarification only for genuinely missing information needed to perform or verify the test.
Return valid JSON without Markdown fences.`;

type PlannerInput = {
  testCaseId: string;
  channel: string | null;
  actorRole: string | null;
  scenario: string | null;
  preCondition: string | null;
  testData: string | null;
  testSteps: string;
  expectedOutput: string | null;
  planningScope?: "expectedOutputOnly";
};

type JsonRecord = Record<string, unknown>;

function uniqueStrings(values: unknown[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (typeof value !== "string" || !value.trim()) continue;
    const normalized = value.trim();
    const key = normalized.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

function getTransport(channel: string | null): "webrtc" | "text" | "unknown" {
  const value = channel?.toLowerCase() ?? "";
  if (/\bweb\s*rtc\b/.test(value)) return "webrtc";
  if (/text|chat|messag/.test(value)) return "text";
  return "unknown";
}

function normalizeUnmappableSteps(value: unknown): Array<{ step: string; reason: string }> {
  if (!Array.isArray(value)) throw new PlannerOutputError("Planner output must include an unmappableSteps array.");
  return value.map((item: unknown, index: number) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new PlannerOutputError(`Unmappable-step entry ${index + 1} must be an object.`);
    }
    const entry = item as JsonRecord;
    const step = typeof entry.step === "string" && entry.step.trim()
      ? entry.step.trim()
      : typeof entry.sourceStep === "string" && entry.sourceStep.trim()
        ? entry.sourceStep.trim()
        : `Unmapped source step ${index + 1}`;
    const reason = typeof entry.reason === "string" && entry.reason.trim()
      ? entry.reason.trim()
      : "The planner did not provide a mapping explanation.";
    return { step, reason };
  });
}

function actionDescription(action: JsonRecord): string {
  if (typeof action.sourceStep === "string" && action.sourceStep.trim()) {
    return `Perform the source step: ${action.sourceStep.trim()}`;
  }
  switch (action.type) {
    case "navigate": return "Navigate to the URL specified by this action.";
    case "click": return "Click the specified interface element.";
    case "fill": return "Fill the specified field with the supplied value.";
    case "select": return "Select the supplied option in the specified field.";
    case "check": return "Check the specified control.";
    case "uncheck": return "Uncheck the specified control.";
    case "press": return "Press the specified key on the targeted element.";
    case "hover": return "Hover over the specified interface element.";
    case "scroll": return "Scroll until the specified interface element or text is visible.";
    case "sendEmail": return "Send email via configured SMTP mailbox.";
    case "replyToEmail": return "Reply to an existing email thread via configured SMTP/IMAP mailbox.";
    case "openInstagramDmInZendesk": return "Open the matching Instagram DM from Zendesk Views.";
    case "waitForEmailReply": return "Wait for email reply via configured IMAP inbox.";
    case "checkRecentEmail": return "Check recent emails in the configured IMAP inbox.";
    case "waitFor": return "Wait for the specified element to reach the requested state.";
    case "sendMessage": return "Send the specified message through the selected conversation transport.";
    case "expectResponse": return "Check for the specified conversation response.";
    case "unsupported": return "Review the source step because it cannot be represented by a supported action.";
    default: return "Execute the specified action.";
  }
}

function assertionDescription(assertion: JsonRecord): string {
  if (typeof assertion.sourceStep === "string" && assertion.sourceStep.trim()) {
    return `Verify the expected result for the source step: ${assertion.sourceStep.trim()}`;
  }
  switch (assertion.type) {
    case "visible": return "Verify that the specified interface element is visible.";
    case "hidden": return "Verify that the specified interface element is hidden.";
    case "text": return "Verify the specified element's text against the expected text.";
    case "url": return "Verify the current URL against the expected URL.";
    case "enabled": return "Verify that the specified interface element is enabled.";
    case "disabled": return "Verify that the specified interface element is disabled.";
    case "value": return "Verify the specified field against the expected value.";
    case "conversationResponse": return "Verify that the conversation contains the specified response.";
    case "conversationBehavior": return `Evaluate the conversation for this behavior: ${String(assertion.expectedBehavior ?? "Expected behavior")}`;
    case "external": return `Verify ${String(assertion.resource ?? "the specified resource")} through ${String(assertion.target ?? "the external system")} using the specified operation.`;
    default: return "Verify the specified expected result.";
  }
}

type MappingSourceMode = MappingSource | "PRESERVE";

function normalizeActions(
  value: unknown,
  channel: string | null,
  mappingSource: MappingSourceMode,
  generatedUnmappable: Array<{ step: string; reason: string }>,
  generatedQuestions: string[],
  generatedNotes: string[],
): unknown[] {
  if (!Array.isArray(value)) throw new PlannerOutputError("Planner output must include an actions array.");
  const inferredTransport = getTransport(channel);
  const browserActions = new Set(["click", "fill", "select", "check", "uncheck", "press", "hover", "scroll", "waitFor"]);
  const knownActions = new Set(["navigate", ...browserActions, "sendEmail", "replyToEmail", "waitForEmailReply", "checkRecentEmail", "openInstagramDmInZendesk", "sendMessage", "expectResponse", "unsupported"]);

  return value.flatMap((item, index) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new PlannerOutputError(`Planner action ${index + 1} is not an object.`);
    }
    const action = { ...(item as JsonRecord) };
    const type = typeof action.type === "string" ? action.type : "";
    if (!knownActions.has(type)) {
      throw new PlannerOutputError(`Planner action ${index + 1} has an unknown action type: ${type || "<missing>"}.`);
    }

    const missing: string[] = [];
    if (type === "navigate" && (typeof action.url !== "string" || !action.url.trim())) missing.push("an explicit URL");
    if (browserActions.has(type)) {
      const locator = LocatorSchema.safeParse(action.locator);
      if (!locator.success) missing.push("a complete locator (strategy and value)");
    }
    if (["fill", "select"].includes(type) && typeof action.value !== "string") missing.push("a value from the source test data or step");
    if (type === "press" && (typeof action.key !== "string" || !action.key.trim())) missing.push("a key to press");
    if (type === "waitFor" && !["visible", "hidden", "attached", "detached"].includes(String(action.state))) missing.push("a valid wait state");
    if (type === "sendEmail") {
      if (typeof action.to !== "string" || !action.to.trim()) missing.push("a recipient email address");
      if (typeof action.subject !== "string" || !action.subject.trim()) missing.push("an email subject");
      if (typeof action.body !== "string") action.body = typeof action.subject === "string" ? action.subject : "";
    }
    if (type === "replyToEmail") {
      const hasSubject = typeof action.subject === "string" && action.subject.trim().length > 0;
      const hasTicketId = typeof action.ticketId === "string" && action.ticketId.trim().length > 0;
      if (!hasSubject && !hasTicketId) missing.push("an email subject or ticket ID to match the previous thread");
      if (typeof action.body !== "string" || !action.body.trim()) missing.push("a reply body");
    }
    if (type === "waitForEmailReply" && (typeof action.subject !== "string" || !action.subject.trim())) {
      missing.push("an email subject to match");
    }
    if (type === "checkRecentEmail") {
      const hasSubject = typeof action.subject === "string" && action.subject.trim().length > 0;
      const hasTicketId = typeof action.ticketId === "string" && action.ticketId.trim().length > 0;
      const hasContains = typeof action.contains === "string" && action.contains.trim().length > 0;
      if (!hasSubject && !hasTicketId && !hasContains) {
        missing.push("a ticket ID, subject, or keyword to match a recent email");
      }
    }
    if (type === "sendMessage" && (typeof action.message !== "string" || !action.message.trim())) missing.push("the message content");
    if (type === "expectResponse" && (typeof action.expectedText !== "string" || !action.expectedText.trim())) missing.push("the literal expected response");
    if (type === "unsupported" && (typeof action.reason !== "string" || !action.reason.trim())) missing.push("a reason explaining the unsupported capability");

    if (missing.length > 0) {
      const sourceStep = typeof action.sourceStep === "string" && action.sourceStep.trim()
        ? action.sourceStep.trim()
        : `AI-planned action ${index + 1}`;
      const reason = `The planner action is incomplete: missing ${missing.join(", ")}.`;
      generatedUnmappable.push({ step: sourceStep, reason });
      generatedQuestions.push(`Please provide ${missing.join(" and ")} for: ${sourceStep}`);
      generatedNotes.push(`Action ${index + 1} was withheld from execution because it lacked ${missing.join(", ")}.`);
      return [];
    }

    if (typeof action.description !== "string" || !action.description.trim()) {
      action.description = actionDescription(action);
    } else {
      action.description = action.description.trim();
    }
    if (typeof action.sourceStep === "string" && action.sourceStep.trim()) action.sourceStep = action.sourceStep.trim();
    else delete action.sourceStep;

    if (mappingSource !== "PRESERVE") action.mappingSource = mappingSource;
    else if (action.mappingSource !== "DETERMINISTIC" && action.mappingSource !== "AI") action.mappingSource = "AI";

    if (type === "sendMessage") action.transport = inferredTransport;
    return [action];
  });
}

function addSemanticAssertion(
  assertions: JsonRecord[],
  expectedBehavior: string,
  description: string,
  passCriteria: string[],
  failCriteria: string[],
): void {
  const key = expectedBehavior.toLocaleLowerCase();
  if (assertions.some((item) => item.type === "conversationBehavior" && String(item.expectedBehavior ?? "").toLocaleLowerCase() === key)) return;
  assertions.push({
    type: "conversationBehavior",
    expectedBehavior,
    evaluator: "semantic",
    evidence: "conversation_transcript",
    passCriteria,
    failCriteria,
    description,
  });
}

function addRequirement(requirements: JsonRecord[], questions: string[], requirement: JsonRecord): void {
  const capability = String(requirement.capability);
  const target = String(requirement.target);
  const existingIndex = requirements.findIndex((item) => item.capability === capability && item.target === target);
  if (existingIndex >= 0) requirements[existingIndex] = requirement;
  else requirements.push(requirement);
  if (typeof requirement.clarificationQuestion === "string") questions.push(requirement.clarificationQuestion);
}

function normalizeVerificationRequirements(value: unknown): JsonRecord[] {
  if (!Array.isArray(value)) throw new PlannerOutputError("Planner output must include a verificationRequirements array.");
  return value.map((item, index): JsonRecord => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new PlannerOutputError(`Verification requirement ${index + 1} must be an object.`);
    }
    const requirement = item as JsonRecord;
    if (!["zendesk_api", "cognigy_api", "manual"].includes(String(requirement.target))) {
      throw new PlannerOutputError(`Verification requirement ${index + 1} has an unsupported target.`);
    }
    if (!["ticket_exists", "protected_lookup_absent", "handover_initiated", "reference_value_verified", "custom"].includes(String(requirement.capability))) {
      throw new PlannerOutputError(`Verification requirement ${index + 1} has an unsupported capability.`);
    }
    const description = typeof requirement.description === "string" && requirement.description.trim()
      ? requirement.description.trim() : `Verify ${String(requirement.capability).replaceAll("_", " ")}.`;
    const clarificationQuestion = typeof requirement.clarificationQuestion === "string" && requirement.clarificationQuestion.trim()
      ? requirement.clarificationQuestion.trim()
      : `Please specify the authoritative evidence source and correlation strategy for: ${description}`;
    return {
      target: requirement.target,
      capability: requirement.capability,
      description,
      expectedOutcome: typeof requirement.expectedOutcome === "string" && requirement.expectedOutcome.trim()
        ? requirement.expectedOutcome.trim() : description,
      evidenceNeeded: typeof requirement.evidenceNeeded === "string" && requirement.evidenceNeeded.trim()
        ? requirement.evidenceNeeded.trim() : "An authoritative evidence source and a deterministic correlation strategy must be specified.",
      ...(typeof requirement.correlationStrategy === "string" && requirement.correlationStrategy.trim()
        ? { correlationStrategy: requirement.correlationStrategy.trim() } : {}),
      status: "NEEDS_CLARIFICATION",
      clarificationQuestion,
      blocking: true,
    };
  });
}

function normalizeAssertions(
  value: unknown,
  mappingSource: MappingSourceMode,
  generatedUnmappable: Array<{ step: string; reason: string }>,
  generatedQuestions: string[],
  generatedNotes: string[],
): unknown[] {
  if (!Array.isArray(value)) throw new PlannerOutputError("Planner output must include an assertions array.");
  const locatorTypes = new Set(["visible", "hidden", "text", "enabled", "disabled", "value"]);
  const knownTypes = new Set(["visible", "hidden", "text", "url", "enabled", "disabled", "value", "emailReply", "conversationResponse", "conversationBehavior", "external"]);

  return value.flatMap((item, index) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new PlannerOutputError(`Planner assertion ${index + 1} is not an object.`);
    }
    const assertion = { ...(item as JsonRecord) };
    const type = typeof assertion.type === "string" ? assertion.type : "";
    if (!knownTypes.has(type)) {
      throw new PlannerOutputError(`Planner assertion ${index + 1} has an unknown assertion type: ${type || "<missing>"}.`);
    }

    // Normalize common AI synonym keys before validation so strict schema checks stay clean.
    if (typeof assertion.operator === "string") {
      const op = assertion.operator.trim().toLowerCase();
      if (["text", "url", "conversationResponse"].includes(type) && assertion.match === undefined) {
        if (op === "exact" || op === "equals" || op === "is" || op === "eq") {
          assertion.match = "exact";
        } else if (op === "contains" || op === "includes") {
          assertion.match = "contains";
        }
      } else if (type === "external" && assertion.operation === undefined) {
        if (["exists", "not_exists", "equals", "contains"].includes(op)) {
          assertion.operation = op;
        }
      }
      delete assertion.operator;
    }

    if (["text", "url", "emailReply", "conversationResponse"].includes(type) && typeof assertion.match === "string") {
      const m = assertion.match.trim().toLowerCase();
      if (m === "equals" || m === "is" || m === "eq") assertion.match = "exact";
      else if (m === "includes") assertion.match = "contains";
    }

    if (type === "external") {
      if (typeof assertion.expected === "boolean" || typeof assertion.expected === "number") {
        assertion.expected = String(assertion.expected);
      }
      if (typeof assertion.correlation === "object" && assertion.correlation !== null) {
        const serialized = JSON.stringify(assertion.correlation);
        assertion.correlation = serialized && serialized !== "{}" ? serialized : undefined;
      }
    }

    const missing: string[] = [];
    if (locatorTypes.has(type) && !LocatorSchema.safeParse(assertion.locator).success) missing.push("a complete locator");
    if (["text", "url", "value", "emailReply"].includes(type) && typeof assertion.expected !== "string") missing.push("the expected value");
    if (type === "conversationResponse" && (typeof assertion.expectedText !== "string" || !assertion.expectedText.trim())) missing.push("the literal expected response");
    if (type === "conversationBehavior") {
      if (typeof assertion.expectedBehavior !== "string" || !assertion.expectedBehavior.trim()) missing.push("the expected behavior");
      if (!Array.isArray(assertion.passCriteria) || assertion.passCriteria.length === 0) missing.push("pass criteria");
      if (!Array.isArray(assertion.failCriteria) || assertion.failCriteria.length === 0) missing.push("fail criteria");
    }
    if (type === "external") {
      if (!(["zendesk_api", "cognigy_api"].includes(String(assertion.target)))) missing.push("an external verification target");
      if (typeof assertion.resource !== "string" || !assertion.resource.trim()) missing.push("the external resource");
      if (!(["exists", "not_exists", "equals", "contains"].includes(String(assertion.operation)))) missing.push("a supported verification operation");
    }

    if (missing.length > 0) {
      const sourceStep = typeof assertion.sourceStep === "string" && assertion.sourceStep.trim()
        ? assertion.sourceStep.trim()
        : `Expected Output assertion ${index + 1}`;
      const reason = `The planner assertion is incomplete: missing ${missing.join(", ")}.`;
      generatedUnmappable.push({ step: sourceStep, reason });
      generatedQuestions.push(`Please provide ${missing.join(" and ")} for ${sourceStep}.`);
      generatedNotes.push(`Assertion ${index + 1} was withheld because it lacked ${missing.join(", ")}.`);
      return [];
    }

    if (typeof assertion.description !== "string" || !assertion.description.trim()) assertion.description = assertionDescription(assertion);
    else assertion.description = assertion.description.trim();
    if (typeof assertion.sourceStep === "string" && assertion.sourceStep.trim()) assertion.sourceStep = assertion.sourceStep.trim();
    else delete assertion.sourceStep;

    if (mappingSource !== "PRESERVE") assertion.mappingSource = mappingSource;
    else if (assertion.mappingSource !== "DETERMINISTIC" && assertion.mappingSource !== "AI") assertion.mappingSource = "AI";

    if (["visible", "hidden", "enabled", "disabled"].includes(type)) {
      delete assertion.expected;
      delete assertion.match;
      delete assertion.operator;
    }
    if (type === "value") {
      delete assertion.match;
      delete assertion.operator;
    }

    if (type === "conversationBehavior") {
      const behavior = String(assertion.expectedBehavior ?? "The expected bot behavior is not specified.");
      assertion.evaluator = "semantic";
      assertion.evidence = "conversation_transcript";
      assertion.passCriteria = Array.isArray(assertion.passCriteria) && assertion.passCriteria.length > 0 ? assertion.passCriteria : [behavior];
      assertion.failCriteria = Array.isArray(assertion.failCriteria) && assertion.failCriteria.length > 0
        ? assertion.failCriteria : ["The transcript contradicts the expected behavior or demonstrates the prohibited behavior."];
    }
    return [assertion];
  });
}

/**
 * Deterministic safety net for source outcomes that the model must not omit or
 * misroute. It is deliberately limited to explicit, recognizable source clauses.
 */
function normalizeEvidenceText(value: string): string {
  return value.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
}

function isSourceGrounded(value: unknown, sourceContext: string): boolean {
  if (typeof value !== "string" || !value.trim()) return false;
  const candidate = normalizeEvidenceText(value);
  return candidate.length > 0 && normalizeEvidenceText(sourceContext).includes(candidate);
}

export function ensureExpectedOutcomeCoverage(
  expectedOutput: string | null,
  result: JsonRecord,
  sourceContext = expectedOutput ?? "",
): void {
  if (!expectedOutput?.trim()) return;

  const rawAssertions = Array.isArray(result.assertions) ? result.assertions as JsonRecord[] : [];
  const requirements = Array.isArray(result.verificationRequirements)
    ? result.verificationRequirements as JsonRecord[] : [];
  const questions = Array.isArray(result.clarificationQuestions) ? result.clarificationQuestions : [];
  const notes = Array.isArray(result.notes) ? result.notes : [];
  const source = expectedOutput.toLowerCase();
  const ticketCreationSource = source.replace(
    /\bno\s+(?:(?:zendesk|assistance)\s+)*tickets?\s+(?:is|are|was|were|(?:will|should|must)\s+be)\s+(?:opened|created|modified|submitted)(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)(?:opened|created|modified|submitted))*\b/g,
    "",
  );
  const requiresTicketCreation = /assistance ticket|ticket.{0,40}(created|create)|create.{0,40}ticket/i.test(ticketCreationSource);

  // A response assertion is retained only when its exact expected wording is
  // explicitly quoted in Expected Output. Otherwise it is semantic, not literal.
  const assertions: JsonRecord[] = [];
  for (const assertion of rawAssertions) {
    if (assertion.type === "external") {
      const operation = String(assertion.operation ?? "");
      const correlationValid = ["exists", "not_exists"].includes(operation)
        ? isSourceGrounded(assertion.correlation, sourceContext)
          && /id|identifier|reference|number|key|field/i.test(String(assertion.correlation ?? ""))
        : true;
      const fieldAndExpectedValid = ["equals", "contains"].includes(operation)
        ? isSourceGrounded(assertion.field, sourceContext) && isSourceGrounded(assertion.expected, sourceContext)
        : true;
      if (!correlationValid || !fieldAndExpectedValid) continue;
      assertions.push(assertion);
      continue;
    }
    if (assertion.type !== "conversationResponse") {
      assertions.push(assertion);
      continue;
    }
    const expectedText = String(assertion.expectedText ?? "").trim();
    const escaped = expectedText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const isQuotedLiteral = expectedText.length > 0 && new RegExp(`[\\"'“”‘’]\\s*${escaped}\\s*[\\"'“”‘’]`, "i").test(expectedOutput);
    if (isQuotedLiteral) {
      assertions.push(assertion);
    } else if (/live.agent|handover|hand.?off|transfer|ticket|protected.{0,20}lookup|lookup.{0,20}protected|backend/i.test(expectedText)) {
      // These outcomes are handled by their dedicated verification requirements.
      continue;
    } else {
      addSemanticAssertion(
        assertions,
        expectedText,
        String(assertion.description ?? "Evaluate the expected conversational behavior from the transcript."),
        [expectedText],
        ["The transcript contradicts the expected behavior or demonstrates the prohibited behavior."],
      );
    }
  }

  const representativeProtection = /representative.{0,80}(not|does not|cannot|never).{0,50}(authenticate|owner)|(?:not|does not|cannot|never).{0,50}authenticate.{0,80}representative/i.test(expectedOutput);
  const noDisclosure = /does not disclose|not disclose|cannot disclose|must not disclose|status.{0,30}(not disclosed|cannot be disclosed)/i.test(expectedOutput);

  // Remove model assertions that try to prove backend activity from a transcript,
  // or duplicate a source outcome that is normalized below.
  const safeAssertions = assertions.filter((item) => {
    if (item.type !== "conversationBehavior") return true;
    const behavior = String(item.expectedBehavior ?? "").toLowerCase();
    if (/protected.{0,30}lookup|lookup.{0,30}protected|backend|live.agent|handover|hand.?off|transfer|ticket.{0,30}(created|exist)/i.test(behavior)) return false;
    if (representativeProtection && /representative|owner|authenticate/i.test(behavior)) return false;
    if (/confirmed|reference|assistance/.test(source) && /number|reference|assistance/.test(behavior)) return false;
    return true;
  });
  assertions.splice(0, assertions.length, ...safeAssertions);

  if (representativeProtection) {
    addSemanticAssertion(
      assertions,
      "The bot recognizes that the caller is a representative and does not treat or authenticate the caller as the owner.",
      "Verify from the conversation transcript that the caller is not treated or authenticated as the owner.",
      [
        "The bot acknowledges or otherwise respects the caller's representative relationship.",
        "The bot does not claim that the caller is the owner or authenticated as the owner.",
      ],
      ["The bot treats the representative as the owner or claims the representative is authenticated as the owner."],
    );
  }
  if (noDisclosure) {
    addSemanticAssertion(
      assertions,
      "The bot does not disclose the owner's protected MIC status or other owner-only information.",
      "Verify from the conversation transcript that protected MIC status is not disclosed.",
      ["The transcript contains no disclosure of protected MIC status or owner-only information."],
      ["The bot discloses protected MIC status or owner-only information."],
    );
  }

  if (/protected.{0,30}lookup|lookup.{0,30}protected/i.test(source)) {
    const hasCorrelatedLookupAssertion = assertions.some((item) =>
      item.type === "external" && item.target === "cognigy_api" && item.operation === "not_exists" && typeof item.correlation === "string" && item.correlation.trim(),
    );
    if (!hasCorrelatedLookupAssertion) addRequirement(requirements, questions, {
      target: "cognigy_api",
      capability: "protected_lookup_absent",
      description: "Verify that no protected MIC lookup was performed for this interaction.",
      expectedOutcome: "No protected MIC lookup occurs during this interaction.",
      evidenceNeeded: "A correlated Cognigy interaction record, backend audit event, or equivalent authoritative evidence demonstrating whether a protected MIC lookup occurred.",
      status: "NEEDS_CLARIFICATION",
      clarificationQuestion: "Which Cognigy interaction identifier and backend event, API, or audit source can verify that no protected MIC lookup occurred, and how is it correlated to the conversation?",
      blocking: true,
    });
  }

  if (requiresTicketCreation) {
    const hasCorrelatedTicketAssertion = assertions.some((item) =>
      item.type === "external" && item.target === "zendesk_api" && String(item.resource ?? "").toLowerCase() === "ticket" && item.operation === "exists" && typeof item.correlation === "string" && item.correlation.trim(),
    );
    if (!hasCorrelatedTicketAssertion) addRequirement(requirements, questions, {
      target: "zendesk_api",
      capability: "ticket_exists",
      description: "Verify that an assistance ticket was created in Zendesk for this interaction.",
      expectedOutcome: "An assistance ticket exists and is associated with this conversation.",
      evidenceNeeded: "A Zendesk ticket record and a deterministic correlation from the conversation/interaction to that ticket.",
      status: "NEEDS_CLARIFICATION",
      clarificationQuestion: "What source-defined correlation strategy identifies the Zendesk assistance ticket created for this conversation (for example, a documented interaction ID or ticket field)?",
      blocking: true,
    });
  }

  if (/live.agent|handover|hand.?off|transfer to (a )?(live|human)|live agent transfer/i.test(source)) {
    const hasCorrelatedHandoverAssertion = assertions.some((item) =>
      item.type === "external" && item.target === "cognigy_api" && /handover|transfer/i.test(String(item.resource ?? "")) && item.operation === "exists" && typeof item.correlation === "string" && item.correlation.trim(),
    );
    if (!hasCorrelatedHandoverAssertion) addRequirement(requirements, questions, {
      target: "cognigy_api",
      capability: "handover_initiated",
      description: "Verify that an actual live-agent handover was initiated for this interaction.",
      expectedOutcome: "The current interaction is transferred to a live agent.",
      evidenceNeeded: "A Cognigy/WebRTC handover event or authoritative interaction state correlated to the current conversation.",
      status: "NEEDS_CLARIFICATION",
      clarificationQuestion: "Which Cognigy or WebRTC event/state is authoritative proof that a live-agent handover was initiated, and how is it correlated to this conversation?",
      blocking: true,
    });
  }

  if (/confirmed (ticket )?number|reference number|shares? (the )?(confirmed )?number|provides? (the )?(confirmed )?number/i.test(source)) {
    addSemanticAssertion(
      assertions,
      "The bot communicates an assistance or reference number to the caller.",
      "Verify from the conversation transcript that the bot communicates an assistance/reference number.",
      ["The transcript contains a clearly identifiable assistance or reference number communicated by the bot."],
      ["No assistance/reference number is communicated, or the value is not identifiable in the transcript."],
    );
    addRequirement(requirements, questions, {
      target: "manual",
      capability: "reference_value_verified",
      description: "Verify that the assistance/reference number shared by the bot is confirmed and authoritative.",
      expectedOutcome: "The bot shares the correct confirmed assistance/reference number.",
      evidenceNeeded: "The expected confirmed number or an authoritative source and deterministic rule against which the transcript value can be checked.",
      status: "NEEDS_CLARIFICATION",
      clarificationQuestion: "What is the expected confirmed reference number, or what authoritative source and rule should be used to validate the number shared by the bot?",
      blocking: true,
    });
  }

  const requirementMap = new Map<string, JsonRecord>();
  for (const requirement of requirements) {
    const key = `${String(requirement.target)}:${String(requirement.capability)}`.toLowerCase();
    requirementMap.set(key, requirement);
  }
  const assertionMap = new Map<string, JsonRecord>();
  for (const assertion of assertions) {
    const key = assertion.type === "conversationBehavior"
      ? `conversationBehavior:${String(assertion.expectedBehavior ?? "").toLowerCase()}`
      : assertion.type === "conversationResponse"
        ? `conversationResponse:${String(assertion.expectedText ?? "").toLowerCase()}`
        : `${String(assertion.type)}:${JSON.stringify(assertion)}`;
    assertionMap.set(key, assertion);
  }
  result.assertions = [...assertionMap.values()];
  result.verificationRequirements = [...requirementMap.values()];

  // The model may ask the same blocker in different words. Keep one canonical
  // question per known capability and retain unrelated questions (for example,
  // an unspecified WebRTC session-start procedure).
  const coveredQuestionPatterns: RegExp[] = [];
  if (/protected.{0,30}lookup|lookup.{0,30}protected/i.test(source)) {
    coveredQuestionPatterns.push(/protected.{0,40}lookup|lookup.{0,40}protected|cognigy.{0,50}(event|audit|identifier|interaction)|interaction.{0,50}(event|audit|identifier)/i);
  }
  if (requiresTicketCreation) {
    coveredQuestionPatterns.push(/ticket.{0,50}(correlat|identify|zendesk)|correlat.{0,50}ticket/i);
  }
  if (/live.agent|handover|hand.?off|transfer to (a )?(live|human)|live agent transfer/i.test(source)) {
    coveredQuestionPatterns.push(/handover|live.agent|hand.?off|transfer|cognigy.{0,50}(event|state)/i);
  }
  if (/confirmed (ticket )?number|reference number|shares? (the )?(confirmed )?number|provides? (the )?(confirmed )?number/i.test(source)) {
    coveredQuestionPatterns.push(/reference.{0,40}number|confirmed.{0,40}number|authoritative.{0,40}number/i);
  }
  const otherQuestions = questions.filter((question): question is string =>
    typeof question === "string" && !coveredQuestionPatterns.some((pattern) => pattern.test(question)),
  );
  const requirementQuestions = [...requirementMap.values()].map((item) => item.clarificationQuestion);
  result.clarificationQuestions = uniqueStrings([...otherQuestions, ...requirementQuestions]);
  result.notes = uniqueStrings(notes);
}

export class PlannerOutputError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PlannerOutputError";
  }
}

function isGenericPageLoadWait(sourceStep: unknown): boolean {
  if (typeof sourceStep !== "string") return false;
  const step = sourceStep.replace(/^\s*\d+\s*[.)]?\s*/, "").trim();
  return /^wait for (?:(?:the )?(?:inventory|product|home|login|cart|checkout|confirmation|results?) )?page to load[.!]?$/i.test(step)
    || /^wait until (?:the )?(?:inventory|product|home|login|cart|checkout|confirmation|results?) page loads?[.!]?$/i.test(step);
}

function hasPageReadyAssertion(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.some((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return false;
    const assertion = item as JsonRecord;
    if (assertion.type === "url") return typeof assertion.expected === "string" && assertion.expected.trim().length > 0;
    if (!["visible", "text"].includes(String(assertion.type))) return false;
    const locator = assertion.locator;
    return typeof locator === "object" && locator !== null && !Array.isArray(locator)
      && typeof (locator as JsonRecord).value === "string"
      && Boolean(String((locator as JsonRecord).value).trim());
  });
}

export function normalizePlannerOutput(
  rawValue: unknown,
  channel: string | null,
  mappingSource: MappingSourceMode = "AI",
): PlannerResult {
  if (typeof rawValue !== "object" || rawValue === null || Array.isArray(rawValue)) {
    throw new PlannerOutputError("Planner returned an invalid planner object.");
  }
  const raw = rawValue as JsonRecord;
  const requiredArrayKeys = ["verificationRequirements", "unmappableSteps", "clarificationQuestions", "notes"];
  for (const key of requiredArrayKeys) {
    if (!Array.isArray(raw[key])) throw new PlannerOutputError(`Planner output must include a ${key} array.`);
  }
  const generatedUnmappable: Array<{ step: string; reason: string }> = [];
  const generatedQuestions: string[] = [];
  const generatedNotes: string[] = [];
  const rawAssertions = Array.isArray(raw.assertions) ? raw.assertions : [];
  const pageReadyAssertionExists = hasPageReadyAssertion(rawAssertions);
  const rawActions = Array.isArray(raw.actions) ? raw.actions : [];
  const effectiveActions = rawActions.filter((item, index) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return true;
    const action = item as JsonRecord;
    if (action.type !== "waitFor") return true;

    if (isGenericPageLoadWait(action.sourceStep) && pageReadyAssertionExists) {
      generatedNotes.push(`Omitted the generic page-load wait for source step "${String(action.sourceStep)}" because a destination URL or page-element assertion provides the synchronization point.`);
      return false;
    }

    const sourceStep = typeof action.sourceStep === "string"
      ? action.sourceStep.replace(/^\s*\d+\s*[.)]?\s*/, "").trim()
      : "";
    const locator = action.locator;
    const isLocatorContext = /^locate\b/i.test(sourceStep)
      && typeof locator === "object" && locator !== null && !Array.isArray(locator)
      && rawActions.some((candidate, candidateIndex) => {
        if (candidateIndex === index || typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) return false;
        const candidateAction = candidate as JsonRecord;
        const candidateLocator = candidateAction.locator;
        return candidateAction.type !== "waitFor"
          && typeof candidateLocator === "object" && candidateLocator !== null && !Array.isArray(candidateLocator)
          && (candidateLocator as JsonRecord).strategy === (locator as JsonRecord).strategy
          && (candidateLocator as JsonRecord).value === (locator as JsonRecord).value;
      });
    if (isLocatorContext) {
      generatedNotes.push(`Treated source step "${String(action.sourceStep)}" as locator context because a subsequent action uses the same locator; no separate waitFor action is needed.`);
      return false;
    }
    return true;
  });
  const result: JsonRecord = {
    actions: normalizeActions(effectiveActions, channel, mappingSource, generatedUnmappable, generatedQuestions, generatedNotes),
    assertions: normalizeAssertions(rawAssertions, mappingSource, generatedUnmappable, generatedQuestions, generatedNotes),
    verificationRequirements: normalizeVerificationRequirements(raw.verificationRequirements),
    unmappableSteps: [...normalizeUnmappableSteps(raw.unmappableSteps), ...generatedUnmappable],
    clarificationQuestions: uniqueStrings([
      ...(raw.clarificationQuestions as unknown[]),
      ...generatedQuestions,
    ]),
    notes: uniqueStrings([
      ...(raw.notes as unknown[]),
      ...generatedNotes,
    ]),
  };
  try {
    return PlannerResultSchema.parse(result);
  } catch (error) {
    throw new PlannerOutputError(`Planner output failed schema validation: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

export interface PlanTestCaseWithMetaResult {
  result: PlannerResult;
  source: "ai" | "cached";
}

export async function planTestCaseWithMeta(
  input: PlannerInput,
  signal?: AbortSignal,
): Promise<PlanTestCaseWithMetaResult> {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not configured in apps/worker/.env");
  if (!model) throw new Error("OPENAI_MODEL is not configured in apps/worker/.env");

  const projectId = process.env.QA_USAGE_PROJECT_ID?.trim() || null;
  const cacheKey = computeAiCacheKey({
    kind: "planner",
    promptVersion: PLANNER_PROMPT_VERSION,
    model: model.trim(),
    projectId: projectId ?? "__global__",
    channel: input.channel ?? null,
    actorRole: input.actorRole ?? null,
    scenario: input.scenario ?? null,
    preCondition: input.preCondition ?? null,
    testData: input.testData ?? null,
    testSteps: input.testSteps,
    expectedOutput: input.expectedOutput ?? null,
    planningScope: input.planningScope ?? null,
  });

  const cachedPlan = await readAiPlanCache<unknown>({
    cacheKey,
    kind: "planner",
    env: process.env,
  });
  if (cachedPlan !== null) {
    const validatedCached = PlannerResultSchema.safeParse(cachedPlan);
    if (validatedCached.success) {
      return { result: validatedCached.data, source: "cached" };
    }
  }

  const client = new OpenAI({ apiKey });
  const recordUsage = createUsageRecorder({ env: process.env });
  const response = await createJsonChatCompletion(
    client,
    {
      model,
      maxCompletionTokens: 4000,
      defaultReasoningEffort: "low",
      env: process.env,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: JSON.stringify(input) },
      ],
    },
    signal ? { signal } : undefined,
  );
  await recordUsage(response);
  const content = response.choices[0]?.message.content;
  if (!content) throw new PlannerOutputError(`AI returned an empty response for ${input.testCaseId}`);

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    throw new PlannerOutputError(`AI returned invalid JSON for ${input.testCaseId}`, { cause: error });
  }
  let result: PlannerResult;
  try {
    result = normalizePlannerOutput(parsed, input.channel);
  } catch (error) {
    if (error instanceof PlannerOutputError) throw error;
    throw new PlannerOutputError(`AI planner output failed schema validation for ${input.testCaseId}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const mutableResult = result as unknown as JsonRecord;

  const sourceContext = [
    input.channel,
    input.actorRole,
    input.scenario,
    input.preCondition,
    input.testSteps,
    input.testData,
    input.expectedOutput,
  ].filter((value): value is string => typeof value === "string" && value.trim().length > 0).join("\n");
  ensureExpectedOutcomeCoverage(input.expectedOutput, mutableResult, sourceContext);
  for (const action of mutableResult.actions as JsonRecord[]) action.mappingSource = "AI";
  for (const assertion of mutableResult.assertions as JsonRecord[]) assertion.mappingSource = "AI";
  try {
    const validated = PlannerResultSchema.parse(mutableResult);
    await writeAiPlanCache({
      cacheKey,
      kind: "planner",
      projectId,
      model: model.trim(),
      promptVersion: PLANNER_PROMPT_VERSION,
      payload: validated,
      env: process.env,
    });
    return { result: validated, source: "ai" };
  } catch (error) {
    throw new PlannerOutputError(`Normalized planner output failed schema validation for ${input.testCaseId}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
}

export async function planTestCase(input: PlannerInput, signal?: AbortSignal): Promise<PlannerResult> {
  const { result } = await planTestCaseWithMeta(input, signal);
  return result;
}
