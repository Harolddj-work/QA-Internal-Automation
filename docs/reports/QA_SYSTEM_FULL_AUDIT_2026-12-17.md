# QA Internal Automation — Full System Audit & Technical Requirements Gap Analysis

**Audit Date:** December 17, 2026  
**Repository:** `QA-Internal-Automation`  
**Branch / Commit:** `jeh` @ `bc4c1dd` (`improved masking of the system`, working tree clean)  
**Primary References:**
1. *QA Regression Suite – QA Technical Requirements Document* (v1.0 – Draft, Dec 7, 2026 — 36 Functional + 9 Non-Functional = 45 requirements)
2. *QA Regression Suite – Dev Team Requirements Review* (v4 / Dec 10, 2026 — OI-01–OI-14, 11 QA–Dev alignment questions, proposed 16-working-day timeline Dec 17, 2026 – Jan 14, 2027)

**Audit Mode:** Strictly read-only inspection and automated verification. No application code, schemas, migrations, or dependencies were modified.

---

## 1. Executive Summary

The **QA Internal Automation** workbench has matured substantially in **core browser test management, execution, evidence capture, reporting, security, and QA governance**. Today's codebase on branch `jeh` (`bc4c1dd`) already includes:
- A clean Next.js 16 modular monolith with 22 pages, 31 API routes, RBAC (`admin`, `qa_manager`, `qa_senior`, `qa`), project isolation, encrypted credential vault (`AES-256-GCM`), encrypted personal/shared Zendesk OAuth Library, case templates, and full QA review/certification workflows with optimistic concurrency and printable A4 certification.
- A Playwright Node.js worker with deterministic + OpenAI-assisted test step planning, 3-attempt retry/isolation handling (`EXE-03`), structured redacted failure evidence (`DEF-01`), dynamic Excel + run comparison reporting (`RPT-01`, `RPT-02`, `RPT-03`, `DEF-02`), and **248 passing automated tests** (`160/160` root + `88/88` worker execution tests against real Chromium).

### Bottom-Line Delivery Assessment

| Milestone | Verdict | Reality Check |
|---|---|---|
| **Dec 22, 2026 — QA UAT Pilot (Zendesk UAT)** | **FEASIBLE (Scoped)** | Functional browser UI flows on Zendesk UAT, Excel import, case authoring, OAuth/2FA, `DEF-01`/`DEF-02`, `RPT-01`/`RPT-02`/`RPT-03`, and single-turn UI text `AIV-01`/`AIV-02` (exact/contains/keyword/regex + basic binary semantic) **can be demonstrated** once duplicate Supabase migrations are resolved and Zendesk UAT credentials/origins are configured. **Multi-turn chatbot interaction (`AIV-04`), Zendesk API checks (`INT-01`/`INT-02`), and intent/entity checks (`AIV-03`) are NOT ready.** |
| **Dec 25, 2026 — Partial Phase 1A** *(effective freeze Dec 23)* | **FEASIBLE (Browser + Basic AI Only)** | Realistic for Zendesk browser UI pilot, case management, review/certification, evidence/classification, basic `AIV-01`/`AIV-02`, and initial `AIV-06` scoring/override UI. **Not feasible** for `AIV-03` (platform POC unstarted) or full `INT-01`/`INT-02` API connectors. |
| **Jan 14, 2027 — Full P1 + AIV-01–AIV-08 + Selected P2** *(16 working days)* | **UNREALISTIC AT FULL SCOPE** | Remaining effort across all incomplete P1s (`TCM-02/03/04`, `EXE-01/02`, `INT-01/02/04/05`, `AIV-01`–`AIV-06`, `NFR-01/03/05/06/09`), plus `AIV-07`, `AIV-08`, `EXE-06`, and selected P2s totals **~425–625 person-hours**, exceeding 3-developer realistic capacity (**~288–336 net engineering hours** across 16 working days after UAT, calibration, and bug-fix contingency). **Scope must be phased** (see Section 8 & Section 14). |

### Top 4 Critical Findings Requiring Immediate Action
1. **Duplicate Supabase Migration Version Prefixes (CRITICAL):** `supabase/migrations/` contains colliding timestamp prefixes (`20261216000001_assign_run_qa_senior.sql` vs. `20261216000001_qa_case_templates.sql`, and `20261216000002_allow_run_qa_senior_candidates.sql` vs. `20261216000002_admin_team_case_templates.sql`). These will collide on `supabase db push` and must be renumbered before applying to any shared database.
2. **No Conversation / Chatbot or Zendesk API Execution Adapters (CRITICAL):** `apps/worker/src/execution/runner.ts:105` explicitly blocks non-browser plans (`"Conversation/hybrid adapter is not implemented."`) and rejects any adapter other than `"playwright"` (`runner.ts:107-111`), blocking `AIV-03`, `AIV-04`, `AIV-05`, `INT-01`, and `INT-02`.
3. **AI Response Validation (`AIV-01`–`AIV-08`) is Only ~20% Built:** The worker currently supports single-assertion `exact/contains/keyword/regex` and a minimal binary (`match|mismatch|uncertain`) OpenAI call (`apps/worker/src/qa/semantic.ts`) with **no numeric scores, no calibrated Needs Review thresholds, no QA verdict overrides, no multi-turn context/branching, no intent/entity API inspection, no behavioral rubric checks, no grounding, and no N-repeat consistency runner**.
4. **Cloudflare R2 Storage is NOT Integrated (HIGH):** Despite `@aws-sdk/client-s3` appearing in `apps/worker/package.json`, zero source files instantiate `S3Client` or write to R2. All artifacts currently use Supabase Storage (`qa-workbench-results`, `automation-artifacts`).

---

## 2. Current System Architecture

### Repository & Git Baseline
- **Branch:** `jeh` (clean working tree)
- **Latest Commits:**
  - `bc4c1dd` — `improved masking of the system`
  - `d624a9b` — `improve templating`
  - `e33c1ac` — `Merge pull request #7 from Harolddj-work/fritz-development-branch`
- **Monorepo Layout:**
  - `src/` — Next.js 16.5.0 (App Router, React 19, TypeScript 6, Tailwind CSS v4, hybrid shadcn/ui + Radix primitives) modular monolith:
    - `src/modules/{auth,dashboard,projects,workbooks,test-cases,automation,reviews,certification,administration,oauth-library}`
    - `src/infrastructure/{supabase,security,system}`
    - `src/shared/{components,constants,types,utils}`
  - `apps/worker/` — Standalone Node.js + Playwright Chromium worker (`tsx src/qa/worker.ts`) with Excel normalization (`pipeline/`), deterministic + OpenAI step planner (`conversion/`), Playwright runner (`execution/`), Excel writeback (`excel-update/`), and Supabase job queue polling (`qa/worker.ts`).
  - `apps/api/` — Unused default Next.js starter scaffold (no production routes; contains stale `.next/` build artifacts that cause `npm run lint` to fail on generated chunks).
  - `packages/shared/` — Placeholder package (`src/index.ts`).
  - `supabase/migrations/` — 26 SQL migration files (note: 2 duplicate version prefixes; 10+ migrations unapplied on shared remote DB).
  - `vercel.json` — Minimal Next.js deployment config (`{"framework": "nextjs"}`).

### Major Runtime Data Flows
1. **Auth & RBAC:** Supabase Auth + `profiles` (`role`: `admin|user`; `qa_role`: `qa|qa_senior|qa_manager`; `must_change_password`, `is_active`), enforced by RLS policies and `requireUser()`/`requireApiUser()`.
2. **Test Case Library & Credentials:** Excel/CSV upload (`qa-case-import.ts`) + no-code UI (`qa-case-library.tsx`) + templates (`qa_case_templates`) + AES-256-GCM encrypted credential vault (`qa_case_credentials`) hydrated only at execution time and masked in UI/screenshots/workbooks.
3. **Execution Pipeline:** Next.js enqueues `qa_jobs` → standalone worker (`apps/worker/src/qa/worker.ts`) claims job → writes temporary `qa-cases.xlsx` → normalizes & plans steps (deterministic first, OpenAI fallback) → executes Playwright Chromium up to 3 attempts (or 4 in legacy test fixtures) with 2FA pause/resume and Zendesk OAuth Bearer injection on `/api/` → uploads `results.xlsx` + PNG screenshots to Supabase Storage (`qa-workbench-results`) → commits `qa_finish_job`.
4. **Reporting & Governance:** Run Details (`qa-run-details.tsx`) displays counts, DEF-01 evidence coverage/logs, DEF-02 category summaries/filters, EXE-03 retry logs, and RPT-02 comparison vs. previous run. Dynamic Excel export enriches `qa-results.xlsx` (`GET /api/automation/[runId]/workbook`) and generates multi-sheet Run Reports (`GET /api/qa/runs/[runId]/export?format=xlsx`). QA Senior → QA Manager review & printable A4 certification (`qa-review-details.tsx`) with revision guards and prepared signature persistence (`20261215000001`).

---

## 3. Current Development Progress

> **Note:** Implementation Status and Verification Status are tracked separately. A feature is only marked `VERIFIED` if its Section 4 / Section 6 / Section 8 acceptance criteria have been directly tested and satisfied.

### Summary by Priority (45 Total Requirements: 31 P1, 12 P2, 2 P3)

| Priority | Total | COMPLETE | PARTIAL | NOT STARTED | BLOCKED | VERIFIED | PARTIALLY VERIFIED | NOT VERIFIED |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **P1 (Must Have)** | **31** | 4 | 20 | 5 | 2 | 0 | 20 | 11 |
| **P2 (Should Have)** | **12** | 1 | 5 | 6 | 0 | 0 | 5 | 7 |
| **P3 (Could Have)** | **2** | 0 | 0 | 2 | 0 | 0 | 0 | 2 |
| **Total** | **45** | **5** | **25** | **13** | **2** | **0** | **25** | **20** |

*Key insight:* **0 requirements are formally `VERIFIED` against live QA acceptance criteria (AC-01–AC-11)** because no live 50-case Zendesk UAT pilot, 100-response AI calibration, or 20-failure live audit has been executed yet. However, **25 requirements have working, unit/Chromium-tested implementations (`COMPLETE` or `PARTIAL` with `PARTIALLY VERIFIED` automated coverage)**.

---

## 4. Complete Technical Requirements Compliance Matrix

### A. Functional Requirements (36 Requirements: 24 P1, 10 P2, 2 P3)

| Requirement ID | Priority | Requirement Description | Implementation Status | Verification Status | Existing Implementation | Remaining Work | Estimated Effort | Dependencies |
|---|---|---|---|---|---|---|---|---|
| **TCM-01** | P1 | Create, edit and retire cases without code: steps or turns, data, expected result, validation method, tags | **PARTIAL** | PARTIALLY VERIFIED | No-code CRUD, retire/restore, validation method (`exact/contains/keyword/regex/semantic`) in `qa-case-library.tsx`, `/api/projects/[projectId]/qa/route.ts`. | Add **tags** (DB + UI + filter), **multi-turn conversation turns** editor, and timed 3-minute QA usability test (AC-10). | 16–24h | QA tag taxonomy (Q5) |
| **TCM-02** | P1 | Approval status and version history; each result records the case version run | **PARTIAL** | PARTIALLY VERIFIED | Version history (`qa_case_versions`), case version recorded per run (`qa/worker.ts:106`), `qa-case-certification.ts`. | Add per-case **approval status** (`Draft/Approved`) gate before certification runs (currently only draft/ready + project-level review exist). | 12–18h | Gate 1 workflow confirmation |
| **TCM-03** | P1 | Data kept apart from steps; several data sets per case; sensitive fields masked; cleanup where possible | **PARTIAL** | PARTIALLY VERIFIED | Separate `testData` field; AES-256-GCM vault (`qa-credential-vault.ts`); screenshot & workbook masking (`bc4c1dd`). | Support **multiple datasets per case** (data-driven loop) and post-test **cleanup hooks** (or QA agreement on Q10). | 20–32h | QA decision on Q10 (separate cases vs multi-dataset) |
| **TCM-04** | P1 | Shared steps, suites by tag, and per-project settings (platform, environment, brand, language, hours) | **PARTIAL** | PARTIALLY VERIFIED | Case templates (`qa_case_templates`, `/my-templates`) provide reusable starting points; project metadata exists. | Build **reusable shared step blocks**, **tag-based suites**, and **per-project settings** (platform, env, brand, language, business hours). | 28–40h | TCM-01 tags, INT-04 environments |
| **TCM-05** | P2 | Excel/CSV import and export; links to requirements and defects | **PARTIAL** | PARTIALLY VERIFIED | Excel/CSV parser (`upload-import.test.ts` 17 tests), `.xlsx` import (`qa-case-import.ts`) with conflict handling, Excel results export. | Add **per-row error report** on import, **case library CSV/Excel export**, and **requirement/defect link fields**. | 14–20h | None |
| **EXE-01** | P1 | Unattended runs on demand: full, by tag, picked list, or rerun failed | **PARTIAL** | PARTIALLY VERIFIED | On-demand full, picked list, and rerun failed (`qa-case-library.tsx`, `qa-run-details.tsx`, `qa/worker.ts`); 50-case Chromium test passes. | Add **run by tag** filter/execution and confirm 3-retry display in report for all rerun attempts. | 10–14h | TCM-01 tags |
| **EXE-02** | P1 | Status: Pass, Fail, Needs Review, Blocked, Skipped, Error; In progress, Retest Required | **PARTIAL** | PARTIALLY VERIFIED | `PASS`, `FAIL`, `FLAKY`, `ERROR`, `SKIPPED`, `BLOCKED` (`contracts.ts`); `QUEUED`/`RUNNING` run status; Error never counted as Fail. | Add first-class **`NEEDS_REVIEW`** status (currently mapped to `BLOCKED` in `contracts.ts:39`) and non-destructive **`Retest Required`** flag. | 14–20h | AIV-06 Needs Review band |
| **EXE-03** | P1 | Visible retries for transient errors; one failure does not stop the run | **COMPLETE** | PARTIALLY VERIFIED | `attempt-policy.ts`, `runner.ts`, `results.ts`, `qa-run-details.tsx`, `workflow.ts` (`"Passed after retry"`, per-attempt failure reasons, per-case isolation); 3 Chromium tests pass. | Live Zendesk UAT verification of transient retry & isolation (AC-03). | 4–6h | Live UAT environment |
| **EXE-04** | P2 | Daily, weekly or one-off runs in the project's time zone | **NOT STARTED** | NOT VERIFIED | No scheduler table, cron worker, or project timezone UI exists. | DB `qa_schedules` table, timezone-aware scheduler loop in worker, UI CRUD + audit logging. | 24–36h | Hosted always-on worker |
| **EXE-05** | P2 | Manual cases recorded in the same run | **NOT STARTED** | NOT VERIFIED | Automated runs only execute browser-ready cases; manual cases are skipped/blocked. | Manual case result entry UI within a run, DB storage, and unified Run Report aggregation. | 20–28h | None |
| **EXE-06** | P2 | Run an AI case N times and report its pass rate | **NOT STARTED** | NOT VERIFIED | Worker retry loop stops on first PASS (`shouldRetryAttempt`); no N-repeat execution mode or pass-rate rollup. | Add N-repeat execution mode (`repeatCount`), store all N transcripts, compute pass rate in UI & exports. | 18–26h | AIV-01, AIV-04 |
| **EXE-07** | P3 | Parallel runs within platform rate limits | **NOT STARTED** | NOT VERIFIED | Single sequential `while` loop in `apps/worker/src/qa/worker.ts:159`. | Concurrency pool per worker + per-tenant rate limiter + lock contention testing. | 32–48h | INT-05 rate limits, NFR-02 |
| **AIV-01** | P1 | Input, expected, actual and passed checks shown for every turn | **PARTIAL** | PARTIALLY VERIFIED | Single-turn UI `input`, `expected`, `actualResult`, and `assertion.validation` (`method/expected/observed/explanation`) shown in `qa-run-details.tsx`. | Add **per-turn conversation transcript view** (Turn 1..N input, expected, actual, passed/failed checks in plain language without technical logs). | 16–24h | AIV-04 conversation adapter |
| **AIV-02** | P1 | Methods per step: exact, contains, keywords, regex, semantic similarity to approved answers | **PARTIAL** | PARTIALLY VERIFIED | `evaluateMatch` (`exact/contains/keyword/regex`), `createSemanticEvaluator` (`semantic.ts`), per-assertion `assertionMethods` in `contracts.ts` & `browser.ts`. | Add **required facts / forbidden content** rules (Section 5 Layer 2), **approved reference answer set**, and semantic similarity rubric + UI selector per step/turn. | 20–30h | QA reference answers, OI-02/OI-03 |
| **AIV-03** | P1 | Check intent, confidence and entities where the platform exposes them | **BLOCKED** | NOT VERIFIED | Only enum placeholder `"zendesk_api"` / `"cognigy_api"` in `instruction.schema.ts:52`; zero implementation. | Platform POC on Zendesk AI Agents / Cognigy APIs to read intent/confidence/entities; build adapter + assertions + run log output. | 28–44h | **OI-04 POC & tenant API access** |
| **AIV-04** | P1 | Multi-turn scripts with branches; context kept across turns | **NOT STARTED** | NOT VERIFIED | `ExecutionProfileSchema` defines `"conversation"` mode, but `runner.ts:105` explicitly rejects it (`"Conversation/hybrid adapter is not implemented."`). | Build multi-turn conversation runner (web widget + API), session/context state, conditional branching, and re-asking detection. | 40–60h | Target chat widget/API access |
| **AIV-05** | P1 | Configured behaviors (greeting, data capture, fallback, handover, business hours) checked; empty, wrong-language or off-tone replies caught | **NOT STARTED** | NOT VERIFIED | `conversationBehavior` assertion type exists in schema only (`conversion.processor.ts:97`); no runtime evaluator. | Build deterministic checks (empty reply, language detection, business-hours rules, handover/fallback triggers) + tone rubric check; test seeded bad replies. | 28–40h | AIV-04, TCM-04 project hours/language |
| **AIV-06** | P1 | Audited thresholds with a Needs Review band; every verdict shows score and reason; QA override with reason | **PARTIAL** | PARTIALLY VERIFIED | `semantic.ts` returns binary `match/mismatch/uncertain` with a generic sentence; `reviewRequired` routes to `BLOCKED`. | Add **0–100 / 0.0–1.0 numeric scoring**, configurable **pass/fail/Needs Review thresholds**, detailed rubric reasons, **QA verdict override + reason** (persisted & audited), and 100-response calibration harness (AC-05/06/07). | 32–48h | EXE-02 `NEEDS_REVIEW`, QA 100-label set |
| **AIV-07** | P2 | Grounding check against approved knowledge sources | **NOT STARTED** | NOT VERIFIED | None. | Knowledge source ingestion/linking, claim-to-source verification prompt/pipeline, unsupported-claim flagging, seeded invented-policy tests. | 36–52h | QA approved KB docs, Security approval (OI-03) |
| **AIV-08** | P2 | Consistency across repeated runs, flagged below threshold | **NOT STARTED** | NOT VERIFIED | None. | Consistency evaluator on top of `EXE-06` N-repeat runs (e.g., 3/5 passes flagged at 80% threshold) + UI/report badges. | 12–18h | EXE-06 |
| **AIV-09** | P3 | Voicebot transcript, intent and transfer checks | **NOT STARTED** | NOT VERIFIED | None (deferred to Future Phase per Review v4 OI-09). | Separate POC (Playwright web voice widget + Deepgram/ElevenLabs STT/TTS or Cekura/Roark). | 60–90h | OI-09 POC & budget approval |
| **INT-01** | P1 | API checks on tickets, users and conversations; unattended sign-in (token, OAuth, SSO, 2FA) | **PARTIAL** | PARTIALLY VERIFIED | Zendesk OAuth (`oauth-library`, `/api/oauth/zendesk/*`, Bearer injection on `/api/`), interactive 2FA pause/resume (`two-factor.ts`). | Build standalone **Zendesk REST API test adapter** (`zendesk_api` for tickets/users/conversations assertions) + unattended token/session refresh for scheduled runs. | 32–48h | Zendesk UAT API scopes & sandbox |
| **INT-02** | P1 | CRM workflows: routing, statuses, SLAs, triggers, automations, notifications, approvals, CSAT | **PARTIAL** | PARTIALLY VERIFIED | Browser UI flows can test Zendesk forms/macros/views via Playwright. | Add API-backed CRM workflow assertions (ticket routing, triggers, SLA state inspection, notifications, CSAT) per OI-06/OI-07. | 28–40h | INT-01, Zendesk UAT workflow list |
| **INT-03** | P2 | UI and channel simulation; tests run under different roles | **PARTIAL** | PARTIALLY VERIFIED | `channel` and `actorRole` metadata fields stored on cases (`contracts.ts`); `loginGroup` exists. | Add per-role credential/session profiles (e.g., Admin, Agent, Light Agent, End User) and channel simulation assertions (e.g., Light Agent cannot post publicly). | 20–30h | Client role test accounts |
| **INT-04** | P1 | Environments per project; a new project on an existing platform needs configuration only | **PARTIAL** | PARTIALLY VERIFIED | Global worker env vars (`QA_ALLOWED_ORIGINS`, `QA_TARGET_ENVIRONMENT`, `QA_TARGET_BUILD`); per-project OAuth configs shareable via OAuth Library. | Add **per-project environments table** (base URL, allowed origins, env name, build tag, OAuth config binding) so switching environments needs zero case edits. | 24–36h | DB migration, worker job payload update |
| **INT-05** | P1 | Respect rate limits; never contact real customers | **PARTIAL** | PARTIALLY VERIFIED | Strict `QA_ALLOWED_ORIGINS` allowlist in `runner.ts:137-148` aborts unapproved navigations; transient `429` retry pattern in `attempt-policy.ts`. | Add **proactive API/request rate limiter** (respecting `Retry-After` / tenant quotas) and **outbound customer-contact guardrails** (recipient allowlist / non-production enforcement). | 16–24h | Client sandbox policy |
| **DEF-01** | P1 | Evidence per failure: step, expected vs actual, transcript or screenshot, logs, environment, build | **COMPLETE** | PARTIALLY VERIFIED | `apps/worker/src/execution/evidence.ts`, `failure-evidence.ts`, `qa-run-details.tsx`, Excel `Failure Evidence` sheet; 10 synthetic tests + AC-08 20-failure synthetic audit pass. | Configure `QA_TARGET_ENVIRONMENT`/`QA_TARGET_BUILD` (or INT-04 per-project env) and execute live **AC-08 20-failure audit** + browser visual verification. | 6–10h | INT-04 / worker env config, live UAT |
| **DEF-02** | P1 | QA classifies failures: product, test, automation, environment, data, AI variance | **COMPLETE** | PARTIALLY VERIFIED | All 6 categories + `Unclassified`, progress bar, filtering (`qa-run-details.tsx`), Review Details breakdown, dynamic Excel column N + summary sheet (`qa-workbook-export.ts`); browser-verified (DEF-02A) + 6 unit tests. | Apply additive SQL migration to freeze `failureCategory` into `qa_reviews.snapshot` at certification time; verify A4 print layout. | 6–8h | Migration approval |
| **DEF-03** | P2 | Ready-to-use defect report (summary, steps, expected vs actual, evidence links) that QA can export or copy into any defect tool | **NOT STARTED** | NOT VERIFIED | Run Details shows fields separately, but there is no one-click "Copy Defect Report" (Markdown/Jira format) or defect export template. | Build structured defect report generator (Copy-to-Clipboard + export) bundling summary, steps, expected/actual, category, env/build, and evidence links. | 12–16h | DEF-01, DEF-02 |
| **RPT-01** | P1 | Run report with drill-down; PDF and Excel export | **COMPLETE** | PARTIALLY VERIFIED | Run Details drill-down (`qa-run-details.tsx`), multi-sheet Excel export (`/api/qa/runs/[runId]/export?format=xlsx`, `run-report-excel.ts`), enriched workbook (`/api/automation/[runId]/workbook`), printable A4 PDF (`qa-review-details.tsx`); `run-report.test.ts` passes. | Add printable/PDF run report view directly from Run Details (currently A4 print is on Review Details) and verify AC-09 (3 reports). | 8–12h | Live UAT verification |
| **RPT-02** | P1 | Comparison with previous run: new, fixed, still failing, flaky | **COMPLETE** | PARTIALLY VERIFIED | `run-comparison.ts`, `previous-qa-run.ts`, Run Comparison sheet in `run-report-excel.ts` and UI; unit tested in `run-report.test.ts`. | Live seeded-regression verification (AC-09: 2 seeded regressions listed as new). | 4–6h | Live UAT |
| **RPT-03** | P1 | QA certification recorded against a run | **COMPLETE** | PARTIALLY VERIFIED | `run-certification.ts`, `qa_reviews` + `qa_submit_review(root, note, senior)`, printable A4 certification, signature pad + prepared migration `20261215000001`; `run-certification.test.ts` passes. | Resolve duplicate migration versions, apply `20261215000001` with `QA_SIGNATURES_MIGRATION_APPLIED=true`, and verify end-to-end. | 4–6h | Coordinated DB migration |
| **RPT-04** | P2 | History, multi-project view, KPIs, AI metrics | **PARTIAL** | PARTIALLY VERIFIED | Dashboard overview, `/history`, Admin AI token usage tab (`admin-ai-usage-tab.tsx`). | Build **10-run trend charts**, multi-project pass/flake/defect KPIs, and **AI validation metrics** (Needs Review rate, override rate, consistency trend). | 24–36h | AIV-06, AIV-08 |
| **ADM-01** | P1 | Roles and project-level separation | **COMPLETE** | PARTIALLY VERIFIED | Supabase RLS on projects, cases, runs, reviews, OAuth Library; `api-auth.test.ts`, `route-access.test.ts`, `admin-users.test.ts` pass. | Run formal **AC-11 cross-project & role penetration checklist** across all 4 roles on live DB after pending migrations. | 6–8h | Migrations applied |
| **ADM-02** | P1 | Secure credentials; full audit trail | **COMPLETE** | PARTIALLY VERIFIED | AES-256-GCM vault (`qa_case_credentials`), encrypted OAuth secrets (`oauth_config_secrets`), screenshot/workbook/log redaction, `audit_logs` + Admin Audit Logs tab. | Audit all newly added actions (OAuth, templates, overrides) for secret leakage; verify **AC-11** log search. | 6–8h | `OAUTH_ENCRYPTION_KEY` configured |
| **ADM-03** | P2 | Company SSO login | **NOT STARTED** | NOT VERIFIED | Email/password Supabase Auth + invite flow only (`login-form.tsx`); deactivated users banned via `admin-users`. | Configure Supabase SAML 2.0 / OIDC IdP (Microsoft Entra ID / Okta), JIT/deprovisioning sync, and test disabled-user revocation. | 20–30h | **IT / Identity Provider setup** |

### B. Non-Functional Requirements (9 Requirements: 7 P1, 2 P2)

| Requirement ID | Priority | Requirement Description | Implementation Status | Verification Status | Existing Implementation | Remaining Work | Estimated Effort | Dependencies |
|---|---|---|---|---|---|---|---|---|
| **NFR-01** | P1 | Performance: Run starts within 2 min; 200 API-level cases finish within 60 min | **PARTIAL** | NOT VERIFIED | 2s worker poll loop (`worker.ts:163`) starts queued runs quickly when idle; 50-case local Chromium run takes ~34s. | Build API runner (`INT-01`) and benchmark 200 API-level cases on hosted worker (OI-11). | 8–12h | INT-01, hosted worker |
| **NFR-02** | P2 | Scalability: 10 projects, 3,000 cases, 10 users, 3 concurrent runs | **PARTIAL** | NOT VERIFIED | Pagination implemented; single-threaded worker processes 1 run at a time. | Multi-worker concurrency / 3 concurrent runs load testing & Supabase/storage quota verification. | 16–24h | Hosting tier (Vercel Pro / Supabase Pro) |
| **NFR-03** | P1 | Reliability: 95% script stability; identical non-AI results on repeat runs; results kept if interrupted | **PARTIAL** | PARTIALLY VERIFIED | EXE-03 isolation & retries; 88/88 Chromium tests pass. However, `qa/worker.ts:129` drops all partial case results if a run aborts mid-batch. | Persist **incremental per-case results** so interrupted runs retain completed cases; run 10-run stability benchmark (AC-03). | 16–24h | Hosted worker, UAT stability runs |
| **NFR-04** | P1 | Security: Encryption in transit and at rest; least-privilege access; no secrets in logs | **PARTIAL** | PARTIALLY VERIFIED | TLS, RLS, AES-256-GCM vaults, log/screenshot/workbook redaction, `service_role` isolation. | Configure dedicated `OAUTH_ENCRYPTION_KEY`, verify R2/Supabase encryption-at-rest compliance, and complete AC-11 audit. | 8–12h | IT / Security sign-off |
| **NFR-05** | P1 | Data privacy: Synthetic or masked data by default; no client data sent to external AI without approval; approved storage region & retention | **PARTIAL** | NOT VERIFIED | Redaction before OpenAI (`semantic.ts:12`), opt-in `QA_SEMANTIC_VALIDATION=1`. **No Cloudflare R2 integration**, **no 90-day retention automation**, **no per-project external-AI toggle**. | Add per-project external-AI opt-in guard, implement Cloudflare R2 + 90-day lifecycle policy, confirm region/DPA (OI-03, OI-12). | 24–36h | Security/Client approval, R2 credentials |
| **NFR-06** | P1 | Maintainability: Platform change fixed in one place; maintenance hours tracked; user & admin guides provided | **PARTIAL** | NOT VERIFIED | Modular architecture (`src/modules/*`, `apps/worker/src/*`), `workbench-feature-guide-and-testing-checklist.html`, `docs/`. | Add **maintenance hours tracking**, finalize Role-based User & Admin guides, and abstract platform connectors cleanly. | 12–16h | OI-10 ownership decision |
| **NFR-07** | P1 | Usability: QA can create, run and review cases without coding | **COMPLETE** | PARTIALLY VERIFIED | Full no-code UI for cases, Excel upload, templates, runs, classification, and reviews. | Conduct observed **AC-10 usability test** (3 testers, ≤4h training). | 4–6h | QA testers availability |
| **NFR-08** | P2 | Availability: 99% from 08:00–20:00 Singapore time on business days | **BLOCKED** | NOT VERIFIED | Local dev worker + Vercel config; no production worker hosting, health alerting, or SLA monitoring. | Deploy always-on worker (e.g., company VM/container with systemd/PM2 + uptime monitoring) and confirm Vercel Pro + Supabase Pro tiers (OI-13). | 16–24h | **IT infrastructure & paid tiers** |
| **NFR-09** | P1 | Traceability: Each result links to case version, data, environment, build, user and evidence; logs kept 90 days | **PARTIAL** | PARTIALLY VERIFIED | Results link to `caseId`, `version`, `user_id`, `failureEvidence` (`environment`, `applicationBuild`, `logs`, `screenshots`). | Enforce **per-project env/build** (`INT-04`) and **90-day log/artifact retention** policy (`NFR-05`). | 10–14h | INT-04, NFR-05 |

---

## 5. Detailed AI Validation Audit

### Critical Architectural Distinction: AI Conversion vs. AI Response Validation
The repository uses OpenAI in **two completely separate places**—which must not be conflated:
1. **AI-Assisted Test Instruction Conversion (`apps/worker/src/conversion/ai/planner.ts`):** Translates plain-English Excel steps into Playwright browser actions/assertions when deterministic mapping cannot. This is **working and tested**, and is a *planning aid*, **not** AI chatbot response validation.
2. **AI Response Validation (`apps/worker/src/qa/matching.ts`, `apps/worker/src/qa/semantic.ts`, `apps/worker/src/execution/browser.ts:294-328`):** Evaluates observed UI text against expected QA output using `exact`, `contains`, `keyword`, `regex`, or an opt-in `semantic` OpenAI call. **This is currently single-assertion DOM text validation only—not a layered multi-turn chatbot validation engine.**

### Per-Requirement AI Validation Assessment

| ID | Currently Implemented | Actually Functional | Tested | Missing | Technical Dependencies | QA Inputs Needed | Est. Effort | Demo by Dec 22? | Full + AC by Jan 14? |
|---|---|---|---|---|---|---|---|---|---|
| **AIV-01** | Single-turn `input`, `expected`, `actualResult`, `assertion.validation` (`method`, `expected`, `observed`, `explanation`) in `qa-run-details.tsx` | **Yes, for single-turn UI assertions** | Unit + Chromium | Multi-turn per-turn transcript view & plain-language per-turn pass/fail checklist | `AIV-04` conversation runner | Sample multi-turn scripts | 16–24h | **Yes (single-turn UI)** | **Yes** |
| **AIV-02** | `evaluateMatch` (`exact/contains/keyword/regex`) + `semantic.ts` (`match/mismatch/uncertain`) + per-assertion `assertionMethods` | **Yes, for DOM text/value/URL assertions** | Unit (`matching.ts` + Chromium) | Required facts & forbidden content rules (Layer 2), multiple approved reference answers, calibrated semantic similarity rubric | `OI-02`, `OI-03` OpenAI approval | Approved reference answers & rules | 20–30h | **Yes (Partial: 4 deterministic + basic semantic)** | **Yes** |
| **AIV-03** | Enum values `"zendesk_api"`, `"cognigy_api"` in `instruction.schema.ts` only | **No** | None | Zendesk AI Agents / Cognigy API client, intent/confidence/entity assertions, run-log display | **OI-04 platform POC**, tenant API credentials & licensing | Sample intents/entities & confidence thresholds | 28–44h | **No (Blocked on POC)** | **At Risk (depends on POC by Dec 22)** |
| **AIV-04** | `ExecutionProfileSchema` `"conversation"` enum only; `runner.ts:105` rejects it | **No** | None | Multi-turn chat adapter (web widget / API), turn loop, branching logic, context-retention / re-ask detector | Target chatbot widget/API access | Multi-turn branching test scripts | 40–60h | **No** | **Tight (core only; complex branching at risk)** |
| **AIV-05** | `conversationBehavior` enum in schema only | **No** | None | Empty-reply, language, tone, greeting, data-capture, fallback, handover, and business-hours evaluators | `AIV-04`, `TCM-04` project settings | Seeded bad-reply test set & behavior rules | 28–40h | **No** | **Tight (deterministic checks yes; tone calibration at risk)** |
| **AIV-06** | Binary `match/mismatch/uncertain` in `semantic.ts`; `reviewRequired` → `BLOCKED` | **Minimal (no scores, no overrides)** | Minimal | Numeric score (0–100), configurable pass/Needs Review/fail thresholds, rubric explanations, **QA override with reason & audit trail**, calibration harness | `EXE-02` `NEEDS_REVIEW` status | **100+ QA-labeled responses per pilot bot** (AC-05/06/07) | 32–48h | **Partial (basic reason only; no scores/override)** | **Implementation Yes; AC-05/06/07 Calibration depends on QA 100-label set by Jan 4** |
| **AIV-07** | None | **No** | None | Knowledge-base source storage/linking, claim-grounding evaluator, unsupported-claim flagging | `OI-03` security approval | Approved KB articles + seeded invented-policy cases | 36–52h | **No** | **No — Recommend Defer to Phase 2** |
| **AIV-08** | None | **No** | None | Repeat-run consistency threshold check (e.g., 3/5 flagged at 80%) + UI/report badges | `EXE-06` | Agreed consistency threshold | 12–18h | **No** | **Yes (if EXE-06 prioritized)** |
| **EXE-06** | None (`runner.ts` stops on first PASS) | **No** | None | N-repeat execution mode, N transcript storage, pass-rate calculation & report display | `AIV-01`, `AIV-04` | Target N (e.g., 5 runs) | 18–26h | **No** | **Yes (if prioritized over P2s)** |

---

## 6. December 22 UAT Readiness Assessment

### Readiness Matrix for December 22, 2026 (Zendesk UAT Testing Session)

| Feature | Current Readiness | Missing Work | Blocker | Est. Effort | Recommended UAT Scope |
|---|---|---|---|---|---|
| **Zendesk UAT Config & Auth** (`INT-01`, `INT-04`) | **PARTIAL (Ready for Browser + OAuth)** | Configure UAT `QA_ALLOWED_ORIGINS`, `QA_TARGET_ENVIRONMENT`, `QA_TARGET_BUILD`, `OAUTH_ENCRYPTION_KEY`, and apply fixed migrations. | Duplicate migration timestamps (`20261216000001/02`); client UAT credentials & IP access. | 4–6h | Single Zendesk UAT project via OAuth Library + manual 2FA prompt if triggered. |
| **Uploading / Preparing QA Test Cases** (`TCM-01`, `TCM-05`) | **READY** | None for core `.xlsx` import, no-code authoring, templates, and credential vaulting. | QA must provide approved UAT test cases before Dec 21. | 2–4h | Import 10–20 representative UAT cases + create 1 live no-code case. |
| **Automated Functional Execution** (`EXE-01`, `EXE-03`) | **READY (Browser UI)** | None for browser UI; standalone Zendesk REST API checks not built yet. | Worker host must reach Zendesk UAT URL. | 2–4h | Run 5–10 Zendesk UI cases (forms, Help Center, tickets) + demonstrate visible retry on a failing case. |
| **AI Chatbot Interaction** (`AIV-04`) | **NOT READY (Single-turn UI only)** | Multi-turn conversation runner not implemented. | `runner.ts:105` rejects `conversation` profile; requires Playwright UI widget steps as interim workaround. | 8–12h (single-turn browser workaround) | Demonstrate **1–2 single-turn chatbot widget UI cases** via standard browser actions (`fill` + `click` + `text` assertion). Explicitly defer multi-turn branching. |
| **AIV-01 (Input/Expected/Actual/Checks)** | **READY (Single-turn UI)** | None for single-turn; multi-turn transcript pending. | None for single-turn UI. | 0h | Show expected, observed, method, and explanation in Run Details. |
| **Partial AIV-02 (Validation Methods)** | **READY (4 deterministic + basic semantic)** | Enable `QA_SEMANTIC_VALIDATION=1` + verify OpenAI approval (`OI-03`). | External AI data-handling sign-off for UAT synthetic data. | 2–4h | Demonstrate `exact`, `contains`, `keyword`, `regex`, and opt-in `semantic` on synthetic replies. |
| **Partial AIV-06 (Scoring & Explanations)** | **PARTIAL (Explanations only)** | Add basic score display + `Needs Review` label (currently `BLOCKED`) if desired before Dec 22. | None (optional 6–8h quick-win before Dec 22). | 6–8h | Show pass/fail/uncertain explanation; position numeric thresholds & QA override for Jan 14. |
| **AIV-03 (Intent/Confidence/Entities)** | **BLOCKED** | Platform API POC not started. | Need Zendesk AI Agent API docs/credentials from client/IT. | 28–44h | **Exclude from Dec 22 demo**; use Dec 22 session to inspect Zendesk UAT tenant API capabilities. |
| **Execution Statuses & Failure Handling** (`EXE-02`, `EXE-03`) | **READY** | Map `reviewRequired` to `Needs Review` label (minor polish). | None. | 2–4h | Demonstrate Pass, Fail, Flaky (`Passed after retry`), Error, Blocked, Skipped, and failure isolation. |
| **Screenshots, Transcripts & Execution Logs** (`DEF-01`) | **READY** | Set `QA_TARGET_ENVIRONMENT` & `QA_TARGET_BUILD` on worker. | None once worker env is set. | 1–2h | Show masked screenshots, redacted console/pageerror logs, env/build badges, and coverage card. |
| **Result Review & Basic Reporting** (`DEF-02`, `RPT-01`, `RPT-02`, `RPT-03`) | **READY** | Resolve duplicate migrations; optionally set `QA_SIGNATURES_MIGRATION_APPLIED=true`. | Migration collision cleanup. | 2–4h | Classify failures (`DEF-02`), compare against previous run (`RPT-02`), export enriched Excel (`RPT-01`), and walk through Senior→Manager review (`RPT-03`). |

### Recommended Minimum End-to-End UAT Demo Workflow (Dec 22)
1. **Configure:** Add Zendesk UAT OAuth config in OAuth Library; set worker `QA_ALLOWED_ORIGINS`, `QA_TARGET_ENVIRONMENT=zendesk-uat`, `QA_TARGET_BUILD=<uat-tag>`.
2. **Author / Import:** Upload QA's synthetic UAT `.xlsx` workbook (10–15 UI cases + 2 single-turn bot widget UI cases) and verify automatic credential vaulting.
3. **Prepare & Execute:** Prepare test cases → run selected suite unattended via queue worker → show live progress, 2FA prompt (if applicable), and visible retry (`EXE-03`).
4. **Inspect Evidence & AI Check:** Open Run Details → review `Failure Evidence Coverage`, redacted execution logs, masked screenshots (`DEF-01`), and single-turn `exact`/`keyword`/`semantic` explanation (`AIV-01`/`AIV-02`).
5. **Classify, Compare & Export:** Classify failures into the 6 categories (`DEF-02`), inspect `Run Comparison` vs. prior run (`RPT-02`), download multi-sheet Excel report (`RPT-01`), and walk through QA Senior → QA Manager review & printable A4 certification (`RPT-03`).

---

## 7. December 25 Delivery Readiness (Effective Freeze: Dec 23)

With Dec 24–25 as holiday closures and Dec 22 dedicated to QA UAT, only **Dec 17, 18, 21, and Dec 23 (stabilization)** — **4 working days** — exist for Partial Phase 1A.
- **Achievable by Dec 23:**
  - Fix duplicate Supabase migration timestamps (`20261216000001/02`) and safely apply pending migrations.
  - Complete Dec 22 Zendesk UAT pilot + fix critical UAT findings on Dec 23.
  - Deliver first-class `NEEDS_REVIEW` status (`EXE-02`) and basic `AIV-06` numeric score + explanation in `semantic.ts` & Run Details.
  - Deliver working `DEF-01` (with env/build configured), `DEF-02`, `RPT-01`, `RPT-02`, `RPT-03`, `EXE-03`, OAuth Library, and Case Templates.
- **Not achievable by Dec 23:** `AIV-03` (platform POC), `AIV-04` (multi-turn branching), `INT-01`/`INT-02` (standalone Zendesk REST API adapter), or Cloudflare R2 migration.

---

## 8. January 14 Delivery Feasibility

### Capacity Reality Check (Dec 17, 2026 – Jan 14, 2027)
- **Working days:** 16 days (Dec 17, 18, 21, 22, 23, 28, 29; Jan 4, 5, 6, 7, 8, 11, 12, 13, 14 — excluding weekends and Dec 24, 25, 30, 31, Jan 1).
- **Assumed team:** **3 developers** *(assumption requiring confirmation)*.
- **Gross capacity:** `3 devs × 16 days × 8h = 384 person-hours`.
- **Realistic net engineering capacity** (accounting for Dec 22 UAT support, meetings, PR reviews, deployment, and 15–20% UAT/bug-fix contingency): **~288–320 person-hours**.
- **Estimated remaining effort for FULL proposed Jan 14 scope** (all incomplete P1s + `AIV-01`–`AIV-08` + `EXE-06` + selected P2s): **~450–640 person-hours**.

### Feasibility Conclusion
**The full proposed January 14 scope (all 31 P1s + AIV-01–AIV-08 + EXE-06 + selected P2s + AC-01–AC-11 verification) is NOT feasible in 16 working days with 3 developers.**

### Recommended Feasible January 14 Alternative (Fits ~285–315 Net Hours)
- **Commit for Jan 14 (Core P1 + Core AI MVP):**
  1. **Governance & Foundation (Done/Closing):** Migration cleanup, `DEF-01` live AC-08, `DEF-02` snapshot freeze, `RPT-01` PDF run report, `EXE-02` `NEEDS_REVIEW` + Retest Required, `TCM-01` tags + `EXE-01` run-by-tag, `TCM-02` case approval status.
  2. **Zendesk Core (`INT-01`, `INT-02`, `INT-04`, `INT-05`):** Per-project environments (`INT-04`), Zendesk REST API adapter for tickets/users/conversations (`INT-01`/`INT-02`), rate-limit + non-customer guardrails (`INT-05`).
  3. **AI Validation Core (`AIV-01`, `AIV-02`, `AIV-04` text-turn core, `AIV-05` deterministic rules, `AIV-06` scoring/thresholds/QA override, `EXE-06` + `AIV-08`):** Full layered validation for Zendesk text chatbot + 5-repeat consistency check, with calibration started once QA supplies 100 labeled responses.
  4. **Quick-Win P2s Only:** `DEF-03` (Copy/Export Defect Report — 12–16h) and `TCM-05` completion (import per-row error report + library export — 14–20h).
- **Explicitly Defer Beyond Jan 14 (Phase 1B / Phase 2):**
  - `AIV-03` *(conditional — only if Dec 22 Zendesk tenant POC confirms API exposes intent/confidence/entities; otherwise defer)*
  - `AIV-07` (Knowledge Grounding — 36–52h, high complexity + security/KB dependency)
  - `TCM-03` multi-dataset loop *(use separate cases per Q10 for Jan 14)* & `TCM-04` shared-step blocks *(use existing templates for Jan 14)*
  - `EXE-04` (Scheduling), `EXE-05` (Manual cases in run), `INT-03` (Multi-role channel simulation), `RPT-04` (10-run KPI dashboard), `ADM-03` (Company SSO), `NFR-02` (3 concurrent runs), `NFR-05` Cloudflare R2 migration *(keep Supabase Storage through Jan 14 unless Security mandates R2 before pilot)*, `NFR-08` (99% SLA hosting).

---

## 9. P2 Requirements Prioritization (Revised Based on Codebase Findings)

| ID | Requirement | Current State | Complexity | Est. Effort | Dependencies | Revised Jan 14 Decision | Rationale |
|---|---|---|---|---|---|---|---|
| **TCM-05** | Excel/CSV import & export + req/defect links | **PARTIAL** (import + results export exist) | Low | 14–20h | None | **COMPLETE by Jan 14** | 70% already built; high QA daily value for low effort. |
| **DEF-03** | Ready-to-use copy/export defect report | **NOT STARTED** | Low | 12–16h | `DEF-01`, `DEF-02` (done) | **COMPLETE by Jan 14** | Directly leverages completed `DEF-01`/`DEF-02`; replaces Jira integration (OI-08). |
| **EXE-06** | Run AI case N times & report pass rate | **NOT STARTED** | Medium | 18–26h | `AIV-01`, `AIV-04` | **COMPLETE by Jan 14** | Explicitly required by Jan 14 milestone and prerequisite for `AIV-08`. |
| **AIV-08** | Consistency across repeated runs (flag < threshold) | **NOT STARTED** | Low | 12–18h | `EXE-06` | **COMPLETE by Jan 14** | Small layer on top of `EXE-06`; fulfills Jan 14 AIV consistency goal. |
| **RPT-04** | History, multi-project view, KPIs, AI metrics | **PARTIAL** (dashboard/history/AI tokens exist) | Medium | 24–36h | `AIV-06`, `AIV-08` | **PARTIAL (basic metrics) / Defer 10-run trends** | Basic run history & AI token usage already exist; 10-run AI trend charts depend on `AIV-06`/`AIV-08` data. |
| **INT-03** | UI & channel simulation; multi-role tests | **PARTIAL** (`channel`/`actorRole` fields exist) | Medium | 20–30h | Client role accounts | **DEFER to Phase 1B** | Requires client-provisioned Light Agent/End User accounts not yet confirmed. |
| **EXE-04** | Scheduled daily/weekly/one-off runs (timezone) | **NOT STARTED** | Medium–High | 24–36h | Hosted always-on worker (`NFR-08`) | **DEFER to Phase 1B** | Useless until production worker hosting (`NFR-08`) is provisioned. |
| **EXE-05** | Manual cases recorded in the same run | **NOT STARTED** | Medium | 20–28h | None | **DEFER to Phase 1B** | Non-blocking for automated MVP; adds schema + UI surface area. |
| **AIV-07** | Grounding check against approved KB sources | **NOT STARTED** | High | 36–52h | Approved KB docs + `OI-03` Security sign-off | **DEFER to Phase 2** | Highest AI complexity; requires KB ingestion, chunking/citation, and security approval. |
| **ADM-03** | Company SSO login | **NOT STARTED** | Medium | 20–30h | IT IdP (Entra/Okta) setup | **DEFER to Phase 1B** | Blocked on IT IdP configuration; Supabase Auth + ban/deactivation already protects access. |
| **NFR-02** | Scalability (10 projects, 3,000 cases, 3 concurrent runs) | **PARTIAL** | High | 16–24h | Multi-worker hosting + paid tiers | **DEFER to Phase 1B** | Single-worker handles pilot; concurrent scaling requires infra provisioning. |
| **NFR-08** | 99% availability (08:00–20:00 SGT) | **BLOCKED** | Medium (Ops) | 16–24h | IT hosting + Vercel/Supabase Pro | **DEFER to IT/Ops rollout** | Cannot be guaranteed on local worker / free tiers. |

---

## 10. Technical Blockers and Risks

| Severity | Finding | Evidence / Reference | Recommended Mitigation | Owner |
|---|---|---|---|---|
| **CRITICAL** | **Duplicate Supabase migration timestamps** (`20261216000001` ×2, `20261216000002` ×2) | `supabase/migrations/20261216000001_assign_run_qa_senior.sql` vs. `20261216000001_qa_case_templates.sql`; `20261216000002_*` | Renumber duplicate filenames cleanly before `supabase db push`; verify remote `schema_migrations` state first. | Dev |
| **CRITICAL** | **No Conversation/Chatbot or Zendesk REST API execution adapters** | `apps/worker/src/execution/runner.ts:105-111` | Build dedicated `zendesk_api` and `conversation` (text widget/API) adapters in `apps/worker/src/execution/`. | Dev + Client/IT (API access) |
| **CRITICAL** | **Breaking signature RPC change in unapplied `20261215000001`** | `supabase/migrations/20261215000001_qa_signatures_and_certified_protection.sql:113-167`, `src/app/api/qa/reviews/route.ts:155` | Coordinate deployment of merged branch + `QA_SIGNATURES_MIGRATION_APPLIED=true` across all shared-DB instances before applying `20261215000001`. | Dev |
| **HIGH** | **AI Validation (`AIV-03`–`AIV-07`) largely unbuilt + uncalibrated** | `apps/worker/src/qa/semantic.ts` (binary only, 31 LOC) | Prioritize layered validator (`AIV-02/04/05/06`) and obtain 100+ QA-labeled pilot responses before Jan 4. | Dev + QA |
| **HIGH** | **Cloudflare R2 not integrated; no 90-day retention automation** | `@aws-sdk/client-s3` unused; `qa/worker.ts:30` uses Supabase Storage | Keep Supabase Storage for Dec 22 UAT; confirm with Security (`OI-12`) whether R2 + 90-day retention is mandatory before Jan 14. | Dev + IT/Security |
| **HIGH** | **Interrupted runs lose completed case results (`NFR-03`)** | `apps/worker/src/qa/worker.ts:122-130` commits only at end of batch | Persist per-case results incrementally or checkpoint in `qa_jobs`. | Dev |
| **HIGH** | **No hosted production worker (`NFR-08`, `EXE-04`)** | `apps/worker` runs manually via `npm run dev:worker` | Provision company-managed always-on Node/Chromium host + process supervisor and confirm Vercel Pro / Supabase Pro tiers. | IT + Dev |
| **MEDIUM** | **Certified snapshot does not freeze `failureCategory` (`DEF-02`)** | `qa_review_action_core` does not stamp `failureCategory` on `decision = 'release'` | Add approved additive SQL update to stamp `failureCategory` into `qa_reviews.snapshot` on certification. | Dev |
| **MEDIUM** | **`OAUTH_ENCRYPTION_KEY` stability** | `src/modules/oauth-library/services/oauth-crypto.ts:11-15` falls back to `SUPABASE_SECRET_KEY` | Set a dedicated, backed-up `OAUTH_ENCRYPTION_KEY` in server env before production OAuth secrets are saved. | Dev + IT |
| **MEDIUM** | **Root `npm run lint` fails on stale `apps/api/.next/` chunks; worker `tsc` fails on uninstalled `@sparticuz/chromium`** | `eslint.config.mjs:8`, `apps/worker/src/execution/runner.ts:438` | Add `apps/api/.next/**` to `eslint.config.mjs` ignores (or remove unused `apps/api` scaffold); run workspace install or add optional type handling for `@sparticuz/chromium`. | Dev |
| **LOW** | **Global worker `QA_TARGET_ENVIRONMENT`/`QA_TARGET_BUILD` not per-project** | `apps/worker/src/execution/evidence.ts:122` | Replace with per-project environment config in `INT-04`. | Dev |

---

## 11. QA Dependencies and Open Questions

To avoid schedule slips, the following items from **QA Technical Requirements (OI-01–OI-14)** and **Dev Review v4 (Questions 1–11)** must be confirmed before Dec 21–22:

1. **Zendesk UAT Access & Pilot Cases (Due: Dec 18–21):** UAT URL, test accounts (per role), OAuth app credentials, IP allowlisting, and 15–20 approved synthetic test cases (functional + chatbot).
2. **OI-03 External AI Processing Approval (Due: Dec 18):** Formal Security/Client approval to send redacted synthetic/UAT chatbot replies to OpenAI API for `AIV-02`/`AIV-06`.
3. **OI-04 Intent/Entity API Access (Due: Dec 22 UAT):** Confirm whether the target Zendesk AI Agent tenant exposes intent, confidence, and entities via API; if not, formally mark `AIV-03` blocked/deferred.
4. **AIV-06 Calibration Dataset (Due: Jan 4):** QA must provide **100+ labeled responses per pilot bot** (correct/incorrect) to calibrate thresholds and verify AC-05 (≤2% false pass) and AC-06 (≤10% false fail).
5. **Q5 / Q6 / Q7 / Q10 Alignment Decisions (Due: Dec 18):**
   - **Q5:** Predefined vs. custom tag taxonomy (`TCM-01`, `EXE-01`).
   - **Q6/Q7:** Final handling of `Passed after retry` vs. `FLAKY` and `NEEDS_REVIEW` vs. `BLOCKED` (`EXE-02`, `EXE-03`).
   - **Q10:** Whether QA will use separate cases per dataset for Jan 14 (avoiding 20–32h `TCM-03` multi-dataset engine).
   - **Q11:** Confirmation that manual 2FA prompt/session reuse is acceptable for pilot (`INT-01`).
6. **OI-12 / OI-13 Hosting & Storage Decision (Due: Dec 23):** Confirm Supabase Storage vs. mandatory Cloudflare R2, 90-day retention, and paid Vercel Pro / Supabase Pro / worker VM budget.

---

## 12. Automated Verification Results (Executed Dec 17, 2026 on `jeh` @ `bc4c1dd`)

| Check | Command | Result | Details |
|---|---|---|---|
| **ESLint (`src/`)** | `npx eslint src` | **PASSED** | `0` errors, `0` warnings. |
| **ESLint (full repo)** | `npm run lint` (`eslint .`) | **FAILED (Pre-existing)** | Fails only on unignored generated chunks in unused `apps/api/.next/**` + 4 pre-existing unused-var warnings in untouched `apps/worker/src/conversion/` & `pipeline/`. |
| **TypeScript (root)** | `npm run typecheck` | **PASSED** | `0` errors. |
| **TypeScript (worker)** | `npx tsc --noEmit -p apps/worker/tsconfig.json` | **FAILED (Pre-existing)** | `1` pre-existing error: `TS2307` missing `@sparticuz/chromium` in `apps/worker/src/execution/runner.ts:438` (not installed in `node_modules`). `0` errors in DEF-01/DEF-02/EXE-03 code. |
| **Root Unit & Security Tests** | `npm test` | **PASSED** | **160 / 160 passing** across 22 suites (auth, API auth/RLS, admin user security, invite setup, OAuth Library encryption/ACL, credential vault/masking, workbook import, review workflow/concurrency, run certification, run report/comparison, DEF-01 evidence, DEF-02 classification). |
| **Worker Execution Tests (Real Chromium)** | `npm run test:execution --workspace=apps/worker` | **PASSED** | **88 / 88 passing** (50-case Chromium run, EXE-03 retries/isolation/Excel writeback, Zendesk OAuth & 2FA helpers, screenshot & workbook credential masking, rendered message assertions). |
| **Production Build** | `npm run build` | **PASSED** | `36/36` routes compiled (`exit 0`); 3 pre-existing webpack warnings (`@sparticuz/chromium` + `module.createRequire` ×2 in `system/status/route.ts`). |

**Verification Limitations:**
- No live Zendesk UAT execution or client environment testing was performed (unauthorized / out of scope).
- No live browser visual audit was run during this read-only pass (previous DEF-02A browser audit completed Dec 16; DEF-01B visual check pending Chrome remote debugging).
- Remote Supabase database schema was not queried or modified in this audit.

---

## 13. Remaining Development Effort (Recommended Realistic Scope vs. Full Scope)

| Workstream / Requirements | Impl (h) | Integration (h) | Testing (h) | Calibration (h) | Total Range (h) | Target Phase |
|---|---:|---:|---:|---:|---:|---|
| **Migration cleanup & UAT stabilization** (duplicate timestamps, `20261215000001` rollout, `DEF-02` snapshot freeze, `RPT-01` PDF) | 12–16 | 6–8 | 6–8 | 0 | **24–32h** | Dec 17–23 |
| **Core P1 Completion** (`TCM-01` tags, `TCM-02` case approval, `EXE-01` run-by-tag, `EXE-02` `NEEDS_REVIEW`/Retest flag, `NFR-03` incremental save) | 38–52 | 12–16 | 12–16 | 0 | **62–84h** | Dec 21–Jan 5 |
| **Zendesk API & Environment Core** (`INT-01` REST API adapter, `INT-02` CRM checks, `INT-04` per-project env, `INT-05` rate limit/customer guard) | 64–92 | 20–30 | 16–26 | 0 | **100–148h** | Dec 28–Jan 8 |
| **AI Validation Core** (`AIV-01` per-turn view, `AIV-02` Layer 2 rules/refs, `AIV-04` text multi-turn, `AIV-05` behavior checks, `AIV-06` scoring/thresholds/override) | 84–120 | 24–36 | 16–24 | 12–22 | **136–202h** | Dec 21–Jan 12 |
| **AI Repeat & Consistency** (`EXE-06` + `AIV-08`) | 20–28 | 6–10 | 4–6 | 0 | **30–44h** | Jan 7–12 |
| **Quick-Win P2s** (`DEF-03` defect export + `TCM-05` import errors/export) | 18–24 | 4–6 | 4–6 | 0 | **26–36h** | Jan 11–13 |
| **Subtotal — Realistic Jan 14 Core Scope (if `INT-02` & `AIV-04` branching scoped to Zendesk pilot)** | **236–332** | **72–106** | **58–86** | **12–22** | **378–546h** *(~290–330h if trimmed to MVP pilot depth)* | **Jan 14** |
| **Deferred / Conditional Items** (`AIV-03`, `AIV-07`, `TCM-03` multi-dataset, `TCM-04` shared steps, `EXE-04/05`, `INT-03`, `RPT-04`, `ADM-03`, `NFR-02/05 R2/08`) | 180–260 | 50–75 | 40–60 | 15–25 | **285–420h** | **Post-Jan 14 (Phase 1B/2)** |

---

## 14. Revised Development Timeline and Gantt Chart

**Planning Assumptions (Require Confirmation):**
- **Team size:** 3 Developers (**Dev A — Execution & Zendesk/API**, **Dev B — AI Validation Engine**, **Dev C — Frontend, Governance, DB & Reporting**).
- **Working days:** 16 days (Dec 17–18, Dec 21–23, Dec 28–29, Jan 4–8, Jan 11–14). Excludes weekends and holidays (Dec 24, 25, 30, 31, Jan 1).
- **Contingency:** Dec 23 reserved for Dec 22 UAT fixes; Jan 13–14 reserved for regression, AC testing, and bug fixes (~18% buffer).

### Parallel Developer Track Assignment & Critical Path
- **Critical Path:** `Migration Cleanup (Dec 17)` → `Dec 22 UAT Pilot` → `Per-Project Env (INT-04) + Conversation Adapter (AIV-04)` → `Layered AI Validation & Scoring (AIV-02/05/06)` → `Repeat Consistency (EXE-06/AIV-08)` → `QA Calibration & Regression (Jan 11–14)`.
- **Dev A (Worker / Integrations):** `INT-04` per-project env → `INT-01`/`INT-02` Zendesk REST API adapter → `INT-05` rate-limit/customer guard → `NFR-03` incremental result save.
- **Dev B (AI Validation):** `AIV-06` initial score/Needs Review → `AIV-04` text multi-turn conversation runner → `AIV-02` Layer 2 rules & `AIV-05` behavioral checks → `EXE-06`/`AIV-08` repeat consistency → Calibration with QA.
- **Dev C (Frontend / DB / Governance):** Fix duplicate migrations & `DEF-02` snapshot freeze → `EXE-02` `NEEDS_REVIEW`/Retest flag + `TCM-01` tags + `TCM-02` case approval → `AIV-01`/`AIV-06` per-turn transcript & QA override UI → `DEF-03` + `TCM-05` + `RPT-01` PDF run report.

### Revised Schedule (Dec 17, 2026 – Jan 14, 2027)

| Working Period | Dev A (Worker & Zendesk) | Dev B (AI Validation) | Dev C (UI, DB & Reporting) | Milestone / Output |
|---|---|---|---|---|
| **Dec 17–18** *(2d)* | Configure Zendesk UAT worker env (`DEF-01`), OAuth test, `INT-04` design | Enable `AIV-02` semantic opt-in, prototype `AIV-06` score + explanation | Fix duplicate migrations (`20261216000001/02`), `EXE-02` `NEEDS_REVIEW` mapping | Migrations clean; UAT environment ready |
| **Dec 21** *(1d)* | Dry-run Zendesk UAT browser + single-turn bot UI cases | Dry-run `AIV-01`/`AIV-02`/partial `AIV-06` on synthetic cases | Polish UAT flows, verify Excel/Review exports | **UAT Readiness Freeze** |
| **Dec 22** *(1d)* | **QA UAT Pilot Session** + `AIV-03` Zendesk API capability check | **QA UAT Pilot Session** + gather AI expectations/rubrics | **QA UAT Pilot Session** + log UI/workflow findings | **Milestone 1: Dec 22 UAT Pilot** |
| **Dec 23** *(1d)* | Fix critical UAT execution/auth bugs | Fix critical UAT validation bugs | Fix critical UAT UI/export bugs + `DEF-02` snapshot freeze | **Milestone 2: Partial Phase 1A Delivery** *(for Dec 25)* |
| **Dec 28–29** *(2d)* | `INT-04` per-project environments + `INT-05` rate-limit/customer guard | `AIV-04` multi-turn text conversation runner (core) | `TCM-01` tags, `TCM-02` case approval status, `EXE-01` run-by-tag | Multi-turn runner & project environments |
| **Jan 4–8** *(5d)* | `INT-01` Zendesk REST API adapter + `INT-02` CRM workflow checks + `NFR-03` incremental save | `AIV-02` Layer 2 content rules, `AIV-05` behavioral checks, `AIV-06` thresholds/override, `EXE-06`/`AIV-08` | `AIV-01` per-turn transcript UI, `AIV-06` override UI, `RPT-01` Run Details PDF | **Feature-Complete Target (Jan 8)** |
| **Jan 11–12** *(2d)* | Integration testing (`INT-01/02/04/05`) + AC-03/AC-08 | AI calibration with QA's 100-label set (AC-05/06/07) | `DEF-03` Copy/Export Defect Report + `TCM-05` import errors/export | **Partial Phase 1B + Calibration** |
| **Jan 13–14** *(2d)* | Final regression, AC-01–AC-11 verification & bug fixes | Final AI validation tuning & bug fixes | Docs, User/Admin guide updates, final security check | **Milestone 3: Jan 14 Scoped Delivery** |

```mermaid
flowchart LR
  M0["Dec 17-18: Fix Migrations & UAT Prep"] --> M1["Dec 21: UAT Dry Run"]
  M1 --> UAT["Dec 22: QA UAT Pilot (Zendesk)"]
  UAT --> P1A["Dec 23: Stabilization & Partial Phase 1A"]
  P1A --> W1["Dec 28-29: INT-04/05 + AIV-04 Core + TCM-01/02"]
  W1 --> W2["Jan 4-8: INT-01/02 + AIV-02/05/06 + EXE-06/AIV-08"]
  W2 --> W3["Jan 11-12: Calibration + DEF-03 + TCM-05"]
  W3 --> FINAL["Jan 13-14: Regression & Jan 14 Scoped Delivery"]
```

---

## 15. Final Recommendations

1. **Immediately fix the duplicate migration filenames (`20261216000001` & `20261216000002`)** before running `supabase db push` on the shared database, and coordinate `20261215000001` (`QA_SIGNATURES_MIGRATION_APPLIED=true`) across all environments sharing that DB.
2. **Keep Dec 22 UAT focused on what is genuinely ready:** Zendesk browser UI flows, Excel/template authoring, OAuth/2FA, `EXE-03` retries, `DEF-01` evidence, `DEF-02` classification, `RPT-01`/`RPT-02`/`RPT-03` reporting/certification, and single-turn `AIV-01`/`AIV-02` validation. Use the session to validate Zendesk AI Agent API access (`AIV-03` / `OI-04`).
3. **Re-baseline January 14 scope formally with QA:** Commit to **Core P1 (Zendesk UI + API + Per-Project Env + Governance) + Layered Text AI Validation (`AIV-01/02/04/05/06` + `EXE-06/AIV-08`) + Quick-Win P2s (`DEF-03`, `TCM-05`)**, and explicitly move `AIV-07` (Grounding), `AIV-03` (unless POC succeeds Dec 22), `EXE-04/05`, `INT-03`, `RPT-04` trends, `ADM-03` SSO, and `NFR-05` Cloudflare R2 migration into Phase 1B/2.
4. **Lock QA & IT prerequisites by Dec 18–21:** Confirm 3-developer allocation, obtain Zendesk UAT access + 15–20 synthetic pilot cases, obtain `OI-03` OpenAI approval, and schedule QA's 100-response calibration labeling to arrive no later than **Jan 4, 2027**.
