# AIV-03 to AIV-05 Context

## Initiative Scope
- **Assigned:** AIV-03 (intent, confidence, entities), AIV-04 (multi-turn branches, context memory, repeated-question failure), AIV-05 (policy checks: greeting, data capture, fallback, handover, business hours, empty responses, language, tone).
- **Existing (do not modify):** AIV-01/AIV-02 implemented in `apps/worker/src/qa/matching.ts` and `apps/worker/src/qa/semantic.ts`.
- **Excluded:** AIV-06, auth/RBAC/review/certification changes, database migrations, frontend edits during Package 1A, and fixes to unrelated pre-existing worker test failures.

## Repository Anchors
- Branch: `jeh`
- Preserved uncommitted change: `apps/worker/src/execution/api-validation.ts` (`TS2379` optional-property compatibility fix).
- Existing conversation & evidence anchors:
  - `apps/worker/src/qa/contracts.ts` — shared case/turn & NLU capture contracts (`qa_case_versions.content` JSONB, `<= 50000` bytes).
  - `apps/worker/src/qa/nlu-validation.ts` — deterministic AIV-03 validator & outcome mapping.
  - `apps/worker/src/execution/nlu-capture.ts` — allowlisted HTTP JSON / WebSocket / DOM metadata capture adapter (`QA_NLU_CAPTURE_SOURCES`).
  - `apps/worker/src/execution/conversation-branching.ts` — AIV-04 deterministic branching engine & graph validator.
  - `apps/worker/src/execution/conversation-context.ts` — AIV-04 attempt-scoped context ledger & repeated-data-request classifier.
  - `apps/worker/src/qa/behavior-validation.ts` — AIV-05 deterministic-first behavioral & policy validation engine (8 behavior types, injectable clock, multi-signal language check, cached opt-in semantic evaluation).
  - `apps/worker/src/execution/results.ts` — `ConversationTurnResult`, `ConversationExecutionTrace`, `BehaviorValidationResult`, `scrubBehaviorValidationForPersistence`, `scrubTurnForPersistence`, `scrubConversationTraceForPersistence`, `AttemptResult`, `CaseResult`, `summarize`.
  - `apps/worker/src/execution/browser-conversation.ts` — unified multi-turn runner supporting linear, conditional branching, context ledger, multi-bubble collection, initial greeting checks, `empty_response` vs timeout distinction, AIV-03 capture/validation, and AIV-05 behavioral validation.
  - `apps/worker/src/execution/runner.ts` — execution orchestrator (`QA_NLU_CAPTURE_SOURCES`, `now`, `handoverEvidence`, `conversationTrace`, plain-language NLU/branch/context/behavior logs).
  - `apps/worker/src/workflow/workflow.ts` — `WorkflowInput["validation"]` pass-through (`nluCaptureSources`, `now`, `handoverEvidence`).
  - `apps/worker/src/execution/evidence.ts` — `redactEvidenceValue` and bounded log redaction helpers.
  - `apps/worker/src/qa/conversation-fields.ts` — text-field parser/editor serialization with non-positional `turn.id` / unique-input reconciliation and mismatch guards.
  - `src/modules/reviews/services/qa-workflow.ts` — `parseCaseContent` / `parseConversation` / `parseTurnNlu` + AIV-04 graph/slot/branch validation.
  - `src/modules/test-cases/services/qa-preparation.ts` — static branch-target check and `(+ NLU validation, branching, context check, behavior check)` assertion hints.
  - `src/modules/test-cases/services/case-editor-state.ts` — pure editor state persistence (`buildMaskedEditorState`, `buildOutgoingCaseContent`), turn reordering, dangling branch guards, draft validation, and drawer summary.
  - `src/modules/test-cases/components/conversation-builder-panel.tsx` & `behavior-check-editor.tsx` — structured Chat Builder UI (`Settings` + navigator + `Response` | `Intent` | `Context` | `Behavior` tabs).
  - `src/modules/test-cases/services/qa-case-import.ts` — preserves structured `content.conversation` on same-file re-import and reports `conversationConflicts` on changed inputs.
  - `src/modules/automation/services/qa-direct-runner.ts` — applies `scrubTurnForPersistence` and `scrubConversationTraceForPersistence` before JSONB persistence.

## Live Platform Environment Status
- `.env.local` and `apps/worker/.env` do **not** configure `QA_NLU_CAPTURE_SOURCES` or any authorized Zendesk/Cognigy NLU metadata endpoint.
- No live Haraya Bank chatbot conversation or undocumented payload inspection was performed. Live AIV-03 verification remains **pending**.

## Package 1B Protected Files
Preserved untouched: `api-validation.ts`, `matching.ts`, `semantic.ts`, frontend files, migrations, `package.json`.
