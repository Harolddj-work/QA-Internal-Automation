export const matchingMethods = ["exact", "contains", "keyword", "regex", "semantic"] as const;
export type MatchingMethod = typeof matchingMethods[number];
export const maxConversationTurns = 10;
export const maxApprovedAnswers = 5;
export const browserChatSetupRequired = "For a browser text chat, enter the Chat URL in Test data, add Send chat message: lines in Test steps, and add numbered Chat reply lines in Expected result.";
export const conversationTurnLabels = {
    PASS: "Passed", FAIL: "Failed", ERROR: "Execution error", REVIEW: "Needs manual review", NOT_RUN: "Not run",
} as const;

export const nluMetadataPolicies = ["optional", "required"] as const;
export type NluMetadataPolicy = typeof nluMetadataPolicies[number];
export const nluCheckFields = ["intent", "confidence", "entity"] as const;
export type NluCheckField = typeof nluCheckFields[number];
export const nluCheckStatuses = ["PASS", "FAIL", "UNAVAILABLE"] as const;
export type NluCheckStatus = typeof nluCheckStatuses[number];
export const nluValidationStatuses = ["PASS", "FAIL", "UNAVAILABLE"] as const;
export type NluValidationStatus = typeof nluValidationStatuses[number];

export type NluEntityExpectationValue =
    | string
    | readonly string[]
    | {
        values?: readonly string[] | undefined;
        presenceOnly?: boolean | undefined;
        sensitive?: boolean | undefined;
    };

export interface NluExpectation {
    intent?: string | undefined;
    minConfidence?: number | undefined;
    entities?: Record<string, NluEntityExpectationValue> | undefined;
    metadataPolicy?: NluMetadataPolicy | undefined;
}

export interface PlatformNluSnapshot {
    source?: string | undefined;
    intent?: string | null | undefined;
    confidence?: number | null | undefined;
    entities?: Record<string, string | readonly string[] | null | undefined> | null | undefined;
    unavailableReason?: string | undefined;
}

export interface NluCheckOutcome {
    field: NluCheckField;
    entityName?: string | undefined;
    status: NluCheckStatus;
    expected: string;
    observed: string | null;
    reason: string;
}

export interface NluValidationResult {
    status: NluValidationStatus;
    metadataPolicy: NluMetadataPolicy;
    metadataAvailable: boolean;
    hardFailure: boolean;
    requiresReview: boolean;
    source?: string | undefined;
    observedIntent?: string | null | undefined;
    observedConfidence?: number | null | undefined;
    checks: NluCheckOutcome[];
    summary: string;
}

export const nluCaptureSourceTypes = ["http_json", "websocket", "dom"] as const;
export type NluCaptureSourceType = typeof nluCaptureSourceTypes[number];
export const nluConfidenceScales = ["0_1", "0_100"] as const;
export type NluConfidenceScale = typeof nluConfidenceScales[number];

export interface NluFieldPaths {
    intentPath?: string | undefined;
    confidencePath?: string | undefined;
    entitiesPath?: string | undefined;
    conversationIdPath?: string | undefined;
    turnIdPath?: string | undefined;
    utterancePath?: string | undefined;
}

export interface NluCaptureSourceConfig {
    id: string;
    type: NluCaptureSourceType;
    origin?: string | undefined;
    urlPathPrefix?: string | undefined;
    domSelector?: string | undefined;
    domAttribute?: string | undefined;
    confidenceScale: NluConfidenceScale;
    paths: NluFieldPaths;
    captureWindowMs?: number | undefined;
    maxPayloadBytes?: number | undefined;
}

export const conversationBranchEndTarget = "__END__" as const;
export const maxExecutedConversationTurns = 20;
export const branchMatchMethods = ["exact", "contains", "keyword", "regex"] as const;
export type BranchMatchMethod = typeof branchMatchMethods[number];
export const branchAmbiguityPolicies = ["priority", "review", "fail"] as const;
export type BranchAmbiguityPolicy = typeof branchAmbiguityPolicies[number];
export const contextValidationPolicies = ["required", "optional"] as const;
export type ContextValidationPolicy = typeof contextValidationPolicies[number];
export const contextCheckStatuses = ["PASS", "FAIL", "REVIEW", "NOT_CONFIGURED"] as const;
export type ContextCheckStatus = typeof contextCheckStatuses[number];
export const repeatedRequestClassifications = [
    "PROHIBITED_REPEAT",
    "LEGITIMATE_CONFIRMATION",
    "PERMITTED_REVERIFICATION",
    "DIFFERENT_SLOT",
    "AMBIGUOUS",
    "NONE",
] as const;
export type RepeatedRequestClassification = typeof repeatedRequestClassifications[number];

export interface ConversationBranchCondition {
    replyMatch?: { method: BranchMatchMethod; expected: string } | undefined;
    nluIntent?: string | undefined;
}

export interface ConversationBranchRule {
    id?: string | undefined;
    when: ConversationBranchCondition;
    nextTurnId: string;
    priority?: number | undefined;
}

export interface ConversationContextSlotDefinition {
    name: string;
    aliases?: string[] | undefined;
    requestPatterns?: string[] | undefined;
    sensitive?: boolean | undefined;
    allowReverification?: boolean | undefined;
}

export interface ConversationContextSupply {
    slot: string;
    value: string;
    update?: boolean | undefined;
    sensitive?: boolean | undefined;
}

export interface ConversationContextValidationConfig {
    detectRepeatedRequests?: boolean | undefined;
    policy?: ContextValidationPolicy | undefined;
    allowReverificationSlots?: string[] | undefined;
    useSemanticForAmbiguous?: boolean | undefined;
}

export const behaviorCheckTypes = [
    "greeting",
    "data_capture",
    "fallback",
    "handover",
    "business_hours",
    "empty_response",
    "language",
    "tone",
] as const;
export type BehaviorCheckType = typeof behaviorCheckTypes[number];
export const behaviorCheckPolicies = ["required", "optional"] as const;
export type BehaviorCheckPolicy = typeof behaviorCheckPolicies[number];
export const behaviorCheckStatuses = ["PASS", "FAIL", "REVIEW", "UNAVAILABLE"] as const;
export type BehaviorCheckStatus = typeof behaviorCheckStatuses[number];
export const behaviorValidationMethods = [
    "exact",
    "contains",
    "keyword",
    "regex",
    "semantic",
    "deterministic",
    "hybrid",
] as const;
export type BehaviorValidationMethod = typeof behaviorValidationMethods[number];
export const handoverExpectationModes = ["offer", "request", "confirmed_transfer"] as const;
export type HandoverExpectationMode = typeof handoverExpectationModes[number];
export const behaviorDaysOfWeek = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type BehaviorDayOfWeek = typeof behaviorDaysOfWeek[number];

export interface BusinessHoursWindow {
    days: BehaviorDayOfWeek[];
    start: string;
    end: string;
}

export interface BusinessHoursScheduleConfig {
    timezone: string;
    windows: BusinessHoursWindow[];
    holidays?: string[] | undefined;
}

export interface HandoverPlatformEvidence {
    transferConfirmed?: boolean | undefined;
    queueId?: string | undefined;
    ticketId?: string | undefined;
    source?: string | undefined;
    unavailableReason?: string | undefined;
}

export interface BehaviorCheckConfig {
    id?: string | undefined;
    type: BehaviorCheckType;
    policy?: BehaviorCheckPolicy | undefined;
    method?: BehaviorValidationMethod | undefined;
    expectedBehavior?: string | undefined;
    approvedAnswers?: string[] | undefined;
    answerMatchMethod?: MatchingMethod | undefined;
    prohibitedPatterns?: string[] | undefined;
    stage?: "initial_greeting" | "turn" | undefined;
    requiredSlots?: string[] | undefined;
    prohibitAlreadySupplied?: boolean | undefined;
    requireClarification?: boolean | undefined;
    requireEscalation?: boolean | undefined;
    handoverMode?: HandoverExpectationMode | undefined;
    schedule?: BusinessHoursScheduleConfig | undefined;
    openExpectedAnswers?: string[] | undefined;
    closedExpectedAnswers?: string[] | undefined;
    expectedLanguages?: string[] | undefined;
    allowMixedLanguage?: boolean | undefined;
    rubric?: string | undefined;
    useSemantic?: boolean | undefined;
}

export interface ConversationTurn {
    /** Optional stable identifier used for branching and non-positional config preservation. */
    id?: string | undefined;
    input: string;
    method: MatchingMethod;
    answers: string[];
    /** When true, verifies the bot returned any non-empty reply so multi-turn flows can reach a later checked turn. */
    setupTurn?: boolean | undefined;
    /** Optional AIV-03 NLU validation expectations (intent, confidence, entities). */
    nlu?: NluExpectation | undefined;
    /** Optional AIV-04 conditional transitions evaluated after this turn executes. */
    branches?: ConversationBranchRule[] | undefined;
    /** Optional AIV-04 explicit default destination turn ID or "__END__". */
    defaultNextTurnId?: string | undefined;
    /** Optional AIV-04 policy when multiple branch rules match on this turn. */
    branchAmbiguityPolicy?: BranchAmbiguityPolicy | undefined;
    /** Optional AIV-04 context slots supplied by the customer in this turn. */
    suppliesContext?: ConversationContextSupply[] | undefined;
    /** Optional AIV-04 per-turn override for repeated-data-request detection. */
    contextValidation?: ConversationContextValidationConfig | undefined;
    /** Optional AIV-05 per-turn behavioral & policy validation checks. */
    behaviorChecks?: BehaviorCheckConfig[] | undefined;
}

export interface BrowserConversation {
    url: string;
    launcherFrameSelector?: string | undefined;
    launcherSelector?: string | undefined;
    frameSelector?: string | undefined;
    inputSelector: string;
    sendSelector: string;
    replySelector: string;
    submitKey?: "Enter" | undefined;
    turns: ConversationTurn[];
    /** Optional AIV-04 entry turn ID (defaults to first turn). */
    startTurnId?: string | undefined;
    /** Optional AIV-04 upper bound on executed turns within an attempt (1..20). */
    maxExecutedTurns?: number | undefined;
    /** Optional AIV-04 declared context slots tracked in the attempt ledger. */
    contextSlots?: ConversationContextSlotDefinition[] | undefined;
    /** Optional AIV-04 conversation-level repeated-data-request validation config. */
    contextValidation?: ConversationContextValidationConfig | undefined;
    /** Optional AIV-04 settle window (ms, 0..3000) to collect multi-bubble replies. */
    multiBubbleSettleMs?: number | undefined;
    /** Optional AIV-05 conversation-level behavioral & policy validation checks. */
    behaviorChecks?: BehaviorCheckConfig[] | undefined;
}
export const outcomeStatuses = ["PASS", "FAIL", "NEEDS_REVIEW", "FLAKY", "ERROR", "SKIPPED", "BLOCKED"] as const;
export type OutcomeStatus = typeof outcomeStatuses[number];
export const failureCategories = ["Product", "Test", "Automation", "Environment", "Data", "AI Variance"] as const;
export const qaRoles = ["qa", "qa_senior", "qa_manager"] as const;
export type QaRole = typeof qaRoles[number];
export const qaRoleLabels: Record<QaRole, string> = { qa: "QA", qa_senior: "QA Senior", qa_manager: "QA Manager" };
export const outcomeLabels: Record<OutcomeStatus, string> = {
    PASS: "Passed",
    FAIL: "Failed",
    NEEDS_REVIEW: "Needs Review",
    FLAKY: "Flaky",
    ERROR: "Execution error",
    SKIPPED: "Skipped",
    BLOCKED: "Blocked",
};

export type QaThresholdBand = "pass" | "needs_review" | "fail";

export interface QaThresholdConfig {
    /** Minimum score (1..100, inclusive) required for an automatic PASS verdict. */
    passThreshold: number;
    /** Score below this value (0..99, exclusive) results in an automatic FAIL verdict. Scores in [failThreshold, passThreshold) land in the Needs Review band. */
    failThreshold: number;
}

export const DEFAULT_QA_THRESHOLDS: QaThresholdConfig = {
    passThreshold: 80,
    failThreshold: 50,
};

export interface QaThresholdAuditEntry {
    id: string;
    actorName: string;
    previous: QaThresholdConfig | null;
    next: QaThresholdConfig;
    reason: string;
    createdAt: string;
}

export const qaOverrideStatuses = ["PASS", "FAIL"] as const;
export type QaVerdictOverrideStatus = typeof qaOverrideStatuses[number];

export interface QaVerdictOverride {
    caseId: string;
    originalStatus: OutcomeStatus;
    overrideStatus: QaVerdictOverrideStatus;
    reason: string;
    actorId: string | null;
    actorName: string;
    updatedAt: string;
}

export const apiValidationFieldKeys = [
    "brand_id",
    "trigger_id",
    "group_id",
    "sla_policy_id",
    "ticket_form_id",
    "automation_id",
    "custom_status_id",
    "priority",
    "status",
    "tags",
    "subject",
    "requester_email",
    "custom",
] as const;
export type ApiValidationFieldKey = typeof apiValidationFieldKeys[number];

export const apiValidationFieldLabels: Record<ApiValidationFieldKey, string> = {
    brand_id: "Brand ID",
    trigger_id: "Trigger ID",
    group_id: "Group ID",
    sla_policy_id: "SLA Policy ID",
    ticket_form_id: "Ticket Form ID",
    automation_id: "Automation ID",
    custom_status_id: "Custom Status ID",
    priority: "Priority",
    status: "Ticket Status",
    tags: "Tag",
    subject: "Subject",
    requester_email: "Requester Email",
    custom: "Custom Field",
};

export interface ApiValidationFieldRule {
    key: ApiValidationFieldKey;
    customPath?: string;
    expected: string;
    match?: "equals" | "contains";
}

export interface QaCaseApiValidationConfig {
    enabled: boolean;
    subdomain?: string;
    fields: ApiValidationFieldRule[];
}

export type ApiValidationStatus = "PASSED" | "FAILED" | "SKIPPED";

export interface ApiValidationCheckOutcome {
    key: string;
    label: string;
    expected: string;
    observed: string;
    passed: boolean;
    detail: string;
}

export interface ApiValidationResult {
    enabled: true;
    beta: true;
    status: ApiValidationStatus;
    ticketId: string | null;
    ticketSource?: "network_response" | "page_url" | "page_dom" | "api_correlation" | "test_data" | null;
    authMode?: "oauth" | "account_session" | "none";
    subdomain?: string | null;
    summary: string;
    guardrailReason?: string;
    checks: ApiValidationCheckOutcome[];
    checkedAt: string;
}

export interface QaCaseContent {
    title: string;
    precondition: string;
    testData: string;
    steps: string;
    expected: string;
    method: MatchingMethod;
    assertionMethods: Record<string, MatchingMethod>;
    apiValidation?: QaCaseApiValidationConfig;
    conversation?: BrowserConversation;
    loginGroup?: string;
    skipReason?: string;
    sourceFile?: string;
    sourceSheet?: string;
    channel?: string;
    actorRole?: string;
    draft: boolean;
}

export interface QaCaseSnapshot {
    caseId: string;
    key: string;
    version: number;
    content: QaCaseContent;
}

export function qaOutcome(row: { status: string; disposition: string; attempts?: readonly { runtime: Record<string, unknown> }[] }): OutcomeStatus {
    if (row.disposition === "ALREADY_PASSED" || row.disposition === "NOT_SELECTED") return "SKIPPED";
    if (row.disposition !== "EXECUTED") return "BLOCKED";
    if (row.attempts?.some(attempt => attempt.runtime.needsReview === true)) return "NEEDS_REVIEW";
    if (row.attempts?.some(attempt => attempt.runtime.reviewRequired === true)) return "BLOCKED";
    if (row.status === "PASS" || row.status === "FAIL" || row.status === "FLAKY") return row.status;
    return "ERROR";
}
