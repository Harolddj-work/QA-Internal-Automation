# Package S5-D3B — Remaining Automation Blockers and Reusable Browser Enhancements Report

**Date:** 2026-12-29  
**Produced Workbook:** [`BIMB_Sprint5_Regression_Final_v4.xlsx`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/BIMB_Sprint5_Regression_Final_v4.xlsx)  
**Previous Workbooks Preserved Untouched:** `BIMB_Sprint5_Regression_Final_v2.xlsx`, `BIMB_Sprint5_Regression_Final_v3.xlsx`

---

## 1. Executive Summary (Before vs. After)

| Metric | `Final_v2.xlsx` | `Final_v3.xlsx` (S5-D3A) | `Final_v4.xlsx` (S5-D3B) | Net Gain (v2 → v4) |
|---|---:|---:|---:|---:|
| **Total Regression Cases** | 16 | 16 | 16 | Preserved |
| **Preparation `READY`** | 2 | 10 | **14** | **+12 READY (7× coverage)** |
| **Preparation `NEEDS_CLARIFICATION` (Review)** | 14 | 6 | **2** (`REG-S5-004`, `008`) | -12 resolved |
| **Preparation `UNSUPPORTED`** | 0 | 0 | **0** | 0 |
| **Hidden `QA Metadata` v1.0 Rows Imported** | 11 | 11 | **11** | Preserved (0 errors) |
| **AI Conversion Tokens Used** | 0 | 0 | **0** | Strict deterministic |

---

## 2. Implemented Reusable Engine Capabilities

### 2.1 Generic Iframe & Nested-Iframe Support
Implemented across the deterministic browser registry, schema contract, and Playwright execution engine (zero BIMB-specific hardcoding):

- **Contract ([`apps/worker/src/conversion/types/conversion.types.ts`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/apps/worker/src/conversion/types/conversion.types.ts)):**
  - Extended `LocatorSchema` with optional `frames: z.array(z.string().min(1)).min(1).max(4).optional()` so every existing locator-based action and assertion automatically supports single and nested iframes with 100% backward compatibility.
- **Strict Browser Registry ([`apps/worker/src/conversion/utils/strict-browser.registry.ts`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/apps/worker/src/conversion/utils/strict-browser.registry.ts)):**
  - Added recursive `extractFrameChain()` supporting `In frame SELECTOR, <action|assertion>` and nested `In frame SELECTOR1, in frame SELECTOR2, <action|assertion>` up to depth 4.
  - Validates every frame CSS selector through the strict `css(...)` grammar (no arbitrary JS, XPath, or placeholders).
  - Rejects frame prefixes on non-locator instructions (`Navigate`, `Reload`, `Send email`, `URL`, `Email reply`, external API assertions).
- **Playwright Execution Engine ([`apps/worker/src/execution/browser.ts`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/apps/worker/src/execution/browser.ts)):**
  - Added `assertApprovedFrames(page, frames, origins, timeout)` enforcing:
    - Bounded wait for iframe attachment (`timeout`, cancellation-safe).
    - **Unique frame matching (`count === 1`)** — rejects missing (`0`) or ambiguous (`> 1`) iframe selectors.
    - Detachment detection (`contentFrame.isDetached()`).
    - **Approved-origin security** — allows inherited `about:blank` / `about:srcdoc` frames only when the parent page is on an approved origin; validates explicit `http:`/`https:` frame origins against `origins`; rejects `javascript:`, `data:`, `file:`, and unapproved external origins.
  - Updated `resolveLocator()` to chain `frameLocator('css=...')` before optional `scope` and target locators, and wired `assertApprovedFrames()` into `runAction()`, `observe()`, `observeConfigured()`, `extractSafeBrowserValue()`, and `captureBoundedSemanticText()`.
- **Unified Terms Registry Updated:** Documented exact verified iframe syntax in Section 22 of [`docs/terms-registry/A-registry.md`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/terms-registry/A-registry.md).
- **Automated Tests:** [`apps/worker/src/execution/__tests__/iframe-support.test.ts`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/apps/worker/src/execution/__tests__/iframe-support.test.ts) — covers parser syntax, nested frames, invalid framing rejection, Playwright single/nested frame execution, `srcdoc` inheritance, duplicate frame rejection, and cross-origin frame rejection.

### 2.2 Non-Dialog Modal & Form Discovery (DOM-Diff Inspection)
By diffing visible form controls (`input`, `textarea`, `select`, `button`, `label`, ARIA roles) before and after clicking read-only triggers instead of assuming `role="dialog"`, live inspection uncovered stable `data-testid` controls inside non-dialog portals/drawers:

- **Root Causes (`REG-S5-003`):** `[data-testid="add-tier-input"]`, `[data-testid="add-tier-save-btn"]`, `[data-testid="add-tier-cancel-btn"]`, `[data-testid="add-root-cause-input"]`, `[data-testid="multilevel-select-trigger"]`, `[data-testid="add-root-cause-save-btn"]`, `[data-testid="add-root-cause-cancel-btn"]`, plus row menu items `Rename`, `Add sub-tier`, `Delete`.
- **Admin Intelligent Triage (`REG-S5-007` — inside `iframe[data-testid="mountpoint-iframe"]`):** `[data-testid="title"]`, `[data-testid="button-create-topic-menu"]`, `[data-testid="menu-item-create-topic"]`, `[data-testid="input_ticket_example_input_name"]`, `[data-testid="input_ticket_example_input_description"]`, `[data-garden-id="dropdowns.combobox.trigger"]`.
- **Scorecards (`REG-S5-004`):** `/qa/settings/reviews/scorecards/18733812284047`, `[data-testid="settings-form-title"]`, `[data-testid="scorecard-name"]`, `[data-testid="add-category-btn"]`, `[data-testid="add-group-btn"]`.
- **Private Filters (`REG-S5-005`/`006`):** `[data-testid="input-field"]` (`Filter name`), `Private`/`Public` radios, `[data-testid="filter-item-TICKET_CREATED_DATE"]`, `Create filter` submit button.

---

## 3. Resolved vs. Remaining Blockers (All 16 Cases)

### Newly Resolved in S5-D3B (+4 READY → 14/16 READY)
| ID | Resolution | Execution Note |
|---|---|---|
| **REG-S5-003** | Authored with live-verified non-dialog Root Causes form selectors (`add-tier-btn`, `add-tier-input`, `add-tier-save-btn`, `add-root-cause-btn`, `add-root-cause-input`, `multilevel-select-trigger`, `Reload the page`). | Controlled mutation: creates `"QA Auto Tier"`; remove via tier row menu (`Delete`) after run. |
| **REG-S5-005** | Authored with live-verified unique Private Filter selectors (`[data-testid="private-filters"]`, `input-field`, `Check radio "Private"`, `Create filter`) + G3 `primary` & `observer` distinct-user `observerCheck` (`expect: "absent"`, `workspaceReadySelector: '[data-testid="private-filters"]'`). | Verified live that Zendesk QA Private Filters are strictly per-user even between two distinct Support Admin accounts (`primary` and `observer`). |
| **REG-S5-006** | Authored with live-verified Private Filter edit/save/reload selectors (`[data-testid="private-filters"] [data-garden-id="accordions.panel"] button[data-garden-id="buttons.icon_button"]`, `Click menuitem "Edit"`, `Click button "Save changes"`) + G3 `observerCheck`. | Depends on `REG-S5-005`; delete the test private filter via row menu (`Delete`) after run. |
| **REG-S5-007** | Authored with live-verified generic iframe syntax (`In frame iframe[data-testid="mountpoint-iframe"], ...`) verifying menu navigation, Create Custom Topic form entry, and Category combobox presence. | Non-mutating draft validation until final Category selection + Save/Delete cleanup policy is authorized for sandbox topics. |

### Remaining Genuine Blockers (2/16 Honestly Retained in Review)
| ID | Remaining Genuine Blocker | Required Account / Fixture / Config |
|---|---|---|
| **REG-S5-004** | Shared `Default QA Framework` scorecard should not be mutated without a designated disposable sandbox scorecard; category-level root-cause toggle/restore selectors not yet captured on a disposable scorecard. | Designate a disposable sandbox scorecard for edit & restore. |
| **REG-S5-008** | Depends on `REG-S5-007` saving & activating a custom topic + Intelligent Triage model training window. *(Note: the generic G6 `zendesk_classification` REST API adapter is already ready.)* | Authorized custom topic creation/deletion in `REG-S5-007`. |

---

## 4. Recommended Execution Order (14 Eligible Cases)

Upload [`BIMB_Sprint5_Regression_Final_v4.xlsx`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/BIMB_Sprint5_Regression_Final_v4.xlsx) and run the **14 Ready cases** in waves (blocked cases `REG-S5-004` and `008` remain isolated and do not block execution):

1. **Wave 1 — Safe Read-Only Smoke (Zero Mutations):**
   - `REG-S5-001` → `REG-S5-002` → `REG-S5-007` *(iframe form validation, no save)* → `REG-S5-015` → `REG-S5-016`
2. **Wave 2 — Non-Submitting Copilot Drafts (`calibrated: false` dev threshold):**
   - `REG-S5-013` → `REG-S5-014`
3. **Wave 3 — Controlled Email-to-Ticket + Live G6 Triage Polling:**
   - `REG-S5-010` → `REG-S5-011` → `REG-S5-012`
4. **Wave 4 — Multi-Identity Private Filter Isolation (`primary` + `observer`):**
   - `REG-S5-005` → `REG-S5-006` *(delete test private filter afterward)*
5. **Wave 5 — Controlled Sandbox Mutations (Delete Test Records After Run):**
   - `REG-S5-003` *(Root Cause Tier)* → `REG-S5-009` *(Auto Assist Procedure)*

---

## 5. Reusability for Future Regression Workbooks

- **`In frame CSS, ...` & nested `In frame CSS1, in frame CSS2, ...`** works for **any** web application using micro-frontends or embedded iframes (Zendesk Admin Center, embedded widgets, payment/support portals) with built-in unique-frame and approved-origin enforcement.
- **Generic G6 Zendesk Async Adapter (`zendesk_ticket`, `zendesk_classification`)** dynamically discovers `Topic` / `Intent` fields on any Zendesk tenant without hardcoded field IDs.
- **DOM-diff non-dialog inspection** applies to any modern SPA portal/drawer UI that omits `role="dialog"`.
