# Section 3 — Playwright Execution Contract (v4)

This is the fixed boundary between Section 2 (Data Conversion) and Section 3 (Playwright Execution). Section 3 must consume this contract; it must not reinterpret raw Excel cells or ask the AI planner to regenerate actions during execution.

## 1. File contract

Data Conversion writes `<name>.playwright-instructions.json` with:

- `version: 4`
- `contract: "qa-playwright-execution-v4"`
- `executionRules`
- `testCases`, containing **READY cases only**

The complete JSON is validated by `PlaywrightInstructionFileSchema` before writing. Section 3 must validate it again and reject any unknown contract version.

Companion files:

- `.conversion-report.json`: counts and per-case status, required adapters, blockers, and source traceability.
- `.qa-clarifications.json`: every processed case that is not READY, including its unresolved requirements and questions.

## 2. Test-case fields

Every READY test case contains:

- `testCaseId`, `sourceSheet`, `sourceRow`: immutable traceability keys for Excel Update.
- `channel`, `actorRole`, `scenario`: source context.
- `preCondition`: source preconditions retained for setup/review; Section 3 must not silently invent missing setup steps.
- `sourceTestSteps`: original Test Steps retained for traceability only. Section 3 executes the structured `actions` array, not this raw text.
- `executionProfile.mode`: `browser`, `conversation`, or `hybrid`.
- `executionProfile.conversationTransport`: `webrtc`, `text`, or `null`.
- `actions`: ordered actions generated only from Test Steps.
- `assertions`: measurable browser, transcript, or external assertions.
- `verificationRequirements`: always empty for READY cases. Any unresolved requirement blocks inclusion in this file.
- `requiredAdapters`: adapters Section 3 must preflight before execution.
- `sourceStep` on actions: required traceability metadata preserving the exact source test step; it does not replace the required human-readable `description`. Assertions may omit `sourceStep` when they are derived directly from Expected Output.
- `mappingSource` on actions/assertions: `DETERMINISTIC` or `AI`; audit metadata only and does not affect execution routing.
- `defaultAssertionApplied: false`: conversion never invents a passing assertion.

## 3. Action routing

| Action | Adapter | Required behavior |
|---|---|---|
| `navigate`, `click`, `fill`, `select`, `check`, `uncheck`, `press`, `hover`, `waitFor` | `playwright` | Execute the supplied browser action and locator/value. |
| `sendMessage` | `conversation` | Send the exact message through the declared `transport` (`webrtc` or `text`). |
| `expectResponse` | `conversation` | Match literal response text only when the source specifies literal wording. |
| `unsupported` | none | Must never appear in a READY test case. |

### Conversation session lifecycle

For a case with `executionProfile.mode` of `conversation` or `hybrid`, the conversation adapter must:

1. `startSession({ testCaseId, channel, actorRole, transport })` before the first conversation action.
2. Execute each `sendMessage` in array order using its declared transport.
3. Expose a timestamped transcript with speaker/role and message content for assertions.
4. Expose a runtime `conversationId`/interaction ID when the transport provides one. Store it in attempt-scoped runtime context; never synthesize it.
5. `endSession()` in a `finally` path, including failed attempts.

The WebRTC conversation adapter is Playwright-backed: it owns the application-specific browser session, WebRTC setup, browser controls, credentials, and transport details. A WebRTC case therefore requires both `conversation` and `playwright`. Conversion intentionally does not invent those values. If the adapter cannot establish the required session, the attempt is `CANNOT RUN`.

## 4. Assertion routing

| Assertion | Adapter | Evaluation |
|---|---|---|
| `visible`, `hidden`, `text`, `url`, `enabled`, `disabled`, `value` | `playwright` | Browser/UI state. |
| `conversationResponse` | `conversation` | Literal transcript matching (`contains` or `exact`). |
| `conversationBehavior` | `semantic_evaluator` + `conversation` | Evaluate `expectedBehavior`, `passCriteria`, and `failCriteria` against the captured transcript. Save evaluator decision, rationale, and evidence reference. |
| `external` with `target: zendesk_api` | `zendesk_api` | Verify the specified resource using the supplied correlation/field/value. |
| `external` with `target: cognigy_api` | `cognigy_api` | Verify the specified interaction/event using the supplied correlation/field/value. |

A semantic transcript assertion can verify that the bot does not treat a representative as the owner or disclose protected MIC status. It cannot prove that no protected backend lookup occurred. That requires authoritative Cognigy/backend evidence.

A bot saying it will transfer a caller does not prove that a live-agent handover occurred. Handover must be verified through an authoritative Cognigy/WebRTC event or interaction state.

## 5. Adapter preflight

Before the first attempt, Section 3 must resolve every entry in `requiredAdapters`:

- `playwright`
- `conversation`
- `semantic_evaluator`
- `zendesk_api`
- `cognigy_api`

The adapter registry may expose only the adapters configured for the deployment. If any required adapter is missing, unconfigured, or unhealthy, do not partially execute the test. Mark it `CANNOT RUN` and record the exact adapter/preflight error.

`semantic_evaluator` is a separate capability even if implemented using the same OpenAI client as the planner. It must return a structured pass/fail decision and rationale; a free-form model response is not an assertion result.

## 6. Execution attempt and result contract

Section 3 should persist, at minimum:

```ts
 type AttemptResult = {
   testCaseId: string;
   sourceSheet: string;
   sourceRow: number;
   attempt: 1 | 2 | 3 | 4;
   startedAt: string;
   finishedAt: string;
   status: "PASS" | "FAIL" | "ERROR";
   actions: Array<{ index: number; status: "PASS" | "FAIL" | "ERROR"; detail: string }>;
   assertions: Array<{ index: number; status: "PASS" | "FAIL" | "ERROR"; detail: string; evidence?: string }>;
   runtime: { conversationId?: string; ticketId?: string; [key: string]: unknown };
   errors: string[];
 };
```

Runtime IDs such as conversation IDs and ticket IDs must be captured from actual adapter responses and remain scoped to the attempt. They must never be fabricated or inserted back into the conversion instructions.

The maximum is **three total attempts**, including the initial attempt and up to two retries after assertion failures. Stop when the case passes or an attempt returns an execution error.

- A first-attempt pass: `PASS`.
- Three failing attempts: `FAIL`.
- A pass after one or more assertion failures: `FLAKY`.
- Any execution/adapter error: `CANNOT RUN`.

An assertion failure is a `FAIL`, not an infrastructure error. A missing adapter, failed session initialization, timeout caused by infrastructure, or adapter exception is an `ERROR` at attempt level and produces `CANNOT RUN` at case level.

## 7. Conversion status versus execution status

- Conversion `READY`: complete plan; Section 3 may execute after adapter preflight.
- Conversion `NEEDS_CLARIFICATION`: missing source data, locator, transport, correlation, evidence mechanism, or expected value. Never execute.
- Conversion `UNSUPPORTED`: genuinely unsupported action capability. Never execute.
- Conversion `INVALID`: the AI planner returned malformed JSON or a plan that failed the canonical planner schema. Never execute.
- Conversion `CONVERSION_ERROR`: the AI service, configuration, or infrastructure prevented conversion from completing, or the conversion implementation could not assemble a valid instruction record. This is not a source-data clarification and must be retried after the operational or implementation issue is resolved. Never execute.

Execution result statuses (`PASS`, `FAIL`, `FLAKY`, `CANNOT RUN`) are separate from conversion statuses.

## 8. Section 4 handoff

Every attempt and final result must preserve `testCaseId`, `sourceSheet`, and `sourceRow`. Section 4 Excel Update uses these keys to update the original test case row; it must not rely on row ordering or scenario text matching.

## Section 2 conversion strategy note

The conversion stage now follows a deterministic-first strategy. Rule-based mappings are attempted before AI. AI is only used for source steps or expected outcomes that cannot be mapped safely by deterministic rules, and already mapped steps are excluded from the AI request. The Section 3 v4 execution contract and READY-only execution gate remain unchanged. The conversion report records AI usage for auditability.

## Mapping provenance metadata (additive v4 field)

Every action and assertion generated by the current Section 2 implementation includes `mappingSource`:

- `DETERMINISTIC`: generated by a predefined rule using explicit source content.
- `AI`: generated or interpreted by the AI fallback.

This is audit metadata. It does not change execution order, adapter routing, or assertion semantics. Section 3 may retain it in evidence/reporting or ignore it for execution. Every executable action must also include `sourceStep`; assertions may be derived from Expected Output and therefore may omit `sourceStep`.

The conversion report's `aiUsage` section reports planner invocations, AI-generated actions/assertions, unresolved steps sent to AI, and deterministic step dispositions. `aiCalls` is retained as a compatibility alias for `aiPlannerInvocations`; neither field estimates tokens or billing.
