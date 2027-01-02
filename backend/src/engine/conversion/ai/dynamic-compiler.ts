import OpenAI from "openai";
import { createJsonChatCompletion } from "./model-params.js";
import { computeAiCacheKey, readAiPlanCache, writeAiPlanCache } from "./plan-cache.js";
import { createUsageRecorder } from "./usage.js";
import {
  dynamicChannelLabel,
  formatDynamicStep,
  inferDynamicChannel,
  isDynamicWorkflowDependent,
  type DynamicChannel,
  type DynamicStep,
} from "../utils/dynamic-workflow.js";
import {
  DynamicDraftSchema,
  parseDataFields,
  synthesizeDynamicWorkflowDeterministically,
  type DynamicCompileSource,
  type DynamicDraft,
} from "../utils/dynamic-synthesizer.js";
import {
  resolveRootSourceCase,
  type ProjectDynamicContext,
} from "../utils/project-context.js";
import { zendeskOrigin as parseZendeskOrigin } from "../utils/social-authoring.js";
import { socialSearchReference } from "../utils/social-ticket.js";
import type { PlannedAction, PlannedAssertion, PlannerResult } from "../types/conversion.types.js";

export { synthesizeDynamicWorkflowDeterministically, type DynamicCompileSource };

export const DYNAMIC_COMPILER_VERSION = "dynamic-compiler.v2";

export interface DynamicCompileResult {
  plan: PlannerResult;
  source: "deterministic" | "ai" | "cached";
  channel: DynamicChannel;
  sourceCaseKey?: string;
  requiresTransferAgent: boolean;
  isDependent: boolean;
  missingQuestions: Array<{ field: string; prompt: string }>;
}

const AI_SYSTEM_PROMPT = `You are a universal QA test-automation compiler.
Convert ONE natural-language QA test case from ANY module or channel (Facebook Post, Facebook Messenger, Instagram DM, Instagram Comment, Email, Web Form, Web Chat, Zendesk Agent/Admin, or any Generic Web App) into a typed, channel-agnostic Capability Plan JSON.

Return ONLY valid JSON matching this exact schema:
{
  "channel": "facebook_post" | "facebook_messenger" | "instagram_dm" | "instagram_comment" | "email" | "web_form" | "web_chat" | "zendesk_agent" | "generic_web",
  "usesZendesk": boolean,
  "independent": boolean,
  "requiresTransferAgent": boolean,
  "steps": DynamicStep[],
  "checks": DynamicCheck[],
  "params": { [key: string]: string },
  "clarificationQuestions": string[]
}

ALLOWED DynamicStep objects (use ONLY these exact shapes):
- {"op":"setAgentStatus","actor":"agent_a"|"agent_b","status":"Online"|"Transfers Only"|"Away"|"Offline"|"<custom>"}
- {"op":"customerSend","channel":"<channel>","text?":"...","destinationUrl?":"...","recipient?":"...","subject?":"..."}
- {"op":"correlateTicket","strategy":"search_reference"|"linked_case"|"ticket_id","sourceCase?":"...","ticketId?":"..."}
- {"op":"observeOffer","accept":true|false}
- {"op":"openTicket"}
- {"op":"openTicketEvents"}
- {"op":"openView","viewName":"..."}
- {"op":"switchForm","formName":"..."}
- {"op":"applyMacro","macroQuery?":"...","category?":"..."}
- {"op":"fillRequiredFields","overrides?":{}}
- {"op":"setField","fieldName":"...","value?":"..."}
- {"op":"sendPublicReply","text?":"..."}
- {"op":"setStatus","status":"new"|"open"|"pending"|"hold"|"solved"|"closed"}
- {"op":"endSession"}
- {"op":"customerVerifyReply","channel":"<channel>","expectedText?":"..."}
- {"op":"customerSubmitCsat","channel":"<channel>","rating":"good"|"bad","comment?":"..."}
- {"op":"navigate","url":"..."}
- {"op":"clickSemantic","target":"...","role?":"button"|"link"|"tab"|"menuitem"|"option"|"checkbox"}
- {"op":"fillSemantic","target":"...","value":"..."}
- {"op":"selectSemantic","target":"...","option":"..."}
- {"op":"waitVisible","target":"..."}

ALLOWED DynamicCheck objects:
{"kind": "<kind>", "expected": "<expected string>", "target?": "...", "fields?": ["..."]}
Valid kinds:
ticket_created, channel, requester, routing, assignment, view, brand, group, form, skills, priority, sla, required_fields, named_fields, interaction_code, public_reply, status, escalation, auto_close, session_ended, csat_sent, csat_rating, csat_feedback, schedule, trigger, tags, events, text_visible, url_matches, field_value.

CRITICAL RULES:
1. ZENDESK AGENT WORKSPACE & SUPPORT API KNOWLEDGE (reference official Zendesk architecture):
   - Left ticket properties panel contains: Requester, Assignee, Group, Followers, Brand, Ticket Form, Tags, Skills (Skills-Based Routing via /api/v2/routing/tickets/{id}/attribute_values and /instance_values, plus left-panel Skills field), Priority, Type, and custom dropdown/text/conditional fields.
   - Conversation pane contains: Channel/Source header ("Via Facebook", "Via Instagram Direct", etc.), Events button (exposing triggers, business-hours schedules, tags, SLA policy metrics, routing audits), Composer (Public reply / channel switcher vs Internal note), Apply macro bar, Submit as <status> (New, Open, Pending, On-hold, Solved, Closed), and End session.
   - Right context panel contains: Customer profile / Requester details and Interaction history.
   - Agent Workspace navigation contains: Views sidebar, Omnichannel agent status switcher (Online, Transfers Only, Away, Offline), and incoming offer notifications.
2. NEVER ask for CSS selectors, XPath, Zendesk IDs (Agent ID, View ID, Skills field ID, SLA policy/minutes, Automation ID, Escalation form ID, Macro ID, Field IDs), dummy test messages, or Zendesk search URLs. The runtime executor discovers all of those live from Zendesk APIs and the DOM.
3. NEVER invent credentials, passwords, or secrets. Login steps are handled automatically by saved browser sessions—do not emit login steps.
4. TWO-AGENT TESTS: If the case mentions Agent A and Agent B (or two agents, Transfer only, Away/Offline second agent), set "requiresTransferAgent": true and emit setAgentStatus for both "agent_a" and "agent_b".
5. INDEPENDENT vs DEPENDENT:
   - Set "independent": true and include customerSend + correlateTicket(strategy:"search_reference") when the test triggers a new interaction OR mutates ticket state in a self-contained workflow (ticket creation, Omnichannel routing, escalation to On Hold, auto-close/Pending, macro FCR, custom resolution, sending first public reply).
   - Set "independent": false and include correlateTicket(strategy:"linked_case", sourceCase:"<key from context>") when the test is a follow-up check/step on a ticket created by an upstream case (Brand, Form, Group, Requester, Channel, View, Skills, Auto-assignment, SLA/Priority check on linked ticket, Required/FCR fields check, End Session, CSAT sent/rating/visibility, Ticket Events).
6. Preserve explicit values mentioned in steps/expected/testData (e.g. view name, group name, brand name, skill name such as "Social Media", working days, status, macro name, category, reply text, schedule, trigger, tags).
7. For auto-close after N working days, put working days in params["working days"] = "<N>", emit setStatus("pending") + openTicketEvents, and check status="pending" + auto_close="<N> working days without customer reply".
8. For generic non-Zendesk web tests, use navigate + clickSemantic/fillSemantic/selectSemantic/waitVisible + text_visible/url_matches/field_value.
9. Only populate clarificationQuestions if the test is genuinely impossible to map without missing business intent (not missing locators or IDs).`;

async function compileWithAi(
  source: DynamicCompileSource,
  context: ProjectDynamicContext,
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
  aiRequest?: (input: unknown) => Promise<unknown>,
): Promise<{ draft: DynamicDraft; source: "ai" | "cached" } | undefined> {
  const model = env.OPENAI_MODEL?.trim();
  const apiKey = env.OPENAI_API_KEY?.trim();
  if (!aiRequest && (!model || !apiKey)) return undefined;

  const channelHint = inferDynamicChannel(source);
  const candidateSource = resolveRootSourceCase(source, context, channelHint);
  const payload = {
    testCaseId: source.testCaseId,
    sourceSheet: source.sourceSheet ?? null,
    channel: source.channel ?? null,
    inferredChannel: channelHint,
    actorRole: source.actorRole ?? null,
    scenario: source.testScenario ?? null,
    preCondition: source.preCondition ?? null,
    testData: source.testData ?? null,
    testSteps: source.testSteps ?? "",
    expectedOutput: source.expectedOutput ?? null,
    projectContext: {
      zendeskConnected: Boolean(context.zendeskOrigin),
      knownChannelDestinations: Object.keys(context.channelDestinations),
      candidateUpstreamCase: candidateSource ?? null,
      creatorsByChannel: context.creatorsByChannel,
    },
  };

  const text = JSON.stringify(payload);
  if (text.length > 20000) return undefined;

  const projectId = env.QA_USAGE_PROJECT_ID?.trim();
  const cacheKey = computeAiCacheKey({
    kind: "dynamic_workflow_compiler",
    version: DYNAMIC_COMPILER_VERSION,
    projectId,
    model,
    payload,
  });

  if (model && projectId && !aiRequest) {
    const cached = DynamicDraftSchema.safeParse(
      await readAiPlanCache({ cacheKey, kind: "dynamic_workflow_compiler", env }),
    );
    if (cached.success) return { draft: cached.data, source: "cached" };
  }

  signal?.throwIfAborted();
  const raw = aiRequest
    ? await aiRequest(payload)
    : await (async () => {
      const response = await createJsonChatCompletion(
        new OpenAI({ apiKey, timeout: 30000, maxRetries: 0 }),
        {
          model: model!,
          env,
          maxCompletionTokens: 3500,
          defaultReasoningEffort: "medium",
          messages: [
            { role: "system", content: AI_SYSTEM_PROMPT },
            { role: "user", content: text },
          ],
        },
        { signal },
      );
      await createUsageRecorder({ env })(response);
      return JSON.parse(response.choices[0]?.message.content ?? "null");
    })();

  const parsed = DynamicDraftSchema.safeParse(raw);
  if (!parsed.success) return undefined;

  if (model && projectId && !aiRequest) {
    await writeAiPlanCache({
      cacheKey,
      kind: "dynamic_workflow_compiler",
      projectId,
      model,
      promptVersion: DYNAMIC_COMPILER_VERSION,
      payload: parsed.data,
      env,
    });
  }
  return { draft: parsed.data, source: "ai" };
}

export async function compileDynamicWorkflow(
  source: DynamicCompileSource,
  context: ProjectDynamicContext,
  options?: {
    aiEnabled?: boolean;
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    aiRequest?: (input: unknown) => Promise<unknown>;
  },
): Promise<DynamicCompileResult | undefined> {
  const deterministicDraft = synthesizeDynamicWorkflowDeterministically(source, context);
  let draft = deterministicDraft;
  let compilationSource: "deterministic" | "ai" | "cached" = "deterministic";

  if (!draft && options?.aiEnabled !== false) {
    const aiResult = await compileWithAi(
      source,
      context,
      options?.env ?? process.env,
      options?.signal,
      options?.aiRequest,
    );
    if (aiResult) {
      draft = aiResult.draft;
      compilationSource = aiResult.source;
    }
  }
  if (!draft) return undefined;

  const fields = parseDataFields(source.testData);
  const channel = draft.channel;
  const search = fields.get("zendesksearch") ?? "";
  const searchRef = socialSearchReference(search);
  const explicitOrigin = parseZendeskOrigin(fields.get("zendeskurl") || fields.get("zendesksubdomain") || "")
    ?? (searchRef ? new URL(search).origin : undefined)
    ?? parseZendeskOrigin((fields.get("url") ?? "").replace(/\/(?:agent\/?|api\/v2\/.*)$/i, ""));
  const zendeskOrigin = explicitOrigin ?? context.zendeskOrigin;

  const explicitCustomerUrl = fields.get("customerurl")
    || (fields.get("url") && !parseZendeskOrigin(fields.get("url")!) ? fields.get("url") : undefined);
  const customerUrl = explicitCustomerUrl ?? context.channelDestinations[channel];

  // Determine case reference & message
  const caseSlug = (source.sourceCaseId || source.testCaseId)
    .replace(/[^a-zA-Z0-9]+/g, "")
    .slice(-12)
    .toUpperCase();
  const chanSlug = channel.replace(/[^a-zA-Z0-9]+/g, "").slice(0, 6).toUpperCase();
  const linkedStep = draft.steps.find(s => s.op === "correlateTicket" && s.strategy === "linked_case");
  const sourceCaseKey = linkedStep && linkedStep.op === "correlateTicket"
    ? (linkedStep.sourceCase ?? resolveRootSourceCase(source, context, channel))
    : (!draft.independent ? resolveRootSourceCase(source, context, channel) : undefined);

  const isDependent = isDynamicWorkflowDependent(draft.steps, sourceCaseKey);
  const reference = searchRef || `${chanSlug}-${caseSlug}{{QA_RUN_ID}}`;
  const rawMessage = fields.get("messagetext")
    || draft.steps.find((s): s is Extract<DynamicStep, { op: "customerSend" }> => s.op === "customerSend")?.text
    || `test ${reference}`;
  const message = rawMessage.includes(reference) ? rawMessage : `${rawMessage} Reference ${reference}.`;

  // Collect genuine external-only missing inputs
  const missingQuestions: Array<{ field: string; prompt: string }> = [];
  if (draft.usesZendesk && !zendeskOrigin) {
    missingQuestions.push({ field: "Zendesk URL", prompt: "Connect the Zendesk test account or enter its subdomain." });
  }
  const needsCustomerBrowserUrl = draft.steps.some(
    s => (s.op === "customerSend" || s.op === "customerVerifyReply" || s.op === "customerSubmitCsat")
      && ["facebook_post", "facebook_messenger", "instagram_dm", "instagram_comment", "web_form", "web_chat"].includes(s.channel),
  );
  if (needsCustomerBrowserUrl && !customerUrl) {
    missingQuestions.push({
      field: "URL",
      prompt: `Enter the test destination URL for ${dynamicChannelLabel(channel)}.`,
    });
  }
  const needsEmailRecipient = draft.steps.some(s => s.op === "customerSend" && s.channel === "email");
  const emailRecipient = fields.get("recipient") || fields.get("to") || context.emailRecipient;
  if (needsEmailRecipient && !emailRecipient) {
    missingQuestions.push({ field: "Recipient", prompt: "Enter the test recipient email address in Test Data." });
  }
  const navStep = draft.steps.find((s): s is Extract<DynamicStep, { op: "navigate" }> => s.op === "navigate");
  const entryUrl = draft.usesZendesk
    ? (zendeskOrigin ? `${zendeskOrigin}/agent/` : "")
    : (navStep?.url || customerUrl || fields.get("url") || "");
  if (!draft.usesZendesk && !entryUrl) {
    missingQuestions.push({ field: "URL", prompt: "Enter the starting page URL in Test Data." });
  }

  const requiresTransferAgent = Boolean(
    draft.requiresTransferAgent || draft.steps.some(s => s.op === "setAgentStatus" && s.actor === "agent_b"),
  );

  const params: Record<string, string> = {
    ...(draft.params ?? {}),
    ...(emailRecipient ? { recipient: emailRecipient } : {}),
    ...(fields.get("publicreply") ? { "public reply": fields.get("publicreply")! } : {}),
    ...(fields.get("feedback") ? { feedback: fields.get("feedback")! } : {}),
    ...(fields.get("holidays") ? { holidays: fields.get("holidays")! } : {}),
  };

  const ticketId = fields.get("ticketid");
  const needsLinkedTicket = draft.steps.some(
    s => s.op === "correlateTicket" && s.strategy === "linked_case",
  );
  if (needsLinkedTicket && !sourceCaseKey && !(ticketId && /^[1-9]\d*$/.test(ticketId))) {
    missingQuestions.push({
      field: "Ticket reference",
      prompt: "Enter the Zendesk ticket ID or select the case that created it.",
    });
  }
  const normalizedSteps = draft.steps.map(step => {
    if (step.op === "correlateTicket" && step.strategy === "linked_case" && sourceCaseKey && !step.sourceCase) {
      return { ...step, sourceCase: sourceCaseKey };
    }
    if (step.op === "customerSend" && !step.destinationUrl && customerUrl) {
      return { ...step, destinationUrl: customerUrl };
    }
    if (step.op === "customerSend" && step.channel === "email" && !step.recipient && emailRecipient) {
      return { ...step, recipient: emailRecipient };
    }
    return step;
  });

  const mappingSource = compilationSource === "deterministic" ? "DETERMINISTIC" as const : "AI" as const;
  const actions: PlannedAction[] = [];
  const assertions: PlannedAssertion[] = [];
  const clarificationQuestions = [
    ...missingQuestions.map(q => q.prompt),
    ...(draft.clarificationQuestions ?? []),
  ];

  if (!clarificationQuestions.length && entryUrl) {
    actions.push({
      type: "navigate",
      url: entryUrl,
      description: `Open ${entryUrl}`,
      sourceStep: source.testSteps ?? entryUrl,
      mappingSource,
    });
    actions.push({
      type: "dynamicWorkflow",
      channel,
      ...(zendeskOrigin ? { zendeskOrigin } : {}),
      ...(customerUrl ? { customerUrl } : {}),
      reference,
      message,
      ...(sourceCaseKey && isDependent ? { sourceCaseKey } : {}),
      ...(ticketId && /^[1-9]\d*$/.test(ticketId) ? { ticketId } : {}),
      ...(requiresTransferAgent ? { requiresTransferAgent: true } : {}),
      usesZendesk: draft.usesZendesk,
      steps: normalizedSteps,
      params,
      description: normalizedSteps.map(formatDynamicStep).join(" → "),
      sourceStep: source.testSteps ?? "",
      mappingSource,
    });
    for (const check of draft.checks) {
      assertions.push({
        type: "dynamicCheck",
        kind: check.kind,
        expected: check.expected,
        ...(check.target ? { target: check.target } : {}),
        ...(check.fields?.length ? { fields: check.fields } : {}),
        description: `${check.kind.replace(/_/g, " ")} = ${check.expected}`,
        sourceStep: source.expectedOutput ?? check.expected,
        mappingSource,
      });
    }
  }

  return {
    plan: {
      actions,
      assertions,
      verificationRequirements: [],
      unmappableSteps: [],
      clarificationQuestions,
      notes: [
        compilationSource === "deterministic"
          ? `Dynamic workflow (${dynamicChannelLabel(channel)}) compiled deterministically.`
          : `Dynamic workflow (${dynamicChannelLabel(channel)}) compiled via AI semantic compiler (${compilationSource}).`,
      ],
    },
    source: compilationSource,
    channel,
    ...(sourceCaseKey && isDependent ? { sourceCaseKey } : {}),
    requiresTransferAgent,
    isDependent,
    missingQuestions,
  };
}
