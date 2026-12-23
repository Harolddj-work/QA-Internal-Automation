# AIV Tasks

- [x] Package 0 — Architecture & Readiness Audit (approved)
- [x] Package 1A — AIV-03 Validation Foundation (approved with conditions)
- [x] Package 1B — AIV-03 Platform Metadata & Execution Integration (fixture-verified; approved)
- [ ] Live AIV-03 Zendesk OAuth & Intelligent Triage Check (blocked on HTTP 401 + `read` scope; manual re-auth pending)
- [x] Package 2 — AIV-04 Multi-turn Conversation, Branching & Context Validation (fixture-verified; approved)
- [x] Package 3 — AIV-05 Behavioral & Policy Validation (fixture-verified; approved)
- [x] Package 4.0 — Frontend Architecture Audit & UI Integration Planning (approved)
- [x] Package 4A — Structured Chat Builder & Configuration Persistence (completed)
- [x] Package 4A.1 — Chat Builder UX Modernization & Multi-Project Readiness (tests/lint/typecheck/build verified; browser screenshots blocked on Chrome remote debugging; pending approval)
  - [x] Add `reviewConversationConfiguration` helper & unit tests (`case-editor-state.ts`, `package4a-persistence-and-import.test.ts`)
  - [x] Modernize `ConversationBuilderPanel`, `BehaviorCheckEditor`, `qa-case-library.tsx`, `case-details-drawer.tsx` with 3-section workflow (`Conversation` | `Validation` | `Review`) & plain-language terminology (Agent 04)
  - [x] Verify tests (45/45), ESLint (0 errors), worker/root typechecks (0 errors), and Next.js production build (38/38 routes)
- [x] AUTO-1A — Deterministic Analyzer, Contracts & Preparation Integration (verified; pending approval)
- [x] AUTO-1B — Bounded AI-Assisted Analysis, Content-Hash Caching & Effective-Config Run Snapshots (Gate 1B passed: 36/36 worker, 40/40 root, 0 TS errors)
- [x] AUTO-1C — Optional Project-Level QA Policies Persistence & UI (Gate 1C passed: 20/20 tests, 0 TS errors; migration proposal `20261222000001_project_qa_policies.sql` pending remote approval)
- [x] AUTO-1D — Exception-First UX & Package 4A.1 Chat Builder Evolution (consolidated verification passed; browser screenshots pending Chrome debugging)
- [x] AUTO-1E — Automatic Intent Alignment Evaluation (verified; default `reporting_only_pending_aiv06_calibration` until AIV-06 calibration)
- [x] Package 4B — Unified Run Details, Inline Results & Print Report (verified; browser screenshots pending Chrome debugging)
- [x] Package 4C — Excel Reporting Alignment (verified: shared 19-column `Conversation Turn Log` + sample `.xlsx` generated)
- [ ] Package 4D — Visual, Responsive & Regression Verification (pending approval)


## Master Implementation — DEF-02, Excel Refinement, Stage 3 & Package 4D (2026-12-22)
- [x] Stage 1: DEF-02 shared contracts, hybrid `failure-classifier.ts`, worker + direct-runner wiring, override/reset/certified-lock API, additive migration proposal, Run Details `FailureClassificationPanel` UI.
- [x] Stage 2: Approved 4-worksheet Excel schema (`Test Cases`, `AI Validation` 19-col, `Failure Classification` summary+detailed, `Failure Evidence`), root-cause fix for stale `Conversation Turn Log` downloads, sample `.xlsx` exports.
- [x] Stage 3: Stricter AUTO-1E semantic reuse, AIV-ZD-013 insufficient assertion detection, AIV-ZD-014 greeting stage & cue reliability, `screenshots.ts` `__name` source fix, baseline reassessment.
- [x] Stage 4 (Package 4D): Consolidated worker/root tests, typecheck, ESLint, Next.js production build (38/38 routes), protected boundary verification.
- [ ] Pending user approval: Remote migration application (`20261222000001`, `20261222000002`), live authenticated browser visual QA, Package 5 / live calibration (AIV-06) / deployment.
