# Package S5-D2A — Preparation, Import, Email & G1–G8 Integration Audit

**Date:** 2026-12-29  
**Mode:** Investigation-only (zero source code, workbook, or database mutations performed)  
**Workbooks Inspected (Read-Only):**
- `apps/worker/BIMB_Sprint5_Regression_Draft.xlsx` (16 cases: `REG-S5-001` – `REG-S5-016`)
- `apps/worker/BIMB_Sprint5_Batch1.xlsx` (2 cases: `REG-S5-001`, `REG-S5-002`)

---

## 1. Overall Findings

Reproducing the preparation pipeline against `BIMB_Sprint5_Regression_Draft.xlsx` via `prepareCaseWorkbookFromExcel()` → `prepareLibraryCases()` reproduces the **exact** user-reported counts:

- **2 `READY`**: `REG-S5-001`, `REG-S5-002`
- **13 `NEEDS_CLARIFICATION` ("Review")**: `REG-S5-003`, `REG-S5-004`, `REG-S5-006`, `REG-S5-007`, `REG-S5-008`, `REG-S5-009`, `REG-S5-010`, `REG-S5-011`, `REG-S5-012`, `REG-S5-013`, `REG-S5-014`, `REG-S5-015`, `REG-S5-016`
- **1 `UNSUPPORTED`**: `REG-S5-005` (excluded from the UI's "Review" pill by [`qa-case-library.tsx:1886`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/src/modules/test-cases/components/qa-case-library.tsx#L1886), which explains why **2 Ready + 13 Review = 15** while the workbook has **16** cases)

The persistent Review statuses are caused by **both** (A) unrevised natural-language draft instructions in the workbook AND (B) **seven genuine generic system defects** in the import, browser-authoring, email routing, preparation, and G1–G8 integration layers:

1. **SMTP/IMAP Connection Blindness:** `resolveBrowserAuthoring()` and `regressionSetupHints()` unconditionally ask for a **webmail URL** (`mail.google.com` / `outlook`) whenever steps describe sending an email, completely ignoring the user's connected SMTP/IMAP mailbox.
2. **Email Channel Bypasses Strict Registry:** `conversion.processor.ts:210` only engages `strict-browser.registry.ts` (and G5 browser controls) for `Channel: Web` / `Browser`, routing `Channel: Email` to the legacy mapper.
3. **Duplicate Validation Messages:** `strict-browser.registry.ts:224` writes every step failure into both `unmappableSteps` and `clarificationQuestions` with different prefixes, and `qa-preparation.ts:535-539` concatenates both into `reasons`, causing every failed step to appear **twice** in the UI.
4. **Silent `QA Metadata` Skip on Re-Import (`skipUnchanged`):** `diffExcelImportAgainstExisting()` in `qa-case-import.ts:413-421` only compares the 7 text columns and ignores `dependencies`, `identity`, `mutation`, `asyncVerification`, and `semanticEvaluation`. Re-importing a workbook whose only changes are in `QA Metadata` (with default `skipUnchanged = true`) silently skips those cases!
5. **`QA Metadata` Dropped on SheetJS Fallback:** `parseOptionalWorkbookMetadata()` is only called in the ExcelJS branch of `prepareCaseWorkbookFromExcel()`, not in `prepareCaseWorkbookFallback()`.
6. **Stale Connection / Preparation Coupling:** Updating Zendesk Account or SMTP/IMAP connections in the Connections dialog does not trigger preparation reassessment, and `check_browser_accounts` only validates the `"default"` Zendesk session (not named G3 aliases).
7. **Unwired G4/G6 Live Runtime Loops:** `createMutationLedger()` (G4) is not yet instantiated inside `runBrowserCases()`, and `qa-direct-runner.ts` does not pass any live `asyncAdapters` (G6) into `runWorkflow()`.

---

## 2. Complete Preparation Pipeline Trace

```text
Excel Upload (qa-case-library.tsx)
  └─▶ POST /api/projects/[projectId]/qa (multipart/form-data) [route.ts:127]
        ├─▶ readImport() → prepareCaseWorkbookFromExcel() [qa-case-import.ts:560]
        │     ├─▶ ExcelJS loadWorkbook() + executableWorksheets() [workbook-integrity.ts]
        │     ├─▶ findHeaderMap() + extractWorksheetCases() [normalize.ts]
        │     ├─▶ parseOptionalWorkbookMetadata() [workbook-metadata.ts]  ⚠️ ExcelJS branch ONLY
        │     └─▶ (on ExcelJS error) prepareCaseWorkbookFallback()        ⚠️ Drops QA Metadata
        ├─▶ resolveExcelImportConflicts() [qa-case-import.ts:260]         ✓ Preserves G2–G7 on same-file re-import
        ├─▶ diffExcelImportAgainstExisting() [qa-case-import.ts:390]      ⚠️ Ignores G2–G7 metadata diffs!
        └─▶ rpc("qa_import_cases") → persists content JSONB + increments current_version
  └─▶ POST /api/projects/[projectId]/qa { action: "prepare" } [route.ts:260]
        └─▶ prepareLibraryCases() [qa-preparation.ts:111]
              ├─▶ planDependencies() [dependencies.ts]                    ✓ G2 graph/version/cycle check
              ├─▶ parseIdentityConfig / Mutation / Async / Semantic       ✓ G3/G4/G6/G7 schema validation
              ├─▶ Legacy multi-account prose check [qa-preparation.ts:250]⚠️ Blocks REG-S5-005 unless observerCheck set
              ├─▶ resolveBrowserAuthoring() [browser-authoring.ts:124]    ⚠️ Demands Webmail URL for email prose!
              ├─▶ convertPipelineData() [conversion.processor.ts:120]
              │     ├─▶ strictBrowser = /^(web|browser)$/i [line 210]     ⚠️ Email channel skips Strict/G5!
              │     ├─▶ mapStrictBrowserCase() [strict-browser.registry.ts] ⚠️ Pushes duplicate step errors
              │     └─▶ mapTestCaseDeterministically() [legacy mapper]
              ├─▶ BROWSER_ACTIONS / BROWSER_ASSERTIONS gate [line 520]    ⚠️ Blocks non-playwright adapters
              └─▶ reasons merge [line 535]                                ⚠️ Emits duplicate step reasons + webmail hint
  └─▶ POST /api/projects/[projectId]/qa { action: "check_browser_accounts" } [route.ts:294]
        └─▶ Validates ONLY "default" Zendesk session                      ⚠️ Ignores named G3 aliases & SMTP/IMAP
```

---

## 3. Root Cause Analysis

| Symptom | Confirmed Root Cause | File & Line |
|---|---|---|
| Only 2 Ready + 13 Review (missing 16th case) | `REG-S5-005` is classified `UNSUPPORTED` (not `NEEDS_CLARIFICATION`), and the UI "Review" counter excludes `UNSUPPORTED` (`status !== "UNSUPPORTED"`). | `qa-preparation.ts:250`, `qa-case-library.tsx:1886` |
| Email cases request Webmail URL even with SMTP/IMAP connected | `resolveBrowserAuthoring()` matches `"Customer sends the email..."` and demands a `URL` ("What webmail URL should the test sender open?") without checking SMTP/IMAP; `regressionSetupHints()` also hardcodes `mail.google.com\|outlook`. | `browser-authoring.ts:138-145`, `qa-preparation.ts:96-102` |
| Duplicate validation messages on strict cases | `recordError()` pushes the same step error into both `unmappableSteps` and `clarificationQuestions` with different prefixes (`“step”` vs `Test Steps: step`), defeating `new Set(...)` deduplication. | `strict-browser.registry.ts:224`, `qa-preparation.ts:535-539` |
| Revised `QA Metadata` silently ignored on re-import | `diffExcelImportAgainstExisting()` compares only text columns; when `skipUnchanged` defaults to `true`, metadata-only updates are skipped. | `qa-case-import.ts:413-421`, `qa-case-library.tsx:1389` |
| `REG-S5-003, 004, 006–009, 013–016` fail strict parsing | Workbook rows still contain unrevised manual draft prose (`Log in`, `Use`, `Open`, `Pick`, `Set`, unquoted targets, prose expected outputs, missing ticket URL). | `BIMB_Sprint5_Regression_Draft.xlsx` |

---

## 4. Individual Audit of All 16 Regression Cases (`BIMB_Sprint5_Regression_Draft.xlsx`)

| ID | Channel | Status | Exact Validation Error(s) | Root Cause | Responsible File / Function | Required Fix Type | Recommended Resolution |
|---|---|---|---|---|---|---|---|
| **REG-S5-001** | Web | `READY` | None | Strict syntax valid | `mapStrictBrowserCase()` | None (live selector verification only) | Execute controlled live verification |
| **REG-S5-002** | Web | `READY` | None | Strict syntax valid | `mapStrictBrowserCase()` | None (live selector verification only) | Execute controlled live verification |
| **REG-S5-003** | Web | `NEEDS_CLARIFICATION` | Unknown verbs (`log`, `use`), invalid CSS selectors, missing `Navigate`, unmapped Expected Output (**duplicated 2×**) | Manual draft prose + duplicate error formatter | `strict-browser.registry.ts:224`, `qa-preparation.ts:535` | **Workbook + System** | Fix duplicate error reporting; rewrite to strict G5 steps + `QA Metadata` (`create`, `Outputs`) after live DOM inspection |
| **REG-S5-004** | Web | `NEEDS_CLARIFICATION` | Unknown verbs (`log`, `use`, `open`, `pick`), invalid CSS selectors, unmapped Expected Output (**duplicated 2×**) | Manual draft prose + missing scorecard URL | `strict-browser.registry.ts:224` | **Workbook + System** | Rewrite to strict G5 steps + `QA Metadata` (`Requires: REG-S5-003`, `restore_original`) after live DOM inspection |
| **REG-S5-005** | Web | `UNSUPPORTED` | *"This case changes Zendesk accounts during the test. Split the roles into separate cases..."* | Hardcoded prose check blocks multi-account cases unless `identity.observerCheck` is configured | `qa-preparation.ts:250` | **Workbook + System + Connection** | Connect `admin` + `agent` aliases in Connections; add `QA Metadata` `identity.observerCheck` + strict steps; expose `observerCheck` in Case Editor |
| **REG-S5-006** | Web | `NEEDS_CLARIFICATION` | Unknown verbs (`go`, `under`, `change`, `reopen`), invalid CSS selector, unmapped Expected Output (**duplicated 2×**) | Manual draft prose | `strict-browser.registry.ts:224` | **Workbook + Connection** | Rewrite to strict G5 steps + `QA Metadata` (`Requires: REG-S5-005`, `update`, `observerCheck`) |
| **REG-S5-007** | Web | `NEEDS_CLARIFICATION` | Unknown verbs (`log`, `go`), invalid CSS selectors, unmapped `Enter`/Expected Output (**duplicated 2×**) | Manual draft prose | `strict-browser.registry.ts:224` | **Workbook** | Rewrite to strict G5 steps + `QA Metadata` (`create` `topic`, `Outputs`) after live Admin Center inspection |
| **REG-S5-008** | Web | `NEEDS_CLARIFICATION` | Unknown verbs (`log`, `set`), invalid CSS selectors, unmapped `Fill`/`Wait`/Expected Output (**duplicated 2×**) | Manual draft prose + no live G6 Topic adapter | `strict-browser.registry.ts:224`, `qa-direct-runner.ts` | **Workbook + System (G6 live adapter)** | Wire live G6 verification path (or DOM poll) + rewrite to strict steps + `QA Metadata` (`Requires: REG-S5-007`, `asyncVerification`) |
| **REG-S5-009** | Web | `NEEDS_CLARIFICATION` | Unknown verbs (`log`), invalid CSS selectors, unmapped `Enter`/Expected Output (**duplicated 2×**) | Manual draft prose | `strict-browser.registry.ts:224` | **Workbook** | Rewrite to strict G5 steps (`Reload the page`, `publish`) + `QA Metadata` after live Auto Assist inspection |
| **REG-S5-010** | Email | `NEEDS_CLARIFICATION` | *"What webmail URL should the test sender open?"*, *"What subject..."*, *"What exact text..."* | `resolveBrowserAuthoring()` demands webmail URL ignoring SMTP/IMAP + workbook uses prose instead of `TO`/`SUBJECT`/`BODY` & `Send email using Test Data` | `browser-authoring.ts:138-151`, `qa-preparation.ts:96-102` | **System + Workbook** | Fix `browser-authoring.ts` & `qa-preparation.ts` to recognize SMTP/IMAP & `Send email using Test Data`; update Test Data (`TO`, `SUBJECT`, `BODY`) + G6 Topic verification |
| **REG-S5-011** | Email | `NEEDS_CLARIFICATION` | Same 3 questions as `REG-S5-010` | Same as `REG-S5-010` | `browser-authoring.ts:138-151` | **System + Workbook** | Same as `REG-S5-010` |
| **REG-S5-012** | Email | `NEEDS_CLARIFICATION` | Same 3 questions as `REG-S5-010` | Same as `REG-S5-010` | `browser-authoring.ts:138-151` | **System + Workbook** | Same as `REG-S5-010` |
| **REG-S5-013** | Web | `NEEDS_CLARIFICATION` | Unknown verbs (`log`, `open`), invalid CSS selector, unmapped Expected Output (**duplicated 2×**) | Manual draft prose + G7 semantic config not attached | `strict-browser.registry.ts:224` | **Workbook + System + Calibration** | Rewrite to strict steps + `QA Metadata` (`semanticEvaluation`), allow G7 cases without redundant deterministic expected line, calibrate thresholds |
| **REG-S5-014** | Web | `NEEDS_CLARIFICATION` | Unknown verbs (`log`, `open`, `type`), invalid CSS selector, unmapped Expected Output (**duplicated 2×**) | Manual draft prose + G7 semantic config not attached | `strict-browser.registry.ts:224` | **Workbook + System + Calibration** | Same as `REG-S5-013` |
| **REG-S5-015** | Web | `NEEDS_CLARIFICATION` | Unknown verbs (`log`, `open`), invalid CSS selector, unmapped Expected Output (**duplicated 2×**) | Manual draft prose + missing ticket URL + G7 config not attached | `strict-browser.registry.ts:224` | **Workbook + System + Calibration** | Supply concrete ticket URL + strict steps + `QA Metadata` (`semanticEvaluation`) + calibrate thresholds |
| **REG-S5-016** | Web | `NEEDS_CLARIFICATION` | *"What is the URL of the existing Zendesk ticket this case should open?"* | `browser-authoring.ts:18` matches `"Open the same ticket"` and requires explicit `URL:` in Test Data | `browser-authoring.ts:18,175-184` | **Workbook + System + Calibration** | Supply ticket URL (or G2 `Requires: REG-S5-015`) + strict steps + `semanticEvaluation` + calibrate thresholds |

*(Note: `BIMB_Sprint5_Batch1.xlsx` contains only `REG-S5-001` and `REG-S5-002`, both of which return `READY` with 0 errors.)*

---

## 5. SMTP / IMAP Integration Audit Findings

1. **Why Email cases ask for a Webmail URL:** `browser-authoring.ts:138-145` tests `sendEmail = /^(?:the customer\s+|customer\s+)?sends?\s+(?:a|an|the|new)\s+(?:[^.]{0,45}\s+)?email\b/i` and pushes `"What webmail URL should the test sender open?"` whenever `URL` is absent — even when SMTP/IMAP is connected! `qa-preparation.ts:96-102` repeats this webmail-URL hint (`mail.google.com|outlook`).
2. **Is `"Send email using Test Data"` supported end-to-end?**
   - **Strict Registry (`Channel: Web`):** YES (`strict-browser.registry.ts:131-145` parses `Send email using Test Data` into `{ type: "sendEmail", to, subject, body }` using `TO`/`RECIPIENT`, `SUBJECT`, `BODY`).
   - **Legacy Mapper (`Channel: Email`):** Partially — `explicit.grammar.ts:246` parses `Send email using Test Data` into `sendEmail`, **but** `conversion.processor.ts:210` prevents `Channel: Email` from using Strict Browser Registry v1 + G5 browser steps (such as navigating to Zendesk Support after sending an email and asserting a UI element!).
   - **Execution (`runner.ts:580-613` & `email.ts`):** YES — `sendEmail` uses `sendEmailViaSmtp()` and `waitForEmailReply` uses `waitForEmailReplyViaImap()` using `QA_EMAIL_USER`/`QA_EMAIL_PASS`/`QA_SMTP_*`/`QA_IMAP_*` populated by `qa-direct-runner.ts` from `getUserEmailConnection(userId)`.
3. **Are connected email accounts recognized during preparation?** **NO.** Neither `prepareLibraryCases()` nor `check_browser_accounts` inspects `getUserEmailConnection(userId)`.
4. **Test Data validation:** `strict-browser.registry.ts` requires `TO` (or `RECIPIENT`/`EMAIL_TO`), `SUBJECT`, and optional `BODY` (defaults to `SUBJECT`). `BIMB_Sprint5_Regression_Draft.xlsx` uses `Sample email: '...'` instead of those keys.

---

## 6. G1–G8 Integration Audit (Implemented Contracts vs Executable Integrations)

| Capability | Worker Contract / Unit Tests | Parser & Preparation | Live Runner / Direct Runner | Frontend / Re-Import |
|---|---|---|---|---|
| **G1 Workbook Integrity** | Implemented & tested | Wired (`workbook-integrity.ts`) | Wired (`assertUniqueCaseIds`) | Wired |
| **G2 Dependencies & Outputs** | Implemented & tested | Wired (`planDependencies`, `checkBindings`) | Wired (`createDependencyRun`) | Wired (`AdvancedExecutionPanel`); **missing from `diffExcelImportAgainstExisting()`** |
| **G3 Multiple Identities** | Implemented & tested | Schema validated; **prose check still blocks unless `observerCheck` set** | Wired (`QA_IDENTITY_STORAGE_STATES`, `identity-run.ts`) | Alias switcher wired; **`check_browser_accounts` only checks `"default"`**; Case Editor lacks inline `observerCheck` form |
| **G4 Mutations & Cleanup** | `createMutationLedger()` implemented & tested | Schema validated (`parseMutationConfig`) | `mutationAttempted` retry guard wired; **`createMutationLedger()` not yet instantiated inside `runBrowserCases()`** | Wired; **missing from `diffExcelImportAgainstExisting()`** |
| **G5 Advanced Browser Controls** | Implemented & tested | Wired for `Channel: Web`/`Browser` only | Wired (`browser.ts`, `runner.ts`) | Wired (`conversion-results-panel.tsx`); **not reachable under `Channel: Email`** |
| **G6 Async Verification** | Implemented & tested | Schema validated (`parseAsyncVerificationConfig`) | `runner.ts` invokes `runAsyncVerification()`; **`qa-direct-runner.ts` wires ZERO live adapters** | Wired; **missing from `diffExcelImportAgainstExisting()`** |
| **G7 Semantic Evaluation** | Implemented & tested | Schema validated; **strict mode still requires a deterministic Expected Output line even when G7 is enabled** | Wired (`createSemanticEvaluator` in `qa-direct-runner.ts` → `runner.ts`) | Wired; **missing from `diffExcelImportAgainstExisting()`** |
| **G8 `QA Metadata` v1.0** | Implemented & tested | Wired in ExcelJS path | Consumed via `QaCaseContent` | **Dropped in SheetJS fallback** and **ignored by `diffExcelImportAgainstExisting()`** |

---

## 7. Recommended Generic System Corrections (Pending Approval)

1. **Deduplicate strict step validation messages (`qa-preparation.ts:535-539`):** Do not emit both `unmappableSteps` and `Test Steps: ...` clarification entries for the exact same step.
2. **Fix SMTP/IMAP awareness in preparation & authoring (`browser-authoring.ts`, `qa-preparation.ts`, `route.ts`):**
   - Stop asking for a webmail URL when `Send email` / SMTP syntax is used or when the user has a connected SMTP/IMAP mailbox (`getUserEmailConnection(userId)`).
   - Allow `Channel: Email` cases written in Strict Browser Registry syntax (starting with `Send email` or `Navigate`) to route cleanly through `strict-browser.registry.ts` so hybrid Email + Zendesk Web verification cases can use G5 browser actions!
   - Re-evaluate preparation or surface connection-readiness accurately when SMTP/IMAP or Zendesk sessions change.
3. **Fix `QA Metadata` re-import diff & SheetJS fallback (`qa-case-import.ts`):**
   - Include `dependencies`, `identity`, `mutation`, `asyncVerification`, and `semanticEvaluation` in `diffExcelImportAgainstExisting()` so metadata-only revisions are never skipped by `skipUnchanged`.
   - Parse `QA Metadata` in `prepareCaseWorkbookFallback()` (SheetJS path) as well.
4. **Complete G3/G4/G6/G7 preparation & preflight wiring:**
   - Extend `check_browser_accounts` (`route.ts`) to validate all requested non-default `identity.primary` / `identity.observer` aliases and SMTP/IMAP status.
   - Allow cases with `semanticEvaluation.enabled === true` (or `asyncVerification`) to pass strict preparation without requiring a redundant deterministic `Expected Output` line.
   - Instantiate `createMutationLedger()` inside `runBrowserCases()` for G4 runtime tracking, and wire a live read-only `zendesk_ticket` / verified Topic adapter into `qa-direct-runner.ts` once sandbox API/DOM behavior is confirmed.

---

## 8. Required Workbook Corrections (After Live Selector Verification)

1. Keep `REG-S5-001` and `REG-S5-002` as-is (already `READY`).
2. For `REG-S5-003`–`009` and `REG-S5-013`–`016`: replace `"DRAFT - Manual requirements only"` prose with numbered Strict Browser Registry v1 / G5 steps (`Navigate to the URL in Test Data`, `Click`, `Fill`, `Select`, `Reload the page`, `Extract`), concrete URLs, and verified selectors, plus optional `QA Metadata` v1.0 rows for G2/G3/G4/G6/G7.
3. For `REG-S5-010`–`012`: replace `Sample email: '...'` with `TO: ...`, `SUBJECT: ...`, `BODY: ...` in Test Data and use `"1. Send email using Test Data"` followed by verified Zendesk Support / G6 Topic verification steps.

---

## 9. Prioritized Implementation Plan (Awaiting Approval)

1. **P0 (Immediate — Eliminates False Review/Skip Bugs):**
   - Fix duplicate step errors in `qa-preparation.ts`.
   - Fix SMTP/IMAP webmail-URL false prompt in `browser-authoring.ts` & `qa-preparation.ts` + allow `Channel: Email` strict-syntax routing in `conversion.processor.ts`.
   - Fix `diffExcelImportAgainstExisting()` and SheetJS fallback in `qa-case-import.ts` so `QA Metadata` updates are never silently skipped.
2. **P1 (Preparation & Preflight Completeness):**
   - Allow `semanticEvaluation` / `asyncVerification` cases to satisfy Expected Output in `qa-preparation.ts`.
   - Extend `check_browser_accounts` to verify named G3 identity aliases + SMTP/IMAP connection status, and trigger preparation refresh when connections change.
   - Wire `createMutationLedger()` into `runBrowserCases()`.
3. **P2 (Live Sandbox Verification & Workbook Finalization):**
   - Enable Chrome remote debugging → inspect live Zendesk selectors for `REG-S5-003`–`016` and confirm Intelligent Triage Topic exposure (API vs DOM) → wire live G6 adapter → author final revised BIMB Sprint 5 workbook with `QA Metadata` v1.0.
