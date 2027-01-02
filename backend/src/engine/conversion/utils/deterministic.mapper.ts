import type { PipelineCaseSchema } from "../schemas/instruction.schema.js";
import type { z } from "zod";
import { findPlaceholder, mapExplicitExpected, mapExplicitStep } from "./explicit.grammar.js";

type PipelineCase = z.infer<typeof PipelineCaseSchema>;
type JsonRecord = Record<string, unknown>;

export interface DeterministicMapping {
  actions: JsonRecord[];
  assertions: JsonRecord[];
  unresolvedSteps: string[];
  stepCount: number;
  expectedOutputMapped: boolean;
  expectedOutputRequiresAi: boolean;
  mappedSteps: string[];
  stepDispositions: Array<{ sourceStep: string; disposition: "MAPPED" | "NEEDS_CLARIFICATION" | "DEFERRED_TO_AI" | "COVERED_BY_CLARIFICATION" | "CONTEXT_FOR_ASSERTIONS"; reason?: string }>;
  notes: string[];
  unmappableSteps: Array<{ step: string; reason: string }>;
  clarificationQuestions: string[];
}

function stripStepPrefix(value: string): string {
  return value.trim().replace(/^(?:\d+\s*[.)]?\s+|[-*•]\s*)/, "").trim();
}

function splitSteps(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => Boolean(line) && !/^```(?:\s*\[cite:\s*[\d,\s]+\])?$/i.test(line));
}

const ORDINAL_INDEX: Record<string, number> = {
  first: 1,
  "1st": 1,
  second: 2,
  "2nd": 2,
  third: 3,
  "3rd": 3,
  fourth: 4,
  "4th": 4,
  fifth: 5,
  "5th": 5,
};

function normalizeKey(value: string): string {
  return value.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
}

function findTestDataValue(testData: string | null | undefined, field: string): string | null {
  if (!testData?.trim() || !field.trim()) return null;
  const wanted = normalizeKey(field);
  const entries = testData.split(/[\r\n;,]+/);
  for (const entry of entries) {
    const match = entry.match(/^\s*([^:=]+?)\s*[:=]\s*(.*?)\s*$/);
    if (!match?.[1] || !match[2]) continue;
    if (normalizeKey(match[1]) === wanted) return match[2].trim();
  }
  return null;
}

function locatorByLabel(label: string): JsonRecord {
  return { strategy: "label", value: label, exact: true };
}

function mapAction(sourceStep: string, testCase: PipelineCase): JsonRecord[] | null {
  // Steps that name an explicit selector (CSS/XPath) or a Test Data reference
  // are mapped first; they are fully grounded in the source text.
  const explicit = mapExplicitStep(sourceStep, testCase);
  if (explicit) return explicit;

  const step = stripStepPrefix(sourceStep).replace(/[.]$/, "");
  let match: RegExpMatchArray | null;

  match = step.match(/^(?:navigate to|go to|open|visit)\s+(https?:\/\/\S+|\/\S+)$/i);
  if (match?.[1]) {
    return [{ type: "navigate", url: match[1], description: "Navigate to the explicitly supplied URL.", sourceStep }];
  }

  // Common, explicitly named Zendesk controls and navigation labels.
  match = step.match(/^(?:in (?:the )?zendesk (?:instance|workspace),?\s*)?(?:go to|navigate to)\s+support(?:\s+in the upper[- ]left corner)?$/i);
  if (match) return [{
    type: "click", locator: { strategy: "text", value: "Support", exact: true },
    description: "Open the explicitly named Support area.", sourceStep,
  }];

  if (/^click\s+\+\s+sign(?:\s+to add a new ticket)?$/i.test(step)) return [{
    type: "click", locator: { strategy: "role", value: "button", name: "+", exact: true },
    description: "Click the explicitly identified plus-sign button.", sourceStep,
  }];

  if (/^apply macro$/i.test(step)) {
    const macroMatch = testCase.expectedOutput?.match(/(?:the\s+)?([A-Za-z0-9_-]+)\s+macro\s+(?:can be|should be|is)\s+applied/i);
    const actions: JsonRecord[] = [{
      type: "click", locator: { strategy: "text", value: "Apply macro", exact: true },
      description: "Open the explicitly named macro control.", sourceStep,
    }];
    if (macroMatch?.[1]) actions.push({
      type: "click", locator: { strategy: "text", value: macroMatch[1], exact: true },
      description: "Choose the macro explicitly identified in Expected Output.", sourceStep,
    });
    return actions;
  }

  match = step.match(/^click\s+on\s+(.+?)\s*>\s*([A-Za-z][A-Za-z0-9 _&()/-]+)$/i);
  if (match?.[1] && match[2]) return [match[1].trim(), match[2].trim()].map((label, index) => ({
    type: "click",
    locator: { strategy: "text", value: label, exact: true },
    description: index === 0
      ? "Open the explicitly named parent menu or field."
      : "Click the explicitly named option in the source menu path.",
    sourceStep,
  }));

  match = step.match(/^select\s+(?:a product in\s+)?(.+?)\s*>\s*(.+)$/i);
  if (match?.[1] && match[2]) {
    return [match[1].trim(), match[2].trim()].map((label) => ({
      type: "click", locator: { strategy: "text", value: label, exact: true },
      description: "Select the explicitly named item in the source hierarchy.", sourceStep,
    }));
  }

  if (/^click\s+(?:the\s+)?take it$/i.test(step)) return [{
    type: "click", locator: { strategy: "role", value: "button", name: "Take it", exact: true },
    description: "Click the explicitly named Take it button.", sourceStep,
  }];

  if (/^submit (?:the )?ticket as in work$/i.test(step)) return [{
    type: "click", locator: { strategy: "role", value: "button", name: "Submit as In work", exact: true },
    description: "Submit the ticket using the explicitly stated In work status.", sourceStep,
  }];

  if (/^click\s+(?:on\s+)?event logs(?:\s+and review the ticket events)?$/i.test(step)) return [{
    type: "click", locator: { strategy: "text", value: "Event logs", exact: true },
    description: "Open the explicitly named Event logs section.", sourceStep,
  }];

  match = step.match(/^(?:click|tap)\s+(?:the\s+)?(?:a\s+)?(button|link|tab)\s+(?:named\s+)?["“'](.+?)["”']$/i)
    ?? step.match(/^(?:click|tap)\s+(?:the\s+)?["“'](.+?)["”']\s+(button|link|tab)$/i);
  if (match) {
    const firstIsKind = /^(button|link|tab)$/i.test(match[1] ?? "");
    const kind = (firstIsKind ? match[1] : match[2])?.toLocaleLowerCase() ?? "button";
    const name = firstIsKind ? match[2] : match[1];
    if (name) return [{
      type: "click",
      locator: { strategy: "role", value: kind, name: name.trim(), exact: true },
      description: `Click the explicitly identified ${kind}.`,
      sourceStep,
    }];
  }

  match = step.match(/^(?:click|tap)\s+(?:the\s+)?["“'](.+?)["”']$/i);
  if (match?.[1]) {
    return [{
      type: "click",
      locator: { strategy: "text", value: match[1].trim(), exact: true },
      description: "Click the explicitly identified text.",
      sourceStep,
    }];
  }

  match = step.match(/^(?:click|tap)\s+(?:the\s+)?(.+?)\s+(button|link|tab)$/i);
  if (match?.[1] && match[2]) {
    return [{
      type: "click",
      locator: { strategy: "role", value: match[2].toLocaleLowerCase(), name: match[1].trim(), exact: true },
      description: `Click the explicitly identified ${match[2].toLocaleLowerCase()}.`,
      sourceStep,
    }];
  }

  match = step.match(/^(?:click|tap)\s+(?:on\s+)?(?:the\s+)?(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\s+dropdown(?:\s+menu)?$/i);
  if (match?.[1]) {
    const position = ORDINAL_INDEX[match[1].toLocaleLowerCase()];
    if (position) {
      return [{
        type: "click",
        locator: { strategy: "xpath", value: `(//*[@role="combobox"])[${position}]` },
        description: `Open the ${match[1].toLocaleLowerCase()} dropdown menu.`,
        sourceStep,
      }];
    }
  }

  // Match: Enter/Fill "..." into/in "Description*" field (targets Zendesk's rich-text editor directly)
  match = step.match(/^(?:enter|input|type|fill)\s+["“']([\s\S]+?)["”']\s+(?:in|into)\s+(?:the\s+)?["“']?Description\*?["”']?(?:\s+field)?$/i);
  if (match?.[1]) {
    return [{
      type: "fill",
      locator: { strategy: "xpath", value: '//*[@aria-label="Description. Press Alt+0 for help."]' },
      value: match[1],
      description: "Fill the Zendesk rich-text Description editor with the explicitly supplied value.",
      sourceStep,
    }];
  }

  // Match: Click the "Please choose your issue below" dropdown / combobox
  match = step.match(/^(?:click|tap)\s+(?:on\s+)?(?:the\s+)?["“'](.+?)["”']\s+(?:dropdown|combobox)(?:\s+menu)?$/i);
  if (match?.[1]) {
    return [{
      type: "click",
      locator: { strategy: "role", value: "combobox", name: match[1].trim(), exact: true },
      description: `Open the explicitly labeled ${match[1].trim()} dropdown.`,
      sourceStep,
    }];
  }

  match = step.match(/^fill\s+(?:the\s+)?["“'](.+?)["”']\s+field\s+with\s+["“']([\s\S]+)["”']$/i);
  if (match?.[1] && match[2]) {
    return [{
      type: "fill",
      locator: { strategy: "label", value: match[1].trim(), exact: false },
      value: match[2],
      description: "Fill the explicitly labeled field with the explicitly supplied value.",
      sourceStep,
    }];
  }

  match = step.match(/^(?:enter|input|type|fill)\s+["“'](.+?)["”']\s+(?:in|into)\s+(?:the\s+)?["“']?(.+?)["”']?(?:\s+field)?$/i);
  if (match?.[1] && match[2]) {
    const field = match[2].replace(/\s+field$/i, "").trim();
    return [{
      type: "fill",
      locator: locatorByLabel(field),
      value: match[1],
      description: "Fill the explicitly identified field with the explicitly supplied value.",
      sourceStep,
    }];
  }

  match = step.match(/^(?:enter|input|type|fill)\s+(.+?)\s+(?:in|into)\s+(?:the\s+)?(.+?)(?:\s+field)?$/i);
  if (match?.[1] && match[2]) {
    const field = match[2].replace(/\s+field$/i, "").trim();
    const value = findTestDataValue(testCase.testData, field);
    if (value) {
      return [{
        type: "fill",
        locator: locatorByLabel(field),
        value,
        description: "Fill the explicitly identified field using its matching Test Data entry.",
        sourceStep,
      }];
    }
  }

  match = step.match(/^(?:select|choose)\s+["“'](.+?)["”']\s+(?:from|in)\s+(?:the\s+)?["“'](.+?)["”'](?:\s+dropdown)?$/i);
  if (match?.[1] && match[2]) {
    return [{
      type: "select",
      locator: locatorByLabel(match[2].trim()),
      value: match[1],
      description: "Select the explicitly supplied option from the identified field.",
      sourceStep,
    }];
  }

  match = step.match(/^(check|uncheck)\s+(?:the\s+)?["“']?(.+?)["”']?\s+checkbox$/i);
  if (match?.[1] && match[2]) {
    return [{
      type: match[1].toLocaleLowerCase(),
      locator: locatorByLabel(match[2].trim()),
      description: `${match[1] === "check" ? "Check" : "Uncheck"} the explicitly identified checkbox.`,
      sourceStep,
    }];
  }

  const channel = testCase.channel?.toLocaleLowerCase() ?? "";
  match = step.match(/^(?:send|say|submit)\s+(?:the\s+)?(?:message\s+)?["“'](.+?)["”']$/i);
  if (match?.[1] && /\bweb\s*rtc\b|text|chat|messag/.test(channel)) {
    const transport = /\bweb\s*rtc\b/.test(channel) ? "webrtc" : "text";
    return [{
      type: "sendMessage",
      message: match[1],
      transport,
      description: "Send the explicitly supplied message through the configured conversation channel.",
      sourceStep,
    }];
  }

  return null;
}

function quotedValues(value: string): string[] {
  const matches = value.match(/["“](.+?)["”]|'(.+?)'/g) ?? [];
  return matches.map((item) => item.slice(1, -1).trim()).filter(Boolean);
}

function valueAssertion(field: string, expected: string, description: string): JsonRecord {
  return {
    type: "value",
    locator: { strategy: "label", value: field, exact: true },
    expected,
    description,
  };
}

function mapExpectedOutput(testCase: PipelineCase): { assertions: JsonRecord[]; fullyMapped: boolean; requiresAi: boolean; questions: string[]; notes?: string[] } {
  const expected = testCase.expectedOutput?.trim();
  if (!expected) return { assertions: [], fullyMapped: false, requiresAi: false, questions: [] };
  const channel = testCase.channel?.toLocaleLowerCase() ?? "";

  // Zendesk Email cases use explicitly named form fields and expected values.
  // These mappings are based only on field/value pairs stated in the source.
  if (/email/.test(channel)) {
    const assertions: JsonRecord[] = [];
    const questions: string[] = [];
    let recognized = false;
    let match: RegExpMatchArray | null;

    match = expected.match(/Case Type\s+is saved as\s+([^.;\n]+?)(?=\s+and\s+SSC\b|[.;\n]|$)/i);
    if (match?.[1]) {
      assertions.push(valueAssertion("Case Type", match[1].trim(), "Verify the Case Type value explicitly stated in Expected Output."));
      recognized = true;
    }
    match = expected.match(/SSC\s+is saved as\s+([^.;\n]+?)(?=[.;\n]|$)/i);
    if (match?.[1]) {
      assertions.push(valueAssertion("SSC", match[1].trim(), "Verify the SSC value explicitly stated in Expected Output."));
      recognized = true;
    }
    match = expected.match(/Ticket status\s+should change to\s+([^.;\n]+?)(?=[.;\n]|$)/i);
    if (match?.[1]) {
      assertions.push(valueAssertion("Ticket status", match[1].trim(), "Verify the expected ticket status explicitly stated in Expected Output."));
      recognized = true;
    }
    match = expected.match(/Ticket Assignee\s+should change to\s+([^.;\n]+?)(?=[.;\n]|$)/i);
    if (match?.[1]) {
      assertions.push(valueAssertion("Assignee", match[1].trim(), "Verify the expected assignee explicitly stated in Expected Output."));
      recognized = true;
    }
    match = expected.match(/Assigning\s+to\s+([^.;\n]+?)(?=[.;\n]|$)/i);
    if (match?.[1]) {
      assertions.push(valueAssertion("Group", match[1].trim(), "Verify the assignment group explicitly stated in Expected Output."));
      recognized = true;
    }
    match = expected.match(/submitted\s+in\s+([A-Za-z ]+?)\s+status/i);
    if (match?.[1] && !assertions.some((item) => item.type === "value" && (item as JsonRecord).locator && ((item as JsonRecord).locator as JsonRecord).value === "Ticket status")) {
      assertions.push(valueAssertion("Ticket status", match[1].trim(), "Verify the submission status explicitly stated in Expected Output."));
      recognized = true;
    }

    if (/\bto be confirmed\b|approved configuration/i.test(expected)) {
      questions.push("Please provide the approved macro configuration values that must be verified; the source marks these values as To be confirmed.");
      recognized = true;
    }
    if (/internal note\s+is retained/i.test(expected)) {
      questions.push("Please provide the expected Internal Note content so the saved note can be verified.");
      recognized = true;
    }
    if (/ticket is taken|ticket is assigned to the agent/i.test(expected)) {
      questions.push("Please confirm the expected assignee or other observable evidence that proves the ticket was taken by the intended agent.");
      recognized = true;
    }
    const hasExplicitMacroFieldValues = (testCase.testSteps ?? "").split(/\r?\n/).some((line) => /^\s*[-*•]\s*[^:]+:\s*.+$/.test(line));
    if (/macro\s+(?:can be|should be|is)\s+applied/i.test(expected)) {
      if (!hasExplicitMacroFieldValues) {
        questions.push("Please identify the visible macro indicator or expected field values that conclusively verify the macro was applied.");
      }
      recognized = true;
    }
    if (/configured trigger\s+should run correctly/i.test(expected) && /Assigning\s+to/i.test(expected)) recognized = true;

    const hasUnrecognizedCriticalOutcome = /\b(sla|event log|event(s)?)\b/i.test(expected)
      || (/\b(notification|routing)\b/i.test(expected) && !/\bto be confirmed\b|approved configuration/i.test(expected));
    if (hasUnrecognizedCriticalOutcome) {
      questions.push("Please provide the expected event, SLA, routing, or notification values that should be verified.");
      recognized = true;
    }

    if (recognized) {
      const hasDeterministicEvidence = assertions.length > 0 || (hasExplicitMacroFieldValues && /macro\s+(?:can be|should be|is)\s+applied/i.test(expected));
      return {
        assertions,
        fullyMapped: hasDeterministicEvidence && questions.length === 0,
        // When the deterministic rules have identified the missing evidence,
        // a clarification is preferable to an AI request that cannot supply it.
        requiresAi: !hasDeterministicEvidence && questions.length === 0,
        questions,
      };
    }
  }

  // Browser/UI outcomes: classify every clause of Expected Output. Fully
  // grounded clauses become assertions; subjective or placeholder clauses become
  // deterministic clarification blockers (AI cannot supply missing facts); any
  // clause the grammar does not recognise falls through to the rules below.
  // Applies to browser-UI channels only; conversational (WebRTC/text) and Email channels keep
  // their dedicated semantic/Zendesk handling so existing behavior is unchanged.
  const isBrowserUiChannel = channel === "" || (/\b(?:web|browser|ui|portal|site|desktop)\b/.test(channel) && !/web\s*rtc|email|text|chat|messag/.test(channel));
  const hasExplicitEmailReplyAssertion = /^(?:the\s+)?(?:email\s+reply|recent\s+email)\s+(?:contains|equals|displays)\s+/im.test(expected);
  if (isBrowserUiChannel || hasExplicitEmailReplyAssertion) {
    const explicit = mapExplicitExpected(testCase);
    if (explicit.status === "MAPPED") {
      const hasEvidence = explicit.assertions.length > 0;
      return {
        assertions: explicit.assertions,
        fullyMapped: hasEvidence && explicit.questions.length === 0,
        requiresAi: false,
        questions: hasEvidence ? explicit.questions : [...explicit.questions, ...(explicit.questions.length === 0 ? ["Expected Output has no verifiable element, text, value or URL. What exact observable outcome should be verified?"] : [])],
        notes: explicit.notes,
      };
    }
  }

  // Keep non-Email mappings deliberately narrow. Negative, compound, or
  // backend-dependent outcomes must not become simplistic UI assertions.
  if (/\b(not|never|no|must not|should not|does not|doesn\'t|cannot|mustn\'t|shouldn\'t)\b/i.test(expected)) return { assertions: [], fullyMapped: false, requiresAi: true, questions: [] };
  if (/\b(ticket|zendesk|cognigy|protected|lookup|backend|handover|hand.?off|transfer|reference number|confirmed number|assistance number|representative|owner)\b/i.test(expected)) return { assertions: [], fullyMapped: false, requiresAi: true, questions: [] };
  if (/\b(and|or|also|additionally)\b|[;\n]/i.test(expected)) return { assertions: [], fullyMapped: false, requiresAi: true, questions: [] };
  const quotes = quotedValues(expected);
  const urlMatch = expected.match(/(?:url|page address|address)\s*(?:is|equals|contains|should be)?\s*(https?:\/\/\S+|\/\S+)/i);
  if (urlMatch?.[1]) {
    return {
      assertions: [{
        type: "url", expected: urlMatch[1].replace(/[.,;]$/, ""), match: "contains",
        description: "Verify the current URL against the explicitly stated expected URL.",
      }], fullyMapped: true, requiresAi: false, questions: []
    };
  }
  if (quotes.length > 0 && /\b(respond|reply|say|says|message|communicat|display|show|contain)\b/i.test(expected)) {
    const phrase = quotes[0];
    if (/\bweb\s*rtc\b|text|chat|messag/.test(channel)) {
      return {
        assertions: [{
          type: "conversationResponse", expectedText: phrase, match: "contains",
          description: "Verify that the conversation contains the explicitly quoted expected response.",
        }], fullyMapped: true, requiresAi: false, questions: []
      };
    }
    if (/\b(display|show|visible|contain|message|confirmation|success|error)\b/i.test(expected)) {
      return {
        assertions: [{
          type: "text", locator: { strategy: "text", value: phrase, exact: true }, expected: phrase, match: "exact",
          description: "Verify that the explicitly quoted expected text is displayed.",
        }], fullyMapped: true, requiresAi: false, questions: []
      };
    }
  }
  return { assertions: [], fullyMapped: false, requiresAi: true, questions: [] };
}

export function mapTestCaseDeterministically(testCase: PipelineCase): DeterministicMapping {
  const sourceSteps = splitSteps(testCase.testSteps ?? "");
  const actions: JsonRecord[] = [];
  const expectedMapping = mapExpectedOutput(testCase);
  const assertions: JsonRecord[] = [...expectedMapping.assertions];
  const unresolvedSteps: string[] = [];
  const unmappableSteps: Array<{ step: string; reason: string }> = [];
  const clarificationQuestions: string[] = [...expectedMapping.questions];
  const mappedSteps: string[] = [];
  const stepDispositions: DeterministicMapping["stepDispositions"] = [];
  const isEmail = /email/i.test(testCase.channel ?? "");

  const record = (
    sourceStep: string,
    disposition: DeterministicMapping["stepDispositions"][number]["disposition"],
    reason?: string,
  ) => stepDispositions.push({ sourceStep, disposition, ...(reason ? { reason } : {}) });

  const addReviewIssue = (step: string, reason: string, question: string) => {
    unmappableSteps.push({ step, reason });
    clarificationQuestions.push(question);
    record(step, "NEEDS_CLARIFICATION", reason);
  };

  for (const sourceStep of sourceSteps) {
    const cleanStep = stripStepPrefix(sourceStep).replace(/[.]$/, "");
    const bulletField = /^\s*[-*•]/.test(sourceStep)
      ? cleanStep.match(/^([^:]+?)\s*:\s*(.+)$/)
      : null;
    if (isEmail && bulletField?.[1] && bulletField[2]) {
      assertions.push(valueAssertion(bulletField[1].trim(), bulletField[2].trim(), `Verify the ${bulletField[1].trim()} value listed in the source test steps.`));
      mappedSteps.push(sourceStep);
      record(sourceStep, "MAPPED", "Converted an explicit source field/value pair into a value assertion.");
      continue;
    }
    // Required-field names are grouped under the preceding instruction. The
    // parent clarification explains why values cannot yet be supplied.
    if (isEmail && /^\s*[-*•]/.test(sourceStep)) {
      record(sourceStep, "COVERED_BY_CLARIFICATION", "This required field is covered by the parent step's missing-test-data clarification.");
      continue;
    }

    if (isEmail && /^review the fields? (?:displayed|that are auto-filled|that are displayed)/i.test(cleanStep)) {
      record(sourceStep, "CONTEXT_FOR_ASSERTIONS", "The following explicit field/value bullets are converted into assertions.");
      continue;
    }
    if (isEmail && /^in zendesk instance,? go to support/i.test(cleanStep)) {
      const mapped = mapAction(sourceStep, testCase) ?? [];
      actions.push(...mapped);
      if (mapped.length > 0) {
        mappedSteps.push(sourceStep);
        record(sourceStep, "MAPPED");
      } else addReviewIssue(sourceStep, "The Support navigation instruction did not match a deterministic Zendesk rule.", "Please confirm the exact Zendesk navigation control used to open Support.");
      continue;
    }
    if (isEmail && /^open the ticket created from email$/i.test(cleanStep)) {
      addReviewIssue(sourceStep, "The source does not specify how to identify the Email-created Zendesk ticket.", "Please specify the deterministic way to locate the Email-created ticket (for example, ticket ID, unique subject, or requester plus another unique field).");
      continue;
    }
    if (isEmail && /^enter subject$/i.test(cleanStep)) {
      addReviewIssue(sourceStep, "The Subject field is named, but no subject value is supplied in Test Data.", "What Subject value should be entered for this ticket?");
      continue;
    }
    if (isEmail && /^complete any fields shown as required/i.test(cleanStep)) {
      addReviewIssue(sourceStep, "Required field values are not fully supplied by the source test case.", "Should the worker generate synthetic values for required fields, and if so, what field-specific data rules should it follow?");
      continue;
    }
    if (isEmail && /^add an internal note$/i.test(cleanStep)) {
      addReviewIssue(sourceStep, "The source requests an Internal Note but does not provide its content.", "What exact Internal Note content should be entered?");
      continue;
    }
    if (isEmail && /^repeat steps?\s+/i.test(cleanStep)) {
      addReviewIssue(sourceStep, "The repeated step range includes actions with missing values or unresolved configuration.", "Please confirm the intended values and whether the repeated workflow should update the existing ticket or submit it again.");
      continue;
    }
    if (isEmail && /^check if the sla is correct$/i.test(cleanStep)) {
      addReviewIssue(sourceStep, "The expected SLA target or policy is not specified.", "What SLA policy, target, or expected value should be checked?");
      continue;
    }
    if (isEmail && /^click event logs and review the ticket events$/i.test(cleanStep)) {
      const mapped = mapAction("Click Event logs", testCase);
      if (mapped) actions.push(...mapped.map((action) => ({ ...action, sourceStep })));
      addReviewIssue(sourceStep, "The Event logs section is identified, but the expected event sequence or event values are not specified.", "Which ticket events or event values should be present in the Event logs?");
      continue;
    }
    if (isEmail && /^review ticket status$/i.test(cleanStep)) {
      if (assertions.some((item) => (item as JsonRecord).type === "value" && (((item as JsonRecord).locator as JsonRecord | undefined)?.value === "Ticket status"))) {
        mappedSteps.push(sourceStep);
        record(sourceStep, "MAPPED", "The expected ticket status is asserted from the source Expected Output.");
      } else addReviewIssue(sourceStep, "The ticket status is to be reviewed, but Expected Output does not provide a status value.", "What ticket status is expected after submission?");
      continue;
    }
    if (isEmail && /^review assignee$/i.test(cleanStep)) {
      if (assertions.some((item) => (item as JsonRecord).type === "value" && (((item as JsonRecord).locator as JsonRecord | undefined)?.value === "Assignee"))) {
        mappedSteps.push(sourceStep);
        record(sourceStep, "MAPPED", "The expected assignee is asserted from the source Expected Output.");
      } else addReviewIssue(sourceStep, "The assignee is to be reviewed, but Expected Output does not provide an assignee value.", "Which agent or group should be assigned to the ticket?");
      continue;
    }
    if (isEmail && /^check if trigger is correct$/i.test(cleanStep)) {
      if (assertions.some((item) => (item as JsonRecord).type === "value" && (((item as JsonRecord).locator as JsonRecord | undefined)?.value === "Group"))) {
        mappedSteps.push(sourceStep);
        record(sourceStep, "MAPPED", "The expected assignment group is asserted from the source Expected Output.");
      } else addReviewIssue(sourceStep, "The trigger is to be reviewed, but no expected assignment group is specified.", "Which assignment group or trigger outcome should be verified?");
      continue;
    }

    const placeholder = findPlaceholder(cleanStep);
    if (placeholder) {
      addReviewIssue(sourceStep, `The step contains an unfilled placeholder ("${placeholder}").`, `Please replace the placeholder ("${placeholder}") with the real value in: ${cleanStep}`);
      continue;
    }

    const mappedActions = mapAction(sourceStep, testCase);
    if (mappedActions) {
      actions.push(...mappedActions);
      mappedSteps.push(sourceStep);
      record(sourceStep, "MAPPED");
    } else if (isEmail) {
      addReviewIssue(sourceStep, "The source step could not be mapped using the available deterministic Zendesk rules.", "Please clarify the exact Zendesk UI action and its target so a deterministic mapping can be added.");
    } else {
      unresolvedSteps.push(sourceStep);
      record(sourceStep, "DEFERRED_TO_AI", "No deterministic rule matched this source step; it is eligible for AI interpretation.");
    }
  }

  // Prefer the more actionable step-specific clarification when Expected
  // Output and Test Steps ask for the same missing Internal Note content.
  const normalizedQuestions = clarificationQuestions.filter((question) => {
    if (/expected internal note content/i.test(question) && clarificationQuestions.some((item) => /what exact internal note content/i.test(item))) return false;
    return true;
  });
  const uniqueQuestions = [...new Set(normalizedQuestions)];
  const expectedOutputMapped = Boolean(testCase.expectedOutput?.trim()) && expectedMapping.fullyMapped;
  const notes = [
    `Deterministic stage produced ${actions.length} actions and ${assertions.length} assertions before any AI fallback.`,
    `Source-step dispositions: ${mappedSteps.length} mapped, ${unresolvedSteps.length} deferred to AI, ${unmappableSteps.length} require clarification, ${stepDispositions.filter((item) => item.disposition === "COVERED_BY_CLARIFICATION").length} covered by a parent clarification, and ${stepDispositions.filter((item) => item.disposition === "CONTEXT_FOR_ASSERTIONS").length} contextual steps.`,
    ...(expectedOutputMapped ? ["Expected Output is fully covered by deterministic assertions."] : []),
    ...(expectedMapping.notes ?? []),
    ...(expectedMapping.questions.length > 0 ? ["Expected Output contains known requirements that need human clarification; AI is not asked to guess missing values."] : []),
  ];

  // Every source line must have an explicit disposition. This protects against
  // silently ignored steps when new deterministic rules are added.
  const dispositionKeys = new Set(stepDispositions.map((item) => item.sourceStep.trim().toLocaleLowerCase()));
  const unclassified = sourceSteps.filter((step) => !dispositionKeys.has(step.trim().toLocaleLowerCase()));
  for (const step of unclassified) {
    unresolvedSteps.push(step);
    record(step, "DEFERRED_TO_AI", "The deterministic mapper did not assign a disposition to this source step.");
  }

  for (const action of actions) action.mappingSource = "DETERMINISTIC";
  for (const assertion of assertions) assertion.mappingSource = "DETERMINISTIC";

  return {
    actions,
    assertions,
    unresolvedSteps: [...new Set(unresolvedSteps)],
    stepCount: sourceSteps.length,
    expectedOutputMapped,
    expectedOutputRequiresAi: expectedMapping.requiresAi,
    mappedSteps,
    stepDispositions,
    notes,
    unmappableSteps,
    clarificationQuestions: uniqueQuestions,
  };
}
