import type { AttemptNumber } from "./attempt-policy.ts";
import type { StepStatus } from "./results.ts";
import type { ScreenshotMaskCategory } from "./screenshot-redaction.ts";
import type { MatchingMethod, QaThresholdBand, QaThresholdConfig } from "../qa/contracts.ts";

export interface ScreenshotEvidence {
  attempt: AttemptNumber;
  status: StepStatus;
  filename: string;
  sha256: string;
  maskedCategories?: ScreenshotMaskCategory[] | undefined;
}

export interface AssertionEvidence {
  method: MatchingMethod;
  expected: string;
  observed: string;
  explanation: string;
  /** Match / semantic similarity score from 0 to 100 when available. */
  score?: number | undefined;
  /** Approved reference answer that matched when multiple references are evaluated. */
  matchedAnswer?: string | undefined;
  /** AIV-06: threshold band that produced this verdict when semantic thresholds were applied. */
  thresholdBand?: QaThresholdBand | undefined;
  /** AIV-06: audited threshold snapshot active during evaluation. */
  appliedThresholds?: QaThresholdConfig | undefined;
  /** AIV-06: model identifier used for semantic evaluation. */
  modelVersion?: string | undefined;
}

export interface SemanticEvaluationResult {
  passed: boolean;
  reviewRequired: boolean;
  /** AIV-06: true specifically when the numeric score landed in the Needs Review band. */
  needsReview?: boolean | undefined;
  explanation: string;
  /** Similarity score from 0 to 100 when reported by the semantic evaluator. */
  score?: number | undefined;
  /** Approved reference answer that best matched the observed reply. */
  matchedAnswer?: string | undefined;
  /** AIV-06: threshold band ("pass" | "needs_review" | "fail"). */
  thresholdBand?: QaThresholdBand | undefined;
  /** AIV-06: audited threshold snapshot active during evaluation. */
  appliedThresholds?: QaThresholdConfig | undefined;
  /** AIV-06: model identifier used for semantic evaluation. */
  modelVersion?: string | undefined;
}

export interface MatchEvaluation {
  passed: boolean;
  score: number;
  explanation: string;
}

export type SemanticEvaluator = (
  expected: string | readonly string[],
  observed: string,
) => Promise<SemanticEvaluationResult>;
