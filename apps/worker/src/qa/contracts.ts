export const matchingMethods = ["exact", "contains", "keyword", "regex", "semantic"] as const;
export type MatchingMethod = typeof matchingMethods[number];
export const maxConversationTurns = 10;
export const maxApprovedAnswers = 5;
export const browserChatSetupRequired = "For a browser text chat, enter the Chat URL in Test data, add Send chat message: lines in Test steps, and add numbered Chat reply lines in Expected result.";
export const conversationTurnLabels = {
    PASS: "Passed", FAIL: "Failed", ERROR: "Execution error", REVIEW: "Needs manual review", NOT_RUN: "Not run",
} as const;

export interface ConversationTurn {
    input: string;
    method: MatchingMethod;
    answers: string[];
    /** When true, verifies the bot returned any non-empty reply so multi-turn flows can reach a later checked turn. */
    setupTurn?: boolean | undefined;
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
}
export const outcomeStatuses = ["PASS", "FAIL", "FLAKY", "ERROR", "SKIPPED", "BLOCKED"] as const;
export type OutcomeStatus = typeof outcomeStatuses[number];
export const failureCategories = ["Product", "Test", "Automation", "Environment", "Data", "AI Variance"] as const;
export const qaRoles = ["qa", "qa_senior", "qa_manager"] as const;
export type QaRole = typeof qaRoles[number];
export const qaRoleLabels: Record<QaRole, string> = { qa: "QA", qa_senior: "QA Senior", qa_manager: "QA Manager" };
export const outcomeLabels: Record<OutcomeStatus, string> = {
    PASS: "Passed", FAIL: "Failed", FLAKY: "Flaky", ERROR: "Execution error", SKIPPED: "Skipped", BLOCKED: "Blocked",
};

export interface QaCaseContent {
    title: string;
    precondition: string;
    testData: string;
    steps: string;
    expected: string;
    method: MatchingMethod;
    assertionMethods: Record<string, MatchingMethod>;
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
    if (row.disposition !== "EXECUTED" || row.attempts?.some(attempt => attempt.runtime.reviewRequired === true)) return "BLOCKED";
    if (row.status === "PASS" || row.status === "FAIL" || row.status === "FLAKY") return row.status;
    return "ERROR";
}
