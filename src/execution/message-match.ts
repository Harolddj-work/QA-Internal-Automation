/** Bounded equivalence for prose messages, not a fuzzy similarity score.
 * Keep every word and internal punctuation; tolerate case, whitespace and final . or !.
 * Questions, identifiers, numbers and short labels retain literal matching.
 */
export function messagePattern(expected: string): RegExp | undefined {
    const text = expected.replace(/\s+/g, ' ').trim().replace(/[.!]$/, '');
    if (!/^[\p{L}]+(?:[ '\u2019,-][\p{L}]+)*$/u.test(text) || text.split(' ').length < 3) return undefined;
    // Escape literal metacharacters, then allow whitespace between the same words.
    const body = text.split(' ').map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
    return new RegExp(`^\\s*${body}[.!]?\\s*$`, 'iu');
}
