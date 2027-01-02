# Advanced Workbook Authoring Guide (G1–G8)

This guide explains how QA teams author ordinary and advanced regression workbooks without modifying application source code.

---

## 1. Backward Compatibility (No Mandatory New Columns)

Existing 11-column **QA Automation Golden Input** workbooks remain 100% supported with zero changes:

| Column | Header | Notes |
|---|---|---|
| A | `Test Case ID` | Must be unique across all imported worksheets (G1) |
| B | `Channel` | Use `Web` for Strict Browser Registry v1 |
| C | `Actor/Role` | e.g., `Agent`, `Admin`, `QA reviewer` |
| D | `Test Scenario` | Concise scenario title |
| E | `Pre-Condition` | Human context (not executed as actions) |
| F | `Test Data` | `KEY: VALUE` lines (never include plaintext passwords/tokens) |
| G | `Test Steps` | Consecutively numbered (`1. ...`, `2. ...`) |
| H | `Expected Output` | One measurable assertion per line |
| I–K | `Actual Result`, `Status`, `Remarks` | Leave blank on input workbooks |

Reference tabs (`FAQs`, `Terms Registry`, `Guide`, `Examples`, and `QA Metadata`) are automatically excluded from executable test case import.

---

## 2. Directly Executable Strict Browser Instructions (G5)

### Navigation, Waiting & Reload
- `Navigate to the URL in Test Data` (requires `URL: https://...` in Test Data)
- `Navigate to https://...`
- `Wait for CSS_SELECTOR to be visible|hidden|attached|detached`
- `Wait for heading|dialog|button|alert "NAME" to be visible|hidden`
- `Wait for "TEXT" to be visible|hidden`
- `Reload the page`

### Interactions (Clicks, Forms, Custom Comboboxes, Hierarchies)
- `Click button|link|tab|radio|menuitem|option|checkbox|combobox|treeitem "NAME"`
- `Click button|link|tab|radio|menuitem|option|checkbox|combobox|treeitem "NAME" in CSS_SELECTOR`
- `Click "TEXT"` / `Click CSS_SELECTOR`
- `Fill "LABEL" field with "VALUE"` / `Fill CSS_SELECTOR with KEY from Test Data`
- `Select "OPTION" in combobox "NAME"` / `Select "OPTION" in combobox "NAME" in CSS_SELECTOR`
- `Select the option with value VALUE in CSS_SELECTOR` (native `<select>`)
- `Check checkbox|radio "NAME" [in CSS_SELECTOR]` / `Uncheck checkbox "NAME" [in CSS_SELECTOR]`

### Safe Dynamic Extraction (G5 → G2)
- `Extract "OUTPUT_NAME" from CSS_SELECTOR` (normalized text, 1–256 chars)
- `Extract value "OUTPUT_NAME" from CSS_SELECTOR` / `Extract "OUTPUT_NAME" from "LABEL" field`
- **Guardrails:** Locator must match **exactly 1** element (`count === 1`); password/OTP/token/secret fields and credential output names are rejected.

### Deterministic Assertions
- `The text "TEXT" is displayed` / `The text "TEXT" is not displayed`
- `The "NAME" ROLE in CSS_SELECTOR is visible|hidden|enabled|disabled`
- `CSS_SELECTOR displays "TEXT"` (exact) / `CSS_SELECTOR contains "TEXT"` (substring)
- `CSS_SELECTOR has value "VALUE"` / `"LABEL" field has value "VALUE"`
- `URL is https://...` / `URL contains https://...`

---

## 3. Optional `QA Metadata` Worksheet (G8 — Schema Version `1.0`)

To include G2–G7 structured configurations directly inside a workbook, add an optional worksheet named **`QA Metadata`** with row 1 headers:

| Column | Header | Required | Description |
|---|---|---|---|
| 1 | `Schema Version` | Yes | Must be `1.0` |
| 2 | `Test Case ID` | Yes | Must match an imported `Test Case ID` (unique per metadata row) |
| 3 | `Case Version` | Optional | Positive integer pinned version |
| 4 | `Requires (JSON)` | Optional | Array of `{ "caseKey": "...", "version": 1, "inputs": [{ "output": "...", "type": "string", "assertion": 1 }] }` |
| 5 | `Outputs (JSON)` | Optional | Array of `{ "name": "...", "type": "string", "source": "extractedValue" }` |
| 6 | `Primary Identity` | Optional | Authorized connection alias (blank = `default`) |
| 7 | `Observer Identity` | Optional | Distinct secondary connection alias |
| 8 | `Observer Domain` | Optional | Optional expected hostname |
| 9 | `Observer Check (JSON)` | Optional | `{ "url": "...", "locator": {...}, "expect": "absent"|"visible", "workspaceReadySelector": "#..." }` |
| 10 | `Mutation Mode` | Optional | `read_only`, `create`, `update`, `configure`, `publish`, `delete` |
| 11 | `Resource Type` | Conditional | Required for mutating modes (e.g., `private_filter`, `hierarchy`, `topic`) |
| 12 | `Unique Name Prefix` | Optional | Prefix for run-correlated fixture naming |
| 13 | `Cleanup Policy` | Optional | `none`, `immediate`, `defer_until_dependents_complete`, `restore_original` |
| 14 | `Async Verification (JSON)` | Optional | G6 bounded polling config (`source`, `target`, `expectedField`, `expectedState`, `pollIntervalMs`, `maxWaitMs`, `maxAttempts`, `pendingStates`, `terminalFailureStates`) |
| 15 | `Semantic Evaluation (JSON)` | Optional | G7 hybrid evaluation config (`enabled`, `locator`, `method`, `referenceAnswer`, `requiredFacts`, `forbiddenClaims`, `thresholds`) |

**Validation guarantees:** Unsupported schema versions, duplicate case IDs, missing referenced cases, dependency cycles, credentials/tokens, and invalid JSON are rejected deterministically during import.

---

## 4. Configuring Advanced Cases in the Case Editor & Connections UI

1. **Multiple Identities (Connections):**
   - Open **Connections → Zendesk Account**.
   - Keep `Identity alias = default` for standard single-account runs, or enter a named alias (e.g., `creator`, `observer`) and click **Sign in**.
   - Each alias is stored in an isolated encrypted session file and can be verified or disconnected independently.
2. **Case Editor → Advanced Section:**
   - Open any case → expand **Advanced**:
     - **Dependencies & Runtime Outputs:** Select prerequisites (auto-pins current version), bind outputs to exact assertions, and declare runtime outputs.
     - **Authorized Execution Identities:** Enter primary/observer aliases matching Connections.
     - **Mutation & Cleanup Policy:** Declare mutating mode, resource type, and cleanup policy (automatically disables unsafe retries).
     - **Verification (Async Polling):** Select allowlisted verification source, expected field, and expected state.
     - **Evaluation (Semantic / Hybrid):** Choose method, target CSS selector, and approved reference answer (development thresholds remain clearly marked uncalibrated until formal QA calibration).

---

## 5. Interpreting Preparation Results

- **`READY`:** All syntax, G2 dependencies, G3 identities, G4 mutation rules, G6 async configs, and G7 semantic configs passed deterministic validation. *(Note: `READY` does not prove live selectors or live credentials will pass at runtime.)*
- **`NEEDS_CLARIFICATION`:** Ambiguous prose, missing Test Data, or unsupported step syntax — rewrite using Section 2 exact syntax.
- **`INVALID`:** Malformed structured configuration (cycle, version mismatch, forbidden secret term, invalid threshold range).
- **`UNSUPPORTED`:** Capability explicitly outside automated execution scope (e.g., elapsed-hours wait).
