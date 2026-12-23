import type {
  BehaviorCheckOutcome,
  BehaviorValidationResult,
  ConversationExecutionTrace,
  ConversationTurnResult,
  RecallCheckOutcome,
  RepeatedRequestFinding,
} from "../../../../apps/worker/src/execution/results.ts";
import {
  conversationTurnLabels,
  type BehaviorCheckStatus,
  type IntentAlignmentDecision,
  type MatchingMethod,
  type NluCheckOutcome,
} from "../../../../apps/worker/src/qa/contracts.ts";

export type ValidationDisplayStatus =
  | "Passed"
  | "Failed"
  | "Needs Review"
  | "Not applicable"
  | "Unavailable"
  | "Not recorded";

export type ValidationCategoryKey =
  | "response"
  | "intent"
  | "context"
  | "behavior"
  | "flow";

export type ValidationStatusTone = "pass" | "fail" | "review" | "muted";

export interface TurnResponseValidationView {
  status: Exclude<ValidationDisplayStatus, "Not applicable">;
  method: MatchingMethod;
  matchScoreLabel: string;
  explanation: string;
}

export interface TurnIntentValidationView {
  status: ValidationDisplayStatus;
  hasOptInIntentAlignment: boolean;
  expectedIntent: string | null;
  decision: IntentAlignmentDecision | null;
  intentScoreLabel: string;
  nativeNluConfidenceLabel: string;
  nluStatus: "Passed" | "Failed" | "Unavailable" | "Not recorded";
  nluObservedIntent: string | null;
  nluSource: string | null;
  nluSummary: string | null;
  nluChecks: NluCheckOutcome[];
  reusedSemantic: boolean;
  reportingOnly: boolean;
  explanation: string | null;
}

export interface TurnContextValidationView {
  status: Exclude<ValidationDisplayStatus, "Unavailable">;
  recallSummary: string | null;
  repeatSummary: string | null;
  summary: string | null;
  recallChecks: RecallCheckOutcome[];
  findings: RepeatedRequestFinding[];
}

export interface TurnBehaviorCheckView extends BehaviorCheckOutcome {
  stage: "initial_greeting" | "turn";
}

export interface TurnBehaviorValidationView {
  status: ValidationDisplayStatus;
  summary: string | null;
  checks: TurnBehaviorCheckView[];
}

export interface TurnFlowValidationView {
  status: Exclude<ValidationDisplayStatus, "Unavailable">;
  detail: string | null;
  matchedRuleId: string | null;
  destinationTurnId: string | null;
  terminated: boolean;
  usedDefault: boolean;
  ambiguous: boolean;
  reason: string | null;
}

export interface TurnValidationSummary {
  turnNumber: number;
  turnId?: string;
  authoritativeStatus: keyof typeof conversationTurnLabels;
  authoritativeStatusLabel: string;
  response: TurnResponseValidationView;
  intent: TurnIntentValidationView;
  context: TurnContextValidationView;
  behavior: TurnBehaviorValidationView;
  flow: TurnFlowValidationView;
}

export interface AttemptValidationCategorySummary {
  key: ValidationCategoryKey;
  label: "Response" | "NLU" | "Context" | "Behavior" | "Flow";
  status: ValidationDisplayStatus;
  counts: {
    passed: number;
    failed: number;
    needsReview: number;
    unavailable: number;
    notApplicable: number;
    notRecorded: number;
  };
}

export const VALIDATION_CATEGORY_LABELS: Record<
  ValidationCategoryKey,
  "Response" | "NLU" | "Context" | "Behavior" | "Flow"
> = {
  response: "Response",
  intent: "NLU",
  context: "Context",
  behavior: "Behavior",
  flow: "Flow",
};

export function validationStatusTone(
  status: ValidationDisplayStatus,
): ValidationStatusTone {
  switch (status) {
    case "Passed":
      return "pass";
    case "Failed":
      return "fail";
    case "Needs Review":
      return "review";
    case "Not applicable":
    case "Unavailable":
    case "Not recorded":
      return "muted";
  }
}

export function validationStatusBadgeClass(
  status: ValidationDisplayStatus,
): string {
  switch (validationStatusTone(status)) {
    case "pass":
      return "border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] text-[var(--status-pass-fg)]";
    case "fail":
      return "border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)]";
    case "review":
      return "border-[var(--status-flaky-border)] bg-[var(--status-flaky-bg)] text-[var(--status-flaky-fg)]";
    case "muted":
      return "border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 text-[var(--text-secondary)]";
  }
}

function mapIntentDecisionToStatus(
  decision: IntentAlignmentDecision | undefined,
): ValidationDisplayStatus {
  if (!decision) return "Not recorded";
  switch (decision) {
    case "aligned":
      return "Passed";
    case "misaligned":
      return "Failed";
    case "uncertain":
      return "Needs Review";
    case "not_applicable":
      return "Not applicable";
    case "unavailable":
      return "Unavailable";
  }
}

function mapBehaviorStatus(status: BehaviorCheckStatus): ValidationDisplayStatus {
  switch (status) {
    case "PASS":
      return "Passed";
    case "FAIL":
      return "Failed";
    case "REVIEW":
      return "Needs Review";
    case "UNAVAILABLE":
      return "Unavailable";
  }
}

function formatPercentage(value: number): string {
  return `${Math.round(value)}%`;
}

function buildIntentView(turn: ConversationTurnResult): TurnIntentValidationView {
  const alignment = turn.intentAlignment;
  const nlu = turn.nluValidation;

  let nluStatus: TurnIntentValidationView["nluStatus"];
  if (!nlu) {
    nluStatus = "Not recorded";
  } else if (nlu.status === "PASS") {
    nluStatus = "Passed";
  } else if (nlu.status === "FAIL") {
    nluStatus = "Failed";
  } else {
    nluStatus = "Unavailable";
  }

  // Strictly AIV-01–05: primary NLU/Intent status comes from native platform NLU (AIV-03);
  // supplemental opt-in AI intent alignment only surfaces if explicitly recorded and NLU is absent.
  const status: ValidationDisplayStatus = nlu
    ? nluStatus
    : alignment
      ? mapIntentDecisionToStatus(alignment.decision)
      : "Not recorded";

  let intentScoreLabel: string;
  if (!alignment) {
    intentScoreLabel = "Not recorded";
  } else if (alignment.decision === "not_applicable") {
    intentScoreLabel = "Not applicable";
  } else if (
    alignment.available &&
    typeof alignment.score === "number" &&
    Number.isFinite(alignment.score)
  ) {
    intentScoreLabel = formatPercentage(alignment.score);
  } else if (!alignment.available || alignment.decision === "unavailable") {
    intentScoreLabel = "Unavailable";
  } else {
    intentScoreLabel = "Not recorded";
  }

  let nativeNluConfidenceLabel: string;
  if (!nlu) {
    nativeNluConfidenceLabel = "Not recorded";
  } else if (
    nlu.metadataAvailable &&
    typeof nlu.observedConfidence === "number" &&
    Number.isFinite(nlu.observedConfidence)
  ) {
    nativeNluConfidenceLabel = `${Math.round(nlu.observedConfidence * 100)}%`;
  } else {
    nativeNluConfidenceLabel = "Unavailable";
  }

  return {
    status,
    hasOptInIntentAlignment: Boolean(alignment),
    expectedIntent: alignment?.expectedIntent ?? null,
    decision: alignment?.decision ?? null,
    intentScoreLabel,
    nativeNluConfidenceLabel,
    nluStatus,
    nluObservedIntent: nlu?.observedIntent ?? null,
    nluSource: nlu?.source ?? null,
    nluSummary: nlu?.summary ?? null,
    nluChecks: nlu?.checks ?? [],
    reusedSemantic: alignment?.reusedSemanticEvaluation === true,
    reportingOnly:
      alignment?.thresholdPolicy === "reporting_only_pending_aiv06_calibration",
    explanation: alignment?.explanation ?? null,
  };
}

function buildContextView(turn: ConversationTurnResult): TurnContextValidationView {
  const ctx = turn.contextValidation;
  if (!ctx) {
    return {
      status: "Not recorded",
      recallSummary: null,
      repeatSummary: null,
      summary: null,
      recallChecks: [],
      findings: [],
    };
  }

  const recallChecks = ctx.recallChecks ?? [];
  const findings = ctx.findings ?? [];

  const hasFail =
    ctx.status === "FAIL" ||
    recallChecks.some((check) => check.status === "FAIL") ||
    findings.some((finding) => finding.classification === "PROHIBITED_REPEAT");
  const hasReview =
    ctx.status === "REVIEW" ||
    recallChecks.some((check) => check.status === "REVIEW") ||
    findings.some((finding) => finding.classification === "AMBIGUOUS");

  const status: TurnContextValidationView["status"] = hasFail
    ? "Failed"
    : hasReview
      ? "Needs Review"
      : "Passed";

  let recallSummary: string | null = null;
  if (recallChecks.length > 0) {
    const passedCount = recallChecks.filter((c) => c.status === "PASS").length;
    const failedCount = recallChecks.filter((c) => c.status === "FAIL").length;
    const reviewCount = recallChecks.filter((c) => c.status === "REVIEW").length;
    const issues: string[] = [];
    if (failedCount > 0) issues.push(`${failedCount} failed`);
    if (reviewCount > 0) issues.push(`${reviewCount} needs review`);
    recallSummary =
      issues.length > 0
        ? `${passedCount}/${recallChecks.length} recall checks passed (${issues.join(", ")})`
        : `${passedCount}/${recallChecks.length} recall checks passed`;
  }

  let repeatSummary: string | null = null;
  if (findings.length > 0) {
    const prohibited = findings.filter(
      (f) => f.classification === "PROHIBITED_REPEAT",
    ).length;
    const ambiguous = findings.filter(
      (f) => f.classification === "AMBIGUOUS",
    ).length;
    if (prohibited > 0) {
      repeatSummary = `${prohibited} prohibited repeated ${prohibited === 1 ? "request" : "requests"}`;
    } else if (ambiguous > 0) {
      repeatSummary = `${ambiguous} ambiguous repeated ${ambiguous === 1 ? "request" : "requests"}`;
    } else {
      repeatSummary = `${findings.length} permitted/confirmation ${findings.length === 1 ? "check" : "checks"}`;
    }
  } else if (ctx.activeSlots.length > 0) {
    repeatSummary = "No prohibited repeated requests";
  }

  return {
    status,
    recallSummary,
    repeatSummary,
    summary: ctx.summary || null,
    recallChecks,
    findings,
  };
}

function buildBehaviorView(
  turn: ConversationTurnResult,
  trace?: ConversationExecutionTrace,
): TurnBehaviorValidationView {
  const sources: Array<{
    stage: "initial_greeting" | "turn";
    result: BehaviorValidationResult;
  }> = [];

  if (turn.number === 1 && trace?.initialGreetingValidation) {
    sources.push({
      stage: "initial_greeting",
      result: trace.initialGreetingValidation,
    });
  }
  if (turn.behaviorValidation) {
    sources.push({
      stage: "turn",
      result: turn.behaviorValidation,
    });
  }

  if (sources.length === 0) {
    return {
      status: "Not recorded",
      summary: null,
      checks: [],
    };
  }

  const statuses = sources.map((entry) => mapBehaviorStatus(entry.result.status));
  let status: ValidationDisplayStatus = "Not applicable";
  if (statuses.includes("Failed")) {
    status = "Failed";
  } else if (statuses.includes("Needs Review")) {
    status = "Needs Review";
  } else if (statuses.includes("Unavailable")) {
    status = "Unavailable";
  } else if (statuses.includes("Passed")) {
    status = "Passed";
  }

  const checks: TurnBehaviorCheckView[] = sources.flatMap((entry) =>
    entry.result.checks.map((check) => ({
      ...check,
      stage: entry.stage,
    })),
  );

  const summaryParts = sources
    .map((entry) => entry.result.summary.trim())
    .filter(Boolean);

  return {
    status,
    summary: summaryParts.length > 0 ? summaryParts.join(" · ") : null,
    checks,
  };
}

function buildFlowView(turn: ConversationTurnResult): TurnFlowValidationView {
  const branch = turn.branchDecision;
  if (!branch) {
    return {
      status: "Not recorded",
      detail: null,
      matchedRuleId: null,
      destinationTurnId: null,
      terminated: false,
      usedDefault: false,
      ambiguous: false,
      reason: null,
    };
  }

  let status: TurnFlowValidationView["status"];
  if (branch.ambiguous) {
    status = turn.status === "FAIL" ? "Failed" : "Needs Review";
  } else if (
    branch.matchedRuleId ||
    branch.destinationTurnId !== null ||
    branch.terminated ||
    branch.usedDefault
  ) {
    status = "Passed";
  } else {
    status = "Not applicable";
  }

  const parts: string[] = [];
  if (branch.matchedRuleId) {
    parts.push(`Rule: ${branch.matchedRuleId}`);
  } else if (branch.usedDefault) {
    parts.push("Default transition");
  }
  if (branch.terminated) {
    parts.push("Ended conversation");
  } else if (branch.destinationTurnId) {
    parts.push(`Next: ${branch.destinationTurnId}`);
  }
  if (branch.reason.trim()) {
    parts.push(branch.reason.trim());
  }

  return {
    status,
    detail: parts.length > 0 ? parts.join(" · ") : null,
    matchedRuleId: branch.matchedRuleId ?? null,
    destinationTurnId: branch.destinationTurnId,
    terminated: branch.terminated,
    usedDefault: branch.usedDefault,
    ambiguous: branch.ambiguous,
    reason: branch.reason || null,
  };
}

function buildResponseView(
  turn: ConversationTurnResult,
  otherFailed: boolean,
  otherNeedsReview: boolean,
): TurnResponseValidationView {
  const matchScoreLabel =
    typeof turn.score === "number" && Number.isFinite(turn.score)
      ? formatPercentage(turn.score)
      : "Not recorded";

  let status: TurnResponseValidationView["status"];
  if (turn.status === "NOT_RUN") {
    status = "Not recorded";
  } else if (turn.status === "ERROR") {
    status = "Unavailable";
  } else if (turn.status === "PASS") {
    status = "Passed";
  } else if (turn.status === "REVIEW") {
    const responseLooksPassed =
      turn.actual !== null &&
      otherNeedsReview &&
      (turn.matchedAnswer !== undefined ||
        (typeof turn.score === "number" && turn.score >= 80));
    status = responseLooksPassed ? "Passed" : "Needs Review";
  } else {
    // Authoritative turn.status === "FAIL"
    const responseLooksPassed =
      turn.actual !== null &&
      otherFailed &&
      (turn.matchedAnswer !== undefined ||
        (typeof turn.score === "number" && turn.score >= 80));
    status = responseLooksPassed ? "Passed" : "Failed";
  }

  return {
    status,
    method: turn.method,
    matchScoreLabel,
    explanation: turn.explanation,
  };
}

export function buildTurnValidationSummary(
  turn: ConversationTurnResult,
  trace?: ConversationExecutionTrace,
): TurnValidationSummary {
  const intent = buildIntentView(turn);
  const context = buildContextView(turn);
  const behavior = buildBehaviorView(turn, trace);
  const flow = buildFlowView(turn);

  const otherFailed =
    intent.nluStatus === "Failed" ||
    context.status === "Failed" ||
    behavior.status === "Failed" ||
    flow.status === "Failed" ||
    turn.behaviorValidation?.hardFailure === true ||
    (turn.number === 1 && trace?.initialGreetingValidation?.hardFailure === true) ||
    turn.contextValidation?.hardFailure === true ||
    turn.nluValidation?.hardFailure === true;

  const otherNeedsReview =
    context.status === "Needs Review" ||
    behavior.status === "Needs Review" ||
    flow.status === "Needs Review" ||
    turn.behaviorValidation?.requiresReview === true ||
    (turn.number === 1 && trace?.initialGreetingValidation?.requiresReview === true) ||
    turn.contextValidation?.requiresReview === true ||
    turn.nluValidation?.requiresReview === true;

  const response = buildResponseView(turn, otherFailed, otherNeedsReview);

  return {
    turnNumber: turn.number,
    ...(turn.turnId !== undefined ? { turnId: turn.turnId } : {}),
    authoritativeStatus: turn.status,
    authoritativeStatusLabel: conversationTurnLabels[turn.status],
    response,
    intent,
    context,
    behavior,
    flow,
  };
}

function aggregateCategoryStatus(
  statuses: readonly ValidationDisplayStatus[],
): ValidationDisplayStatus {
  if (statuses.length === 0) return "Not recorded";
  if (statuses.includes("Failed")) return "Failed";
  if (statuses.includes("Needs Review")) return "Needs Review";
  if (statuses.includes("Passed")) return "Passed";
  if (statuses.includes("Unavailable")) return "Unavailable";
  if (statuses.includes("Not applicable")) return "Not applicable";
  return "Not recorded";
}

export function summarizeAttemptValidationCategories(
  turns: readonly ConversationTurnResult[],
  trace?: ConversationExecutionTrace,
): AttemptValidationCategorySummary[] {
  const turnSummaries = turns.map((turn) => buildTurnValidationSummary(turn, trace));
  const keys: ValidationCategoryKey[] = [
    "response",
    "intent",
    "context",
    "behavior",
    "flow",
  ];

  return keys.map((key) => {
    const statuses = turnSummaries.map((summary) => summary[key].status);
    return {
      key,
      label: VALIDATION_CATEGORY_LABELS[key],
      status: aggregateCategoryStatus(statuses),
      counts: {
        passed: statuses.filter((s) => s === "Passed").length,
        failed: statuses.filter((s) => s === "Failed").length,
        needsReview: statuses.filter((s) => s === "Needs Review").length,
        unavailable: statuses.filter((s) => s === "Unavailable").length,
        notApplicable: statuses.filter((s) => s === "Not applicable").length,
        notRecorded: statuses.filter((s) => s === "Not recorded").length,
      },
    };
  });
}
