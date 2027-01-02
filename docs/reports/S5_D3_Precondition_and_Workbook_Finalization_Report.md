# Package S5-D3 — Pre-Condition Validation and Final Workbook Report

**Date:** 2026-12-29  
**Produced Workbook:** [`BIMB_Sprint5_Regression_Final_v2.xlsx`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/BIMB_Sprint5_Regression_Final_v2.xlsx)  
**Source Workbooks Preserved Untouched:** `apps/worker/BIMB_Sprint5_Regression_Draft.xlsx`, `BIMB_Sprint5_Regression_Revised_Draft.xlsx`, `BIMB_Sprint5_Regression_Final.xlsx` *(Note: `BIMB_Sprint5_Regression_Formatted.xlsx` was not present in the repository; `BIMB_Sprint5_Regression_Final.xlsx` / `BIMB_Sprint5_Regression_Revised_Draft.xlsx` were used as the source and formatted per Section 6.)*

---

## 1. Confirmed Pre-Condition Behavior (Source-Code Audit & A/B Test)

### Code Audit
- **Import (`src/modules/test-cases/services/qa-case-import.ts:108-142`):** Only checks whether `precondition` is blank (marks `draft: true`) or contains suspected plaintext credentials (`reviewCredentialText`). It does **not** check for `DRAFT`, `Manual requirements only`, or `Do not run`.
- **Preparation (`src/modules/test-cases/services/qa-preparation.ts:231-232, 257`):**
  - Checks `precondition` for `credentialReviewMarker` (`CREDENTIAL_REVIEW`) and environment variables (`caseUsesEnvironmentVariables`).
  - Line 257 checks `/\b(?:Private filters|Admin)\b/i.test(\`${precondition}\n${steps}\`)` **only** when `steps` explicitly says `"sign/log in as agent account"` and no G3 `identity.observer` is configured.
- **Strict Parser (`apps/worker/src/conversion/utils/strict-browser.registry.ts`):** Does **not** accept or parse `preCondition` at all.
- **Execution (`apps/worker/src/execution/runner.ts`):** Never interprets `preCondition` as browser actions.

### Empirical A/B Test Result
Running identical strict-syntax cases through `prepareLibraryCases()` with and without `DRAFT - Manual requirements only. Do not run.` in `Pre-Condition`:
- `WITH_DRAFT_WORDING`: **`READY []`**
- `WITH_CLEAN_PRECOND`: **`READY []`**

## 2. Does Draft Wording Cause Review Status?

**No.** `DRAFT - Manual requirements only. Do not run.` does **not** cause `Review` (`NEEDS_CLARIFICATION`), `UNSUPPORTED`, or any execution block. All 14 `NEEDS_CLARIFICATION` statuses in `BIMB_Sprint5_Regression_Final_v2.xlsx` are caused solely by unverified manual prose in `Test Steps` / missing URLs awaiting live DOM selector capture.

> **Safety Note:** Because prose in `Pre-Condition` is not enforced by the execution engine, unverified cases must rely on structured safeguards (`draft: true`, `skipReason`, or uncompiled strict steps) rather than prose warnings to prevent unintended execution.

---

## 3. Before-and-After Pre-Condition Standardization (All 16 Cases)

| ID | Before (`Draft` / `Revised_Draft`) | After (`BIMB_Sprint5_Regression_Final_v2.xlsx`) |
|---|---|---|
| **REG-S5-001** | `BankIslam-SandBox Zendesk Account with QA settings access. Fresh page with empty search and collapsed tiers.` | `Zendesk account with QA Settings access connected. Root Causes page starts with empty search and collapsed tiers.` |
| **REG-S5-002** | `BankIslam-SandBox Zendesk Account with QA settings access. Fresh page with empty search and collapsed tiers.` | `Zendesk account with QA Settings access connected. Root Causes page starts with empty search and collapsed tiers.` |
| **REG-S5-003** | `DRAFT - Manual requirements only. Do not run. \| Admin account with permission to manage root causes.` | `Zendesk Admin account connected. QA Root Causes settings accessible. Permission to create and delete test root causes available.` |
| **REG-S5-004** | `DRAFT - Manual requirements only. Do not run. \| REG-S5-003 is done.` | `Zendesk Admin account connected. Preceding case REG-S5-003 completed. Authorized sandbox scorecard available for edit and restoration.` |
| **REG-S5-005** | `DRAFT - Manual requirements only. Do not run. \| Admin account, plus one Agent account to check visibility.` | `Zendesk Admin (primary) and Agent (observer) accounts connected in Connections. QA Conversations accessible.` |
| **REG-S5-006** | `DRAFT - Manual requirements only. Do not run. \| REG-S5-005 is done.` | `Zendesk Admin (primary) and Agent (observer) accounts connected. Preceding case REG-S5-005 completed.` |
| **REG-S5-007** | `DRAFT - Manual requirements only. Do not run. \| Admin account. A topic name and description are ready.` | `Zendesk Admin account connected. Admin Center Intelligent Triage Topics accessible with permission to create and remove test topics.` |
| **REG-S5-008** | `DRAFT - Manual requirements only. Do not run. \| REG-S5-007 is done.` | `Zendesk Agent account connected. Preceding case REG-S5-007 completed. Intelligent Triage enabled on sandbox.` |
| **REG-S5-009** | `DRAFT - Manual requirements only. Do not run. \| Auto Assist is turned on for the Admin.` | `Zendesk Admin account connected. Auto Assist enabled with permission to create, publish, and unpublish/delete test procedures.` |
| **REG-S5-010** | `DRAFT - Manual requirements only. Do not run. \| Ticket has the tag 'agent_copilot_enabled'...` | `Email (SMTP/IMAP) mailbox and Zendesk Agent account connected. Authorized sandbox recipient configured and agent_copilot_enabled trigger active.` |
| **REG-S5-011** | `DRAFT - Manual requirements only. Do not run. \| Ticket has the tag 'agent_copilot_enabled'...` | `Email (SMTP/IMAP) mailbox and Zendesk Agent account connected. Authorized sandbox recipient configured and agent_copilot_enabled trigger active.` |
| **REG-S5-012** | `DRAFT - Manual requirements only. Do not run. \| Ticket has the tag 'agent_copilot_enabled'...` | `Email (SMTP/IMAP) mailbox and Zendesk Agent account connected. Authorized sandbox recipient configured and agent_copilot_enabled trigger active.` |
| **REG-S5-013** | `DRAFT - Manual requirements only. Do not run. \| Ticket has the tag 'agent_copilot_enabled'...` | `Zendesk Agent account connected. Sandbox ticket with agent_copilot_enabled tag available. Approved AI semantic evaluator configured.` |
| **REG-S5-014** | `DRAFT - Manual requirements only. Do not run. \| Ticket has the tag 'agent_copilot_enabled'...` | `Zendesk Agent account connected. Sandbox ticket with agent_copilot_enabled tag available. Approved AI semantic evaluator configured.` |
| **REG-S5-015** | `DRAFT - Manual requirements only. Do not run. \| A ticket with a few back-and-forth messages...` | `Zendesk Agent account connected. Multi-message sandbox ticket available. Approved AI semantic evaluator configured.` |
| **REG-S5-016** | `DRAFT - Manual requirements only. Do not run. \| REG-S5-015 done. Add one more reply...` | `Zendesk Agent account connected. Preceding case REG-S5-015 completed on a disposable multi-message ticket. Reply permission and AI evaluator available.` |

---

## 4. Workbook Preparation Results for All 16 Cases (`BIMB_Sprint5_Regression_Final_v2.xlsx`)

Verified via `prepareCaseWorkbookFromExcel()` → `prepareLibraryCases()` (`deterministicOnly: true`, `hasEmailConnection: true`):

| ID | Previous Status (`Revised_Draft`) | Updated Status (`Final_v2`) | Draft Wording Affected Readiness? | Remaining Validation Errors | Connection Readiness | Runtime Readiness | Remaining Execution Blockers |
|---|---|---|---|---|---|---|---|
| **REG-S5-001** | `READY` | **`READY`** | No | 0 | Needs fresh Zendesk sign-in (saved session returned 401) | **Ready once reconnected** | Reconnect Zendesk in Connections |
| **REG-S5-002** | `READY` | **`READY`** | No | 0 | Needs fresh Zendesk sign-in | **Ready once reconnected** | Reconnect Zendesk in Connections |
| **REG-S5-003** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 4 (unverified prose steps) | Needs `admin` alias | Blocked | Live Root Causes DOM selectors + delete permission |
| **REG-S5-004** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 8 (unverified prose steps) | Needs `admin` alias | Blocked | Authorized scorecard URL + live edit/restore selectors |
| **REG-S5-005** | `UNSUPPORTED` | `NEEDS_CLARIFICATION` | No (fixed by G3 `QA Metadata`) | 6 (unverified prose steps) | Needs `admin` + `agent` aliases | Blocked | Live QA Conversations selectors + `observerCheck` selector |
| **REG-S5-006** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 5 (unverified prose steps) | Needs `admin` + `agent` aliases | Blocked | Live filter edit/date/delete selectors |
| **REG-S5-007** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 5 (unverified prose steps) | Needs `admin` alias | Blocked | Live Admin Center Topic selectors + delete policy |
| **REG-S5-008** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 12 (unverified prose steps) | Needs Zendesk sign-in | Blocked | Live selectors + live G6 Topic read adapter |
| **REG-S5-009** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 6 (unverified prose steps) | Needs `admin` alias | Blocked | Live Auto Assist selectors + unpublish permission |
| **REG-S5-010** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 8 (Steps 3–4 prose) | SMTP/IMAP connected; Zendesk needs reconnect | Blocked | Verify sandbox recipient + live G6 Topic read path |
| **REG-S5-011** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 8 (Steps 3–4 prose) | Same as `REG-S5-010` | Blocked | Same as `REG-S5-010` |
| **REG-S5-012** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 8 (Steps 3–4 prose) | Same as `REG-S5-010` | Blocked | Same as `REG-S5-010` |
| **REG-S5-013** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 3 (unverified prose steps) | Zendesk + AI evaluator | Blocked | Live Copilot selectors + ticket URL + **QA calibration** |
| **REG-S5-014** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 4 (unverified prose steps) | Zendesk + AI evaluator | Blocked | Live Copilot selectors + ticket URL + **QA calibration** |
| **REG-S5-015** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 3 (unverified prose steps) | Zendesk + AI evaluator | Blocked | Live Summary selectors + ticket URL + **QA calibration** |
| **REG-S5-016** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | No | 1 (missing ticket URL) | Zendesk + AI evaluator | Blocked | Disposable ticket URL + Refresh selectors + **QA calibration** |

---

## 5. Hidden `QA Metadata` Import Verification

Verified `BIMB_Sprint5_Regression_Final_v2.xlsx` (one visible `Test Cases` sheet with frozen header, wrapped text, readable column widths, blank result columns + one **hidden** `state: "hidden"` `QA Metadata` sheet):
- **ExcelJS Importer:** `16` cases imported from `["Test Cases"]` only; **`11/11` `QA Metadata` v1.0 rows parsed and bound** with 0 errors; hidden metadata sheet was **never** exposed as executable test cases.
- **SheetJS Fallback Importer:** `16` cases imported from `["Test Cases"]` only; **`11/11` `QA Metadata` v1.0 rows parsed and bound** with 0 errors (100% parity).

---

## 6. System Defects Identified & Corrected

No new system defects were discovered in S5-D3 (all P0/P1 defects were already resolved in S5-D2B).

---

## 7. Remaining Live Execution Blockers (Authenticated Playwright Inspection Finding)

- **Attempted Live Inspection via Saved Authorized Playwright Session:** Located the saved encrypted session (`os.tmpdir()/qa-zendesk-account-sessions`, subdomain `bankislamsupport1796967976`, role `admin`). Running a read-only Playwright probe against all 5 target Zendesk URLs confirmed that **Zendesk's server has invalidated/expired the saved session** (all 5 pages redirected to `/auth/v3/signin` and `/api/v2/tickets/402.json` returned **HTTP 401**).
- **Impact:** Live read-only DOM inspection of `REG-S5-003`–`016` and live G6 Topic exposure verification require the user to **Reconnect Zendesk Account in Connections** (or enable Chrome Remote Debugging with an active sign-in).

---

## 8. Final Recommendation for Individual and Bulk Execution

1. **Reconnect Zendesk Account** in **Connections** (the saved session currently returns HTTP 401 / `/auth/v3/signin`).
2. **Individual Execution (Ready Immediately After Reconnect):** Upload `BIMB_Sprint5_Regression_Final_v2.xlsx` and execute **`REG-S5-001`** and **`REG-S5-002`** individually.
3. **Before Bulk Execution:** Once the fresh Zendesk session is saved, re-run our read-only Playwright inspector to capture verified selectors for `REG-S5-003`–`016` and confirm Intelligent Triage Topic exposure, then populate those verified selectors into `BIMB_Sprint5_Regression_Final_v2.xlsx` (and complete formal QA calibration for `REG-S5-013`–`016`).
