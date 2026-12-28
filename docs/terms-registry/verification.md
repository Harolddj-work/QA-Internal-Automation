# Supplemental import and environment checks

These controls are separate from the primary 227 rows. All were run in memory using the same TypeScript entry points and deterministic-only mode. No environment files, accounts or settings were changed.

## Header recognition

Each control replaces one header in a complete sheet with a declared alias and checks that findHeaderMap returns its expected column. All 35 passed. This verifies worker header parsing only, not that every alias is auto-mapped by preview.

| Spelling | Worker field | Detected |
| --- | --- | --- |
| test case id | testCaseId | true |
| testcase id | testCaseId | true |
| test case | testCaseId | true |
| test id | testCaseId | true |
| regression id | testCaseId | true |
| test scenario | testScenario | true |
| scenario | testScenario | true |
| test case scenario | testScenario | true |
| test case title | testScenario | true |
| testcase title | testScenario | true |
| test case name | testScenario | true |
| pre-condition | preCondition | true |
| pre condition | preCondition | true |
| precondition | preCondition | true |
| test data | testData | true |
| data | testData | true |
| test steps | testSteps | true |
| steps | testSteps | true |
| step | testSteps | true |
| expected output | expectedOutput | true |
| expected result | expectedOutput | true |
| expected results | expectedOutput | true |
| actual result | actualResult | true |
| actual results | actualResult | true |
| status | status | true |
| test status | status | true |
| test result | status | true |
| remarks | remarks | true |
| comments | remarks | true |
| qa remarks | remarks | true |
| channel | channel | true |
| actor/role | actorRole | true |
| actor / role | actorRole | true |
| actor | actorRole | true |
| role | actorRole | true |

A complete first header on row 30 was recognized, one on row 31 was not. Additional aliases, merged-cell behavior and duplicate precedence are specified in [B](B-quick-reference.md).

## Classification versus import

Boundary sheet with all 11 headers. All six input rows had steps `1. Navigate to https://example.invalid/`, expected `#result is visible`, an existing Actual Result of Observed and Remarks of Memo. All had a title and precondition except the missing precondition control. Status was blank except Passed on Prior. The duplicate detector ran on the worker path. Library results are before persistence or conflict resolution.

| Input ID | Worker classification | Imported key | Library draft |
| --- | --- | --- | --- |
| Prior | SKIPPED_ALREADY_PASSED | Prior | No |
| NoPre | NEEDS_MANUAL_REVIEW | NoPre | Yes |
| Dup | NEEDS_MANUAL_REVIEW | Dup | No |
| DUP | NEEDS_MANUAL_REVIEW | DUP | No |
| WithResult | READY_FOR_PLANNING | WithResult | No |
| (empty) | Skipped before classification | TEMP-BOUNDARY-7 | Yes |

The duplicate flags in the worker do not imply the library refuses those rows at parsing time. No save or upsert was attempted.

## Environment-aware preparation

Compare T38 and T41 to the same steps without an environment in [the index](A-index.md). An in-memory RunEnvironment used source and destination origins under .invalid, Browser login mode with no real credentials, and a synthetic SAMPLE form alias. The third row is an additional boundary probe. The library received the unresolved content plus the environment as normally supported. An independent strict compiler check consumed the result of applyProjectEnvironment. None of these inputs need AI. The login marker is internal and must never be typed as a QA value.

| ID | Steps | Expected | Actions | Assertions | Declared | Compiler | Preparation | Connection / limit |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T38 | 1. Navigate to https://example.invalid/<br>2. Fill #user with "{{ENV_USERNAME}}" | #result is visible | navigate https://fixture.invalid/, fill __QA_ENV_LOGIN_USERNAME__ | visible #result | playwright | READY | READY | Login credentials still required at run time |
| T41 | 1. Navigate to {{BASE_URL}}/start | #result is visible | navigate https://fixture.invalid/start | visible #result | playwright | READY | READY | Configured target and approved origin required |
| Form | 1. Navigate to {{BASE_URL}}/form?ticket_form_id={{TICKET_FORM_SAMPLE}} | #result is visible | navigate https://fixture.invalid/form?ticket_form_id=sample | visible #result | playwright | READY | READY | Configured target and approved origin required |

**Source** — N48–75,97–184, U140–161,486–562, J57–142, P143–154,236–245,495–554 and R254–266 in [A](A-registry.md). For content limits see `src/modules/reviews/services/qa-workflow.ts:1178–1224`. Title 240 characters, precondition and Test Data 4,000 each, steps 12,000, expected 8,000. Per-assertion overrides use numbers 1–99. For stored conversations parseCaseContent derives the navigation and generic expectation from the conversation, which is why structured probe inputs and parsed content can differ. A native confidence threshold lies between 0 and 1. A keyword match requires all distinct lowercase word tokens, including Unicode letters, numbers and underscores (`apps/worker/src/qa/matching.ts:47–51,90–108`).
