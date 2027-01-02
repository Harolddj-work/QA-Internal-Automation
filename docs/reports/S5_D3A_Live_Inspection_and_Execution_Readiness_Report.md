# Package S5-D3A — Live Playwright Inspection, G6 Adapter, and Execution Readiness Report

**Date:** 2026-12-29  
**Produced Workbook:** [`BIMB_Sprint5_Regression_Final_v3.xlsx`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/BIMB_Sprint5_Regression_Final_v3.xlsx)  
**Previous Workbook Preserved Untouched:** [`BIMB_Sprint5_Regression_Final_v2.xlsx`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/BIMB_Sprint5_Regression_Final_v2.xlsx)  
**Generic Engine Addition:** [`apps/worker/src/execution/zendesk-async-adapter.ts`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/apps/worker/src/execution/zendesk-async-adapter.ts) wired in [`src/modules/automation/services/qa-direct-runner.ts`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/src/modules/automation/services/qa-direct-runner.ts)

---

## 1. Executive Summary (Before vs. After)

| Metric | Before (`Final_v2.xlsx`) | After (`Final_v3.xlsx`) | Delta |
|---|---:|---:|---:|
| **Total Regression Cases** | 16 | 16 | Preserved |
| **Preparation `READY`** | **2** (`REG-S5-001`, `002`) | **10** (`REG-S5-001`, `002`, `009`, `010`, `011`, `012`, `013`, `014`, `015`, `016`) | **+8 READY (5× coverage)** |
| **Preparation `NEEDS_CLARIFICATION` (Review)** | 14 | **6** (`REG-S5-003`–`008`) | -8 resolved |
| **Preparation `UNSUPPORTED`** | 0 | **0** | 0 |
| **Hidden `QA Metadata` v1.0 Rows Imported** | 11 | **11** | Preserved (0 errors) |
| **AI Conversion Tokens Used** | 0 | **0** | Strict deterministic |

---

## 2. Authenticated Playwright Session Verification

- Verified the newly saved encrypted Playwright session (`os.tmpdir()/qa-zendesk-account-sessions`, subdomain `bankislamsupport1796967976`, signed in `2026-12-29T03:54:55.056Z`) in headless Playwright without Chrome Remote Debugging and without exposing credentials or cookies.
- **`GET /api/v2/users/me.json`:** HTTP **200**, `role: "admin"`, `active: true`.
- **Zero sign-in redirects** across all 6 inspected sandbox areas:
  1. `/qa/settings/reviews/root-causes` — *Root causes - Zendesk QA*
  2. `/qa/settings/reviews/scorecards` — *Scorecards - Zendesk QA*
  3. `/qa/conversations` — *Conversations - Zendesk QA*
  4. `/admin/ai/intelligent-triage/intent` — *Topic - Intelligent triage - AI - Zendesk Admin Centre*
  5. `/knowledge/procedures/` — *Procedures*
  6. `/agent/tickets/402` — *Ticket: QA Automation – Customer Care Email… – BankIslam-SandBox – Zendesk*
- **Authorized Sandbox Support Recipient Verified (`GET /api/v2/recipient_addresses.json`):**
  - `support@bankislamsupport1796967976.zendesk.com` (`default: true`, `forwarding_status: "verified"`).

---

## 3. Live-Verified Selectors & Capabilities

All selectors below were directly observed in the live authenticated DOM (read-only inspection; zero mutations, zero fabricated attributes). Note that Zendesk QA uses `data-testid` while Knowledge Procedures and Agent Workspace use `data-test-id`.

| Workflow | Verified URL | Live-Verified Selectors & Controls |
|---|---|---|
| **Auto Assist Procedures (`REG-S5-009`)** | `/knowledge/procedures/` | `[data-test-id="createProcedureBtn"]`, `[data-test-id="procedureEditorNameInput"]`, `[data-test-id="ckeditor-editor-root"]`, `[data-test-id="updateButton"]`, `[data-test-id="save-state-indicator"]`, `[data-test-id="status-indicator-text"]`, `[data-test-id="updateButton-otherOptionsButton"]`, `[data-test-id="action-bar.backButton"]` |
| **Intelligent Triage Email Classification (`REG-S5-010`–`012`)** | `/agent/tickets/402` + REST API `/api/v2/ticket_fields.json` & `/api/v2/tickets/{id}.json` | DOM: `[data-test-id="intent-menu-dropdown"]`, `[data-test-id="intent-menu-dropdown-button"]`. REST API: `Topic` tagger field (223 options including `FCR::Credit Card ::...`, `FCR::Financing::...`, `FCR::ASNB::ASNB ... on BIMB Web and Mobile`), verified live on Ticket #402 (`topic__billing__discount__test_topic_custom`, `topic_confidence__high`, `sentiment__neutral`). |
| **Copilot Reply Enhancement (`REG-S5-013`, `014`)** | `/agent/tickets/402` | `[data-test-id="omnicomposer-rich-text-ckeditor"]`, `[data-test-id="omnicomposer-enhance-writing-menu-button"]`, `[data-test-id="enhance-writing-menu"]`, `[data-test-id="enhance-writing-expand"]`, `[data-test-id="enhance-writing-simplify"]`, `[data-test-id="enhance-writing-expand-with-tone-of-voice"]`, `[data-test-id="enhance-writing-make-friendly"]`, `[data-test-id="enhance-writing-make-formal"]` |
| **Ticket Summary & Refresh (`REG-S5-015`, `016`)** | `/agent/tickets/402` | `[data-test-id="omni-header-ticket-pinned-summary"]`, `[data-test-id="omni-header-ticket-pinned-summary-generate-button"]`, `[data-test-id="omni-header-ticket-pinned-summary-text-content"]`, `[data-test-id="omni-header-ticket-pinned-summary-timestamp"]`, `[data-test-id="omni-header-ticket-pinned-summary-refresh-button"]` |
| **QA Root Causes (`REG-S5-001`–`003`)** | `/qa/settings/reviews/root-causes` | `[data-testid="add-tier-btn"]`, `[data-testid="add-root-cause-btn"]`, `[data-testid="reviews-tab-rootCauses"]`, `[data-testid="menu-button-trigger"]` *(Modal form inputs did not render as `[role="dialog"]` in headless inspection; retained in Review.)* |
| **Admin Intelligent Triage (`REG-S5-007`)** | `/admin/ai/intelligent-triage/intent` | Renders inside `iframe[data-testid="mountpoint-iframe"]` (micro-frontend boundary; Strict Browser Registry v1 operates on top-level locators). |

---

## 4. Generic Reusable G6 Zendesk Async Verification Adapter

Because live inspection confirmed that Zendesk's standard REST API v2 exposes Intelligent Triage `Topic` via `/api/v2/ticket_fields.json` + `/api/v2/tickets/{id}.json` + `/api/v2/search.json`, implemented a **generic, tenant-agnostic, read-only** adapter:

- **File:** [`apps/worker/src/execution/zendesk-async-adapter.ts`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/apps/worker/src/execution/zendesk-async-adapter.ts)
- **Wired in:** [`src/modules/automation/services/qa-direct-runner.ts`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/src/modules/automation/services/qa-direct-runner.ts) (registers `zendesk_ticket` and `zendesk_classification` whenever a Zendesk subdomain + OAuth token or session storageState is present).
- **Capabilities & Security:**
  - Strictly read-only (`GET` only, `readOnly: true`), `redirect: "manual"` (never forwards auth headers/cookies across origins).
  - Dynamically discovers the account's active `Topic` / `Intent` tagger field ID and option labels from `/api/v2/ticket_fields.json` (zero hardcoded field IDs or client names).
  - Supports numeric ticket IDs (`ticket:402`) and subject correlation tokens (for delayed email-to-ticket ingestion).
  - Enforces domain-scoped cookie filtering, project/environment isolation, `Retry-After` on HTTP 429, fail-closed `auth_failed` on 401/403/3xx, and bounded sanitized observations.
- **Unit Tests:** [`apps/worker/src/execution/__tests__/zendesk-async-adapter.test.ts`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/apps/worker/src/execution/__tests__/zendesk-async-adapter.test.ts) — **3/3 PASS**.

---

## 5. Per-Case Preparation & Execution Readiness (`BIMB_Sprint5_Regression_Final_v3.xlsx`)

Verified via `prepareCaseWorkbookFromExcel()` → `prepareLibraryCases()` (`deterministicOnly: true`, `hasEmailConnection: true`):

| ID | `v2` Status | `v3` Status | Connections Required | Runtime / Execution Classification | Remaining Blockers / Notes |
|---|---|---|---|---|---|
| **REG-S5-001** | `READY` | **`READY`** | Zendesk (default) | **Eligible for immediate execution** | None (read-only) |
| **REG-S5-002** | `READY` | **`READY`** | Zendesk (default) | **Eligible for immediate execution** | None (read-only) |
| **REG-S5-003** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | Zendesk (`admin`) | Blocked | Modal input/submit & delete selectors not yet captured |
| **REG-S5-004** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | Zendesk (`admin`) | Blocked | Needs disposable scorecard + edit/restore selectors |
| **REG-S5-005** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | Zendesk (`admin` + `agent`) | Blocked | Needs filter form selectors + second `agent` observer account in Connections |
| **REG-S5-006** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | Zendesk (`admin` + `agent`) | Blocked | Depends on `REG-S5-005` + filter edit/delete selectors |
| **REG-S5-007** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | Zendesk (`admin`) | Blocked | Admin Center Topics UI renders inside `iframe[data-testid="mountpoint-iframe"]` (iframe switching not in Strict Browser Registry v1) |
| **REG-S5-008** | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | Zendesk (default) | Blocked | Depends on `REG-S5-007` (G6 Topic API adapter is now ready) |
| **REG-S5-009** | `NEEDS_CLARIFICATION` | **`READY`** | Zendesk (`admin`) | **Eligible (controlled mutation)** | Creates a test procedure in sandbox; clean up/delete test procedure after run |
| **REG-S5-010** | `NEEDS_CLARIFICATION` | **`READY`** | Email SMTP/IMAP + Zendesk | **Eligible (controlled email-to-ticket)** | Sends real sandbox email to `support@bankislamsupport1796967976.zendesk.com`; G6 polls `zendesk_classification` for `Credit Card` |
| **REG-S5-011** | `NEEDS_CLARIFICATION` | **`READY`** | Email SMTP/IMAP + Zendesk | **Eligible (controlled email-to-ticket)** | Sends real sandbox email; G6 polls `zendesk_classification` for `Financing` |
| **REG-S5-012** | `NEEDS_CLARIFICATION` | **`READY`** | Email SMTP/IMAP + Zendesk | **Eligible (controlled email-to-ticket)** | Sends real sandbox email; G6 polls `zendesk_classification` for `Mobile` |
| **REG-S5-013** | `NEEDS_CLARIFICATION` | **`READY`** | Zendesk + AI evaluator | **Eligible (draft-only, uncalibrated)** | Does not submit reply; G7 `semanticEvaluation` uses `calibrated: false` dev threshold |
| **REG-S5-014** | `NEEDS_CLARIFICATION` | **`READY`** | Zendesk + AI evaluator | **Eligible (draft-only, uncalibrated)** | Does not submit reply; G7 `semanticEvaluation` uses `calibrated: false` dev threshold |
| **REG-S5-015** | `NEEDS_CLARIFICATION` | **`READY`** | Zendesk + AI evaluator | **Eligible (read-only, uncalibrated)** | Read-only summary view on Ticket #402; G7 `calibrated: false` dev threshold |
| **REG-S5-016** | `NEEDS_CLARIFICATION` | **`READY`** | Zendesk + AI evaluator | **Eligible (read-only refresh, uncalibrated)** | Depends on `REG-S5-015`; G7 `calibrated: false` dev threshold |

---

## 6. Recommended Execution Order (Independent of Blocked Cases)

Upload [`BIMB_Sprint5_Regression_Final_v3.xlsx`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/BIMB_Sprint5_Regression_Final_v3.xlsx) and run the **10 Ready cases** in four controlled waves (leaving `REG-S5-003`–`008` unselected):

1. **Wave 1 — Safe Read-Only Smoke (Zero Mutations):**
   - `REG-S5-001` → `REG-S5-002` → `REG-S5-015` → `REG-S5-016`
2. **Wave 2 — Non-Submitting Copilot Drafts (No Reply Sent):**
   - `REG-S5-013` → `REG-S5-014` *(results carry `[Uncalibrated development threshold]` until formal AIV-06/07 QA calibration)*
3. **Wave 3 — Controlled Email-to-Ticket + Live G6 Triage Polling:**
   - `REG-S5-010` → `REG-S5-011` → `REG-S5-012` *(requires active SMTP/IMAP connection; sends test emails to the verified sandbox address `support@bankislamsupport1796967976.zendesk.com`)*
4. **Wave 4 — Controlled Sandbox Procedure Mutation:**
   - `REG-S5-009` *(requires Admin identity alias or default Admin session; delete the created test procedure afterward)*
