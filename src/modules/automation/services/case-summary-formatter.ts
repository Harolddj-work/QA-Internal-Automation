import type { OutcomeStatus } from "../../../../apps/worker/src/qa/contracts.ts";
import type { ConversationTurnResult } from "../../../../apps/worker/src/execution/results.ts";
import { buildPlainLanguageCaseSummary } from "./run-report.ts";

export interface FriendlyCaseSummaryInput {
  status: OutcomeStatus;
  actualResult?: string | null;
  remarks?: string | null;
  passedAfterRetry?: boolean;
  attempts?: readonly {
    attempt?: number;
    status?: string;
    failureReason?: string;
    transientError?: boolean;
    actions?: readonly { status?: string; detail?: string }[];
    assertions?: readonly {
      status?: string;
      detail?: string;
      validation?: {
        method?: string;
        score?: number;
        expected?: string;
        observed?: string;
        explanation?: string;
      };
    }[];
    turns?: readonly ConversationTurnResult[];
    errors?: readonly string[];
  }[];
}

export interface FriendlyCaseSummary {
  /** Short, plain-English label for the summary banner heading. */
  heading: string;
  /** Single scannable sentence explaining what happened without jargon. */
  headline: string;
  /** Short, deduplicated plain-English bullets explaining what is needed or what failed. */
  highlights: string[];
  /** Concise friendly status line for the "Actual result" slot (replaces raw pipe dumps). */
  friendlyActual: string;
  /** Whether a richer technical report exists behind the "Show detailed report" toggle. */
  hasDetailedReport: boolean;
  /** Optional short meta line (e.g. "3 attempts · 12 steps"). */
  meta?: string;
}

const TECHNICAL_NOISE_PATTERNS: RegExp[] = [
  /^NEEDS_CLARIFICATION:\s*/i,
  /^INVALID:\s*/i,
  /^Deterministic stage produced\b/i,
  /^Source-step dispositions:/i,
  /^Mapping provenance:/i,
  /^Expected Output is fully covered\b/i,
  /^AI assistance was disabled\b/i,
  /^No executable actions were generated\.?$/i,
  /^QA clarification is required\.?$/i,
  /^Only the supplied test steps\b/i,
  /^The supplied test steps\b/i,
  /^No additional wait action is included\b/i,
  /^No navigation(?: or submission)? action was added\b/i,
  /^No separate wait action is included\b/i,
  /^No actions were generated because\b/i,
  /^The supplied URL is test data\b/i,
  /^The supplied URL is not used\b/i,
  /^The destination URL assertion provides\b/i,
  /^Planner output failed schema validation:/i,
  /^The AI planner returned malformed or schema-invalid output\b/i,
  /^Review expected and observed UI state\.?$/i,
  /^Resolve execution\/preflight error before rerunning\.?$/i,
];

function isTechnicalNoise(segment: string): boolean {
  const trimmed = segment.trim();
  if (!trimmed) return true;
  return TECHNICAL_NOISE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function dedupeStrings(items: readonly string[], maxItems = 4): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    const cleaned = raw.replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase().replace(/[.?]+$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= maxItems) break;
  }
  return result;
}

function humanizeTechnicalPhrase(raw: string): string {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return "";

  if (/Rendered UI message v\d+:\s*no visible equivalent message observed/i.test(text)) {
    return "The expected confirmation or message was not visible on the page.";
  }
  if (/The element to validate was not found/i.test(text)) {
    return "The expected text or element could not be found on the page.";
  }
  if (/Operation timed out/i.test(text)) {
    const stepMatch = text.match(/Action\s+(\d+)\s*\(([^)]+)\)/i);
    if (stepMatch) {
      return `Step ${stepMatch[1]} (${stepMatch[2]}) timed out waiting for the page or element to respond.`;
    }
    return "A step timed out waiting for the page or element to respond.";
  }
  if (/Navigation violated the approved-origin policy/i.test(text)) {
    return "The test tried to open a URL outside the project's allowed sites.";
  }
  if (/Browser\/page closed or crashed/i.test(text)) {
    return "The browser closed unexpectedly while running this test.";
  }
  if (/Ambiguous locator/i.test(text)) {
    const assertion = text.match(/Assertion\s+(\d+)\b/i);
    if (assertion) return `Check ${assertion[1]} matched more than one element.`;
    return "Multiple matching elements were found on the page, so the runner could not tell which one to interact with.";
  }
  if (/Observed result did not match/i.test(text)) {
    return "The text or URL shown on the page did not match the expected result.";
  }
  if (/Browser network\/navigation error/i.test(text)) {
    return "The page could not finish loading due to a network or navigation error.";
  }

  return text
    .replace(/^Assertion\s+\d+\s*\([^)]+\):\s*/i, "")
    .replace(/^\[[a-z_]+\]\s*/i, "")
    .trim();
}

function parseBlockedSegments(raw: string): {
  kind: "clarification" | "invalid" | "linked" | "other";
  questions: string[];
  unmappedCount: number;
  unmappedSteps: string[];
  linkedCaseName: string | null;
} {
  const trimmed = raw.trim();
  const linkedMatch = trimmed.match(/Linked submission case\s+"([^"]+)"\s+did not pass/i);
  if (linkedMatch) {
    return {
      kind: "linked",
      questions: [],
      unmappedCount: 0,
      unmappedSteps: [],
      linkedCaseName: linkedMatch[1] ?? null,
    };
  }

  const isClarification = /^NEEDS_CLARIFICATION:/i.test(trimmed);
  const isInvalid = /^INVALID:/i.test(trimmed);
  const stripped = trimmed.replace(/^(?:NEEDS_CLARIFICATION|INVALID):\s*/i, "");
  const segments = stripped
    .split(/\s*\|\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  const qaIdx = segments.findIndex((s) => /^QA clarification is required\.?$/i.test(s));
  const rawQuestions =
    qaIdx >= 0
      ? segments.slice(qaIdx + 1).filter((s) => !isTechnicalNoise(s))
      : segments.filter((s) => /\?$/.test(s) && !isTechnicalNoise(s));

  const unmappedSteps: string[] = [];
  for (const segment of segments) {
    const match = segment.match(/^Unmapped step:\s*(.+)$/i);
    if (match?.[1]) {
      // Keep just the step label up to the first sentence break for readability.
      const concise = match[1].split(/\.\s+(?=[A-Z])/)[0]?.trim() ?? match[1].trim();
      unmappedSteps.push(concise);
    }
  }

  // Fallback for INVALID messages that mention a concrete cause (e.g. missing placeholder or source-step ref)
  if (isInvalid && rawQuestions.length === 0) {
    for (const segment of segments) {
      if (
        !isTechnicalNoise(segment)
        && !/^Unmapped step:/i.test(segment)
        && !/^Unresolved\b/i.test(segment)
      ) {
        rawQuestions.push(segment);
      }
    }
  }

  return {
    kind: isClarification ? "clarification" : isInvalid ? "invalid" : "other",
    questions: dedupeStrings(rawQuestions, 4),
    unmappedCount: unmappedSteps.length,
    unmappedSteps: dedupeStrings(unmappedSteps, 4),
    linkedCaseName: null,
  };
}

/**
 * Formats a test case run result into a concise, non-technical summary suitable
 * for QA reviewers, while keeping full technical diagnostics behind a
 * "Show detailed report" toggle.
 */
export function formatFriendlyCaseSummary(
  item: FriendlyCaseSummaryInput,
): FriendlyCaseSummary {
  const attempts = item.attempts ?? [];
  const attemptCount = attempts.length;
  const lastAttempt = attempts.at(-1);
  const actionCount = lastAttempt?.actions?.length ?? 0;
  const assertionCount = lastAttempt?.assertions?.length ?? 0;
  const passedAssertions =
    lastAttempt?.assertions?.filter((a) => a.status === "PASS").length ?? 0;

  const metaParts: string[] = [];
  if (attemptCount > 0) {
    metaParts.push(`${attemptCount} ${attemptCount === 1 ? "attempt" : "attempts"}`);
  }
  if (actionCount > 0) {
    metaParts.push(`${actionCount} ${actionCount === 1 ? "step" : "steps"}`);
  }
  if (assertionCount > 0) {
    metaParts.push(`${passedAssertions}/${assertionCount} checks passed`);
  }
  const meta = metaParts.length > 0 ? metaParts.join(" · ") : undefined;

  const hasRawDiagnostics = Boolean(
    item.remarks?.trim()
    || (item.actualResult?.trim() && item.actualResult.trim() !== "Not executed.")
    || attemptCount > 0,
  );

  // 1. PASS
  if (item.status === "PASS") {
    const turnCount = lastAttempt?.turns?.length ?? 0;
    const headline = item.passedAfterRetry
      ? "Passed after retrying a temporary failure."
      : turnCount > 0
        ? `All ${turnCount} conversation ${turnCount === 1 ? "turn" : "turns"} passed.`
        : "All checks passed.";
    return {
      heading: item.passedAfterRetry ? "Passed after retry" : "Passed",
      headline,
      highlights: [],
      friendlyActual: headline,
      hasDetailedReport: hasRawDiagnostics,
      ...(meta ? { meta } : {}),
    };
  }

  // 2. SKIPPED
  if (item.status === "SKIPPED") {
    const reason = item.remarks?.trim() || "This test case was skipped.";
    return {
      heading: "Skipped",
      headline: reason,
      highlights: [],
      friendlyActual: reason,
      hasDetailedReport: hasRawDiagnostics,
    };
  }

  // 3. BLOCKED (Clarification needed, conversion error, or linked case blocked)
  if (item.status === "BLOCKED") {
    const raw = item.remarks?.trim() || item.actualResult?.trim() || "";
    const parsed = parseBlockedSegments(raw);

    if (parsed.kind === "linked" && parsed.linkedCaseName) {
      const headline = `Skipped because linked case "${parsed.linkedCaseName}" did not pass in this run.`;
      return {
        heading: "Blocked by linked case",
        headline,
        highlights: [
          `Fix and re-run ${parsed.linkedCaseName} first, then run both cases together.`,
        ],
        friendlyActual: "Not run — waiting on linked submission case to pass.",
        hasDetailedReport: hasRawDiagnostics,
      };
    }

    if (parsed.kind === "invalid") {
      const headline =
        "This test case could not be converted into runnable steps automatically.";
      const highlights =
        parsed.questions.length > 0
          ? parsed.questions
          : [
              "Review the test steps for missing values, unfilled placeholders (like <TICKET_ID>), or ambiguous instructions, then re-run.",
            ];
      return {
        heading: "Needs step adjustment",
        headline,
        highlights,
        friendlyActual: "Not run — test steps could not be converted cleanly.",
        hasDetailedReport: hasRawDiagnostics,
      };
    }

    if (parsed.kind === "clarification") {
      const stepNote =
        parsed.unmappedCount > 0
          ? ` (${parsed.unmappedCount} ${parsed.unmappedCount === 1 ? "step needs" : "steps need"} clearer details)`
          : "";
      const headline = `Needs more detail in the test steps before it can run automatically${stepNote}.`;
      const highlights =
        parsed.questions.length > 0
          ? parsed.questions
          : parsed.unmappedSteps.length > 0
            ? parsed.unmappedSteps.map((s) => `Clarify step: ${s}`)
            : ["Add specific button/field labels, URLs, or expected text so the test can run without guessing."];

      return {
        heading: "Needs clarification before running",
        headline,
        highlights,
        friendlyActual: "Not run — waiting for clearer test steps.",
        hasDetailedReport: hasRawDiagnostics,
      };
    }

    // Generic BLOCKED (e.g. missing adapter or preflight guard)
    const fallback = raw
      ? humanizeTechnicalPhrase(raw.split("|")[0] ?? raw)
      : "This test case could not run because a prerequisite was not met.";
    return {
      heading: "Blocked",
      headline: fallback,
      highlights: [],
      friendlyActual: "Not run — prerequisite not met.",
      hasDetailedReport: hasRawDiagnostics,
    };
  }

  // 4. FLAKY (Passed after retry or inconsistent)
  if (item.status === "FLAKY") {
    const recovered =
      item.passedAfterRetry === true || lastAttempt?.status === "PASS";
    const nonPassing = attempts.find((a) => a.status !== "PASS");
    const reason = nonPassing?.failureReason
      ? humanizeTechnicalPhrase(nonPassing.failureReason.split("|")[0] ?? nonPassing.failureReason)
      : "";
    const headline = recovered
      ? "Passed on a retry after an earlier attempt failed."
      : "Produced inconsistent results across attempts.";
    return {
      heading: recovered ? "Passed after retry" : "Inconsistent result",
      headline,
      highlights: reason ? [`Earlier attempt issue: ${reason}`] : [],
      friendlyActual: headline,
      hasDetailedReport: hasRawDiagnostics,
      ...(meta ? { meta } : {}),
    };
  }

  // 5. ERROR or FAIL
  const plain = buildPlainLanguageCaseSummary({
    status: item.status,
    ...(item.remarks ? { remarks: item.remarks } : {}),
    ...(item.attempts ? { attempts: item.attempts } : {}),
  });
  const firstSegment = plain.split("|")[0]?.trim() ?? plain;
  const headline = humanizeTechnicalPhrase(firstSegment) || (
    item.status === "ERROR"
      ? "The test hit a technical error before it could finish."
      : "One or more expected checks did not match the page."
  );

  const highlights: string[] = [];
  const failingAssertions = (lastAttempt?.assertions ?? []).filter(
    (a) => a.status !== "PASS",
  );
  for (const assertion of failingAssertions) {
    const rawDetail =
      assertion.validation?.explanation || assertion.detail || "";
    const friendly = humanizeTechnicalPhrase(rawDetail);
    if (friendly && friendly.toLowerCase() !== headline.toLowerCase()) {
      highlights.push(friendly);
    }
  }
  const failingActions = (lastAttempt?.actions ?? []).filter(
    (a) => a.status !== "PASS",
  );
  for (const action of failingActions) {
    if (action.detail) {
      const friendly = humanizeTechnicalPhrase(action.detail);
      if (friendly && friendly.toLowerCase() !== headline.toLowerCase()) {
        highlights.push(friendly);
      }
    }
  }

  const friendlyActual =
    item.status === "ERROR"
      ? `Stopped due to an execution error${attemptCount > 1 ? ` across ${attemptCount} attempts` : ""}.`
      : assertionCount > 0
        ? `${passedAssertions} of ${assertionCount} ${assertionCount === 1 ? "check" : "checks"} passed${attemptCount > 1 ? ` (across ${attemptCount} attempts)` : ""}.`
        : "Did not match the expected result.";

  return {
    heading: item.status === "ERROR" ? "Execution error" : "Test failed",
    headline,
    highlights: dedupeStrings(highlights, 3),
    friendlyActual,
    hasDetailedReport: hasRawDiagnostics,
    ...(meta ? { meta } : {}),
  };
}
