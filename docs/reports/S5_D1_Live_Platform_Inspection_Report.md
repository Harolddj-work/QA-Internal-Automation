# Package S5-D Stage 1 — Live Platform Inspection Report

**Date:** 2026-12-28  
**Target Sandbox:** `https://bankislamsupport1796967976.zendesk.com` (BIMB Sandbox)  
**Authenticated Chrome DevTools Status:** **BLOCKED** (`Could not find DevToolsActivePort at C:\Users\jehiel.feruelo\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`).  
**Compliance Statement:** Zero live Zendesk mutations were performed, zero selectors or API responses were fabricated, and live execution results are honestly marked **NOT VERIFIED**.

---

## 1. Phase C — Controlled Live Verification (`REG-S5-001` and `REG-S5-002`)

| Regression ID | Preparation Readiness | Live Execution Status | Notes & Observations |
|---|---|---|---|
| **REG-S5-001** | **READY** (deterministic strict browser steps) | **NOT VERIFIED** | Blocked on Chrome remote debugging / authenticated sandbox session. Current steps use count-dependent accessible button names (`"Verification 1 sub-tier 2 root causes"` and `"Adherence to the verification process and guidelines 2 root causes"`), which should be re-verified live before bulk runs. |
| **REG-S5-002** | **READY** (deterministic strict browser steps) | **NOT VERIFIED** | Blocked on Chrome remote debugging / authenticated sandbox session. Current steps use count-dependent accessible button names (`"Customer Centricity (Customer Service Skills And Complaint Handling) 9 sub-tiers 9 root causes"`), which should be re-verified live. |

---

## 2. Phase D — Read-Only Zendesk Selector Inspection (`REG-S5-003` – `REG-S5-016`)

Because Chrome remote debugging was unavailable (`DevToolsActivePort` missing), live authenticated DOM inspection of the BIMB sandbox could not be executed in this session:

- **D1 (`REG-S5-003`, `REG-S5-004` — QA Settings Root Causes & Scorecards):** **NOT VERIFIED** — live Tier/Sub-tier/Root cause creation controls, scorecard edit/restore controls, and authorized sandbox scorecard ID remain uninspected.
- **D2 (`REG-S5-005`, `REG-S5-006` — QA Conversations Private Filters):** **NOT VERIFIED** — live `+` filter creation, date-range control, edit/delete menu, and dual-account (Admin + Agent) visibility remain uninspected.
- **D3 (`REG-S5-007`, `REG-S5-008` — Admin Center Intelligent Triage Topics & Ticket Classification):** **NOT VERIFIED** — live Topic creation/deletion controls and Agent Workspace Topic badge selectors remain uninspected.
- **D4 (`REG-S5-009` — Knowledge / Auto Assist Procedures):** **NOT VERIFIED** — live procedure create/draft/publish/unpublish controls remain uninspected.
- **D5 (`REG-S5-010` – `REG-S5-012` — Email + Intelligent Triage):** **NOT VERIFIED** — authorized test mailbox, `agent_copilot_enabled` trigger, and live Topic detection remain uninspected.
- **D6 (`REG-S5-013` – `REG-S5-016` — Agent Copilot Expand, Custom Prompt, Ticket Summary):** **NOT VERIFIED** — live Enhance/Expand/Custom Prompt/Summary/Refresh/`Up to date` controls remain uninspected.

---

## 3. Phase E — Actual G6 Runtime Integration Capability Audit

Source-of-truth inspection of [`src/modules/automation/services/qa-direct-runner.ts`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/src/modules/automation/services/qa-direct-runner.ts) and [`apps/worker/src/workflow/workflow.ts`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/apps/worker/src/workflow/workflow.ts) confirms:

| G6 Adapter Source | Actual Runtime Status | Details |
|---|---|---|
| `zendesk_ticket` | **Adapter Contract + Synthetic Test Adapter Only** | `RunnerOptions.asyncAdapters` is supported in `runner.ts`, but `qa-direct-runner.ts` and `workflow.ts` do **not** yet instantiate or pass a live `zendesk_ticket` polling adapter. Calling it in a live run safely returns `missing_capability` (`reviewRequired: true`). |
| `zendesk_classification` | **Adapter Contract + Synthetic Test Adapter Only** | No live Zendesk Intelligent Triage API adapter is wired. Furthermore, whether BIMB's Zendesk sandbox exposes Intelligent Triage Topics via an authorized read-only REST endpoint or **Agent Workspace DOM only** has not yet been confirmed live. |
| `event_feed` | **Adapter Contract Only** | No authenticated webhook/event ingestion endpoint exists in the repository (intentionally omitted to avoid unauthenticated public endpoints). |
| `custom_adapter` | **Adapter Contract + Synthetic Test Adapter Only** | Used in automated synthetic tests (`g6-async-verification.test.ts`, `g8-integration-and-e2e.test.ts`). |

**Impact on `REG-S5-008`, `REG-S5-010`, `REG-S5-011`, `REG-S5-012`:** Even after live selectors are inspected, these four cases remain **Blocked on Platform Integration** until either (a) a live read-only Zendesk adapter is wired into `qa-direct-runner.ts` (using an explicitly verified authorized endpoint) OR (b) Topic verification is performed via bounded browser-side reload/wait against verified Agent Workspace DOM selectors.

---

## 4. Phase F — G7 Semantic Evaluation Readiness Audit

- **Server-side Provider Configuration:** Audited `.env.local` key names (zero secrets read/exposed): `OPENAI_API_KEY`, `OPENAI_MODEL`, and `QA_SEMANTIC_VALIDATION` are present in `.env.local`, and `qa-direct-runner.ts:548` wires `createSemanticEvaluator(runtimeEnv, thresholds)` directly into `runWorkflow()` → `runner.ts`.
- **Engine Safeguards Verified (Synthetic):** Required facts, forbidden claims, language check, empty/sensitive rejection, prompt-injection containment, unavailable-evaluator handling, and uncalibrated threshold tagging are all implemented and verified (`g7-semantic-evaluation.test.ts`).
- **Calibration Status (ALL 4 Copilot Workflows):** **NOT CALIBRATED.** Formal QA calibration (per AIV-06/07: ≥100 labeled samples per pilot workflow, ≤2% false-pass, ≤10% false-fail, ≥95% repeatability, ≤15% Needs Review) is still required for:
  1. Copilot Expand (`REG-S5-013`)
  2. Copilot Custom Prompt Rewrite (`REG-S5-014`)
  3. Ticket Summary (`REG-S5-015`)
  4. Refresh Outdated Summary (`REG-S5-016`)

---

## 5. Section 11 — Technical Debt Impact on Controlled Acceptance Testing

| Pre-Existing Issue | Blocks Controlled Acceptance? | Assessment & Required Remediation |
|---|---|---|
| Duplicate migration timestamp `20261221000001` (1 root test failure) | **No** (for local execution); **Yes** for clean CI/migration push | Must be reconciled carefully against remote Supabase `schema_migrations` before any remote DB migration push. |
| `project-environment.test.ts` (3 worker failures: login screenshot withheld, origin redirect, managed OAuth nav) | **Yes — for Managed Project Environment runs** | Should be investigated and fixed before relying on managed Project Environment OAuth/login runs; does **not** block default local Zendesk Account session runs. |
| `qa-workflow.test.ts` (1 failure: 2FA remark wording) & `browser-conversation.test.ts` (1 failure: mixed run count) | **No** | Unrelated to Sprint 5 Web/Zendesk flows, though `qa-workflow.test.ts` remark wording should be aligned. |
| 212 repo-wide ESLint errors (`apps/api/.next` chunks + `qa-screenshot-fixture.cjs`) | **No** | Generated/artifact lint noise only; 0 errors in application source. |
| In-memory G4 mutation ledger | **No** (for supervised runs); **Yes** for unattended mutation execution | Safe for supervised single/selected runs; durable crash-safe table (`qa_mutation_fixtures`) required before unattended bulk mutations. |

---

## 6. Exact Manual Steps Required to Unblock Live Inspection

1. Open Google Chrome and navigate to `chrome://inspect/#remote-debugging`.
2. Enable remote debugging and verify `C:\Users\jehiel.feruelo\AppData\Local\Google\Chrome\User Data\DevToolsActivePort` is created.
3. Ensure an authorized BIMB Sandbox Admin session is signed in at `https://bankislamsupport1796967976.zendesk.com` (and confirm whether a separate Agent account is available for `REG-S5-005`/`006`).
4. Notify the agent to resume Phase B (live light/dark UI), Phase C (`REG-S5-001`/`002` controlled execution), and Phase D (read-only selector capture).
