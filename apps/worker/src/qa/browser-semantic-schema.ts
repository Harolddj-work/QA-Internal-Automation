import { z } from "zod";

export const browserSemanticMethods = [
  "exact",
  "contains",
  "keyword",
  "regex",
  "semantic",
  "hybrid",
] as const;
export type BrowserSemanticMethod = (typeof browserSemanticMethods)[number];

const SemanticLocatorSchema = z.strictObject({
  strategy: z.enum(["css", "role", "label", "text", "testId"]),
  value: z.string().trim().min(1).max(300),
  name: z.string().trim().min(1).max(200).optional(),
  exact: z.boolean().optional(),
  scope: z.string().trim().min(1).max(300).optional(),
});

const SemanticThresholdsSchema = z
  .strictObject({
    passMin: z.number().int().min(1).max(100),
    reviewMin: z.number().int().min(0).max(99),
    /** Explicitly false until formal QA calibration (>= 100 labeled samples per AIV-06/07). */
    calibrated: z.boolean().default(false),
  })
  .refine(
    (t) => t.reviewMin < t.passMin,
    "Invalid semantic thresholds: reviewMin must be strictly less than passMin.",
  );

export const CaseSemanticEvaluationConfigSchema = z
  .strictObject({
    enabled: z.boolean().default(true),
    locator: SemanticLocatorSchema,
    method: z.enum(browserSemanticMethods).default("hybrid"),
    referenceAnswer: z.string().trim().max(4000).optional(),
    requiredFacts: z.array(z.string().trim().min(1).max(200)).max(15).optional(),
    forbiddenClaims: z.array(z.string().trim().min(1).max(200)).max(15).optional(),
    requiredKeywords: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    forbiddenKeywords: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    expectedLanguage: z.enum(["en", "ms", "any"]).optional(),
    criteria: z.string().trim().max(500).optional(),
    groundingSource: z.string().trim().max(2000).optional(),
    maxCaptureChars: z.number().int().min(64).max(4000).default(2000),
    thresholds: SemanticThresholdsSchema.optional(),
  })
  .refine(
    (cfg) =>
      !cfg.enabled
      || cfg.method === "keyword"
      || cfg.method === "regex"
      || Boolean(cfg.referenceAnswer?.trim())
      || Boolean(cfg.requiredFacts?.length),
    "Semantic evaluation requires a referenceAnswer or requiredFacts.",
  );

export type CaseSemanticEvaluationConfig = z.infer<typeof CaseSemanticEvaluationConfigSchema>;

export function parseSemanticEvaluationConfig(value: unknown): CaseSemanticEvaluationConfig {
  const parsed = CaseSemanticEvaluationConfigSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(
      `Invalid semantic evaluation configuration${issue?.path.length ? ` at ${issue.path.join(".")}` : ""}: ${issue?.message ?? "check locator, method, referenceAnswer, and thresholds."}`,
    );
  }
  return parsed.data;
}
