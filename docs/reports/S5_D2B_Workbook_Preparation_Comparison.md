# Package S5-D2B — Workbook Preparation Before-and-After Comparison

**Workbook Assessed (Untouched):** `apps/worker/BIMB_Sprint5_Regression_Draft.xlsx` (16 cases) & `apps/worker/BIMB_Sprint5_Batch1.xlsx` (2 cases)  
**Test Condition:** `deterministicOnly: true`, `hasEmailConnection: true` (matching the user's connected Gmail SMTP/IMAP App Password and verified Zendesk Admin session).

---

## 1. Before-and-After Summary Counts (`BIMB_Sprint5_Regression_Draft.xlsx`)

| Status | Before S5-D2B | After S5-D2B | What Changed |
|---|---|---|---|
| `READY` | 2 (`REG-S5-001`, `002`) | **2** (`REG-S5-001`, `002`) | No draft prose was falsely forced into `READY`. |
| `NEEDS_CLARIFICATION` ("Review") | 13 | **13** | **False webmail URL prompts eliminated** on `REG-S5-010`–`012`; **all duplicate step errors eliminated** (e.g., `REG-S5-003` reduced from 16 to 9 distinct errors). |
| `UNSUPPORTED` | 1 (`REG-S5-005`) | **1** (`REG-S5-005`) | Now directs QA to configure an observer identity in `Advanced → Identities` (or split roles). |
| **Total Accounted Cases** | **16** | **16** | All 16 cases accounted for cleanly. |

*(Note: `BIMB_Sprint5_Batch1.xlsx` remains **2/2 `READY`**.)*

---

## 2. Individual Comparison for All 16 Regression Cases

| ID | Previous Status | New Status | Resolved System Errors | Remaining Workbook Errors | Required Connections | Required Metadata (`QA Metadata` v1.0) | Required Live Selectors / Blockers |
|---|---|---|---|---|---|---|---|
| **REG-S5-001** | `READY` (0) | `READY` (0) | None needed | None | Zendesk Account (`default`) | None | Live count-independent selector check |
| **REG-S5-002** | `READY` (0) | `READY` (0) | None needed | None | Zendesk Account (`default`) | None | Live count-independent selector check |
| **REG-S5-003** | `NEEDS_CLARIFICATION` (16) | `NEEDS_CLARIFICATION` (9) | **Removed 7 duplicate step error lines** | Draft prose verbs (`log`, `use`), unquoted controls, prose expected output | Zendesk Account (`admin`) | `Outputs`, `Mutation: create` (`hierarchy`), `defer_until_dependents_complete` | Live Root Causes DOM selectors + delete permission |
| **REG-S5-004** | `NEEDS_CLARIFICATION` (14) | `NEEDS_CLARIFICATION` (8) | **Removed 6 duplicate step error lines** | Draft prose verbs (`log`, `use`, `open`, `pick`), missing scorecard URL | Zendesk Account (`admin`) | `Requires: REG-S5-003`, `Mutation: configure`, `restore_original` | Authorized sandbox scorecard URL + live edit/restore selectors |
| **REG-S5-005** | `UNSUPPORTED` (1) | `UNSUPPORTED` (1) | Updated guidance to reference G3 `Advanced → Identities` | Multi-account prose without structured `identity.observer` / `observerCheck` | Zendesk `admin` + `agent` aliases | `Identity` (`primary=admin`, `observer=agent`, `observerCheck`), `Mutation: create`, `Outputs` | Live QA Conversations selectors + connected `agent` alias |
| **REG-S5-006** | `NEEDS_CLARIFICATION` (12) | `NEEDS_CLARIFICATION` (7) | **Removed 5 duplicate step error lines** | Draft prose verbs (`go`, `under`, `change`, `reopen`), prose expected output | Zendesk `admin` + `agent` aliases | `Requires: REG-S5-005`, `Identity`, `Mutation: update` | Live filter edit/date/delete selectors |
| **REG-S5-007** | `NEEDS_CLARIFICATION` (12) | `NEEDS_CLARIFICATION` (7) | **Removed 5 duplicate step error lines** | Draft prose verbs (`log`, `go`), unquoted controls, prose expected output | Zendesk Account (`admin`) | `Outputs`, `Mutation: create` (`topic`), `defer_until_dependents_complete` | Live Admin Center Intelligent Triage selectors + Topic cleanup policy |
| **REG-S5-008** | `NEEDS_CLARIFICATION` (12) | `NEEDS_CLARIFICATION` (7) | **Removed 5 duplicate step error lines** | Draft prose verbs (`log`, `set`), unquoted controls, prose expected output | Zendesk Account (`agent`) | `Requires: REG-S5-007`, `Async Verification` (`zendesk_classification`) | Live G6 Topic read adapter (or DOM poll) + live selectors |
| **REG-S5-009** | `NEEDS_CLARIFICATION` (14) | `NEEDS_CLARIFICATION` (8) | **Removed 6 duplicate step error lines** | Draft prose verbs (`log`), unquoted controls, prose expected output | Zendesk Account (`admin`) | `Mutation: publish` (`procedure`), unpublish/delete cleanup | Live Knowledge/Auto Assist selectors + unpublish permission |
| **REG-S5-010** | `NEEDS_CLARIFICATION` (3) | `NEEDS_CLARIFICATION` (2) | **Eliminated false "What webmail URL should the test sender open?" prompt** | Missing `SUBJECT:` and `BODY:` keys in Test Data + prose steps instead of `1. Send email using Test Data` | Email SMTP/IMAP (connected) + Zendesk `agent` | `Async Verification` (Topic check) | Live Topic read capability + `agent_copilot_enabled` trigger check |
| **REG-S5-011** | `NEEDS_CLARIFICATION` (3) | `NEEDS_CLARIFICATION` (2) | **Eliminated false webmail URL prompt** | Missing `SUBJECT:` and `BODY:` keys + prose steps | Email SMTP/IMAP + Zendesk `agent` | `Async Verification` (Topic check) | Same as `REG-S5-010` |
| **REG-S5-012** | `NEEDS_CLARIFICATION` (3) | `NEEDS_CLARIFICATION` (2) | **Eliminated false webmail URL prompt** | Missing `SUBJECT:` and `BODY:` keys + prose steps | Email SMTP/IMAP + Zendesk `agent` | `Async Verification` (Topic check) | Same as `REG-S5-010` |
| **REG-S5-013** | `NEEDS_CLARIFICATION` (8) | `NEEDS_CLARIFICATION` (5) | **Removed 3 duplicate step error lines** | Draft prose (`log`, `open`), missing ticket URL & G7 config | Zendesk Account (`agent`) + AI evaluator | `Semantic Evaluation` (`hybrid`: `requiredFacts`, `referenceAnswer`) | Live Copilot Expand selectors + formal AIV-06/07 QA calibration |
| **REG-S5-014** | `NEEDS_CLARIFICATION` (10) | `NEEDS_CLARIFICATION` (6) | **Removed 4 duplicate step error lines** | Draft prose (`log`, `open`, `type`), missing ticket URL & G7 config | Zendesk Account (`agent`) + AI evaluator | `Semantic Evaluation` (`hybrid`: `requiredFacts`, `forbiddenClaims`) | Live Copilot Custom Prompt selectors + formal QA calibration |
| **REG-S5-015** | `NEEDS_CLARIFICATION` (8) | `NEEDS_CLARIFICATION` (5) | **Removed 3 duplicate step error lines** | Draft prose (`log`, `open`), missing multi-message ticket URL & G7 config | Zendesk Account (`agent`) + AI evaluator | `Semantic Evaluation` (`hybrid`), producer for `REG-S5-016` | Fixed multi-message ticket URL + live Summary selectors + QA calibration |
| **REG-S5-016** | `NEEDS_CLARIFICATION` (1) | `NEEDS_CLARIFICATION` (1) | None needed | Missing concrete ticket URL for `"Open the same ticket"` | Zendesk Account (`agent`) + AI evaluator | `Requires: REG-S5-015`, `Semantic Evaluation`, `Mutation: update` | Disposable ticket URL + reply mutation approval + live selectors + QA calibration |
