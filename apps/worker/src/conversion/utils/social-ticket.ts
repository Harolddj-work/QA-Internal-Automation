import { z } from "zod";

// Only these explicit workbook commands can initiate a social ticket workflow.
export const socialOperations = [
    "Send Messenger message", "Post Facebook comment", "Find social ticket",
    "Accept Omnichannel offer", "Apply FCR macro", "Escalate ticket",
    "Send first public reply", "Resolve with custom reply", "Submit positive CSAT",
] as const;

export const socialChecks = [
    "New ticket", "Requester", "Channel", "Assignment", "Online offer", "View",
    "Brand", "Group", "Form", "Skills", "Public reply", "FCR fields", "Priority",
    "SLA", "Closed", "Escalation", "Auto-close", "Session ended", "CSAT sent",
    "CSAT rating", "CSAT feedback",
] as const;

export const socialActionFields = {
    type: z.literal("socialTicket"),
    operation: z.enum(socialOperations),
    searchUrl: z.string().url(),
    message: z.string().min(1),
    data: z.record(z.string(), z.string()),
};

export const socialCheckFields = {
    type: z.literal("socialCheck"),
    check: z.enum(socialChecks),
    expected: z.string().min(1),
};

export function socialSearchReference(value: string): string | undefined {
    try {
        const url = new URL(value);
        if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash
            || !/^[a-z0-9-]+\.zendesk\.com$/i.test(url.hostname)
            || url.pathname !== "/api/v2/search.json" || [...url.searchParams].length !== 1) return undefined;
        return url.searchParams.get("query")?.match(/^type:ticket comment:"([a-zA-Z0-9-]+(?:\{\{QA_RUN_ID\}\})?)"$/)?.[1];
    } catch {
        return undefined;
    }
}

export function isSocialWorkflow(steps: string | null | undefined): boolean {
    return /^2\. Zendesk social: /m.test(steps ?? "");
}

export function needsFacebookCustomerSession(
    operation: string | undefined, checks: readonly string[], hasRequester: boolean,
): boolean {
    return operation === "Send Messenger message" || operation === "Post Facebook comment"
        || operation === "Submit positive CSAT" || operation === "Send first public reply"
        || operation === "Apply FCR macro" || operation === "Resolve with custom reply"
        || checks.includes("Public reply") || (checks.includes("Requester") && !hasRequester);
}
