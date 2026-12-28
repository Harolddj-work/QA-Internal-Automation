const fieldName = '(Brand|Requester|Group|Form)';
const jsonString = String.raw`("(?:[^"\\\p{Cc}]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})+")`;
export const openZendeskEventsStep = /^Open ticket Events\.?$/i;
export const scrollZendeskEventStep = new RegExp(`^Scroll to "${fieldName}" in ticket Events\\.?$`, "i");
export const zendeskEventExpectation = new RegExp(`^In ticket Events, "${fieldName}" equals ${jsonString}$`, "iu");

function xpathLiteral(value: string): string {
    return `concat(${value.split("'").map(part => `'${part}'`).join(`, "'", `)}, '')`;
}

export function zendeskEventField(field: string, expected?: string): { strategy: "xpath"; value: string } {
    const label = field[0]!.toUpperCase() + field.slice(1).toLowerCase();
    const labelText = `normalize-space(.)='${label}' or normalize-space(.)='${label}:'`;
    const labels = `//*[(${labelText}) and not(.//*[${labelText}]) and not(ancestor-or-self::label)]`;
    const values = `${labels}/following-sibling::*[1] | ${labels}/parent::*[${labelText}]/following-sibling::*[1]`;
    const valueText = expected === undefined ? "" : xpathLiteral(expected.replace(/\s+/g, " ").trim());
    const matches = `(normalize-space(.)=${valueText} or text()[normalize-space(.)=${valueText}]) and not(ancestor-or-self::s or ancestor-or-self::del)`;
    const inlineValue = `${labels}/parent::*[text()[normalize-space(.)=${valueText}]]`;
    return { strategy: "xpath", value: expected === undefined ? `(${labels})` : `((${values})[${matches} or .//*[${matches}]] | ${inlineValue})` };
}
