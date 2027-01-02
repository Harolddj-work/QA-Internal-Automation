import { z } from "zod";
import { socialFcrTicketFields } from "../utils/social-fcr.ts";
import { socialActionFields, socialCheckFields } from "../utils/social-ticket.js";
import { dynamicWorkflowActionFields, dynamicCheckAssertionFields } from "../utils/dynamic-workflow.js";

export const LocatorSchema = z.object({
  strategy: z.enum(["role", "label", "placeholder", "text", "testId", "css", "xpath"]),
  value: z.string().min(1),
  name: z.string().optional(),
  exact: z.boolean().optional(),
  scope: z.string().min(1).optional(),
  rowSelector: z.string().min(1).optional(),
  rowText: z.string().min(1).optional(),
  frames: z.array(z.string().min(1)).min(1).max(4).optional(),
}).strict();

export const MappingSourceSchema = z.enum(["DETERMINISTIC", "AI"]);
export type MappingSource = z.infer<typeof MappingSourceSchema>;

const BaseAction = z.object({
  description: z.string().min(1),
  sourceStep: z.string().min(1).optional(),
  /** Audit metadata; additive to the v4 contract and ignored by execution routing. */
  mappingSource: MappingSourceSchema.optional(),
});

const BaseAssertion = z.object({
  description: z.string().min(1),
  sourceStep: z.string().min(1).optional(),
  /** Audit metadata; additive to the v4 contract and ignored by execution routing. */
  mappingSource: MappingSourceSchema.optional(),
});

export const ActionSchema = z.discriminatedUnion("type", [
  BaseAction.extend(socialActionFields).strict(),
  BaseAction.extend(dynamicWorkflowActionFields).strict(),
  BaseAction.extend({ type: z.literal("navigate"), url: z.string().min(1) }).strict(),
  BaseAction.extend({ type: z.literal("click"), locator: LocatorSchema }).strict(),
  BaseAction.extend({ type: z.literal("fill"), locator: LocatorSchema, value: z.string() }).strict(),
  BaseAction.extend({ type: z.literal("select"), locator: LocatorSchema, value: z.string(), mode: z.enum(["native", "combobox"]).optional() }).strict(),
  BaseAction.extend({ type: z.literal("check"), locator: LocatorSchema }).strict(),
  BaseAction.extend({ type: z.literal("uncheck"), locator: LocatorSchema }).strict(),
  BaseAction.extend({ type: z.literal("press"), locator: LocatorSchema, key: z.string().min(1) }).strict(),
  BaseAction.extend({ type: z.literal("hover"), locator: LocatorSchema }).strict(),
  BaseAction.extend({ type: z.literal("scroll"), locator: LocatorSchema }).strict(),
  BaseAction.extend({ type: z.literal("sendEmail"), to: z.string().min(1), subject: z.string().min(1), body: z.string() }).strict(),
  BaseAction.extend({ type: z.literal("waitForEmailReply"), subject: z.string().min(1), timeoutMs: z.number().int().positive().optional() }).strict(),
  BaseAction.extend({
    type: z.literal("openInstagramDmInZendesk"),
    message: z.string().min(1),
    sendCaseId: z.string().trim().min(1),
    interaction: z.literal("comment").optional(),
    viewPath: z.array(z.string().trim().min(1)).min(1).optional(),
  }).strict(),
  BaseAction.extend({ type: z.literal("openZendeskTicketEvents") }).strict(),
  BaseAction.extend({ type: z.literal("applyZendeskMacro"), macro: z.array(z.string().trim().min(1)).min(1) }).strict(),
  BaseAction.extend({ type: z.literal("submitZendeskTicket"), status: z.string().trim().min(1) }).strict(),
  BaseAction.extend({
    type: z.literal("submitInstagramFcrReply"), macro: z.array(z.string().trim().min(1)).min(1),
    ticketFields: z.array(z.object({ field: z.enum(socialFcrTicketFields), value: z.string().trim().min(1) }).strict()).optional(),
  }).strict(),
  BaseAction.extend({ type: z.literal("verifyLinkedInstagramReply"), replyCaseId: z.string().trim().min(1) }).strict(),
  BaseAction.extend({ type: z.literal("verifyLinkedInstagramClosed"), replyCaseId: z.string().trim().min(1) }).strict(),
  BaseAction.extend({ type: z.literal("waitFor"), locator: LocatorSchema, state: z.enum(["visible", "hidden", "attached", "detached"]) }).strict(),
  BaseAction.extend({ type: z.literal("ensureVisible"), locator: LocatorSchema, trigger: LocatorSchema }).strict(),
  BaseAction.extend({ type: z.literal("reload") }).strict(),
  BaseAction.extend({
    type: z.literal("extract"),
    outputName: z.string().min(1),
    locator: LocatorSchema,
    source: z.enum(["text", "value"]).default("text"),
  }).strict(),
  BaseAction.extend({
    type: z.literal("sendMessage"),
    message: z.string().min(1),
    transport: z.enum(["webrtc", "text", "unknown"]),
    interfaceHint: z.string().optional(),
  }).strict(),
  BaseAction.extend({ type: z.literal("expectResponse"), expectedText: z.string().min(1), match: z.enum(["contains", "exact"]).default("contains") }).strict(),
  BaseAction.extend({ type: z.literal("unsupported"), reason: z.string().min(1), sourceStep: z.string().min(1) }).strict(),
]);

export const AssertionSchema = z.discriminatedUnion("type", [
  BaseAssertion.extend(socialCheckFields).strict(),
  BaseAssertion.extend(dynamicCheckAssertionFields).strict(),
  BaseAssertion.extend({ type: z.literal("visible"), locator: LocatorSchema, anyMatch: z.literal(true).optional() }).strict(),
  BaseAssertion.extend({ type: z.literal("hidden"), locator: LocatorSchema }).strict(),
  BaseAssertion.extend({ type: z.literal("text"), locator: LocatorSchema, expected: z.string().min(1), match: z.enum(["contains", "exact"]).default("contains") }).strict(),
  BaseAssertion.extend({ type: z.literal("url"), expected: z.string().min(1), match: z.enum(["contains", "exact"]).default("contains") }).strict(),
  BaseAssertion.extend({ type: z.literal("enabled"), locator: LocatorSchema }).strict(),
  BaseAssertion.extend({ type: z.literal("disabled"), locator: LocatorSchema }).strict(),
  BaseAssertion.extend({ type: z.literal("value"), locator: LocatorSchema, expected: z.string() }).strict(),
  BaseAssertion.extend({ type: z.literal("emailReply"), expected: z.string().min(1), match: z.enum(["contains", "exact"]).default("contains") }).strict(),
  BaseAssertion.extend({
    type: z.literal("conversationResponse"),
    expectedText: z.string().min(1),
    match: z.enum(["contains", "exact"]).default("contains"),
  }).strict(),
  BaseAssertion.extend({
    type: z.literal("conversationBehavior"),
    expectedBehavior: z.string().min(1),
    evaluator: z.literal("semantic"),
    evidence: z.literal("conversation_transcript"),
    passCriteria: z.array(z.string().min(1)).min(1),
    failCriteria: z.array(z.string().min(1)).min(1),
  }).strict(),
  BaseAssertion.extend({
    type: z.literal("external"),
    target: z.enum(["zendesk_api", "cognigy_api"]),
    resource: z.string().min(1),
    correlation: z.string().optional(),
    operation: z.enum(["exists", "not_exists", "equals", "contains"]),
    field: z.string().optional(),
    expected: z.string().optional(),
  }).strict(),
]);

export const VerificationRequirementSchema = z.object({
  target: z.enum(["zendesk_api", "cognigy_api", "manual"]),
  capability: z.enum([
    "ticket_exists",
    "protected_lookup_absent",
    "handover_initiated",
    "reference_value_verified",
    "custom",
  ]),
  description: z.string().min(1),
  expectedOutcome: z.string().min(1),
  evidenceNeeded: z.string().min(1),
  correlationStrategy: z.string().optional(),
  status: z.literal("NEEDS_CLARIFICATION"),
  clarificationQuestion: z.string().min(1),
  blocking: z.literal(true),
}).strict();

export const PlannerResultSchema = z.object({
  actions: z.array(ActionSchema),
  assertions: z.array(AssertionSchema),
  verificationRequirements: z.array(VerificationRequirementSchema),
  unmappableSteps: z.array(z.object({ step: z.string().min(1), reason: z.string().min(1) }).strict()),
  clarificationQuestions: z.array(z.string().min(1)),
  notes: z.array(z.string()),
}).strict();

export type Locator = z.infer<typeof LocatorSchema>;
export type PlannedAction = z.infer<typeof ActionSchema>;
export type PlannedAssertion = z.infer<typeof AssertionSchema>;
export type VerificationRequirement = z.infer<typeof VerificationRequirementSchema>;
export type PlannerResult = z.infer<typeof PlannerResultSchema>;
