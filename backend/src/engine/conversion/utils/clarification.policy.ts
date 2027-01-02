/**
 * Clarification policy.
 *
 * A clarification blocks a case (NEEDS_CLARIFICATION) only when something the
 * executor needs is genuinely missing: a locator, a value, a URL, or an expected
 * value. A question about a mismatch between the Pre-condition and a
 * self-contained set of steps is advisory: the steps are authoritative (actions
 * come only from Test Steps), so the mismatch is recorded in notes instead.
 */
const PRECONDITION_CONFLICT = /\b(?:pre-?condition|already logged[- ]in|is logged[- ]in|logged[- ]in state|should execution (?:begin|start)|(?:begin|start) (?:on|at|from|logged))\b/i;

export function partitionAdvisoryQuestions(
  questions: string[],
  selfContained: boolean,
): { blocking: string[]; advisory: string[] } {
  if (!selfContained) return { blocking: questions, advisory: [] };
  const blocking: string[] = [];
  const advisory: string[] = [];
  for (const question of questions) {
    (PRECONDITION_CONFLICT.test(question) ? advisory : blocking).push(question);
  }
  return { blocking, advisory };
}
