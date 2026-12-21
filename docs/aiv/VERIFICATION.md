# AIV Verification Log

## Pre-Implementation Baseline (Package 1A)
Command: `npm.cmd run test:execution --workspace=apps/worker`
Result: **107 tests | 99 pass | 8 fail | 0 cancelled | 0 skipped | 28,412 ms** (exit code 1)

| Test File | Failed Tests | Pre-Existing Cause |
| --- | --- | --- |
| `browser.integration.test.ts` | 4 | `ReferenceError: __name is not defined` in `screenshots.ts` lines 40/140 under `tsx`/esbuild, plus cascading missing screenshot assertion. |
| `project-environment.test.ts` | 2 | Expects `/approved-origin policy/` and `PASS`; receives sanitized setup error message. |
| `qa-workflow.test.ts` | 2 | Expects `/ended on a verification challenge/` (receives screenshot withheld message) and screenshot count `[3]` vs `[]`. |

These 8 failures are pre-existing and out of scope for Packages 1A and 1B.

## Package 1A Post-Implementation Verification
- `nlu-validation.test.ts` + `browser-conversation.test.ts` + `message-match.test.ts` + `results.test.ts`: **56/56 pass**
- `qa-case-library.test.ts` + `qa-preparation.test.ts`: **22/22 pass**
- Worker `tsc --noEmit` & root `npm run typecheck`: **0 errors**

## Package 1B Post-Implementation Verification

| Command | Result | Exit Code |
| --- | --- | --- |
| `npx.cmd tsx --test apps/worker/src/execution/tests/nlu-capture.test.ts` (Agent 02) | **12/12 pass** (6 suites) | 0 |
| `npx.cmd tsx --test apps/worker/src/execution/tests/nlu-execution-integration.test.ts apps/worker/src/execution/tests/browser-conversation.test.ts` (Agent 03) | **14/14 pass** | 0 |
| `npx.cmd tsx --test apps/worker/src/execution/tests/nlu-validation.test.ts apps/worker/src/execution/tests/nlu-capture.test.ts apps/worker/src/execution/tests/nlu-execution-integration.test.ts apps/worker/src/execution/tests/browser-conversation.test.ts apps/worker/src/execution/tests/message-match.test.ts apps/worker/src/execution/tests/results.test.ts` | **76/76 pass** (17,481 ms) | 0 |
| `npx.cmd tsx --test src/modules/test-cases/__tests__/aiv03-config-preservation.test.ts src/modules/test-cases/__tests__/qa-case-library.test.ts src/modules/test-cases/__tests__/qa-preparation.test.ts` | **28/28 pass** (4,450 ms) | 0 |
| `npx.cmd tsc --noEmit -p apps/worker/tsconfig.json` | Pass (0 errors) | 0 |
| `npm.cmd run typecheck` | Pass (0 errors) | 0 |

### Verification Classification
- **Implemented & Fixture-Verified (1B):** Config preservation, `nlu-validation.ts`, `nlu-capture.ts` (HTTP JSON / WebSocket / DOM), `browser-conversation.ts` / `runner.ts` / `workflow.ts` integration, plain-language run logs, and JSONB persistence scrubbing (`execution-results.json` + `scrubTurnForPersistence`).
- **Live-Verified (1B):** **None.** No authorized `QA_NLU_CAPTURE_SOURCES` or Haraya Bank Zendesk/Cognigy NLU metadata endpoint is currently configured in `.env.local` or `apps/worker/.env`.
- **Full suite note:** Full `test:execution` was not re-run; the 8/107 baseline failures remain known and untouched, and **0 newly introduced failures** occurred in targeted suites.

## Package 2 Post-Implementation Verification

| Command | Result | Exit Code |
| --- | --- | --- |
| `npx.cmd tsx --test apps/worker/src/execution/tests/conversation-multiturn.test.ts apps/worker/src/execution/tests/browser-conversation.test.ts apps/worker/src/execution/tests/nlu-execution-integration.test.ts` (Agent 03) | **28/28 pass** | 0 |
| `npx.cmd tsx --test apps/worker/src/execution/tests/conversation-multiturn.test.ts apps/worker/src/execution/tests/nlu-validation.test.ts apps/worker/src/execution/tests/nlu-capture.test.ts apps/worker/src/execution/tests/nlu-execution-integration.test.ts apps/worker/src/execution/tests/browser-conversation.test.ts apps/worker/src/execution/tests/message-match.test.ts apps/worker/src/execution/tests/results.test.ts` | **90/90 pass** (23,499 ms) | 0 |
| `npx.cmd tsx --test src/modules/test-cases/__tests__/aiv04-config-preservation.test.ts src/modules/test-cases/__tests__/aiv03-config-preservation.test.ts src/modules/test-cases/__tests__/qa-case-library.test.ts src/modules/test-cases/__tests__/qa-preparation.test.ts` | **34/34 pass** (3,110 ms) | 0 |
| `npx.cmd tsc --noEmit -p apps/worker/tsconfig.json` | Pass (0 errors) | 0 |
| `npm.cmd run typecheck` | Pass (0 errors) | 0 |

**Note on aligned test assertion:** `aiv03-config-preservation.test.ts` originally expected Package 1B positional preservation after editing `"Order status"` to `"Order status updated"`. Package 2 strengthened `conversation-fields.ts` to prohibit silent positional remapping on edited turn messages, so that test assertion was updated to verify exact-input preservation and explicit rejection on edited input.

### Verification Classification (Package 2)
- **Implemented & Fixture-Verified:** Stable turn IDs, non-positional reconciliation, conditional branching & graph validation, attempt-scoped context ledger, repeated-data-request classification, multi-bubble collection, session continuity/isolation, combined AIV-03/04 precedence, trace & turn scrubbing, and plain-language run logs.
- **Live-Verified:** **None.** Live Haraya Bank chatbot execution and live AIV-03 metadata acceptance remain pending.
- **Baseline comparison:** **0 newly introduced failures** across targeted suites; the **8/107** pre-existing `test:execution` baseline failures remain untouched and un-rerun as a full suite.

## Package 3 Post-Implementation Verification

| Command | Result | Exit Code |
| --- | --- | --- |
| `npx.cmd tsx --test apps/worker/src/execution/tests/behavior-validation.test.ts` (Agent 02) | **12/12 pass** | 0 |
| `npx.cmd tsx --test apps/worker/src/execution/tests/behavior-execution-integration.test.ts apps/worker/src/execution/tests/conversation-multiturn.test.ts apps/worker/src/execution/tests/browser-conversation.test.ts apps/worker/src/execution/tests/nlu-execution-integration.test.ts` (Agent 03) | **36/36 pass** | 0 |
| `npx.cmd tsx --test apps/worker/src/execution/tests/behavior-validation.test.ts apps/worker/src/execution/tests/behavior-execution-integration.test.ts apps/worker/src/execution/tests/conversation-multiturn.test.ts apps/worker/src/execution/tests/nlu-validation.test.ts apps/worker/src/execution/tests/nlu-capture.test.ts apps/worker/src/execution/tests/nlu-execution-integration.test.ts apps/worker/src/execution/tests/browser-conversation.test.ts apps/worker/src/execution/tests/message-match.test.ts apps/worker/src/execution/tests/results.test.ts` | **110/110 pass** (54,356 ms) | 0 |
| `npx.cmd tsx --test src/modules/test-cases/__tests__/aiv05-config-preservation.test.ts src/modules/test-cases/__tests__/aiv04-config-preservation.test.ts src/modules/test-cases/__tests__/aiv03-config-preservation.test.ts src/modules/test-cases/__tests__/qa-case-library.test.ts src/modules/test-cases/__tests__/qa-preparation.test.ts` | **39/39 pass** (5,452 ms) | 0 |
| `npx.cmd tsc --noEmit -p apps/worker/tsconfig.json` | Pass (0 errors) | 0 |
| `npm.cmd run typecheck` | Pass (0 errors) | 0 |

**Note on aligned test fixture:** `aiv05-config-preservation.test.ts` used bare `token=abc123def456`, which is outside the existing `qa-credentials.ts` `credentialAssignment` pattern (`access_token`, `api_key`, `password`, `secret`, etc.). Updated the test string to `access_token=abc123def456` without modifying `qa-credentials.ts`.

### Verification Classification (Package 3)
- **Implemented & Fixture-Verified:** All 8 behavioral & policy checks (`greeting`, `data_capture`, `fallback`, `handover`, `business_hours`, `empty_response`, `language`, `tone`), injectable clock, authorized handover evidence requirement, multi-signal language check, cached opt-in semantic evaluation, initial greeting evaluation, `empty_response` vs timeout distinction, 5-tier verdict precedence, trace/turn scrubbing, and plain-language run logs.
- **Live-Verified:** **None.** Live Haraya Bank chatbot execution, live handover/ticket evidence, live operating-hours schedule verification, and live AIV-03 metadata capture remain pending.
- **Baseline comparison:** **0 newly introduced failures** across targeted suites; the **8/107** pre-existing `test:execution` baseline failures remain untouched and un-rerun as a full suite.

## Package 4A Post-Implementation Verification

| Command | Result | Exit Code |
| --- | --- | --- |
| `npx.cmd tsx --test src/modules/test-cases/__tests__/package4a-persistence-and-import.test.ts src/modules/test-cases/__tests__/aiv05-config-preservation.test.ts src/modules/test-cases/__tests__/aiv04-config-preservation.test.ts src/modules/test-cases/__tests__/aiv03-config-preservation.test.ts src/modules/test-cases/__tests__/qa-case-library.test.ts src/modules/test-cases/__tests__/qa-preparation.test.ts` | **44/44 pass** (7,467 ms) | 0 |
| `npx.cmd eslint` (4 frontend files, Agent 04) | **0 errors** (6 pre-existing warnings in `qa-case-library.tsx`) | 0 |
| `npx.cmd eslint` (4 service/route/test files, Orchestrator) | **0 errors** (1 pre-existing warning in `qa/route.ts`) | 0 |
| `npx.cmd tsc --noEmit -p apps/worker/tsconfig.json` | Pass (0 errors) | 0 |
| `npm.cmd run typecheck` | Pass (0 errors) | 0 |

**Browser visual QA status:** Not executed in Package 4A (only Agent 04 — Frontend was authorized; no live Browser subagent or authenticated session run). Manual dark/light verification instructions are provided in the completion report.
