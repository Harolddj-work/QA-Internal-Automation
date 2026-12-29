const fieldName = '(Brand|Requester|Group|Form|Skills|Priority|SLA Policy)';
const jsonString = String.raw`("(?:[^"\\\p{Cc}]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})+")`;
export const openZendeskEventsStep = /^Open ticket Events\.?$/i;
export const scrollZendeskEventStep = new RegExp(`^Scroll to "${fieldName}" in ticket Events\\.?$`, "i");
export const zendeskEventExpectation = new RegExp(`^In ticket Events, "${fieldName}" equals ${jsonString}$`, "iu");
export const zendeskChannelExpectation = new RegExp(`^Ticket channel equals ${jsonString}$`, "iu");
export const zendeskTicketChannel = { strategy: "css", value: '[data-test-id="omni-header-via-label"]' } as const;

function xpathLiteral(value: string): string {
    return `concat(${value.split("'").map(part => `'${part}'`).join(`, "'", `)}, '')`;
}

export function zendeskEventField(field: string, expected?: string): { strategy: "xpath"; value: string } {
    const label = field.toLowerCase();
    const normalized = "translate(normalize-space(.), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')";
    const labelText = `${normalized}='${label}' or ${normalized}='${label}:'`;
    const labels = `//*[(${labelText}) and not(.//*[${labelText}]) and not(ancestor-or-self::label)]`;
    const values = `${labels}/following-sibling::*[1] | ${labels}/parent::*[${labelText}]/following-sibling::*[1]`;
    const valueText = expected === undefined ? "" : xpathLiteral(expected.replace(/\s+/g, " ").trim());
    const matches = `(normalize-space(.)=${valueText} or text()[normalize-space(.)=${valueText}]) and not(ancestor-or-self::s or ancestor-or-self::del)`;
    const inlineValue = `${labels}/parent::*[text()[normalize-space(.)=${valueText}]]`;
    return { strategy: "xpath", value: expected === undefined ? `(${labels})` : `((${values})[${matches} or .//*[${matches}]] | ${inlineValue})` };
}
