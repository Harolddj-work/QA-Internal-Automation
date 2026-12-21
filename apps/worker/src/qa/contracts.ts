export const matchingMethods = ["exact", "contains", "keyword", "regex", "semantic"] as const;
export type MatchingMethod = typeof matchingMethods[number];
export const outcomeStatuses = ["PASS", "FAIL", "FLAKY", "ERROR", "SKIPPED", "BLOCKED"] as const;
export type OutcomeStatus = typeof outcomeStatuses[number];
export const failureCategories = ["Product", "Test", "Automation", "Environment", "Data", "AI Variance"] as const;
export const qaRoles = ["qa", "qa_senior", "qa_manager"] as const;
export type QaRole = typeof qaRoles[number];
export const qaRoleLabels: Record<QaRole, string> = { qa: "QA", qa_senior: "QA Senior", qa_manager: "QA Manager" };
export const outcomeLabels: Record<OutcomeStatus, string> = {
    PASS: "Passed", FAIL: "Failed", FLAKY: "Flaky", ERROR: "Execution error", SKIPPED: "Skipped", BLOCKED: "Blocked",
};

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
    if (row.disposition !== "EXECUTED" || row.attempts?.some(attempt => attempt.runtime.reviewRequired === true)) return "BLOCKED";
    if (row.status === "PASS" || row.status === "FAIL" || row.status === "FLAKY") return row.status;
    return "ERROR";
}
