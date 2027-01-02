# A · Current Unified Terms Registry

**Audit baseline · 27 December 2026 · a9f283f plus the two in-progress auth files.** This is an authoring reference for review. It does not change a parser, a connection policy or a release decision.

[Filterable workbook](Unified-Terms-Registry-Reviewed.xlsx) · [258-row instruction index](A-index.md) · [QA guide](B-quick-reference.md) · [Channel matrix](C-channels.md) · [Comparison and gaps](D-gaps.md) · [Raw observations](evidence.json)

## Reading a row

The index records positive cases, counterexamples and controls. Use the **exact example**, its channel and data together. CSS, URL, NAME, KEY, VALUE, TEXT, ROLE and numbered N below stand for replacements. Square brackets in chat method tags are literal. Do not type the variables in braces from the syntax column. Rows beginning G refer to Golden workbook rows, T to syntax tests, E to mail, C to conversation, D to destinations, M/N/F to channel controls and S to structured fixtures. AUTO is source-only.

* Compiler support means the full **ordinary** fixture reached READY through convertPipelineData, validation and schema parsing. L and S select legacy and strict options. S still takes the legacy route outside exact Web/Browser. An unintended READY mapping is called out separately. T28 was excluded by pipeline classification. Structured metadata and browser chat have a separate route. Unsupported as command does not mean the configuration is unusable.
* Preparation support means observed READY through prepareLibraryCases in the workspace, excluding forms rejected earlier by parseCaseContent. It is conditional on the fixture. The library loads worker defaults and behaves as strict for Web here. There is no experiment changing its environment. A different route's compilation alone is not proof of library readiness.
* Runtime is **source assessment only**. Supported means a handler exists for the mapped operation subject to common gates. Partial means additional data, connection, evaluation, channel semantics or a different route is needed. Unsupported means this form cannot establish its intended outcome through the tested route. No runtime verdicts were collected. A first preflight refusal is not the only possible guard.
* The channel column identifies the probe or applicable route family. Apply [C](C-channels.md) for other channel labels. “Target dependent” means no intrinsic account for a public fixture, with approved origins and application-specific sessions still required. Detection is recorded separately from actual needs.

## Source key

All paths are repository relative. Codes followed by a number are 1-based line references. For example X403 indicates the explicit click rule. References are to TypeScript, matching the root webpack alias in next.config.ts. Checked-in sibling JS or distribution builds should not be taken as equivalent without a parity check.

| Key | Source |
|---|---|
| S | `apps/worker/src/conversion/utils/strict-browser.registry.ts` |
| D | `apps/worker/src/conversion/utils/deterministic.mapper.ts` |
| X | `apps/worker/src/conversion/utils/explicit.grammar.ts` |
| H | `apps/worker/src/conversion/utils/browser-authoring.ts` |
| C | `apps/worker/src/conversion/processors/conversion.processor.ts` |
| V | `apps/worker/src/conversion/validators/instruction.validator.ts` |
| I | `apps/worker/src/conversion/outputs/instruction.compiler.ts` |
| P | `src/modules/test-cases/services/qa-preparation.ts` |
| B | `apps/worker/src/execution/browser.ts` |
| R | `apps/worker/src/execution/runner.ts` |
| A | `src/modules/workbooks/services/auth-requirements.ts` |
| Q | `apps/worker/src/qa/conversation-fields.ts` |
| J | `apps/worker/src/qa/project-environment.ts` |
| T | `apps/worker/src/qa/contracts.ts` |
| Z | `apps/worker/src/execution/zendesk-api.ts` |
| M | `apps/worker/src/execution/api-validation.ts` |
| E | `apps/worker/src/execution/email.ts` |
| N | `apps/worker/src/pipeline/normalize.ts` |
| U | `src/modules/test-cases/services/qa-case-import.ts` |
| L | `src/modules/automation/services/qa-direct-runner.ts` |
| Y | `apps/worker/src/qa/case-analyzer.ts` |

Also consult `apps/worker/src/conversion/types/conversion.types.ts:1–87` for locator/action/assertion unions, `apps/worker/src/conversion/schemas/instruction.schema.ts:1–86` for serialized plans, and `apps/worker/src/workflow/workflow.ts:31–105,280–386` for actual plan selection. I131–158 writes version 4 READY plans and separate review artifacts. It does not define the input vocabulary.

## Route and common gates

1. [Excel rules](B-quick-reference.md) distinguish preview, project import and pipeline. Raw pipeline eligibility is required before C122–129. Source identity is sheet, row and ID (C48–65). Direct library candidates are built at P246–263.
2. P143–244 handles environment application, credential review, skip reason, elapsed hours or days, account switching, missing information, browser authoring questions and chat dispatch. A precondition is not an action. Drafts can prepare and still need saving. Chat analysis runs at P265–470.
3. H121–281 resolves shorthand before C170–228 picks a grammar. L uses D66–280 with X206–415 first for actions. D297–439 handles expected results, including the narrower Email rules. D441 onward records unmapped, covered, clarification and unresolved steps. Strict is an exact channel check, not a synonym for all UI work.
4. C149–156 defaults to legacy and assisted unless overridden. C226–256,342–368 can send unresolved **legacy** steps or expected outcomes to a planner when enabled. Strict never uses this executable fallback. Clarification questions and missing facts are distinct from planner eligibility. All audit calls forced deterministicOnly. AI candidates in the evidence mean the disabled branch was reached, never that AI could make the case executable. No mandatory AI-only spreadsheet command was found.
5. V30–108 derives declared adapters and rejects incomplete plans. P495–554 requires browser mode, only playwright, B7–8 allowlisted types and first action navigate or sendEmail. R198–283 additionally checks provenance, unresolved verification, execution profile, dependencies, adapters, mailbox, repeat authorization, origins, login and connected browser accounts. Same syntax can reach different gates.
6. R577–674,1002–1053 executes steps sequentially and final assertions afterward. B374–451 handles configured matching and retries. No mid-step assertion timestamps are guaranteed. The workflow can supply a separate case validation map. Never infer that raw upload provides every library configuration.

## 1–9 · Action grammar

Use one numbered line per action. G4–31 and T1–27 show exact fixtures. S88–161 is authoritative **after** authoring.

| Category | Portable form or scoped extension | Parameters, aliases and boundaries |
|---|---|---|
| 1 Navigation | `Navigate to URL` or `Navigate to the URL in Test Data` | Absolute HTTP(S), no embedded credentials or spaces. URL key required for the second. X212 and D75 also recognize Go to, Open and Visit. Relative paths can map but fail URL approval. |
| 2 Authentication | `Fill CSS with "{{OTP}}"`, normal fill/click workflow, or configured session | No general Login verb. Provider sessions and environment login are separate. Never use a literal credential. |
| 3 Click | `Click CSS`, `Click "TEXT"`, `Click button "NAME"` | button/link/tab roles. Legacy Tap, quoted name before role, unquoted NAME button and Click on CSS are route-specific. A click is not a touch gesture. |
| 4 Fill | `Fill CSS with "VALUE"`, `Fill CSS with KEY from Test Data`, `Fill "LABEL" field with "VALUE"`, `Enter "VALUE" into "LABEL" field` | Strict label Fill is non-exact, Enter exact. Empty string differs by mode. X337–357 also accepts Enter/Type/Input, with/using or value first in/into. D186–244 covers Description, labelled and data-name forms. All use fill, not key strokes. |
| 5 Select | `Select the option with value VALUE in CSS`, `Click the second dropdown menu` | VALUE quoted or letters, digits, underscore, hyphen. Ordinal first through fifth or 1st–5th, optional the/menu. Targets nth role=combobox. X325–335 Choose and label/text phrasing still executes by **value**, B77–83. D198,246 also map named dropdowns. |
| 6 Controls | `Check CSS`, `Uncheck CSS` | Check can set a radio. Use Uncheck on checkboxes only. D257 also accepts labelled checkbox forms. No checked/unchecked assertion. |
| 7 Keyboard | `Press KEY in CSS` | S127 is case-sensitive. Enter, Tab, Escape, Space, Backspace, Delete, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Home, End. X315 accepts a single token in/on a selector, including chords. No guarantee arbitrary tokens are valid Playwright keys. |
| 8 Scroll and hover | `Hover over CSS`, `Scroll to CSS`, `Scroll to "TEXT"`, `Scroll until "TEXT" is visible` | Text scroll uses non-exact text. S123–125 and X379–400 include down, till and visibility variants. B96–152 searches down the page and scrollable containers. “Up” in a parsed phrase does not reverse that algorithm. No distance parameter. |
| 9 Wait | `Wait for CSS to be STATE`, `Wait for heading "NAME" to be visible` | visible, hidden, attached, detached. X297–313 also accepts Wait until, quoted text, is/to become. No fixed sleep action. Runners can time out. |

**Selectors.** S58–80 requires an ID, class or attribute in a restricted CSS expression. Examples include `#save`, `.result`, `input[name="city"]`, `[disabled]`. Identifiers begin with a letter or underscore. Supported combinators include space, >, + and ~ subject to the placeholder filter. The pattern includes :visible, :first-child, :last-child, positive :nth-child(n), and limited :is(...) tag/attribute alternatives. No arbitrary CSS promise, bare prose, raw XPath, regex or engine chains. For legacy X40–125 allows css=, qualified CSS, xpath= and raw // or (// expressions. B9–20 also resolves role, label, text, placeholder and testId. The last two lack standalone deterministic input verbs. Duplicates can throw. Some fill, wait, scroll and anyMatch paths have visible-target exceptions (B56–75,96–174,308–364).

**Authoring shortcuts.** H16–28,121–281 can rewrite plain Click/Tap/Expand labels, Open A > B, Go to NAME (URL), previously named tickets using a supplied URL, and Type/Enter message or ticket subject into a quoted field. Message text, Ticket subject and Expected text are specific data keys. A missing value can prompt before grammar evaluation. Expansion can renumber steps. T25–29,43,47,71,83 are controls. H139–151 asks for webmail details for “Send an email”. It is not the SMTP command.

## 10–13 · Expected Output

* **10 Visibility/state** — `CSS is STATE`, `The "NAME" ROLE is STATE`, `"LABEL" field is STATE`, `The text "TEXT" is displayed` (or visible). STATE here means visible, hidden, enabled or disabled. ROLE is heading, button, link, tab, checkbox, dialog, banner or alert. Plain names are limited to simple words/characters. Strict role syntax includes The. X635–674,753–820 also handle inversions, shown/present, absent/removed, visible product/item, missing item, and `At least one element matching CSS is visible`. Hidden is not proof of detachment.
* **11 Text** — `CSS displays "TEXT"` is exact. `CSS contains "TEXT"` is substring only on routes that preserve it. A simple subject such as `Result displays "Done"` needs `Result selector: #result`. X484–538,692–751 maps shows, reads, equals, displays, contains, has text and related predicates, often to exact text. Legacy matches selector keys heuristically. S223–233 has one literal special case, `The first product displayed is Sample and its price is $1.00.` with First product name selector and First product price selector. This is two observations, not a proof of full sorting.
* **12 Values** — `CSS has value "VALUE"` or `"LABEL" field has value "VALUE"`. B364,374–399 uses inputValue. Password, code and sensitive field checks can return review. No count, checked, unchecked or arbitrary attribute assertions.
* **13 URL** — `URL is URL`, `URL equals URL`, `URL contains URL`. Strict needs an absolute URL even for contains. X603–633 also accepts a URL fragment for contains, redirect narratives and remains-on with a known previous URL. Generic D410–417 maps even “is” to contains. Generic fallback D419–439 can extract a quoted display/message phrase, with no DOM selector guarantee.
* X447–461,527–538,782–866 splits some compound clauses and can drop timing or descriptive qualifiers. Page identity or sorting commentary alone does not create evidence. Descriptive qualifiers can block under strict qualifiers. Prefer one unnumbered observable result per line. R1043–1053 prioritizes per-assertion configuration, then preserves a contains plan under case exact, then uses case method. URL/text/value support configured matching. State checks still observe state.

## 14–16 · Tickets, API and mail

**14 CRM.** D81–136 contains UI recipes Go to Support, Click + sign, Apply macro, Click on A > B, Select A > B, Click Take it, Submit ticket as In work and Click Event logs. X223–244 can win for Open/Click/View/Show event logs. Macro naming is inferred from Expected Output and field evidence is needed. These target the existing UI. D304–380 with an Email-like channel maps Case Type is saved as X, SSC is saved as Y, Ticket status should change to X, Ticket Assignee should change to X, Assigning to X and submitted in X status to labelled input values. D330–333 maps Assigning to X to Group, while D325–328 maps Ticket Assignee should change to X to Assignee. D467–548 handles bullet field context, review fields/status/assignee, trigger, SLA, notes, repeat and missing subject/ticket steps as covered work or questions. None guarantees a backend event happened.

**15 Three distinct paths.** Navigating a Zendesk API URL is still browser navigation. `Zendesk submitted ticket field "status" equals "open"` or contains can produce an external assertion (S164–177,226–229, X552–580, conversion/utils/submitted-ticket.ts:8–21 under apps/worker/src). For ordinary names the fast path can omit correlation from the assertion. Ticket chaining also reads Test Data. P520–527 blocks the external type and zendesk_api adapter even though R234–245,274–281 and Z167–303,506–605 handle a subset. Schema operations exists/not_exists require correlation and are not free-form commands. No general HTTP, JSON, Cognigy or arbitrary CRM adapter was demonstrated.

**Structured alternative.** In the case editor add optional API validation to a browser case. S0–12 show all keys in T548–592. Use enabled, optional subdomain and fields with key, expected and optional equals/contains. Tags default to contains, others equals. Custom requires customPath. See `src/modules/reviews/services/qa-workflow.ts:267–336` for value and path constraints. M533–680,683–766,886–997 covers ticket, requester, audits, SLA and custom evidence. R367–368,1291–1303 attaches a separate result. Requires an executed UI case, resolvable site and ticket context, OAuth or scoped account session. Missing prerequisites can SKIP. UI READY says nothing about API success.

**16 Mail.** `Send email using Test Data` (also from/with), or `Send email to "TO" with subject "SUBJECT" and body "BODY"`. Use To, Subject, Body. Strict also allows Recipient/email_to, Message and body defaulting to subject. X246–288 additionally recognizes bare Send email, support_email, email_subject, email_body and content. `Wait for email reply` uses Subject, or supply `Wait for email reply with subject "SUBJECT"` or matching. Expected `Email reply contains "TEXT"`, equals or displays. Optional “the” supported. R580–613,1002–1013 intercepts mail despite the playwright declaration. E51–95,165–220,313–344 shows recipient rules, default 90 s wait and normalized case-insensitive body equality versus subject plus body contains. A wait is needed to populate the last reply. The search window uses the last send or attempt start with a 30-second clock-skew allowance. IMAP inspects up to the newest 25 inbox messages, excludes the connected sender and filters by normalized subject substring (E219–271). R325–329 can skip a browser page entirely for mail-only work. Never use a shared production mailbox for a probe.

## 17–19 · Chat, context and response evaluation

**17 Excel chat.** See [B](B-quick-reference.md) for complete rows. Q174–190,250–265,318–482 consumes chat fields before ordinary routing. 1–10 turns, input 1–500 characters. Chat URL up to 1000, selector values up to 500. Supply all three core selectors or use configured origin selectors. Optional Chat launcher frame selector, Chat launcher selector, Chat frame selector, Chat submit key (Enter only). Explicit messages are all `Send chat message: TEXT` with optional numeric prefix. Use `Chat reply N [method]: TEXT`. A sole * with no method or [any] is a setup turn. Require at least one substantive check. Explicit customer data accepts Customer Input N, User Input N, Chat Input N and Customer variants. Start at 1, no gaps. With these inputs URL can fall back to URL data or the steps. Without numbered reply lines the final expectation can start with `[contains]:` etc. Earlier turns are setup, and a default exact case without a tag can become semantic. Use explicit tags. Per-turn overrides take precedence. H46–74 also binds a single widget question with Message text and Expected reply or a quoted reply. Workflow 280–381 can synthesize navigation and attach conversation execution. A bare Send plus a generic bot phrase follows another route. R205–207 refuses non-browser plans.

**18 Structured configuration.** S23–29 and T94–144,276–335 describe fields under conversation or turns. Enter through Chat Builder or supported stored configuration. Do not paste JSON into Test Data. Use stable turn IDs, optional startTurnId, branches with when.replyMatch (exact/contains/keyword/regex) or when.nluIntent, nextTurnId or __END__, optional priority, defaultNextTurnId and ambiguity policy priority/review/fail. maxExecutedTurns is 1–20, multiBubbleSettleMs 0–3000. Define contextSlots and suppliesContext with slot/value, optional update/sensitive, contextValidation.detectRepeatedRequests, allowed reverification and recallExpectations. A repeat and a legitimate confirmation are different signals. Graph and transition rules are in `apps/worker/src/execution/conversation-branching.ts:29–124,228–468`; execution and recall in `browser-conversation.ts:542–654` in the same folder. Missing destinations can fail during save before P214–232. Structured metadata preservation on edit/reimport depends on alignment (Q5–100,451–480 and U189–349). A standalone spreadsheet is not a lossless representation.

**19 Matching and validation.** Under `apps/worker/src/qa/`, `matching.ts:51–124` implements case-sensitive exact and contains, all distinct required keyword tokens, and Unicode regex with limits of 300 pattern characters, 8000 observed characters and a 40 ms evaluation guard. Semantic uses an evaluator, supports up to five approved chat answers (others one), each up to 500 characters except regex. No AI evaluation was called. A semantic plan can prepare without proving evaluator availability. `semantic.ts:121–135` describes availability errors.

* Native NLU is structured turn.nlu with optional intent, minConfidence, entities and metadataPolicy required/optional. Use approved capture sources. See T10–41, `nlu-validation.ts:115–166,530+`, P275–302. S21 was ready with warnings and S22 blocked. Native metadata is distinct from an AI assessment.
* S13–20 map greeting, data_capture, fallback, handover, business_hours, empty_response, language and tone. T146–218 lists exact fields. Use required/optional policy, stage initial_greeting or turn, matching method, answers, prohibited patterns, slots, clarification/escalation flags, handover mode offer/request/confirmed_transfer, schedules with timezone/windows/holidays, expected languages and tone rubric as applicable. Confirmed transfer needs evidence. Semantic or hybrid checks require an evaluator when invoked. Empty-response protection is mandatory. See `behavior-validation.ts:738,845,1041,1190,1372,1491,1573,1808,1979–2083` and `src/modules/test-cases/components/behavior-check-editor.tsx`.
* Intent alignment uses explicit or derived intent, reusable semantic evidence or a separate evaluator. A 0–100 score is not native confidence. Reporting-only policy cannot overturn failures. See T220–274 and `intent-alignment.ts:237,591,666,966`. Structured examples are parser/preparation probes, not proof each JSON property has a standalone UI control.

## 20–21 · Evidence and variables

**20** Screenshots are managed by policy. R1127–1163,1452–1453 and `apps/worker/src/execution/screenshots.ts:33–102,215–282` cover retries, masking, withholding, saving and retention. FLAKY retains attempts, otherwise the final attempt is selected. A screenshot can be missing. No Take screenshot, file upload, drag or double click command is registered (`Reload the page` is registered in G5; see Section 22).

**21** S13–21, X416–429, J57–136 and Q256–261 distinguish allowlisting, substitution and credential handling.

| Syntax | Where and dependency |
|---|---|
| `KEY from Test Data` | Named fill value, not arbitrary interpolation. |
| `{{BASE_URL}}`, `{{TICKET_FORM_NAME}}` | Selected environment. NAME is a configured suffix of uppercase letters, digits or underscores. Matching original URL bases and ticket form query values may also be remapped. |
| `{{ENV_USERNAME}}`, `{{ENV_PASSWORD}}` | Browser-login environment, fill step or Test Data. Internal vault tokens and __QA_ENV_ sentinels are not authoring values. |
| `{{ZENDESK_OAUTH_KEY}}`, `{{ZENDESK_OAUTH_TOKEN}}`, `{{OAUTH_API_KEY}}`, `{{OAUTH_KEY}}` | Configured token, supported resolution sites only. Prefer managed authorization. R260 rejects embedded managed navigation tokens. See execution/oauth.ts:1–3,86–105. |
| `{{2FA_CODE}}`, `{{OTP_CODE}}`, `{{OTP}}`, `{{MFA_CODE}}` | Interactive fill, not saved codes. execution/two-factor.ts:9–14, R640–674. |
| `{{QA_RUN_ID}}`, `{{QA_TICKET_ID}}`, `{{QA_TICKET_SUBJECT}}` | Unique subject, linked ticket and subject. Use one subject fill containing the marker. For a separate confirmation use `Submission case: SOURCE_ID` and only final navigation to the approved HTTPS agent path `/agent/tickets/{{QA_TICKET_ID}}`, no query or fragment. Requires prior successful submission and account state. R208–227 and execution/ticket-chaining.ts:39–66,108–166,238–300. Do not assume generic interpolation in every string. |

Avoid TBD, TBA, N/A, ???, unresolved angle brackets, placeholder prose, unknown double braces and literal secrets. Strict and explicit patterns differ. Chat messages cannot contain arbitrary variables or credentials. Readiness is not a connection test.

## 22 · G5–G8 Advanced Execution Extensions (Implemented & Synthetically Verified)

The following extensions are implemented in the strict browser registry, preparation pipeline, and execution runner:

* **G5 Scoped, Extended & Iframe Browser Controls (`strict-browser.registry.ts`, `browser.ts`):**
  * Scoped & expanded role clicks: `Click (button|link|tab|radio|menuitem|option|checkbox|combobox|treeitem) "NAME" in CSS` and unscoped variants.
  * Dynamic resource-scoped row clicks: `Click SELECTOR in row ROW_SELECTOR matching "TEXT" [in SCOPE]` and `Click ROLE "NAME" in row ROW_SELECTOR matching "TEXT" [in SCOPE]` (scopes strictly to the unique row matching `"TEXT"` without `first()`/`last()`/`nth()` workarounds).
  * Idempotent panel/summary expansion: `Ensure SELECTOR is visible using TRIGGER_SELECTOR` (passes immediately if `SELECTOR` is already visible; otherwise clicks `TRIGGER_SELECTOR` and waits for `SELECTOR` to become visible).
  * Custom combobox selection: `Select "OPTION" in combobox "NAME"`, `Select "OPTION" in combobox "NAME" in CSS`, `Select "OPTION" in CSS`.
  * Role-based check/uncheck: `Check (checkbox|radio) "NAME" [in CSS]`, `Uncheck checkbox "NAME" [in CSS]`.
  * Dialog & text waits: `Wait for (heading|dialog|button|alert) "NAME" to be (visible|hidden)`, `Wait for "TEXT" to be (visible|hidden)`.
  * Reload persistence: `Reload the page` (approved-origin enforced).
  * Reliable absence & scoped role assertions: `The text "TEXT" is not displayed|hidden`, `The "NAME" ROLE in CSS is visible|hidden|enabled|disabled`.
  * Generic iframe & nested-iframe scoping: `In frame CSS, <registered locator action or assertion>` and nested `In frame CSS1, in frame CSS2, <registered locator action or assertion>` (up to 4 nested frames). Requires unique frame matching (`count === 1`), enforces approved-origin checks (allowing inherited `about:blank`/`about:srcdoc` only on approved parent origins and rejecting unapproved external or `javascript:`/`data:` frame URLs), handles frame loading/detachment/timeout, and forbids arbitrary JS execution.
  * Safe dynamic extraction: `Extract "OUTPUT_NAME" from CSS`, `Extract value "OUTPUT_NAME" from CSS`, `Extract "OUTPUT_NAME" from "LABEL" field` (requires unique locator `count === 1`, rejects credential/password fields and forbidden names, bounded 1–256 chars, integrates with G2 `source: "extractedValue"`).
* **Email-to-Ticket Correlation & Duplicate-Send Safeguards (`runner.ts`, `zendesk-async-adapter.ts`, `qa-preparation.ts`):**
  * `Send email using Test Data` automatically generates a unique per-case correlation token (`[QA-...]`), appends it to the SMTP subject, preserves the exact token across retries, prevents duplicate email resends once `confirmed` or `uncertain`, and passes `emailCorrelationId` to G6 `runAsyncVerification()`.
  * `zendesk-async-adapter.ts` refuses ambiguous multi-ticket search matches and validates single-ticket correlation before evaluating `topic` / `status` / approved fields.
  * Preparation preflight validates required G3 Zendesk identity aliases (`connectedZendeskIdentities`) and verifies every Zendesk `asyncVerification` case has a valid correlation source (numeric `target`, `correlationInput`, or `sendEmail` action). Bulk execution detects unselected prerequisites and offers dependency-ordered inclusion with explicit mutation confirmation.
* **G6 Asynchronous Verification (Structured Case Editor / Optional `QA Metadata`):**
  * Configured via `asyncVerification` (`source`, `target`, `expectedField`, `expectedState`, `pollIntervalMs`, `maxWaitMs`, `maxAttempts`, `pendingStates`, `terminalFailureStates`, `correlationInput`).
  * Uses bounded read-only polling against allowlisted adapters (`zendesk_ticket`, `zendesk_classification`, `event_feed`, `custom_adapter`). Pending timeouts map to `reviewRequired` rather than confirmed product defects.
* **G7 Browser Semantic Evaluation (Structured Case Editor / Optional `QA Metadata`):**
  * Configured via `semanticEvaluation` (`locator`, `method: exact|contains|keyword|regex|semantic|hybrid`, `referenceAnswer`, `requiredFacts`, `forbiddenClaims`, `expectedLanguage`, `maxCaptureChars <= 4000`, `thresholds: { passMin, reviewMin, calibrated }`).
  * Deterministic hard checks always run first and can never be overridden by a high semantic score. Unavailable evaluators map to `UNAVAILABLE` (`reviewRequired`) rather than passing or failing.
* **G8 Optional `QA Metadata` Worksheet (Schema Version `1.0`):**
  * Optional non-executable worksheet excluded from case import (`workbook-integrity.ts`, `workbook-metadata.ts`). Supports `Schema Version`, `Test Case ID`, `Case Version`, `Requires (JSON)`, `Outputs (JSON)`, `Primary Identity`, `Observer Identity`, `Observer Domain`, `Observer Check (JSON)`, `Mutation Mode`, `Resource Type`, `Unique Name Prefix`, `Cleanup Policy`, `Async Verification (JSON)`, and `Semantic Evaluation (JSON)`. Legacy workbooks without `QA Metadata` remain 100% compatible.
  * **ExcelJS & SheetJS Parity + Re-Import Diff (`qa-case-import.ts`):** Both ExcelJS and SheetJS fallback parse and validate `QA Metadata` identically. `diffExcelImportAgainstExisting()` detects metadata-only changes (using canonical JSON comparison) even when `skipUnchanged` is enabled, while preserving existing G2–G7 configurations on same-file re-import when omitted.
* **Hybrid Email + Web Execution & Connection Preflight (`browser-authoring.ts`, `conversion.processor.ts`, `qa-preparation.ts`, `route.ts`):**
  * `Channel: Email` cases authored with strict numbered steps starting with `1. Send email ...` or `1. Navigate to ...` route through Strict Browser Registry v1 so SMTP actions (`Send email using Test Data`) can combine with G5 browser steps in the same test case.
  * Explicit SMTP commands and connected SMTP/IMAP mailboxes never demand a webmail URL during preparation; missing email connections surface a clear `Connections:` requirement.
  * `check_browser_accounts` validates default Zendesk sessions, named G3 primary/observer aliases (fail-closed, no fallback to `default`), and SMTP/IMAP connection status.
  * Cases with valid `semanticEvaluation.enabled` or `asyncVerification` satisfy Expected Output validation without requiring a redundant deterministic assertion line.
