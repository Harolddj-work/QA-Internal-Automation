export const submitInstagramReplyStep = /^Reply on Instagram using the macro in Test Data(, fill the required ticket fields from Test Data,)? and submit as Closed\.?$/i;
export const verifyInstagramReplyStep = /^Verify the linked Zendesk reply under the original Instagram comment\.?$/i;
export const verifyInstagramClosedStep = /^Verify the linked Zendesk ticket is Closed\.?$/i;
export const socialFcrTicketFields = ["Product", "Type of Product", "Customer Journey", "Priority", "CIF Field"] as const;
export type SocialFcrTicketField = typeof socialFcrTicketFields[number];
