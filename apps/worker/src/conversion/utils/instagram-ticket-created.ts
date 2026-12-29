export const instagramTicketCreatedPattern = /^The matched Instagram DM ticket was created for this run\.?$/i;
export const instagramTicketCreatedResource = "linked_instagram_dm_ticket_created";

export const instagramTicketCreatedAssertion = {
    type: "external",
    target: "zendesk_api",
    resource: instagramTicketCreatedResource,
    operation: "exists",
    correlation: "linked_instagram_dm",
    description: "Verify the matched Zendesk ticket was created after the linked Instagram DM was sent.",
} as const;
