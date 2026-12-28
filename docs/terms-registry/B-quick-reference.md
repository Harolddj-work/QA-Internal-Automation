# B · QA quick reference and Excel standard

[Download the sample workbook](Synthetic-examples.xlsx) · [Check individual terms](A-index.md) · [Connection guide](C-channels.md)

Use the examples for **preparation only**. Replace synthetic URLs, selectors, accounts and text with approved test fixtures before a separately authorized run. Some examples describe sending messages. Do not run the workbook as a batch. The provider routes are illustrative, with no claim that a recipient or site exists.

## The safest way to write a browser case

1. Use an .xlsx workbook and name the sheet Test Cases. Keep one case per row. Use Web or Browser for a browser task. Give every case a unique ID, a title and a concrete precondition.
2. In Test Data, put each value on its own line, for example `City: Demo`. In Test Steps, use consecutive numbers, a period and a space. Use line breaks **inside** the cell. Use straight double quotes. Start with an approved full address, or use the URL key.
3. Put each final check on its own unnumbered line in Expected Output. Keep words like Assert and Verify out of the check. Use the visible label when known or an agreed selector supplied by the application team.
4. Leave Actual Result and Remarks empty. Use Not Run for Status. Prepare the imported cases, review the actions and checks, confirm the selected environment and required connections, and resolve draft or review messages before running.

| Task | Copyable form |
|---|---|
| Open | `1. Navigate to the URL in Test Data` with `URL: https://example.invalid/` |
| Click | `2. Click button "Save"` or `2. Click #save` |
| Enter text | `2. Enter "Demo" into "City" field` or `2. Fill #city with City from Test Data` |
| Choose | `2. Select the option with value open in #state` |
| Set checkbox | `2. Check #agree` or `2. Uncheck #agree` |
| Keyboard | `2. Press Enter in #query` |
| Hover or scroll | `2. Hover over #help` or `2. Scroll to "Details"` |
| Wait | `2. Wait for #result to be visible` |
| Check state | `#result is visible`, `#error is hidden`, `#save is enabled`, `#next is disabled` |
| Check words | `The text "Done" is displayed` or `#result displays "Done"` |
| Check input | `"City" field has value "Demo"` |
| Check address | `URL is https://example.invalid/` |
| Check a reply | `Chat reply 1 [contains]: Hello` for chat. `Email reply contains "Received"` for mail. |

A selector beginning with # is an element ID, a dot means a class, and `[data-key="save"]` matches an attribute. Use one unique target. A selector from another site will rarely work. See [A](A-registry.md) for the exact key list, alternatives, dependencies and scope.

## Complete synthetic cases

The companion workbook uses precisely the following rows. Each also has Actor/Role = Tester, Pre-Condition = Isolated test service available, Status = Not Run, and blank Actual Result and Remarks. A dash means an empty data cell. The last two columns below are audit results only. The ordinary converter does not handle browser chat. Import C rows through the project library. For S8, add an API validation rule for status equals open to the G4 browser fixture in the editor. A real ticket context and a connected test site are needed at execution. For S23, start with the structured two-turn example in the registry workbook. Do not paste structured data into a cell.

| ID | Channel | Test Scenario | Test Data | Test Steps | Expected Output | Strict option | Library |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G4 | Web | Open URL | — | 1. Navigate to https://example.invalid/ | #result is visible | READY | READY |
| G8 | Web | Bound fill | Name: Demo | 1. Navigate to https://example.invalid/<br>2. Fill #name with Name from Test Data | #result is visible | READY | READY |
| G9 | Web | Option value | — | 1. Navigate to https://example.invalid/<br>2. Select the option with value open in #state | #result is visible | READY | READY |
| G10 | Web | Check | — | 1. Navigate to https://example.invalid/<br>2. Check #agree | #result is visible | READY | READY |
| T15 | Web | Multiple lines | — | 1. Navigate to https://example.invalid/ | #result is visible<br>#result displays "Done" | READY | READY |
| T89 | Web | Literal login | — | 1. Navigate to https://example.invalid/<br>2. Fill #user with "QA"<br>3. Fill #code with "{{2FA_CODE}}"<br>4. Click button "Continue" | #result is visible | READY | READY |
| E1 | Email | Send and receive | To: qa@example.invalid<br>Subject: Probe<br>Body: Hello | 1. Send email using Test Data<br>2. Wait for email reply | Email reply contains "Received" | READY | READY |
| E4 | Web | Inline SMTP | — | 1. Send email to "qa@example.invalid" with subject "Probe" and body "Hello"<br>2. Wait for email reply matching "Probe" | Email reply equals "Received" | READY | READY |
| C1 | Chatbot | contains reply | Chat URL: https://example.invalid/<br>Chat input selector: #input<br>Chat send selector: #send<br>Chat reply selector: .reply | 1. Send chat message: Hello | Chat reply 1 [contains]: Hello | NEEDS_CLARIFICATION | READY |
| C6 | Chatbot | Customer input | Chat URL: https://example.invalid/<br>Chat input selector: #input<br>Chat send selector: #send<br>Chat reply selector: .reply<br>Customer Input 1: Hi<br>Customer Input 2: Next | 1. Navigate to https://example.invalid/ | [contains]: Ready | NEEDS_CLARIFICATION | READY |
| C7 | Web | Multi-turn | Chat URL: https://example.invalid/<br>Chat input selector: #input<br>Chat send selector: #send<br>Chat reply selector: .reply | 1. Send chat message: Hi<br>2. Send chat message: Next | Chat reply 1: *<br>Chat reply 2 [contains]: Ready | NEEDS_CLARIFICATION | READY |
| C8 | Chatbot | Plain widget | Chat URL: https://example.invalid/<br>Chat input selector: #input<br>Chat send selector: #send<br>Chat reply selector: .reply<br>Message text: Hello | 1. Send a message to the chatbot | Bot replies with "Hello" | NEEDS_CLARIFICATION | READY |
| D4 | Messenger | Provider DM | URL: https://www.messenger.com/t/audit-fixture<br>Message text: Hello | 1. Send a direct message | Sent message is visible | READY | READY |
| D5 | Instagram | Provider DM | URL: https://www.instagram.com/audit_fixture/<br>Message text: Hello | 1. Send a direct message | Sent message is visible | READY | READY |
| D6 | Facebook | Provider DM | URL: https://www.facebook.com/messages/t/audit-fixture<br>Message text: Hello | 1. Send a direct message | Sent message is visible | READY | READY |
| D7 | Web | Provider navigation | — | 1. Navigate to https://mail.google.com/ | URL contains https://mail.google.com/ | READY | READY |
| D8 | Web | Provider navigation | — | 1. Navigate to https://www.tiktok.com/ | URL contains https://www.tiktok.com/ | READY | READY |
| D9 | Web | Provider navigation | — | 1. Navigate to https://audit-fixture.zendesk.com/agent/ | URL contains https://audit-fixture.zendesk.com/agent/ | READY | READY |
| D10 | Web | Provider navigation | — | 1. Navigate to https://audit-fixture.zendesk.com/api/v2/tickets.json | URL contains https://audit-fixture.zendesk.com/api/v2/tickets.json | READY | READY |
| T55 | Email | Email ticket fields | — | 1. Navigate to https://example.invalid/ | Case Type is saved as Sample and SSC is saved as Demo | READY | READY |
| T78 | Web | Ticket URL | Submission case: Synthetic-A | 1. Navigate to https://audit-fixture.zendesk.com/agent/tickets/{{QA_TICKET_ID}} | The text "{{QA_TICKET_SUBJECT}}" is visible | READY | READY |

T78 demonstrates only the confirmation format. It requires a source case with the same ID referenced by Submission case, successful submission and a subject containing the unique run marker. Its dependency is intentionally absent from this non-executing example. D10 verifies a browser address only. D4–D6 verify displayed text, not delivery. T55 checks UI fields. E1 and E4 require the email connection. C1, C6, C7 and C8 need working widget selectors. The example values are synthetic. No live service or credentials were used.

## Excel import specification

Use these columns in order for portability. The parser maps by header, so ordering itself is optional.

```text
Test Case ID | Channel | Actor/Role | Test Scenario | Pre-Condition | Test Data | Test Steps | Expected Output | Actual Result | Status | Remarks
```

**Execution pipeline and project ExcelJS import** — `apps/worker/src/pipeline/normalize.ts:4–75,85–183`, `processWorkbook.ts:8,105–124` in that folder and `src/modules/test-cases/services/qa-case-import.ts:20,71–104,140–162,428–562`.

| Mapped field | Accepted normalized headers |
| --- | --- |
| testCaseId | test case id, testcase id, test case, test id, regression id |
| testScenario | test scenario, scenario, test case scenario, test case title, testcase title, test case name |
| preCondition | pre-condition, pre condition, precondition |
| testData | test data, data |
| testSteps | test steps, steps, step |
| expectedOutput | expected output, expected result, expected results |
| actualResult | actual result, actual results |
| status | status, test status, test result |
| remarks | remarks, comments, qa remarks |
| channel | channel |
| actorRole | actor/role, actor / role, actor, role |

* Header discovery scans the first 30 rows, normalizes case, nonbreaking spaces and whitespace, and ignores merged non-master cells. Later duplicate matches can replace earlier ones. Regression ID is a fallback. Cell text uses trimmed strings, numbers/booleans, ISO dates, text values, formula cached results or joined rich text. Prefer literal text. Preserve leading zeros as text.
* Worker header recognition needs ID, scenario, steps and expected output. Each planning row needs those four **plus Pre-Condition**. Rows without an ID can be skipped. Repeated headers are ignored. Passed, case-insensitive, is skipped before ordinary planning. Missing required data or duplicate IDs within one worksheet lead to manual review except already passed rows. Channel, actor, data, actual result, status and remarks are optional for recognition. Test Data becomes necessary when referenced. Blank results are a clean-template convention. Existing actual results or comments do not by themselves prevent processing.
* Library ExcelJS uses relaxed recognition. Steps and expected headers plus ID or scenario suffice. With neither identity column, the matched steps header must normalize to Test Steps. A row needs an ID, steps with expected, or a title with steps or expected. Missing ID produces a TEMP key and missing title a sheet/row title. Generated identity or missing precondition, steps or expectation makes a draft. Library import maps fields afresh and does not carry the worker Passed classification into case preparation. Reimport can version or separate cases. Review conflicts before replacing structured content.
* Multiple usable worksheets are allowed. Default scans exclude FAQs and Terms Registry after trimming and lowercasing. A named library sheet is looked up explicitly. An absent requested sheet raises an error. If no rows are imported by ExcelJS the library attempts its preview-based fallback. A sheet with other names can be eligible. Keep reference sheets free of matching case headers.
* Channel and Actor/Role are optional free text up to 80 characters each in library content, with no exhaustive channel enum. The library workbook writer adds Case Version and writes blank result, status and remarks cells (apps/worker/src/qa/workbook.ts:4–25). Case Version is not a worker input alias. See C for the exact routing families. Actor/Role describes a scenario and does not switch accounts. Use separate cases for different identities.
* Use one unique KEY: VALUE per line. Strict keys start with an ASCII letter and continue with letters, digits, spaces, underscores or hyphens. Key lookup ignores case. Data-bound values must exist and be concrete. X132–142 and X177–189 additionally recognize equals and semicolon-separated entries when there are no internal line breaks. Avoid those variants across channels. Strict supports JSON escapes in quoted strings, not smart quotes. Use native line breaks, not literal backslash-n separators. No embedded credentials.
* For chat use either numbered Send chat message lines with numbered Chat reply lines or sequential Customer Input N keys with an explicit final matching tag. Preserve spelling, colons and numbering. Optional setup turns must lead to an actual check. Use the builder for NLU, branching, recall, policies and behavioral validation.

**Preview / fallback** — `src/shared/constants/import-constants.ts:4–139`, `src/modules/workbooks/services/header-detection.ts:31–87,114–135`, `workbook-parser.ts:365–455,496+` in that folder. Preview accepts .xlsx, .xls and .csv up to 10 MiB. Its ranked header search defaults to 15 rows and allows manual mapping. Normalization and singularization apply. These additional labels are not guaranteed worker headers.

| Canonical preview label | Required | Additional aliases |
| --- | --- | --- |
| Test Case ID | No | regression id, test id, test case reference, test case ref, case id, tc id, tc number, test case no, id |
| Test Case Title | Yes | title, test scenario, test case name, case title, scenario name, summary, test title |
| Preconditions | No | setup, prerequisites, prerequisite, initial state |
| Test Steps | Yes | steps, test procedure, steps to reproduce, reproduction steps, step description, procedure, actions |
| Expected Result | Yes | expected outcome, expected outcomes, expected behavior, expected behaviour, expected, expected output |
| Test Data | No | input data, test inputs, test input, inputs |
| Priority | No | severity, importance, urgency |
| Tags | No | category, categories, labels, label, module, feature |

## Common mistakes

* Do not write `Assert #agree is checked`. It can become a text check. Verify a meaningful visible outcome instead.
* Avoid `Wait 5 seconds`, elapsed business days, unclear adjectives, compound steps, `Upload`, `Reload`, `DoubleClick`, `Drag` and `Take screenshot`. Wait for a visible change. The system manages screenshots.
* Avoid anonymous placeholders, fake credentials and “same ticket” without an explicit link. Copy approved environment tokens only where supported.
* Use Send email using Test Data, Wait for email reply and an email reply expectation together. A Gmail address does not mean a Gmail browser session is needed.
* Do not assume URL is means exact on every business channel or that contains always means substring. Check the resulting plan. Use a complete address and exact final text when practical.
* Do not write a generic GET, customer-service transfer, API status check or “the bot responds correctly” and assume it will run. Use the appropriate configuration or ask for missing evidence.
