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
