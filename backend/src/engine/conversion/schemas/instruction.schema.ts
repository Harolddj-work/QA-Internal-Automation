import { z } from "zod";
import { MAX_ATTEMPTS, MAX_RECORDED_ATTEMPTS } from "../../execution/attempt-policy.ts";
import { PlannerResultSchema } from "../types/conversion.types.ts";

export const PipelineCaseSchema = z.object({
  sourceFile: z.string().optional(),
  sourceSheet: z.string().trim().min(1),
  sourceRow: z.number().int().positive(),
  testCaseId: z.string().trim().min(1),
  sourceCaseId: z.string().optional(),
  channel: z.string().nullable().optional(),
  actorRole: z.string().nullable().optional(),
  testScenario: z.string().nullable().optional(),
  preCondition: z.string().nullable().optional(),
  testData: z.string().nullable().optional(),
  testSteps: z.string().nullable().optional(),
  expectedOutput: z.string().nullable().optional(),
  originalStatus: z.string().nullable().optional(),
  classification: z.enum(["SKIPPED_ALREADY_PASSED", "READY_FOR_PLANNING", "NEEDS_MANUAL_REVIEW"]),
  issues: z.array(z.object({ code: z.string(), message: z.string(), field: z.string().optional() })).optional(),
});

export const PipelineInputSchema = z.object({
  inputFile: z.string().optional(),
  processedAt: z.string().optional(),
  totalTestCases: z.number().optional(),
  readyForPlanning: z.number().optional(),
  cases: z.array(PipelineCaseSchema),
});

export const ExecutionProfileSchema = z.object({
  mode: z.enum(["browser", "conversation", "hybrid"]),
  conversationTransport: z.enum(["webrtc", "text"]).nullable(),
}).strict();

export const InstructionCaseSchema = z.object({
  testCaseId: z.string().trim().min(1),
  sourceSheet: z.string().trim().min(1),
  sourceRow: z.number().int().positive(),
  channel: z.string().nullable(),
  actorRole: z.string().nullable(),
  scenario: z.string().nullable(),
  preCondition: z.string().nullable(),
  sourceTestSteps: z.string(),
  executionProfile: ExecutionProfileSchema,
  status: z.enum(["READY", "NEEDS_CLARIFICATION", "UNSUPPORTED", "INVALID", "CONVERSION_ERROR"]),
  actions: PlannerResultSchema.shape.actions,
  assertions: PlannerResultSchema.shape.assertions,
  verificationRequirements: PlannerResultSchema.shape.verificationRequirements,
  unmappableSteps: PlannerResultSchema.shape.unmappableSteps,
  clarificationQuestions: z.array(z.string()),
  notes: z.array(z.string()),
  defaultAssertionApplied: z.literal(false),
  requiredAdapters: z.array(z.enum(["playwright", "conversation", "semantic_evaluator", "zendesk_api", "cognigy_api"])),
});

export const PlaywrightInstructionFileSchema = z.object({
  version: z.literal(4),
  contract: z.literal("qa-playwright-execution-v4"),
  generatedAt: z.string().datetime(),
  executionRules: z.object({
    executeOnlyStatus: z.literal("READY"),
    maxAttempts: z.literal([MAX_ATTEMPTS, MAX_RECORDED_ATTEMPTS]),
    stopAfter: z.tuple([z.literal("PASS"), z.literal("ERROR")]).optional(),
    resultClassification: z.object({
      allPass: z.literal("PASS"),
      allFail: z.literal("FAIL"),
      mixedPassFail: z.literal("FLAKY"),
      executionError: z.literal("CANNOT RUN"),
    }).strict(),
    adapterPreflight: z.literal("All required adapters must be available before an attempt starts."),
    actionOrder: z.literal("Sequential; preserve array order."),
    evidencePolicy: z.literal("Record evidence and runtime correlation IDs per attempt; never invent values."),
  }).strict(),
  testCases: z.array(InstructionCaseSchema.extend({ status: z.literal("READY") })),
}).strict();
