/** Complete-message equivalence: no substring, fuzzy score or inferred outcome. */
const submissionVariants = [
    'your request was successfully submitted',
    'your request has been successfully submitted',
    'your request was submitted successfully',
    'your request has been submitted successfully',
    'request submitted successfully',
    'request successfully submitted',
];
export function messagePattern(expected: string): RegExp | undefined {
    const text = expected.replace(/[\u200b\u00ad\u2060\ufeff]/g, '').replace(/\s+/g, ' ').trim().replace(/[.!。！]$/, '');
    if (!/^[\p{L}]+(?:[ '\u2019,-][\p{L}]+)*$/u.test(text) || text.split(' ').length < 3) return undefined;
    const variants = submissionVariants.includes(text.toLowerCase()) ? submissionVariants : [text];
    const body = variants.map(v => v.split(' ').map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')).join('|');
    return new RegExp(`^\\s*(?:${body})[.!。！]?\\s*$`, 'iu');
}
