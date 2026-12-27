# Golden Input v2.0 verification report

Internal review · 27 December 2026 · a9f283f with local changes

## A. Executive summary

**BLOCKED for QA distribution.** The draft workbook opens in Excel and the intended worksheet imports correctly when explicitly selected. Automatic preview chooses Examples. Default backend import and worker processing include 15 reference cases even with a blank Test Cases sheet. One reference case also adds a mailbox requirement. Do not submit this workbook through automatic, all-sheet or direct execution workflows.

Artifact `apps/worker/QA_Automation_Golden_Input_v2.0.xlsx`  
SHA-256 `D38B54F4690CE085CEF839F4C32FA77E69156B1CDF78E0CC7F57598DE5196220`

## B. Source documents and implementation reviewed

- Baseline `apps/worker/QA_Automation_Golden_Input_v1.xlsx`. Technical comparisons used `docs/terms-registry/Unified-Terms-Registry-Reviewed.xlsx`, A-index, A-registry, B-quick-reference, C-channels, D-gaps, E-roadmap, verification and evidence.json. Current local implementation takes precedence.
- Import and normalization in `apps/worker/src/pipeline/` (readWorkbook.ts, normalize.ts lines 4–15, 48–75 and 85–183, processWorkbook.ts lines 8 and 105–124), `src/modules/test-cases/services/qa-case-import.ts` lines 24 and 431–620, and `src/modules/workbooks/services/` (workbook-parser.ts lines 286–303, import-lifecycle.ts, auth-requirements.ts lines 357–507).
- Authoring in `apps/worker/src/conversion/utils/` (strict-browser.registry.ts lines 88–237, deterministic.mapper.ts lines 66–439, explicit.grammar.ts lines 206–415 and 540–850, browser-authoring.ts lines 121–281). Routing in `apps/worker/src/conversion/processors/conversion.processor.ts` lines 149–156 and 226–238 and `src/modules/test-cases/services/qa-preparation.ts` lines 115–263 and 474–555.
- Runtime review in `apps/worker/src/execution/` (browser.ts lines 7–174 and 308–451, runner.ts lines 198–283, 580–614 and 1002–1053, email.ts lines 165–344, api-validation.ts from line 683, browser-conversation.ts). Configuration in `apps/worker/src/qa/` (conversation-fields.ts lines 318–482 and project-environment.ts lines 88–136). See K for test coverage.

## C. Workbook structure

Excel 16 opened a separate read-only instance successfully. All sheets were visible in the order below. Excel reported Test Cases active, A2 formatted as text and F2 through H2 wrapped. The file closed without saving. Package inspection found frozen panes and no macros, formulas or external workbook links.

| Sheet | Used range | Content |
|---|---|---|
| Test Cases | A1:K1 | Exact 11 headers in row 1, filtered, no records |
| Guide | A1:E59 | Sections A–I covering authoring through execution review |
| Terms Registry | A1:G85 | Seven columns, 84 entries with conditions and examples |
| Examples | A1:K17 | Reference banner, same 11 headers in row 2, 15 cases |

Actual Result, Status and Remarks are empty throughout the input and samples.

## D. Original vs updated Terms Registry comparison

V1 used a title above the input headers and 56 terms in rows 4–59. V2 moves input headers to row 1 and separates samples. The 258 technical review rows include counterexamples and route checks. They are unsuitable as a direct list of authoring commands. V2 groups usable variants, separates contains from equality, identifies older channel syntax and distinguishes editor settings from Excel instructions. It retains conditional email and widget workflows and drops unsupported promises listed below.

## E. Supported instruction inventory summary

| Location | Entries | Scope |
|---|---:|---|
| Test Steps | 43 | Navigation, controls, input, selection, keys, waits, scrolling, hover, messaging |
| Test Data | 10 | Named values, environment references and operational inputs |
| Expected Output | 27 | Visibility, content, field, state, URL and reply checks |
| Chat Builder | 3 | Structured conversation configuration |
| Case editor | 1 | Conditional configuration outside Excel |

Synthetic contexts exercised 76 literal workbook examples and four environment references (R7–R10) with an in-memory project origin under .invalid, sample form and login mode. All reached READY with qualifying browser or email handlers or the dedicated conversation path. Separate structured fixtures S8, S13, S21, S23 and S25 from evidence.json covered optional ticket status, greeting, native NLU, branching and context. parseCaseContent and prepareLibraryCases accepted all five. S21 carried a readiness warning. These checks establish preparation coverage only.

## F. Excluded or conditional instructions and reasons

- DoubleClick, Clear, Upload, Drag, Reload, manual screenshot commands and generic checked/count assertions lack a reliable end-to-end workbook path. Empty quoted CSS fill is specific to strict browser handling.
- Strict browser grammar applies to Web and Browser. Older Web UI and Web Browser forms can use different mapping, including explicit selectors such as XPath. Changing Channel can change matching semantics or lead to clarification.
- Standalone API checks that compile but fail library validation are excluded. Ticket UI checks need an accessible page and appropriate session. Structured ticket validation is conditional.
- Builder branches, retained context and AI evaluation require configuration. Free-form prose cannot substitute for those settings. No AI conversion or model call was used.
- Connection availability alone establishes no platform coverage. Account, OAuth, Gmail and social access depend on the actual operation and environment. A Gmail-domain address alone did not trigger sign-in.

## G. Cross-project and AUT compatibility

Examples span directories, registration, service desks, retail, travel, messaging and reporting. Replace fictional URLs, selectors, inputs and expected values with approved environment data. Keep secrets in Connections. A mixed five-case workbook preserved IDs and required only one mailbox when limited to the input sheet. No client-specific application code was introduced.

## H. Example conversion and preparation results

Extracted the actual example rows into a temporary in-memory input sheet. Used readWorkbook, normalization, prepareCaseWorkbookFromExcel, convertPipelineData in both browser modes, prepareLibraryCases with deterministicOnly enabled and enableAiAnalysis disabled, and detectWorkbookConnections. Checked browser action and assertion lists and dedicated adapter routing. All 15 were non-draft READY in library preparation. **No example required AI. No live execution was performed.**

| ID | Scenario | Direct strict / legacy | Library | Actions or turn matchers | Assertions (strict where applicable) | Detected connection |
|---|---|---|---|---|---|---|
| EX-001 | Find the opening hours | READY / READY | READY | navigate | visible, visible | None |
| EX-002 | Request a sign-in link | READY / READY | READY | navigate, fill, click, waitFor | text/exact | None |
| EX-003 | Check a registration form before submission | READY / READY | READY | navigate, fill, fill, check | value, value, enabled | None |
| EX-004 | Submit a test support request | READY / READY | READY | navigate, fill, fill, click, waitFor | text/exact | None |
| EX-005 | Confirm the delivery choice in the order summary | READY / READY | READY | navigate, select, click | text/exact, visible | None |
| EX-006 | Search a catalogue by keyboard | READY / READY | READY | navigate, fill, press, waitFor | visible | None |
| EX-007 | Check the visible status of a support ticket | READY / READY | READY | navigate | text/exact, enabled | None |
| EX-008 | Disable a newsletter option | READY / READY | READY | navigate, uncheck, click | text/exact | None |
| EX-009 | Open the returns policy | READY / READY | READY | navigate, scroll, click | url/exact, visible | None |
| EX-010 | Reveal baggage information | READY / READY | READY | navigate, hover, waitFor | text/exact | None |
| EX-011 | Check the automatic acknowledgement | READY / READY | READY | sendEmail, waitForEmailReply | emailReply/contains | SMTP/IMAP |
| EX-012 | Check a delivery reply | Clarify / Clarify | READY | contains | Widget replies | None |
| EX-013 | Check a two-turn scheduling conversation | Clarify / Clarify | READY | regex, contains | Widget replies | None |
| EX-014 | Check the delivery reference within a longer notice | READY / READY | READY | navigate | text/contains | None |
| EX-015 | View the monthly report tab | READY / READY | READY | navigate, click, waitFor | visible, hidden | None |

Clarify means NEEDS_CLARIFICATION. EX-012 and EX-013 require the project library browser conversation route and a configured widget. EX-013 checks a nonempty first reply before checking the second. EX-011 needs outbound SMTP and inbound IMAP. Other rows use browser handlers. EX-014 maps to contains in strict mode and equality in legacy mode. EX-002 checks the UI response only. None in the connection column means no detected connector, and access-controlled pages may still require an approved session.

## I. Workbook import compatibility results

Tested the unchanged master and temporary four-sheet variants. Explicit frontend and backend selection matched the intended counts, IDs and multiline F/G/H content. Both backend readers returned the same inflated default totals. Result fields stayed empty.

| Scenario | Intended IDs | Explicit Test Cases | Default preview | ExcelJS all | SheetJS fallback all | Mailbox cases selected / all |
|---|---|---:|---|---:|---:|---|
| A blank | None | 0 | Examples 15 | 15 | 15 | 0 / 1 |
| B single | 000072 | 1 | Examples 15 | 16 | 16 | 0 / 1 |
| C multiple | 000072, REG-002, A-035 | 3 | Examples 15 | 18 | 18 | 0 / 1 |
| D multiple AUTs | DIR-01, REG-095, CS-7, MAIL-001, CHAT-008 | 5 | Examples 15 | 20 | 20 | 1 / 2 |
| E address only | GMAIL-01 | 1 | Examples 15 | 16 | 16 | 0 / 1 |

Both parsers read the actual package without the undefined sheets exception. Injecting `Cannot read properties of undefined (reading 'sheets')` into readWorkbookFn exercised the Package 1D fallback. Explicit blank Test Cases recovered with zero cases. This fallback preserves the same sheet-selection risk when selection is omitted.

## J. Reference worksheet isolation results

**Failed.** Backend options included Test Cases, Guide and Examples. Only Terms Registry was excluded among the three references. Guide yielded zero cases. Examples yielded 15 in every variant. The worker scanned four tabs on the master and found Examples as its only case-bearing worksheet, with 15 eligible for planning. All 15 also passed deterministic library preparation. No cases were saved or executed.

The exclusion lists cover FAQs and Terms Registry. Normalization searches the first 30 rows, so a banner above valid headers cannot isolate Examples. Preview ranks header quality and data volume. Whole-workbook Zendesk detection also inspects reference text, although the delivered master raised neither account nor OAuth flags. Case-based detection included EX-011 as email_smtp. Explicitly selecting Test Cases isolated the correct cases in these probes. Verify the preview IDs and count before any controlled import. This does not protect other entry points.

## K. Automated test results

Scenario F is recorded in H. Scenario G passed **95 tests, zero skipped, exit 0** across the following files. Expected simulated reader failures and invalid archive diagnostics exercised recovery paths. Direct probes also covered normalization and worker planning. Passing existing tests did not establish four-sheet isolation.

```sh
node --import tsx --test --test-isolation=none src/modules/workbooks/__tests__/workbook-import-compatibility.test.ts src/modules/workbooks/__tests__/upload-import.test.ts src/modules/workbooks/__tests__/auth-requirements.test.ts apps/worker/src/conversion/tests/strict-browser.registry.test.ts src/modules/test-cases/__tests__/auto1a-preparation.test.ts src/modules/test-cases/__tests__/qa-preparation.test.ts
```

## L. Repository integrity

Only the v2 workbook and this report were added for this task. The original workbook, technical registry, existing local changes and Packages 1A, 1D and 1G were left in place. No source, dependencies, environment, migrations, credentials or database records changed for this work. No commit, push, merge or live authentication verification.

## M. Remaining limitations and blockers

Smallest proposed change, pending approval, is one shared worksheet eligibility rule. Recognize the four-tab template by normalized names and canonical Test Cases headers. In that layout allow only Test Cases for preview ranking, available options, both backend readers, worker planning and authentication scans. Reject explicit reference selections. Derive connections from eligible cases. Preserve existing multi-sheet behavior elsewhere, including legitimate legacy sheets named Examples.

Add regression fixtures for A–E, reference-only authentication keywords, explicit reference requests, namespaced fallback input and legacy multi-sheet files. Require automatic counts 0, 1, 3, 5 and 1 respectively, with the selected mailbox counts in I. Recheck Package 1A preparation and Package 1D recovery. Avoid hiding sheets or moving headers beyond the scan window. Real selectors, sessions, message delivery and chatbot behavior remain unverified.

## N. Final readiness assessment

**DRAFT workbook · BLOCKED for QA distribution.** Reference isolation and connection scoping fail mandatory acceptance. Keep the master out of automatic uploads until an approved fix passes the full four-sheet checks. No importer change has been made.
