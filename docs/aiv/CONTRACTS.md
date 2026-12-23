# AIV Contracts

## Locked AIV-03 Contracts (Implemented in Package 1A)

### `apps/worker/src/qa/contracts.ts`
- `nluMetadataPolicies = ["optional", "required"] as const` -> `NluMetadataPolicy`
- `nluCheckFields = ["intent", "confidence", "entity"] as const` -> `NluCheckField`
- `nluCheckStatuses = ["PASS", "FAIL", "UNAVAILABLE"] as const` -> `NluCheckStatus`
- `nluValidationStatuses = ["PASS", "FAIL", "UNAVAILABLE"] as const` -> `NluValidationStatus`
- `NluEntityExpectationValue`: `string | readonly string[] | { values?: readonly string[] | undefined; presenceOnly?: boolean | undefined; sensitive?: boolean | undefined }`
- `NluExpectation`: `{ intent?: string | undefined; minConfidence?: number | undefined; entities?: Record<string, NluEntityExpectationValue> | undefined; metadataPolicy?: NluMetadataPolicy | undefined }`
- `PlatformNluSnapshot`: `{ source?: string | undefined; intent?: string | null | undefined; confidence?: number | null | undefined; entities?: Record<string, string | readonly string[] | null | undefined> | null | undefined; unavailableReason?: string | undefined }`
- `NluCheckOutcome`: `{ field: NluCheckField; entityName?: string | undefined; status: NluCheckStatus; expected: string; observed: string | null; reason: string }`
- `NluValidationResult`: `{ status: NluValidationStatus; metadataPolicy: NluMetadataPolicy; metadataAvailable: boolean; hardFailure: boolean; requiresReview: boolean; source?: string | undefined; observedIntent?: string | null | undefined; observedConfidence?: number | null | undefined; checks: NluCheckOutcome[]; summary: string }`
- `ConversationTurn.nlu?: NluExpectation | undefined` (additive, optional)

### `apps/worker/src/execution/results.ts`
- `ConversationTurnResult.nluValidation?: NluValidationResult | undefined` (additive, optional)

### `apps/worker/src/qa/contracts.ts` (Package 1B Capture Contracts)
- `nluCaptureSourceTypes = ["http_json", "websocket", "dom"] as const` -> `NluCaptureSourceType`
- `nluConfidenceScales = ["0_1", "0_100"] as const` -> `NluConfidenceScale`
- `NluFieldPaths`: `{ intentPath?, confidencePath?, entitiesPath?, conversationIdPath?, turnIdPath?, utterancePath? }` (all allowlisted prototype-safe dot paths)
- `NluCaptureSourceConfig`: `{ id, type, origin?, urlPathPrefix?, domSelector?, domAttribute?, confidenceScale, paths, captureWindowMs?, maxPayloadBytes? }`

### `apps/worker/src/qa/nlu-validation.ts`
- `NluExecutionDirective`: `"PASS" | "FAIL" | "BLOCKED_REVIEW" | "UNAVAILABLE_OPTIONAL" | "NOT_CONFIGURED"`
- `NluExecutionMapping`: `{ directive, failsTurn, blocksTurn, countsAsPass, summary }`
- `hasNluExpectation`, `normalizeIntentName`, `isValidConfidenceScore`, `validateTurnNlu`, `mapNluOutcomeToExecutionVerdict`

## Check-Level vs. Execution-Level Mapping (For Package 1B Integration)

| `NluValidationResult.status` | `metadataPolicy` | `hardFailure` | `requiresReview` | `directive` | Package 1B Turn Effect |
| --- | --- | --- | --- | --- | --- |
| `null` (no config) | n/a | n/a | n/a | `NOT_CONFIGURED` | Existing behavior unchanged |
| `FAIL` | either | `true` | `false` | `FAIL` | Turn `FAIL` (overrides semantic pass; never downgraded by partial `UNAVAILABLE`) |
| `UNAVAILABLE` | `required` | `false` | `true` | `BLOCKED_REVIEW` | Turn `REVIEW` (`runtime.reviewRequired = true` -> `qaOutcome` `BLOCKED`) |
| `UNAVAILABLE` | `optional` | `false` | `false` | `UNAVAILABLE_OPTIONAL` | Recorded explicitly as `UNAVAILABLE`; not counted as passed; does not fail/block alone |
| `PASS` | either | `false` | `false` | `PASS` | NLU checks pass; other turn assertions still apply |

## Verified Parser Compatibility Findings (Resolved in Package 1B)
- `src/modules/reviews/services/qa-workflow.ts` (`parseConversation` + `parseTurnNlu`): now validates and preserves optional `turn.nlu` (intent, `0..1` `minConfidence`, `metadataPolicy`, up to 25 entities, inline credential rejection).
- `apps/worker/src/qa/conversation-fields.ts` (`resolveBrowserConversation` & `parseEditableChatDraft` + `hasStructuredTurnNlu`): now preserves `turn.nlu` when turn count matches and **throws explicitly** in `resolveBrowserConversation` if legacy text fields change turn count on a case with structured `turn.nlu`.
- `src/modules/test-cases/services/qa-preparation.ts`: appends `(+ NLU validation)` on prepared turn assertions that have `turn.nlu`; legacy turns are unchanged.
- `apps/worker/src/execution/results.ts` (`scrubTurnForPersistence`) + `src/modules/automation/services/qa-direct-runner.ts`: scrubs text fields inside `attempt.turns` and `turn.nluValidation` while preserving structured fields across JSONB persistence.
- `apps/worker/src/execution/nlu-capture.ts`: `DEFAULT_NLU_CAPTURE_WINDOW_MS`, `MAX_NLU_CAPTURE_WINDOW_MS`, `DEFAULT_NLU_MAX_PAYLOAD_BYTES`, `MAX_NLU_PAYLOAD_BYTES`, `TurnNluCaptureContext`, `NluExtractionResult`, `TurnNluCaptureSession`, `parseNluCaptureSourcesFromEnv`, `normalizeConfidenceForScale`, `extractSnapshotFromPayload`, `createTurnNluCaptureSession`.
- `apps/worker/src/execution/browser-conversation.ts`: `formatTurnNluSummary`, optional `allowedOrigins` / `nluCaptureSources` on `runBrowserConversation`.
- `apps/worker/src/execution/runner.ts` / `workflow.ts`: optional `nluCaptureSources` on `RunnerOptions` / `WorkflowInput["validation"]`, parsed from `QA_NLU_CAPTURE_SOURCES` when set.

---

## Locked AIV-04 Contracts (Implemented in Package 2)

### `apps/worker/src/qa/contracts.ts`
- `conversationBranchEndTarget = "__END__"`, `maxExecutedConversationTurns = 20`
- `branchMatchMethods = ["exact", "contains", "keyword", "regex"]` -> `BranchMatchMethod`
- `branchAmbiguityPolicies = ["priority", "review", "fail"]` -> `BranchAmbiguityPolicy`
- `contextValidationPolicies = ["required", "optional"]` -> `ContextValidationPolicy`
- `contextCheckStatuses = ["PASS", "FAIL", "REVIEW", "NOT_CONFIGURED"]` -> `ContextCheckStatus`
- `repeatedRequestClassifications = ["PROHIBITED_REPEAT", "LEGITIMATE_CONFIRMATION", "PERMITTED_REVERIFICATION", "DIFFERENT_SLOT", "AMBIGUOUS", "NONE"]` -> `RepeatedRequestClassification`
- `ConversationBranchCondition`: `{ replyMatch?: { method: BranchMatchMethod; expected: string }; nluIntent?: string }`
- `ConversationBranchRule`: `{ id?, when, nextTurnId, priority? }`
- `ConversationContextSlotDefinition`: `{ name, aliases?, requestPatterns?, sensitive?, allowReverification? }`
- `ConversationContextSupply`: `{ slot, value, update?, sensitive? }`
- `ConversationContextValidationConfig`: `{ detectRepeatedRequests?, policy?, allowReverificationSlots?, useSemanticForAmbiguous? }`
- Additive `ConversationTurn` fields: `id?`, `branches?`, `defaultNextTurnId?`, `branchAmbiguityPolicy?`, `suppliesContext?`, `contextValidation?`
- Additive `BrowserConversation` fields: `startTurnId?`, `maxExecutedTurns?`, `contextSlots?`, `contextValidation?`, `multiBubbleSettleMs?`

### `apps/worker/src/execution/results.ts`
- `ConversationBranchOutcome`, `ConversationContextSlotSnapshot`, `RepeatedRequestFinding`, `ConversationContextValidationResult`, `ConversationExecutionTrace`
- Additive `ConversationTurnResult` fields: `turnId?`, `branchDecision?`, `contextValidation?`
- Additive `AttemptResult` field: `conversationTrace?`
- Helpers: `scrubContextSlotSnapshot`, `scrubConversationTraceForPersistence`, updated `scrubTurnForPersistence`

---

## Locked AIV-05 Contracts (Implemented in Package 3)

### `apps/worker/src/qa/contracts.ts`
- `behaviorCheckTypes = ["greeting", "data_capture", "fallback", "handover", "business_hours", "empty_response", "language", "tone"]` -> `BehaviorCheckType`
- `behaviorCheckPolicies = ["required", "optional"]` -> `BehaviorCheckPolicy`
- `behaviorCheckStatuses = ["PASS", "FAIL", "REVIEW", "UNAVAILABLE"]` -> `BehaviorCheckStatus`
- `behaviorValidationMethods = ["exact", "contains", "keyword", "regex", "semantic", "deterministic", "hybrid"]` -> `BehaviorValidationMethod`
- `handoverExpectationModes = ["offer", "request", "confirmed_transfer"]` -> `HandoverExpectationMode`
- `behaviorDaysOfWeek = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]` -> `BehaviorDayOfWeek`
- `BusinessHoursWindow`, `BusinessHoursScheduleConfig`, `HandoverPlatformEvidence`, `BehaviorCheckConfig`
- Additive `ConversationTurn.behaviorChecks?: BehaviorCheckConfig[] | undefined`
- Additive `BrowserConversation.behaviorChecks?: BehaviorCheckConfig[] | undefined`

### `apps/worker/src/execution/results.ts`
- `BehaviorCheckOutcome`, `BehaviorValidationResult`, `scrubBehaviorValidationForPersistence`
- Additive `ConversationTurnResult.behaviorValidation?: BehaviorValidationResult | undefined`
- Additive `ConversationExecutionTrace.initialGreetingValidation?: BehaviorValidationResult | undefined`

---

## Locked AUTO-1A Contracts (Implemented)

### `apps/worker/src/qa/contracts.ts`
- `automationReadinessStatuses = ["auto_ready", "auto_ready_with_warnings", "needs_human_input", "unsupported_or_unavailable", "invalid"]` -> `AutomationReadinessStatus`
- `configProvenanceSources = ["system_safeguard", "manual_override", "explicit_workbook", "project_policy", "auto_derived"]` -> `ConfigProvenanceSource`
- `ConfigFieldOrigin`, `CaseAnalysisRequirement`, `ExtractedCustomerDetail`, `DerivedRecallAssertion`, `ProjectQaPolicy`, `CaseAnalysisSummary`
- Additive `BrowserConversation.disabledAutoBehaviorChecks?: BehaviorCheckType[] | undefined` (cannot disable `empty_response`)

### `apps/worker/src/qa/case-analyzer.ts`
- `DETERMINISTIC_ANALYZER_VERSION = "auto-1a.v1"`
- `AnalyzeConversationCaseInput`, `analyzeConversationCase`, `resolveAvailableNluSourcesForUrl`

### `src/modules/reviews/services/qa-workflow.ts` & `src/modules/test-cases/services/qa-preparation.ts`
- Re-exported AUTO-1A constants/types; additive `CasePreparation.readiness?` and `CasePreparation.analysis?`
- Optional 4th parameter `options?: PrepareLibraryCasesOptions` (`{ projectPolicy?: ProjectQaPolicy }`)

---

## Proposed AUTO-1E Contracts — Automatic Intent Alignment Evaluation (NOT IMPLEMENTED YET)

> **Status:** Proposed only. Do not modify teammate-owned AIV-01/02/06 (`semantic.ts`, `matching.ts`, `conversion/`) without coordination and approval.

### Three Independent Scores (Never Combined)
1. `analysisConfidence` (0..100, AUTO-1B): confidence in interpreting test case requirements.
2. `nativeNluConfidence` (0..1, AIV-03): actual confidence reported by the chatbot platform.
3. `intentAlignmentScore` (0..100, AUTO-1E): AI-assisted evaluation of whether the chatbot reply addresses the expected customer intent (NOT a native NLU score or calibrated probability).

### Proposed Types
```ts
export type IntentAlignmentDecision = "aligned" | "misaligned" | "uncertain";

export interface IntentAlignmentExpectation {
  expectedIntentSummary: string;
  source: "explicit_workbook" | "auto_derived" | "manual_override";
  alignedThreshold: number; // default proposed aligned w/ AIV-06 review
  misalignedThreshold: number;
  required?: boolean | undefined;
}

export interface IntentAlignmentResult {
  decision: IntentAlignmentDecision;
  intentAlignmentScore?: number | undefined; // 0..100, never labeled native NLU
  reason: string;
  evaluatorModel?: string | undefined;
  reusedSemanticEvaluation: boolean;
  requiresReview: boolean;
  hardFailure: boolean;
}
```

### Reuse & Integration Points
- Reuse existing `SemanticEvaluator` (`apps/worker/src/qa/matching.ts` / `apps/worker/src/qa/semantic.ts`) where feasible — do **not** run a duplicate OpenAI call when AIV-02 already evaluates equivalent intent/expected-reply criteria.
- Log runtime calls under existing `"Automation planning"` AI usage category.
- Coordinate thresholds, uncertainty bands, repeatability, and override policies with **AIV-06** and QA Technical Requirements before implementation.
- Must **never** bypass or substitute for required AIV-03 native NLU validation.

### Proposed Acceptance Criteria (AUTO-1E)
- Distinguishes `analysisConfidence`, `nativeNluConfidence`, and `intentAlignmentScore` in all payloads, logs, and UI.
- Reuses AIV-02 semantic result when equivalent (0 duplicate AI calls).
- Routes uncertain band scores to `REVIEW` (`Needs Review`) and clear mismatches to `FAIL` with plain-language reasons.
- Never bypasses required native NLU checks or weakens explicit workbook assertions.
- Verified repeatability across repeated fixture runs and tracked against AIV-06 thresholds.


## DEF-02 Auto Failure Classification & Stage 2–3 Contracts (2026-12-22)
- `apps/worker/src/qa/contracts.ts`: `FailureCategory`, `failureClassificationSources`, `FailureClassificationSource`, `AttemptFailureClassification`, `AutoFailureClassification`, `FailureClassificationOverrideRecord`.
- `apps/worker/src/execution/results.ts`: `CaseResult.autoFailureClassification?: AutoFailureClassification | undefined`.
- `src/modules/automation/services/failure-classification.ts`: `ResolvedFailureClassification`, `resolveCaseFailureClassification`, `buildEffectiveClassificationMap`.
- `apps/worker/src/excel-update/conversation-log.ts`: `AI_VALIDATION_SHEET_NAME = "AI Validation"` with 19 approved columns (`A1:S1`).
- `src/modules/automation/services/qa-workbook-export.ts`: `ExportableRunCase` extended additively with `attempts?`, `autoFailureClassification?`, `overrideRecord?`; enforces 4-sheet conversational / 3-sheet non-chat order and `"Failure Classification"` sheet naming.
- `supabase/migrations/20261222000002_auto_failure_classification_metadata.sql`: Additive migration proposal (not applied remotely).
