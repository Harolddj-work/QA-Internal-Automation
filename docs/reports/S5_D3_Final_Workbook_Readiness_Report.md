# Package S5-D3 — Final Workbook Readiness Report

**Date:** 2026-12-29  
**Source Workbooks Inspected (Read-Only, Untouched):**
- `apps/worker/BIMB_Sprint5_Regression_Draft.xlsx` (16 cases, original draft)
- `BIMB_Sprint5_Regression_Revised_Draft.xlsx` (16 cases, revised draft with `URL`, `To`/`Subject`/`Body`, and `1. Send email using Test Data` / `1. Navigate to the URL in Test Data`)
**Produced Workbook:** [`BIMB_Sprint5_Regression_Final.xlsx`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/BIMB_Sprint5_Regression_Final.xlsx) (`Test Cases` 11-column Golden Input + `QA Metadata` Schema Version `1.0`, zero fabricated selectors, blank `Actual Result`/`Status`/`Remarks`)

---

## 1. Preparation Verification Summary (`BIMB_Sprint5_Regression_Final.xlsx`)

Verified through the actual `prepareCaseWorkbookFromExcel()` → `prepareLibraryCases()` pipeline (`deterministicOnly: true`, `hasEmailConnection: true`):

- **`QA Metadata` v1.0 Validation:** **PASS (0 schema/cycle/reference errors)** across all 11 configured metadata rows.
- **`READY` (Preparation):** **2** (`REG-S5-001`, `REG-S5-002`)
- **`NEEDS_CLARIFICATION` (Preparation):** **14** (`REG-S5-003` – `REG-S5-016`) — `REG-S5-005` moved from `UNSUPPORTED` to `NEEDS_CLARIFICATION` once G3 `identity` (`primary=admin`, `observer=agent`) was attached via `QA Metadata`!
- **`UNSUPPORTED` / `INVALID`:** **0**
- **Ready for Live Execution:** **2** (`REG-S5-001`, `REG-S5-002` — controlled read-only verification). Zero unverified cases were forced to `READY`.

---

## 2. Individual Readiness Matrix for All 16 Regression IDs

| ID | Preparation Status | `QA Metadata` v1.0 Attached | Connection Readiness | Runtime / Live Execution Readiness | Remaining Blockers | Required User Configuration |
|---|---|---|---|---|---|---|
| **REG-S5-001** | `READY` | None needed | Zendesk Admin (`default`) Verified | **Ready for controlled live verification** | Re-confirm count-dependent button names live | None (use verified default Zendesk session) |
| **REG-S5-002** | `READY` | None needed | Zendesk Admin (`default`) Verified | **Ready for controlled live verification** | Re-confirm count-dependent button names live | None |
| **REG-S5-003** | `NEEDS_CLARIFICATION` | `Outputs`, `primary=admin`, `create` (`hierarchy`, `defer_until_dependents_complete`) | Needs `admin` alias in Connections | **Blocked** (unverified live selectors) | Live Root Causes DOM selectors + delete permission | Connect `admin` alias; approve synthetic naming & cleanup |
| **REG-S5-004** | `NEEDS_CLARIFICATION` | `Requires: REG-S5-003` (v1), `primary=admin`, `configure` (`scorecard`, `restore_original`) | Needs `admin` alias | **Blocked** (unverified live selectors & scorecard URL) | Authorized sandbox scorecard URL + live edit/restore selectors | Select authorized sandbox scorecard; approve rollback |
| **REG-S5-005** | `NEEDS_CLARIFICATION` | `Outputs`, `primary=admin`, `observer=agent`, `create` (`private_filter`, deferred cleanup) | Needs `admin` + `agent` aliases | **Blocked** (unverified live selectors & `observerCheck`) | Live QA Conversations selectors + `observerCheck` selector | Connect both `admin` and `agent` aliases in Connections |
| **REG-S5-006** | `NEEDS_CLARIFICATION` | `Requires: REG-S5-005` (v1), `primary=admin`, `observer=agent`, `update` (`private_filter`) | Needs `admin` + `agent` aliases | **Blocked** (unverified live selectors) | Live filter edit/date/delete selectors | Same as `REG-S5-005` |
| **REG-S5-007** | `NEEDS_CLARIFICATION` | `Outputs`, `primary=admin`, `create` (`topic`, deferred cleanup) | Needs `admin` alias | **Blocked** (unverified live selectors) | Live Admin Center Intelligent Triage selectors + Topic delete policy | Confirm custom Topic deletion policy in sandbox |
| **REG-S5-008** | `NEEDS_CLARIFICATION` | `Requires: REG-S5-007` (v1), `create` (`ticket`), `asyncVerification` (`zendesk_classification`) | Zendesk `default` Verified | **Blocked** (unverified live selectors + no live G6 adapter) | Live ticket creation selectors + live G6 Topic read capability | Approve ticket creation & confirm Topic API vs DOM path |
| **REG-S5-009** | `NEEDS_CLARIFICATION` | `primary=admin`, `publish` (`procedure`, `immediate` cleanup) | Needs `admin` alias | **Blocked** (unverified live selectors) | Live Knowledge/Auto Assist selectors + unpublish permission | Confirm Auto Assist enabled & unpublish/delete permission |
| **REG-S5-010** | `NEEDS_CLARIFICATION` | `create` (`email_ticket`), `asyncVerification` (`FCR - Credit Card`) | SMTP/IMAP Connected + Zendesk `default` Verified | **Blocked** (Steps 3–4 prose + no live G6 Topic adapter) | Verify authorized sandbox recipient `support@bankislamsupport1796967976.zendesk.com` + live Topic read path | Confirm test mailbox & `agent_copilot_enabled` trigger |
| **REG-S5-011** | `NEEDS_CLARIFICATION` | `create` (`email_ticket`), `asyncVerification` (`FCR - Financing`) | SMTP/IMAP Connected + Zendesk `default` Verified | **Blocked** (Steps 3–4 prose + no live G6 Topic adapter) | Same as `REG-S5-010` | Same as `REG-S5-010` |
| **REG-S5-012** | `NEEDS_CLARIFICATION` | `create` (`email_ticket`), `asyncVerification` (`FCR - BIMB Mobile`) | SMTP/IMAP Connected + Zendesk `default` Verified | **Blocked** (Steps 3–4 prose + no live G6 Topic adapter) | Same as `REG-S5-010` | Same as `REG-S5-010` |
| **REG-S5-013** | `NEEDS_CLARIFICATION` | Deferred until live Copilot selector is verified (no fabricated locator) | Zendesk `default` Verified + AI Evaluator configured | **Blocked** (unverified Copilot selectors + uncalibrated G7) | Live Enhance/Expand selectors + concrete ticket URL + **QA calibration** | Select ticket URL; attach `semanticEvaluation`; complete AIV-06/07 calibration |
| **REG-S5-014** | `NEEDS_CLARIFICATION` | Deferred until live Copilot selector is verified | Zendesk `default` Verified + AI Evaluator configured | **Blocked** (unverified Copilot selectors + uncalibrated G7) | Live Custom Prompt selectors + concrete ticket URL + **QA calibration** | Same as `REG-S5-013` |
| **REG-S5-015** | `NEEDS_CLARIFICATION` | Deferred until live Summary selector is verified | Zendesk `default` Verified + AI Evaluator configured | **Blocked** (unverified Summary selectors + uncalibrated G7) | Live Ticket Summary selectors + multi-message ticket URL + **QA calibration** | Select multi-message ticket URL; complete QA calibration |
| **REG-S5-016** | `NEEDS_CLARIFICATION` | `Requires: REG-S5-015` (v1), `update` (`ticket_reply`) | Zendesk `default` Verified + AI Evaluator configured | **Blocked** (missing ticket URL + unverified Refresh selectors + uncalibrated G7) | Disposable ticket URL + reply mutation approval + live selectors + **QA calibration** | Approve disposable ticket mutation; complete QA calibration |

---

## 3. Recommended Next Action

1. Enable Chrome Remote Debugging (`chrome://inspect/#remote-debugging`) with an authenticated BIMB sandbox session so live selectors can be captured in one read-only pass.
2. Once live selectors and Topic exposure (API vs DOM) are captured, replace the remaining draft step lines in `BIMB_Sprint5_Regression_Final.xlsx` and attach verified `observerCheck` / `semanticEvaluation` selectors to `QA Metadata`.
