import { socialSetupSchema } from "../../../../apps/worker/src/qa/social-setup.js";
import { parseDependencies } from "../../../../apps/worker/src/qa/dependencies.ts";
import { parseIdentityConfig } from "../../../../apps/worker/src/qa/identities.ts";
import { parseMutationConfig } from "../../../../apps/worker/src/qa/mutations.ts";
import { parseAsyncVerificationConfig } from "../../../../apps/worker/src/qa/async-verification.ts";
import { parseSemanticEvaluationConfig } from "../../../../apps/worker/src/qa/browser-semantic-schema.ts";
import {
  apiValidationFieldKeys,
  apiValidationFieldLabels,
  behaviorCheckPolicies,
  behaviorCheckTypes,
  behaviorDaysOfWeek,
  behaviorValidationMethods,
  branchAmbiguityPolicies,
  branchMatchMethods,
  contextValidationPolicies,
  conversationBranchEndTarget,
  handoverExpectationModes,
  matchingMethods,
  maxApprovedAnswers,
  maxConversationTurns,
  maxExecutedConversationTurns,
  nluMetadataPolicies,
  type ApiValidationFieldKey,
  type ApiValidationFieldRule,
  type ApiValidationResult,
  type AutomationReadinessStatus,
  type BehaviorCheckConfig,
  type BehaviorCheckPolicy,
  type BehaviorCheckType,
  type BehaviorDayOfWeek,
  type BehaviorValidationMethod,
  type BranchAmbiguityPolicy,
  type BranchMatchMethod,
  type BrowserConversation,
  type BusinessHoursScheduleConfig,
  type BusinessHoursWindow,
  type CaseAnalysisSummary,
  type ContextValidationPolicy,
  type ConversationBranchCondition,
  type ConversationBranchRule,
  type ConversationContextSlotDefinition,
  type ConversationContextSupply,
  type ConversationContextValidationConfig,
  type ConversationRecallExpectation,
  type FailureClassificationOverrideRecord,
  type HandoverExpectationMode,
  type IntentAlignmentConfig,
  type MatchingMethod,
  type NluEntityExpectationValue,
  type NluExpectation,
  type NluMetadataPolicy,
  type OutcomeStatus,
  type QaCaseApiValidationConfig,
  type QaCaseContent,
  type QaCaseSnapshot,
  type QaThresholdConfig,
  type QaVerdictOverride,
} from "../../../../apps/worker/src/qa/contracts.ts";
import type { CaseResult } from "../../../../apps/worker/src/execution/results.ts";
import type { EvidenceCoverageSummary, TargetEnvironmentMetadata } from "../../../../apps/worker/src/execution/evidence.ts";
import { reviewCredentialText } from "../../../infrastructure/security/qa-credentials.ts";
import type { RunComparison } from "../../automation/services/run-comparison.ts";
import type { QaRunCertificationSummary } from "./run-certification.ts";

export {
  apiValidationFieldKeys,
  apiValidationFieldLabels,
  DEFAULT_QA_THRESHOLDS,
  automationReadinessStatuses,
  configProvenanceSources,
  failureCategories,
  failureClassificationSources,
  intentAlignmentDecisions,
  matchingMethods,
  maxApprovedAnswers,
  maxConversationTurns,
  outcomeLabels,
  outcomeStatuses,
  qaOverrideStatuses,
  qaRoleLabels,
  qaRoles,
} from "../../../../apps/worker/src/qa/contracts.ts";
export type {
  ApiValidationCheckOutcome,
  ApiValidationFieldKey,
  ApiValidationFieldRule,
  ApiValidationResult,
  ApiValidationStatus,
  AttemptFailureClassification,
  AutoFailureClassification,
  AutomationReadinessStatus,
  BehaviorCheckConfig,
  BehaviorCheckPolicy,
  BehaviorCheckType,
  BehaviorDayOfWeek,
  BehaviorValidationMethod,
  BranchAmbiguityPolicy,
  BranchMatchMethod,
  BrowserConversation,
  BusinessHoursScheduleConfig,
  BusinessHoursWindow,
  CaseAnalysisRequirement,
  CaseAnalysisSummary,
  ConfigFieldOrigin,
  ConfigProvenanceSource,
  ContextValidationPolicy,
  ConversationBranchCondition,
  ConversationBranchRule,
  ConversationContextSlotDefinition,
  ConversationContextSupply,
  ConversationContextValidationConfig,
  ConversationRecallExpectation,
  DerivedRecallAssertion,
  EffectiveRunConfigSnapshot,
  ExtractedCustomerDetail,
  FailureCategory,
  FailureClassificationOverrideRecord,
  FailureClassificationSource,
  HandoverExpectationMode,
  IntentAlignmentConfig,
  IntentAlignmentDecision,
  IntentAlignmentResult,
  IntentAlignmentThresholdPolicy,
  IntentAlignmentThresholds,
  NluCaptureSourceConfig,
  NluCheckOutcome,
  NluExpectation,
  NluValidationResult,
  ProjectQaPolicy,
  QaCaseApiValidationConfig,
  QaCaseContent,
  QaRole,
  QaThresholdAuditEntry,
  QaThresholdBand,
  QaThresholdConfig,
  QaVerdictOverride,
  QaVerdictOverrideStatus,
} from "../../../../apps/worker/src/qa/contracts.ts";
export const reviewStatusLabels: Record<string, string> = {
  submitted: "Awaiting senior review", in_review: "In senior review", approved: "With QA Manager",
  returned: "Returned to QA", certified: "Certified", certified_with_exceptions: "Certified with exceptions",
};
export interface LibraryCase { id: string; case_key: string; current_version: number; retired: boolean; content: QaCaseContent }
export type PreparationStatus = "READY" | "NEEDS_CLARIFICATION" | "CREDENTIAL_REVIEW" | "SKIPPED" | "UNSUPPORTED" | "INVALID" | "CONVERSION_ERROR";
export type CaseVerificationSource = "deterministic" | "ai" | "cached";

export interface CasePreparation {
  id: string;
  version: number;
  status: PreparationStatus;
  reasons: string[];
  actions?: string[];
  assertions?: string[];
  readiness?: AutomationReadinessStatus;
  analysis?: CaseAnalysisSummary;
  verificationSource?: CaseVerificationSource;
  rewritten?: boolean;
  browserQuestions?: import("../../../../apps/worker/src/conversion/utils/browser-authoring.js").BrowserAuthoringQuestion[];
}
export const preparationLabels: Record<PreparationStatus, string> = {
  READY: "Instructions ready", NEEDS_CLARIFICATION: "Needs clarification", CREDENTIAL_REVIEW: "Credential review",
  SKIPPED: "Skip configured", UNSUPPORTED: "Unsupported instructions", INVALID: "Invalid instructions", CONVERSION_ERROR: "Preparation error",
};
export interface QaResultCase extends Omit<CaseResult, "status"> {
  caseId: string;
  key: string;
  title: string;
  version: number;
  status: OutcomeStatus;
}
export interface QaRun {
  runId: string;
  rootRunId: string;
  parentRunId: string | null;
  status: string;
  userId: string;
  rootRunUserId?: string;
  hasActiveRerun?: boolean;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt?: string | null;
  selection: QaCaseSnapshot[];
  progress: {
    phaseLabel: string;
    percent: number;
    detail?: string;
    retrying?: boolean;
    currentAttempt?: number;
    maxAttempts?: number;
    retryReason?: string;
  } | null;
  challenge: { challengeId: string; testCaseId: string; expiresAt: string } | null;
  error: string | null;
  result: {
    counts: Record<OutcomeStatus, number>;
    cases: QaResultCase[];
    generatedAt?: string;
    thresholds?: QaThresholdConfig;
    environment?: TargetEnvironmentMetadata;
    evidenceCoverage?: EvidenceCoverageSummary;
  } | null;
  classifications: Record<string, string>;
  effectiveClassifications?: Record<string, string>;
  classificationOverrides?: Record<string, FailureClassificationOverrideRecord>;
  classificationHistory?: Record<string, FailureClassificationOverrideRecord[]>;
  overrides?: Record<string, QaVerdictOverride>;
  suite: Array<Omit<QaReviewCase, "status" | "runId"> & {
    status: OutcomeStatus;
    runId: string;
    originalStatus?: OutcomeStatus;
    overrideReason?: string;
    overriddenBy?: string;
    overriddenAt?: string;
  }>;
  certification?: QaRunCertificationSummary;
  comparison?: RunComparison | null;
}
export interface QaReviewCase {
  caseId: string;
  key: string;
  title: string;
  version: number;
  status: OutcomeStatus | "NOT_RUN";
  runId: string | null;
  failureCategory?: string | null;
}
export interface QaProjectReviewEvent {
  id: string;
  action: string;
  actor: string;
  reason: string | null;
  created_at: string;
  review_id: string | null;
}
export const STALE_REVIEW_CONFLICT_MESSAGE =
  "This review was updated in another session. Reload before submitting a decision.";

export function parseReviewRevision(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    return null;
  }
  return value;
}

export interface QaReview {
  id: string;
  project_id: string;
  root_run_id: string | null;
  status: string;
  revision: number;
  submitted_by: string | null;
  reviewer_id: string | null;
  manager_name: string | null;
  submitted_at: string;
  reviewed_at: string | null;
  certified_at: string | null;
  submission_note: string;
  review_note: string | null;
  decision_note: string | null;
  exceptions: Record<string, string>;
  snapshot: QaReviewCase[];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMatchingMethod(value: unknown): value is MatchingMethod {
  return typeof value === "string" && matchingMethods.some(method => method === value);
}

function isApiValidationFieldKey(value: unknown): value is ApiValidationFieldKey {
  return typeof value === "string" && apiValidationFieldKeys.some(key => key === value);
}

export function parseApiValidationConfig(value: unknown): QaCaseApiValidationConfig | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) throw new Error("Enter a valid API validation configuration.");
  const enabled = value.enabled === true;
  let subdomain: string | undefined;
  if (value.subdomain !== undefined && value.subdomain !== null) {
    if (typeof value.subdomain !== "string" || value.subdomain.length > 120) {
      throw new Error("Zendesk subdomain is limited to 120 characters.");
    }
    const cleaned = value.subdomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//i, "")
      .split("/")[0]!
      .replace(/\.zendesk\.com$/i, "")
      .trim();
    if (cleaned && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(cleaned)) {
      throw new Error("Enter a valid Zendesk subdomain (for example: con-blinkcx1).");
    }
    subdomain = cleaned || undefined;
  }

  const fields: ApiValidationFieldRule[] = [];
  if (value.fields !== undefined && value.fields !== null) {
    if (!Array.isArray(value.fields) || value.fields.length > 30) {
      throw new Error("API validation supports up to 30 predefined fields per case.");
    }
    for (const rawRule of value.fields) {
      if (!isRecord(rawRule)) throw new Error("Enter valid API validation field rules.");
      if (!isApiValidationFieldKey(rawRule.key)) {
        throw new Error("Select a supported predefined API field.");
      }
      const rawExpected = typeof rawRule.expected === "string" ? rawRule.expected.trim() : "";
      if (!rawExpected) continue;
      if (rawExpected.length > 500 || /[\r\n]/.test(rawExpected)) {
        throw new Error("Each predefined API field value must be a single line up to 500 characters.");
      }
      const reviewedExpected = reviewCredentialText(rawExpected);
      if (reviewedExpected.redacted) {
        throw new Error("Do not place raw credentials or tokens inside API validation fields.");
      }
      let customPath: string | undefined;
      if (rawRule.key === "custom") {
        const rawPath = typeof rawRule.customPath === "string" ? rawRule.customPath.trim() : "";
        if (!rawPath || rawPath.length > 120 || !/^[a-zA-Z0-9_.\[\]-]+$/.test(rawPath)) {
          throw new Error("Enter a valid custom JSON field path (letters, digits, dots, underscores).");
        }
        customPath = rawPath;
      }
      const matchMode: "equals" | "contains" =
        rawRule.match === "contains" || rawRule.match === "equals"
          ? rawRule.match
          : rawRule.key === "tags"
            ? "contains"
            : "equals";
      fields.push({
        key: rawRule.key,
        ...(customPath ? { customPath } : {}),
        expected: reviewedExpected.text,
        match: matchMode,
      });
    }
  }

  if (!enabled && !subdomain && fields.length === 0) {
    return undefined;
  }

  return {
    enabled,
    ...(subdomain ? { subdomain } : {}),
    fields,
  };
}

function isNluMetadataPolicy(value: unknown): value is NluMetadataPolicy {
  return typeof value === "string" && nluMetadataPolicies.some(policy => policy === value);
}

function parseNluStringValue(raw: unknown, label: string, limit: number): string {
  if (typeof raw !== "string" || !raw.trim() || raw.trim().length > limit) {
    throw new Error(`${label} must contain 1 to ${limit} characters.`);
  }
  const text = raw.trim();
  const reviewed = reviewCredentialText(text);
  if (reviewed.redacted || reviewed.needsReview || /VAULT_CRED_|\{\{|__QA_ENV_/i.test(text)) {
    throw new Error(`${label} must use test data without credentials or credential placeholders.`);
  }
  return text;
}

function parseTurnNlu(value: unknown, label: string): NluExpectation | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) {
    throw new Error(`${label} NLU expectation must be a valid object.`);
  }

  let intent: string | undefined;
  if (value.intent !== undefined && value.intent !== null) {
    if (typeof value.intent !== "string") {
      throw new Error(`${label} expected intent must be a string.`);
    }
    const trimmed = value.intent.trim();
    if (trimmed.length > 0) {
      intent = parseNluStringValue(trimmed, `${label} expected intent`, 160);
    }
  }

  let minConfidence: number | undefined;
  if (value.minConfidence !== undefined && value.minConfidence !== null) {
    if (
      typeof value.minConfidence !== "number"
      || !Number.isFinite(value.minConfidence)
      || value.minConfidence < 0
      || value.minConfidence > 1
    ) {
      throw new Error(`${label} minimum confidence must be a finite number on the normalized 0..1 scale.`);
    }
    minConfidence = value.minConfidence;
  }

  let metadataPolicy: NluMetadataPolicy | undefined;
  if (value.metadataPolicy !== undefined && value.metadataPolicy !== null) {
    if (!isNluMetadataPolicy(value.metadataPolicy)) {
      throw new Error(`${label} NLU metadata policy must be "optional" or "required".`);
    }
    metadataPolicy = value.metadataPolicy;
  }

  let entities: Record<string, NluEntityExpectationValue> | undefined;
  if (value.entities !== undefined && value.entities !== null) {
    if (!isRecord(value.entities)) {
      throw new Error(`${label} NLU entities must be an object.`);
    }
    const entries = Object.entries(value.entities);
    if (entries.length > 25) {
      throw new Error(`${label} NLU entities support up to 25 keys per turn.`);
    }
    const parsedEntities: Record<string, NluEntityExpectationValue> = {};
    for (const [rawKey, rawSpec] of entries) {
      const key = rawKey.trim();
      if (!key || key.length > 80) {
        throw new Error(`${label} NLU entity name must contain 1 to 80 characters.`);
      }
      const entityLabel = `${label} NLU entity "${key}"`;
      if (typeof rawSpec === "string") {
        parsedEntities[key] = parseNluStringValue(rawSpec, entityLabel, 200);
      } else if (Array.isArray(rawSpec)) {
        if (!rawSpec.length || rawSpec.length > 20) {
          throw new Error(`${entityLabel} must specify 1 to 20 values.`);
        }
        parsedEntities[key] = rawSpec.map(item => parseNluStringValue(item, entityLabel, 200));
      } else if (isRecord(rawSpec)) {
        const presenceOnly = rawSpec.presenceOnly === true;
        const sensitive = rawSpec.sensitive === true;
        let values: string[] | undefined;
        if (rawSpec.values !== undefined && rawSpec.values !== null) {
          if (!Array.isArray(rawSpec.values)) {
            throw new Error(`${entityLabel} values must be an array of strings.`);
          }
          if (rawSpec.values.length > 20) {
            throw new Error(`${entityLabel} supports up to 20 values.`);
          }
          values = rawSpec.values.map(item => parseNluStringValue(item, entityLabel, 200));
        }
        if (!presenceOnly && (!values || values.length === 0)) {
          throw new Error(`${entityLabel} must provide 1 to 20 values or enable presenceOnly.`);
        }
        parsedEntities[key] = {
          ...(values && values.length > 0 ? { values } : {}),
          ...(presenceOnly ? { presenceOnly: true } : {}),
          ...(sensitive ? { sensitive: true } : {}),
        };
      } else {
        throw new Error(`${entityLabel} must be a string, string array, or entity expectation object.`);
      }
    }
    if (Object.keys(parsedEntities).length > 0) {
      entities = parsedEntities;
    }
  }

  if (intent === undefined && minConfidence === undefined && entities === undefined) {
    return undefined;
  }

  return {
    ...(intent !== undefined ? { intent } : {}),
    ...(minConfidence !== undefined ? { minConfidence } : {}),
    ...(entities !== undefined ? { entities } : {}),
    ...(metadataPolicy !== undefined ? { metadataPolicy } : {}),
  };
}

const TURN_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function isBranchMatchMethod(value: unknown): value is BranchMatchMethod {
  return typeof value === "string" && branchMatchMethods.some(method => method === value);
}

function isBranchAmbiguityPolicy(value: unknown): value is BranchAmbiguityPolicy {
  return typeof value === "string" && branchAmbiguityPolicies.some(policy => policy === value);
}

function isContextValidationPolicy(value: unknown): value is ContextValidationPolicy {
  return typeof value === "string" && contextValidationPolicies.some(policy => policy === value);
}

function parseContextValidationConfig(value: unknown, label: string): ConversationContextValidationConfig | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) throw new Error(`${label} context validation configuration must be an object.`);
  const result: ConversationContextValidationConfig = {};
  if (value.detectRepeatedRequests !== undefined) {
    if (typeof value.detectRepeatedRequests !== "boolean") {
      throw new Error(`${label} detectRepeatedRequests must be a boolean.`);
    }
    result.detectRepeatedRequests = value.detectRepeatedRequests;
  }
  if (value.policy !== undefined && value.policy !== null) {
    if (!isContextValidationPolicy(value.policy)) {
      throw new Error(`${label} context validation policy must be "required" or "optional".`);
    }
    result.policy = value.policy;
  }
  if (value.allowReverificationSlots !== undefined && value.allowReverificationSlots !== null) {
    if (!Array.isArray(value.allowReverificationSlots) || value.allowReverificationSlots.length > 25) {
      throw new Error(`${label} allowReverificationSlots must be an array of up to 25 slot names.`);
    }
    result.allowReverificationSlots = value.allowReverificationSlots.map(item =>
      parseNluStringValue(item, `${label} allowReverificationSlots entry`, 80),
    );
  }
  if (value.useSemanticForAmbiguous !== undefined) {
    if (typeof value.useSemanticForAmbiguous !== "boolean") {
      throw new Error(`${label} useSemanticForAmbiguous must be a boolean.`);
    }
    result.useSemanticForAmbiguous = value.useSemanticForAmbiguous;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function parseContextSlots(value: unknown): ConversationContextSlotDefinition[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > 25) {
    throw new Error("Context slots must be an array of up to 25 slot definitions.");
  }
  const seenNames = new Set<string>();
  const slots: ConversationContextSlotDefinition[] = [];
  for (const [index, rawSlot] of value.entries()) {
    const label = `Context slot ${index + 1}`;
    if (!isRecord(rawSlot)) throw new Error(`${label} must be an object.`);
    const name = parseNluStringValue(rawSlot.name, `${label} name`, 80);
    const normalized = name.toLowerCase();
    if (seenNames.has(normalized)) {
      throw new Error(`Duplicate context slot name "${name}".`);
    }
    seenNames.add(normalized);

    let aliases: string[] | undefined;
    if (rawSlot.aliases !== undefined && rawSlot.aliases !== null) {
      if (!Array.isArray(rawSlot.aliases) || rawSlot.aliases.length > 15) {
        throw new Error(`${label} aliases must be an array of up to 15 strings.`);
      }
      aliases = rawSlot.aliases.map(alias => parseNluStringValue(alias, `${label} alias`, 80));
    }

    let requestPatterns: string[] | undefined;
    if (rawSlot.requestPatterns !== undefined && rawSlot.requestPatterns !== null) {
      if (!Array.isArray(rawSlot.requestPatterns) || rawSlot.requestPatterns.length > 10) {
        throw new Error(`${label} requestPatterns must be an array of up to 10 regex strings.`);
      }
      requestPatterns = rawSlot.requestPatterns.map(pattern => {
        if (typeof pattern !== "string" || !pattern.trim() || pattern.trim().length > 200) {
          throw new Error(`${label} request pattern must contain 1 to 200 characters.`);
        }
        const trimmed = pattern.trim();
        try { new RegExp(trimmed, "u"); }
        catch { throw new Error(`${label} has an invalid regular expression pattern.`); }
        return trimmed;
      });
    }

    slots.push({
      name,
      ...(aliases && aliases.length > 0 ? { aliases } : {}),
      ...(requestPatterns && requestPatterns.length > 0 ? { requestPatterns } : {}),
      ...(rawSlot.sensitive === true ? { sensitive: true } : {}),
      ...(rawSlot.allowReverification === true ? { allowReverification: true } : {}),
    });
  }
  return slots.length > 0 ? slots : undefined;
}

function parseSuppliesContext(value: unknown, label: string): ConversationContextSupply[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > 15) {
    throw new Error(`${label} suppliesContext must be an array of up to 15 items.`);
  }
  const items: ConversationContextSupply[] = [];
  for (const [index, rawSupply] of value.entries()) {
    if (!isRecord(rawSupply)) throw new Error(`${label} suppliesContext entry ${index + 1} must be an object.`);
    const slot = parseNluStringValue(rawSupply.slot, `${label} context slot`, 80);
    const supplyValue = parseNluStringValue(rawSupply.value, `${label} context value for "${slot}"`, 200);
    items.push({
      slot,
      value: supplyValue,
      ...(rawSupply.update === true ? { update: true } : {}),
      ...(rawSupply.sensitive === true ? { sensitive: true } : {}),
    });
  }
  return items.length > 0 ? items : undefined;
}

function parseBranchRules(value: unknown, label: string): ConversationBranchRule[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > 10) {
    throw new Error(`${label} supports up to 10 conditional branch rules.`);
  }
  const rules: ConversationBranchRule[] = [];
  for (const [index, rawRule] of value.entries()) {
    const ruleLabel = `${label} branch rule ${index + 1}`;
    if (!isRecord(rawRule)) throw new Error(`${ruleLabel} must be an object.`);
    if (typeof rawRule.nextTurnId !== "string" || !rawRule.nextTurnId.trim()) {
      throw new Error(`${ruleLabel} must specify a nextTurnId.`);
    }
    const nextTurnId = rawRule.nextTurnId.trim();
    if (nextTurnId !== conversationBranchEndTarget && !TURN_ID_REGEX.test(nextTurnId)) {
      throw new Error(`${ruleLabel} has an invalid nextTurnId "${nextTurnId}".`);
    }
    let id: string | undefined;
    if (rawRule.id !== undefined && rawRule.id !== null) {
      if (typeof rawRule.id !== "string" || !TURN_ID_REGEX.test(rawRule.id.trim())) {
        throw new Error(`${ruleLabel} id must match ${TURN_ID_REGEX.source}.`);
      }
      id = rawRule.id.trim();
    }
    let priority: number | undefined;
    if (rawRule.priority !== undefined && rawRule.priority !== null) {
      if (typeof rawRule.priority !== "number" || !Number.isSafeInteger(rawRule.priority)) {
        throw new Error(`${ruleLabel} priority must be a finite integer.`);
      }
      priority = rawRule.priority;
    }
    if (!isRecord(rawRule.when)) throw new Error(`${ruleLabel} must define a "when" condition object.`);
    const when: ConversationBranchCondition = {};
    if (rawRule.when.replyMatch !== undefined && rawRule.when.replyMatch !== null) {
      if (!isRecord(rawRule.when.replyMatch) || !isBranchMatchMethod(rawRule.when.replyMatch.method)) {
        throw new Error(`${ruleLabel} replyMatch must use exact, contains, keyword, or regex.`);
      }
      const method = rawRule.when.replyMatch.method;
      const expected = parseNluStringValue(
        rawRule.when.replyMatch.expected,
        `${ruleLabel} replyMatch expected`,
        method === "regex" ? 300 : 500,
      );
      if (method === "regex") {
        try { new RegExp(expected, "u"); }
        catch { throw new Error(`${ruleLabel} replyMatch has an invalid regular expression.`); }
      }
      when.replyMatch = { method, expected };
    }
    if (rawRule.when.nluIntent !== undefined && rawRule.when.nluIntent !== null) {
      when.nluIntent = parseNluStringValue(rawRule.when.nluIntent, `${ruleLabel} nluIntent`, 160);
    }
    if (!when.replyMatch && !when.nluIntent) {
      throw new Error(`${ruleLabel} must specify replyMatch and/or nluIntent.`);
    }
    rules.push({
      ...(id ? { id } : {}),
      when,
      nextTurnId,
      ...(priority !== undefined ? { priority } : {}),
    });
  }
  return rules.length > 0 ? rules : undefined;
}

const BCP47_LANGUAGE_REGEX = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i;
const HH_MM_START_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const HH_MM_END_REGEX = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isBehaviorCheckType(value: unknown): value is BehaviorCheckType {
  return typeof value === "string" && behaviorCheckTypes.some(t => t === value);
}

function isBehaviorCheckPolicy(value: unknown): value is BehaviorCheckPolicy {
  return typeof value === "string" && behaviorCheckPolicies.some(p => p === value);
}

function isBehaviorValidationMethod(value: unknown): value is BehaviorValidationMethod {
  return typeof value === "string" && behaviorValidationMethods.some(m => m === value);
}

function isHandoverExpectationMode(value: unknown): value is HandoverExpectationMode {
  return typeof value === "string" && handoverExpectationModes.some(m => m === value);
}

function isBehaviorDayOfWeek(value: unknown): value is BehaviorDayOfWeek {
  return typeof value === "string" && behaviorDaysOfWeek.some(d => d === value);
}

function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

function parseAnswerList(
  raw: unknown,
  label: string,
  checkRegex: boolean,
): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw) || raw.length > 10) {
    throw new Error(`${label} must be an array of up to 10 strings.`);
  }
  const answers = raw.map(item => parseNluStringValue(item, label, 500));
  if (checkRegex) {
    for (const pattern of answers) {
      try { new RegExp(pattern, "u"); }
      catch { throw new Error(`${label} has an invalid regular expression.`); }
    }
  }
  return answers.length > 0 ? answers : undefined;
}

function parseBusinessHoursSchedule(value: unknown, label: string): BusinessHoursScheduleConfig {
  if (!isRecord(value)) throw new Error(`${label} schedule must be an object.`);
  const timezone = parseNluStringValue(value.timezone, `${label} timezone`, 80);
  if (!isValidTimeZone(timezone)) {
    throw new Error(`${label} timezone "${timezone}" is not a valid IANA timezone.`);
  }
  if (!Array.isArray(value.windows) || value.windows.length === 0 || value.windows.length > 14) {
    throw new Error(`${label} schedule requires 1 to 14 operating-hour windows.`);
  }
  const windows: BusinessHoursWindow[] = value.windows.map((rawWindow, idx) => {
    const winLabel = `${label} window ${idx + 1}`;
    if (!isRecord(rawWindow)) throw new Error(`${winLabel} must be an object.`);
    if (!Array.isArray(rawWindow.days) || rawWindow.days.length === 0 || rawWindow.days.length > 7) {
      throw new Error(`${winLabel} days must contain 1 to 7 days of week.`);
    }
    const days = rawWindow.days.map(day => {
      if (!isBehaviorDayOfWeek(day)) {
        throw new Error(`${winLabel} has an invalid day "${String(day)}".`);
      }
      return day;
    });
    const start = parseNluStringValue(rawWindow.start, `${winLabel} start`, 5);
    const end = parseNluStringValue(rawWindow.end, `${winLabel} end`, 5);
    if (!HH_MM_START_REGEX.test(start)) {
      throw new Error(`${winLabel} start "${start}" must use HH:MM (00:00–23:59).`);
    }
    if (!HH_MM_END_REGEX.test(end)) {
      throw new Error(`${winLabel} end "${end}" must use HH:MM (00:00–24:00).`);
    }
    return { days, start, end };
  });

  let holidays: string[] | undefined;
  if (value.holidays !== undefined && value.holidays !== null) {
    if (!Array.isArray(value.holidays) || value.holidays.length > 50) {
      throw new Error(`${label} holidays must be an array of up to 50 YYYY-MM-DD dates.`);
    }
    holidays = value.holidays.map(item => {
      const dateStr = parseNluStringValue(item, `${label} holiday`, 10);
      if (!ISO_DATE_REGEX.test(dateStr)) {
        throw new Error(`${label} holiday "${dateStr}" must use YYYY-MM-DD format.`);
      }
      return dateStr;
    });
  }

  return {
    timezone,
    windows,
    ...(holidays && holidays.length > 0 ? { holidays } : {}),
  };
}

function parseBehaviorChecks(value: unknown, label: string): BehaviorCheckConfig[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > 15) {
    throw new Error(`${label} behaviorChecks supports up to 15 checks.`);
  }
  const checks: BehaviorCheckConfig[] = [];
  for (const [index, rawCheck] of value.entries()) {
    const checkLabel = `${label} behavior check ${index + 1}`;
    if (!isRecord(rawCheck)) throw new Error(`${checkLabel} must be an object.`);
    if (!isBehaviorCheckType(rawCheck.type)) {
      throw new Error(`${checkLabel} has an unsupported behavior type.`);
    }
    const type = rawCheck.type;

    let id: string | undefined;
    if (rawCheck.id !== undefined && rawCheck.id !== null) {
      if (typeof rawCheck.id !== "string" || !TURN_ID_REGEX.test(rawCheck.id.trim())) {
        throw new Error(`${checkLabel} id must match ${TURN_ID_REGEX.source}.`);
      }
      id = rawCheck.id.trim();
    }

    let policy: BehaviorCheckPolicy | undefined;
    if (rawCheck.policy !== undefined && rawCheck.policy !== null) {
      if (!isBehaviorCheckPolicy(rawCheck.policy)) {
        throw new Error(`${checkLabel} policy must be "required" or "optional".`);
      }
      policy = rawCheck.policy;
    }

    let method: BehaviorValidationMethod | undefined;
    if (rawCheck.method !== undefined && rawCheck.method !== null) {
      if (!isBehaviorValidationMethod(rawCheck.method)) {
        throw new Error(`${checkLabel} has an unsupported validation method.`);
      }
      method = rawCheck.method;
    }

    let answerMatchMethod: MatchingMethod | undefined;
    if (rawCheck.answerMatchMethod !== undefined && rawCheck.answerMatchMethod !== null) {
      if (!isMatchingMethod(rawCheck.answerMatchMethod)) {
        throw new Error(`${checkLabel} answerMatchMethod must be a supported matching method.`);
      }
      answerMatchMethod = rawCheck.answerMatchMethod;
    }

    const expectedBehavior = rawCheck.expectedBehavior !== undefined && rawCheck.expectedBehavior !== null
      ? parseNluStringValue(rawCheck.expectedBehavior, `${checkLabel} expectedBehavior`, 300)
      : undefined;

    const shouldCheckRegex = answerMatchMethod === "regex" || method === "regex";
    const approvedAnswers = parseAnswerList(rawCheck.approvedAnswers, `${checkLabel} approvedAnswers`, shouldCheckRegex);
    const openExpectedAnswers = parseAnswerList(rawCheck.openExpectedAnswers, `${checkLabel} openExpectedAnswers`, shouldCheckRegex);
    const closedExpectedAnswers = parseAnswerList(rawCheck.closedExpectedAnswers, `${checkLabel} closedExpectedAnswers`, shouldCheckRegex);

    let prohibitedPatterns: string[] | undefined;
    if (rawCheck.prohibitedPatterns !== undefined && rawCheck.prohibitedPatterns !== null) {
      if (!Array.isArray(rawCheck.prohibitedPatterns) || rawCheck.prohibitedPatterns.length > 15) {
        throw new Error(`${checkLabel} prohibitedPatterns must be an array of up to 15 regex strings.`);
      }
      prohibitedPatterns = rawCheck.prohibitedPatterns.map(item => {
        if (typeof item !== "string" || !item.trim() || item.trim().length > 200) {
          throw new Error(`${checkLabel} prohibited pattern must contain 1 to 200 characters.`);
        }
        const trimmed = item.trim();
        try { new RegExp(trimmed, "u"); }
        catch { throw new Error(`${checkLabel} prohibitedPatterns contains an invalid regular expression.`); }
        return trimmed;
      });
    }

    let stage: "initial_greeting" | "turn" | undefined;
    if (rawCheck.stage !== undefined && rawCheck.stage !== null) {
      if (rawCheck.stage !== "initial_greeting" && rawCheck.stage !== "turn") {
        throw new Error(`${checkLabel} stage must be "initial_greeting" or "turn".`);
      }
      stage = rawCheck.stage;
    }

    let requiredSlots: string[] | undefined;
    if (rawCheck.requiredSlots !== undefined && rawCheck.requiredSlots !== null) {
      if (!Array.isArray(rawCheck.requiredSlots) || rawCheck.requiredSlots.length > 20) {
        throw new Error(`${checkLabel} requiredSlots must be an array of up to 20 slot names.`);
      }
      requiredSlots = rawCheck.requiredSlots.map(item =>
        parseNluStringValue(item, `${checkLabel} requiredSlots entry`, 80),
      );
    }

    let handoverMode: HandoverExpectationMode | undefined;
    if (rawCheck.handoverMode !== undefined && rawCheck.handoverMode !== null) {
      if (!isHandoverExpectationMode(rawCheck.handoverMode)) {
        throw new Error(`${checkLabel} handoverMode must be "offer", "request", or "confirmed_transfer".`);
      }
      handoverMode = rawCheck.handoverMode;
    }

    let schedule: BusinessHoursScheduleConfig | undefined;
    if (rawCheck.schedule !== undefined && rawCheck.schedule !== null) {
      schedule = parseBusinessHoursSchedule(rawCheck.schedule, checkLabel);
    }

    let expectedLanguages: string[] | undefined;
    if (rawCheck.expectedLanguages !== undefined && rawCheck.expectedLanguages !== null) {
      if (!Array.isArray(rawCheck.expectedLanguages) || rawCheck.expectedLanguages.length > 10) {
        throw new Error(`${checkLabel} expectedLanguages must be an array of up to 10 language tags.`);
      }
      expectedLanguages = rawCheck.expectedLanguages.map(item => {
        const tag = parseNluStringValue(item, `${checkLabel} expectedLanguages entry`, 16).toLowerCase();
        if (!BCP47_LANGUAGE_REGEX.test(tag)) {
          throw new Error(`${checkLabel} language tag "${tag}" is invalid.`);
        }
        return tag;
      });
    }

    const rubric = rawCheck.rubric !== undefined && rawCheck.rubric !== null
      ? parseNluStringValue(rawCheck.rubric, `${checkLabel} rubric`, 500)
      : undefined;

    if (type === "business_hours" && !schedule) {
      throw new Error(`${checkLabel} (business_hours) requires an explicit schedule with timezone and windows.`);
    }
    if (type === "language" && (!expectedLanguages || expectedLanguages.length === 0)) {
      throw new Error(`${checkLabel} (language) requires expectedLanguages.`);
    }
    if (type === "tone" && !prohibitedPatterns?.length && !approvedAnswers?.length && !rubric) {
      throw new Error(`${checkLabel} (tone) requires prohibitedPatterns, approvedAnswers, or rubric.`);
    }

    checks.push({
      ...(id ? { id } : {}),
      type,
      ...(policy ? { policy } : {}),
      ...(method ? { method } : {}),
      ...(expectedBehavior ? { expectedBehavior } : {}),
      ...(approvedAnswers?.length ? { approvedAnswers } : {}),
      ...(answerMatchMethod ? { answerMatchMethod } : {}),
      ...(prohibitedPatterns?.length ? { prohibitedPatterns } : {}),
      ...(stage ? { stage } : {}),
      ...(requiredSlots?.length ? { requiredSlots } : {}),
      ...(rawCheck.prohibitAlreadySupplied === true ? { prohibitAlreadySupplied: true } : {}),
      ...(rawCheck.requireClarification === true ? { requireClarification: true } : {}),
      ...(rawCheck.requireEscalation === true ? { requireEscalation: true } : {}),
      ...(handoverMode ? { handoverMode } : {}),
      ...(schedule ? { schedule } : {}),
      ...(openExpectedAnswers?.length ? { openExpectedAnswers } : {}),
      ...(closedExpectedAnswers?.length ? { closedExpectedAnswers } : {}),
      ...(expectedLanguages?.length ? { expectedLanguages } : {}),
      ...(rawCheck.allowMixedLanguage === true ? { allowMixedLanguage: true } : {}),
      ...(rubric ? { rubric } : {}),
      ...(rawCheck.useSemantic === true ? { useSemantic: true } : {}),
    });
  }
  return checks.length > 0 ? checks : undefined;
}

function parseConversation(value: unknown): BrowserConversation | undefined {
  if (value === undefined) return;
  if (!isRecord(value)) throw new Error("Enter the browser conversation settings.");
  const readText = (field: unknown, label: string, limit: number) => {
    if (typeof field !== "string" || !field.trim() || field.length > limit) {
      throw new Error(`${label} must contain 1 to ${limit} characters.`);
    }
    const text = field.trim();
    const reviewed = reviewCredentialText(text);
    if (reviewed.redacted || reviewed.needsReview || /\{\{|__QA_ENV_/i.test(text.replace(/^\{\{BASE_URL\}\}/, ""))) {
      throw new Error(`${label} must use test data without credentials or credential placeholders.`);
    }
    return text;
  };
  const url = readText(value.url, "Chat page URL", 1000);
  try {
    const expanded = url.replace(/^\{\{BASE_URL\}\}(?=\/|$)/, "https://environment.invalid");
    const parsed = new URL(expanded);
    if (!/^https?:\/\//i.test(expanded) || /[\s\\]/.test(expanded) || parsed.username || parsed.password || /[?&](?:token|access_token|code|password|client_secret|api[_-]?key)=/i.test(parsed.search)) throw new Error();
  } catch {
    throw new Error("Enter an HTTP or HTTPS chat page URL, or start the URL with {{BASE_URL}}.");
  }
  if (!Array.isArray(value.turns) || !value.turns.length || value.turns.length > maxConversationTurns) {
    throw new Error(`Enter 1 to ${maxConversationTurns} conversation turns.`);
  }
  const readOptionalSelector = (field: unknown, label: string) =>
    field === undefined || field === null || field === "" ? undefined : readText(field, label, 500);
  const launcherFrameSelector = readOptionalSelector(value.launcherFrameSelector, "Launcher frame selector");
  const launcherSelector = readOptionalSelector(value.launcherSelector, "Chat launcher selector");
  const frameSelector = readOptionalSelector(value.frameSelector, "Chat frame selector");
  const submitKey = value.submitKey === "Enter" ? "Enter" as const : undefined;

  const seenTurnIds = new Set<string>();
  const turns = value.turns.map((turn, index) => {
    const label = `Turn ${index + 1}`;
    if (!isRecord(turn) || !isMatchingMethod(turn.method) || !Array.isArray(turn.answers)
      || !turn.answers.length || turn.answers.length > (turn.method === "semantic" ? maxApprovedAnswers : 1)) {
      throw new Error(`${label} needs a matching method and expected answer. Semantic matching supports up to ${maxApprovedAnswers} approved answers.`);
    }
    let id: string | undefined;
    if (turn.id !== undefined && turn.id !== null) {
      if (typeof turn.id !== "string" || !TURN_ID_REGEX.test(turn.id.trim())) {
        throw new Error(`${label} id must be 1 to 64 alphanumeric, dot, underscore, or hyphen characters.`);
      }
      id = turn.id.trim();
      if (seenTurnIds.has(id)) {
        throw new Error(`Duplicate conversation turn id "${id}".`);
      }
      seenTurnIds.add(id);
    }
    const method = turn.method;
    const answers = turn.answers.map((answer) => readText(answer, `${label} expected answer`, method === "regex" ? 300 : 500));
    if (method === "regex") {
      try { new RegExp(answers[0]!, "u"); }
      catch { throw new Error(`${label} has an invalid regular expression.`); }
    }
    const nlu = parseTurnNlu(turn.nlu, label);
    const branches = parseBranchRules(turn.branches, label);
    let defaultNextTurnId: string | undefined;
    if (turn.defaultNextTurnId !== undefined && turn.defaultNextTurnId !== null) {
      if (typeof turn.defaultNextTurnId !== "string" || !turn.defaultNextTurnId.trim()) {
        throw new Error(`${label} defaultNextTurnId must be a non-empty turn id or "${conversationBranchEndTarget}".`);
      }
      const target = turn.defaultNextTurnId.trim();
      if (target !== conversationBranchEndTarget && !TURN_ID_REGEX.test(target)) {
        throw new Error(`${label} has an invalid defaultNextTurnId "${target}".`);
      }
      defaultNextTurnId = target;
    }
    let branchAmbiguityPolicy: BranchAmbiguityPolicy | undefined;
    if (turn.branchAmbiguityPolicy !== undefined && turn.branchAmbiguityPolicy !== null) {
      if (!isBranchAmbiguityPolicy(turn.branchAmbiguityPolicy)) {
        throw new Error(`${label} branchAmbiguityPolicy must be "priority", "review", or "fail".`);
      }
      branchAmbiguityPolicy = turn.branchAmbiguityPolicy;
    }
    const suppliesContext = parseSuppliesContext(turn.suppliesContext, label);
    const contextValidation = parseContextValidationConfig(turn.contextValidation, label);
    let recallExpectations: ConversationRecallExpectation[] | undefined;
    if (turn.recallExpectations !== undefined && turn.recallExpectations !== null) {
      if (!Array.isArray(turn.recallExpectations) || turn.recallExpectations.length > 20) {
        throw new Error(`${label} recallExpectations must be an array of up to 20 items.`);
      }
      recallExpectations = turn.recallExpectations.map((raw, rIdx) => {
        if (!isRecord(raw) || typeof raw.slot !== "string" || !raw.slot.trim()) {
          throw new Error(`${label} recallExpectations[${rIdx}] requires a non-empty slot name.`);
        }
        if (typeof raw.sourceTurnIndex !== "number" || !Number.isSafeInteger(raw.sourceTurnIndex) || raw.sourceTurnIndex < 0) {
          throw new Error(`${label} recallExpectations[${rIdx}] requires a valid sourceTurnIndex.`);
        }
        const policy = raw.policy !== undefined
          ? (isContextValidationPolicy(raw.policy) ? raw.policy : (() => { throw new Error(`${label} recallExpectations[${rIdx}] has an invalid policy.`); })())
          : undefined;
        return {
          slot: raw.slot.trim(),
          sourceTurnIndex: raw.sourceTurnIndex,
          ...(policy ? { policy } : {}),
          ...(raw.sensitive === true ? { sensitive: true } : {}),
          ...(typeof raw.reason === "string" && raw.reason.trim() ? { reason: raw.reason.trim().slice(0, 300) } : {}),
        };
      });
      if (recallExpectations.length === 0) recallExpectations = undefined;
    }
    let intentAlignment: IntentAlignmentConfig | undefined;
    if (turn.intentAlignment !== undefined && turn.intentAlignment !== null) {
      if (!isRecord(turn.intentAlignment)) {
        throw new Error(`${label} intentAlignment must be an object.`);
      }
      const rawIntent = turn.intentAlignment;
      const expectedIntent = typeof rawIntent.expectedIntent === "string" && rawIntent.expectedIntent.trim()
        ? rawIntent.expectedIntent.trim().slice(0, 240)
        : undefined;
      const thresholdPolicy =
        rawIntent.thresholdPolicy === "reporting_only_pending_aiv06_calibration"
          || rawIntent.thresholdPolicy === "approved_thresholds_enforced"
          ? rawIntent.thresholdPolicy
          : undefined;
      let approvedThresholds: IntentAlignmentConfig["approvedThresholds"];
      if (rawIntent.approvedThresholds !== undefined && rawIntent.approvedThresholds !== null) {
        if (!isRecord(rawIntent.approvedThresholds)) {
          throw new Error(`${label} intentAlignment.approvedThresholds must be an object.`);
        }
        const alignedMin = rawIntent.approvedThresholds.alignedMin;
        const misalignedMax = rawIntent.approvedThresholds.misalignedMax;
        if (
          typeof alignedMin !== "number"
          || typeof misalignedMax !== "number"
          || !Number.isFinite(alignedMin)
          || !Number.isFinite(misalignedMax)
          || alignedMin < 0
          || alignedMin > 100
          || misalignedMax < 0
          || misalignedMax > 100
          || misalignedMax >= alignedMin
        ) {
          throw new Error(`${label} intentAlignment.approvedThresholds must have 0 <= misalignedMax < alignedMin <= 100.`);
        }
        approvedThresholds = { alignedMin, misalignedMax };
      }
      intentAlignment = {
        ...(typeof rawIntent.enabled === "boolean" ? { enabled: rawIntent.enabled } : {}),
        ...(expectedIntent ? { expectedIntent } : {}),
        ...(rawIntent.intentSource === "explicit_config" || rawIntent.intentSource === "auto_derived"
          ? { intentSource: rawIntent.intentSource }
          : {}),
        ...(typeof rawIntent.applicable === "boolean" ? { applicable: rawIntent.applicable } : {}),
        ...(typeof rawIntent.notApplicableReason === "string" && rawIntent.notApplicableReason.trim()
          ? { notApplicableReason: rawIntent.notApplicableReason.trim().slice(0, 240) }
          : {}),
        ...(thresholdPolicy ? { thresholdPolicy } : {}),
        ...(approvedThresholds ? { approvedThresholds } : {}),
      };
    }
    const behaviorChecks = parseBehaviorChecks(turn.behaviorChecks, label);
    return {
      ...(id ? { id } : {}),
      input: readText(turn.input, `${label} message`, 500),
      method,
      answers,
      ...(turn.setupTurn === true ? { setupTurn: true } : {}),
      ...(nlu ? { nlu } : {}),
      ...(branches ? { branches } : {}),
      ...(defaultNextTurnId ? { defaultNextTurnId } : {}),
      ...(branchAmbiguityPolicy ? { branchAmbiguityPolicy } : {}),
      ...(suppliesContext ? { suppliesContext } : {}),
      ...(contextValidation ? { contextValidation } : {}),
      ...(recallExpectations ? { recallExpectations } : {}),
      ...(intentAlignment ? { intentAlignment } : {}),
      ...(behaviorChecks ? { behaviorChecks } : {}),
    };
  });

  let startTurnId: string | undefined;
  if (value.startTurnId !== undefined && value.startTurnId !== null) {
    if (typeof value.startTurnId !== "string" || !seenTurnIds.has(value.startTurnId.trim())) {
      throw new Error(`startTurnId "${String(value.startTurnId)}" does not match any conversation turn id.`);
    }
    startTurnId = value.startTurnId.trim();
  }

  let maxExecutedTurns: number | undefined;
  if (value.maxExecutedTurns !== undefined && value.maxExecutedTurns !== null) {
    if (
      typeof value.maxExecutedTurns !== "number"
      || !Number.isSafeInteger(value.maxExecutedTurns)
      || value.maxExecutedTurns < 1
      || value.maxExecutedTurns > maxExecutedConversationTurns
    ) {
      throw new Error(`maxExecutedTurns must be an integer between 1 and ${maxExecutedConversationTurns}.`);
    }
    maxExecutedTurns = value.maxExecutedTurns;
  }

  let multiBubbleSettleMs: number | undefined;
  if (value.multiBubbleSettleMs !== undefined && value.multiBubbleSettleMs !== null) {
    if (
      typeof value.multiBubbleSettleMs !== "number"
      || !Number.isSafeInteger(value.multiBubbleSettleMs)
      || value.multiBubbleSettleMs < 0
      || value.multiBubbleSettleMs > 3000
    ) {
      throw new Error("multiBubbleSettleMs must be an integer between 0 and 3000 milliseconds.");
    }
    multiBubbleSettleMs = value.multiBubbleSettleMs;
  }

  const contextSlots = parseContextSlots(value.contextSlots);
  const contextValidation = parseContextValidationConfig(value.contextValidation, "Conversation");
  const behaviorChecks = parseBehaviorChecks(value.behaviorChecks, "Conversation");
  let disabledAutoBehaviorChecks: BehaviorCheckType[] | undefined;
  if (value.disabledAutoBehaviorChecks !== undefined && value.disabledAutoBehaviorChecks !== null) {
    if (!Array.isArray(value.disabledAutoBehaviorChecks)) {
      throw new Error("disabledAutoBehaviorChecks must be an array.");
    }
    const parsedDisabled: BehaviorCheckType[] = [];
    for (const entry of value.disabledAutoBehaviorChecks) {
      if (typeof entry !== "string" || !behaviorCheckTypes.includes(entry as BehaviorCheckType)) {
        throw new Error(`Invalid behavior check type "${String(entry)}" in disabledAutoBehaviorChecks.`);
      }
      if (entry === "empty_response") {
        throw new Error("The mandatory empty_response safeguard cannot be disabled.");
      }
      if (!parsedDisabled.includes(entry as BehaviorCheckType)) {
        parsedDisabled.push(entry as BehaviorCheckType);
      }
    }
    if (parsedDisabled.length > 0) disabledAutoBehaviorChecks = parsedDisabled;
  }

  // Validate branch destinations and guaranteed self-loops.
  for (const [index, turn] of turns.entries()) {
    const label = `Turn ${index + 1}`;
    for (const rule of turn.branches ?? []) {
      if (rule.nextTurnId !== conversationBranchEndTarget && !seenTurnIds.has(rule.nextTurnId)) {
        throw new Error(`${label} branch destination "${rule.nextTurnId}" does not match any conversation turn id.`);
      }
    }
    if (turn.defaultNextTurnId && turn.defaultNextTurnId !== conversationBranchEndTarget && !seenTurnIds.has(turn.defaultNextTurnId)) {
      throw new Error(`${label} defaultNextTurnId "${turn.defaultNextTurnId}" does not match any conversation turn id.`);
    }
    if (turn.id && turn.defaultNextTurnId === turn.id) {
      const hasExitBranch = (turn.branches ?? []).some(rule => rule.nextTurnId !== turn.id);
      if (!hasExitBranch) {
        throw new Error(`${label} ("${turn.id}") defines an unconditional self-loop without an exit branch.`);
      }
    }
  }

  return {
    url,
    ...(launcherFrameSelector ? { launcherFrameSelector } : {}),
    ...(launcherSelector ? { launcherSelector } : {}),
    ...(frameSelector ? { frameSelector } : {}),
    inputSelector: readText(value.inputSelector, "Message input selector", 500),
    sendSelector: readText(value.sendSelector, "Send button selector", 500),
    replySelector: readText(value.replySelector, "Bot reply selector", 500),
    ...(submitKey ? { submitKey } : {}),
    turns,
    ...(startTurnId ? { startTurnId } : {}),
    ...(maxExecutedTurns !== undefined ? { maxExecutedTurns } : {}),
    ...(contextSlots ? { contextSlots } : {}),
    ...(contextValidation ? { contextValidation } : {}),
    ...(multiBubbleSettleMs !== undefined ? { multiBubbleSettleMs } : {}),
    ...(behaviorChecks ? { behaviorChecks } : {}),
    ...(disabledAutoBehaviorChecks ? { disabledAutoBehaviorChecks } : {}),
  };
}

export function parseCaseContent(value: unknown): QaCaseContent {
  if (!isRecord(value)) throw new Error("Enter the test case details.");
  const draft = value.draft === true;
  const read = (name: string, limit: number) => {
    const field = value[name];
    if (typeof field !== "string" || field.length > limit) throw new Error(`${name} is limited to ${limit} characters.`);
    const reviewed = reviewCredentialText(field.trim());
    if (reviewed.redacted) throw new Error("Remove inline credentials. Use a test session or a supported credential placeholder.");
    if (!draft && reviewed.needsReview) throw new Error("Replace the marked credential fields before marking this case ready.");
    if (reviewed.text.length > limit) throw new Error(`${name} is limited to ${limit} characters.`);
    return reviewed.text;
  };
  const title = read("title", 240);
  const conversation = parseConversation(value.conversation);
  const precondition = read("precondition", 4000) || (conversation ? "Open the configured chat in a fresh browser session." : "");
  const testData = read("testData", 4000);
  const steps = conversation ? `Navigate to ${conversation.url}` : read("steps", 12000);
  const expected = conversation ? "Each bot reply matches its configured expectation." : read("expected", 8000);
  const loginGroup = value.loginGroup === undefined ? "" : read("loginGroup", 100);
  const skipReason = value.skipReason === undefined ? "" : read("skipReason", 1000);
  const readMeta = (name: string, limit: number): string | undefined => {
    const field = value[name];
    if (field === undefined || field === null) return undefined;
    if (typeof field !== "string" || field.length > limit) throw new Error(`${name} is limited to ${limit} characters.`);
    const trimmed = field.trim();
    return trimmed || undefined;
  };
  const sourceFile = readMeta("sourceFile", 255);
  const sourceSheet = readMeta("sourceSheet", 120);
  const channel = readMeta("channel", 80);
  const actorRole = readMeta("actorRole", 80);
  if (!title || (!draft && !skipReason && (!precondition || !steps || !expected))) throw new Error("Enter the case details before marking it ready, or provide a reason for skipping it.");
  if (!isMatchingMethod(value.method)) throw new Error("Choose a supported matching method.");
  const overrides: QaCaseContent["assertionMethods"] = {};
  if (value.assertionMethods !== undefined) {
    if (!isRecord(value.assertionMethods)) throw new Error("Enter valid assertion overrides.");
    for (const [index, method] of Object.entries(value.assertionMethods)) {
      if (!/^[1-9]\d?$/.test(index) || !isMatchingMethod(method)) throw new Error("Use assertion numbers 1 to 99 and select a valid method.");
      overrides[index] = method;
    }
  }
  const apiValidation = parseApiValidationConfig(value.apiValidation);
  const socialSetup = value.socialSetup === undefined ? undefined : socialSetupSchema.parse(value.socialSetup);
  for (const setup of Object.values(socialSetup ?? {})) {
    if (setup.message && reviewCredentialText(setup.message).redacted) throw new Error("Remove inline credentials from the test message.");
  }
  return {
    title, precondition, testData, steps, expected, method: value.method, assertionMethods: overrides, draft, loginGroup, skipReason,
    ...(value.dependencies !== undefined ? { dependencies: parseDependencies(value.dependencies) } : {}),
    ...(value.identity !== undefined ? { identity: parseIdentityConfig(value.identity) } : {}),
    ...(value.mutation !== undefined ? { mutation: parseMutationConfig(value.mutation) } : {}),
    ...(value.asyncVerification !== undefined ? { asyncVerification: parseAsyncVerificationConfig(value.asyncVerification) } : {}),
    ...(value.semanticEvaluation !== undefined ? { semanticEvaluation: parseSemanticEvaluationConfig(value.semanticEvaluation) } : {}),
    ...(apiValidation ? { apiValidation } : {}),
    ...(socialSetup ? { socialSetup } : {}),
    ...(conversation ? { conversation } : {}),
    ...(sourceFile ? { sourceFile } : {}),
    ...(sourceSheet ? { sourceSheet } : {}),
    ...(channel ? { channel } : {}),
    ...(actorRole ? { actorRole } : {}),
  };
}

export async function qaRequest<T>(url: string, body?: Record<string, unknown> | FormData, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, body ? {
    signal,
    method: "POST",
    ...(body instanceof FormData ? { body } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  } : { cache: "no-store", signal });
  const data = await response.json();
  signal?.throwIfAborted();
  if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : "The request could not be completed.");
  return data as T;
}
