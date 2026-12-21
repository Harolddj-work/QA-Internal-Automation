import type { PlannedAssertion } from "../types/conversion.types.js";

export const TICKET_RUN_ID = "{{QA_RUN_ID}}";
export const SUBMITTED_TICKET_ID = "{{QA_TICKET_ID}}";
export const SUBMITTED_TICKET_SUBJECT = "{{QA_TICKET_SUBJECT}}";
export const SUBMITTED_TICKET_RESOURCE = "submitted_ticket";

export function submittedTicketField(line: string): PlannedAssertion | undefined {
    const match = line.match(/^Zendesk submitted ticket field "([a-z_][\w.]*)" (equals|contains) "([^"\r\n]+)"$/i);
    if (!match?.[1] || !match[3]) return undefined;
    return {
        type: "external",
        target: "zendesk_api",
        resource: SUBMITTED_TICKET_RESOURCE,
        operation: match[2]?.toLowerCase() === "equals" ? "equals" : "contains",
        field: match[1],
        expected: match[3],
        description: `Verify ${match[1]} on the Zendesk ticket submitted by this case.`,
    };
}
