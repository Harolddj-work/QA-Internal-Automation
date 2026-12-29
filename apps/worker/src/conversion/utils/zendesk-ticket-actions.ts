const quotedMacro = '"(?:[^"\\\\\\r\\n]|\\\\["\\\\/bfnrt]|\\\\u[0-9a-fA-F]{4})*"';

export const applyZendeskMacroLiteralStep = new RegExp(`^Apply(?:\\s+the)?\\s+macro\\s+(${quotedMacro})\\.?$`, "i");
export const applyZendeskMacroFromDataStep = /^Apply(?:\s+the)?(?:\s+escalation|\s+zendesk)?\s+macro\s+(?:from|in|using)\s+Test Data\.?$/i;
export const submitZendeskTicketStep = new RegExp(`^Submit(?:\\s+(?:the\\s+)?ticket)?\\s+as\\s+(${quotedMacro})\\.?$`, "i");

export const zendeskMacroDataKeys = ["Macro", "Escalation macro", "Zendesk macro"] as const;

export function splitZendeskMacroPath(raw: string): string[] {
  return raw
    .split(/\s*(?:>|::)\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}
