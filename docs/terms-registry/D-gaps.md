# D · Alignment audit

## What currently counts as documentation

The tracked source is `apps/worker/QA_Automation_Golden_Input_v1.xlsx`, **Terms Registry** sheet, rows 4–59. Its title and scope describe a snapshot. The other tracked test workbooks inspected have no equivalent sheet. README.md:38–54 describes capabilities at a higher level. The architecture and AIV notes provide implementation context. Searches of tracked TypeScript, TSX, Markdown and HTML found sheet exclusion, export preservation and tests, without a standalone frontend registry. The case, behavior and API editors expose subsets. No assumption is made about external documentation or untracked deployments.

This is a claim-by-claim comparison, not a replay of any business workbook. Each G probe substitutes synthetic values. Supported means the canonical pattern agrees with the current browser flow. Partial includes valid canonical wording with inaccurate aliases, semantics or scope. Unsupported form refers to the printed spelling and intended outcome. A nearby alternative does not make that spelling safe. Conventions and schema descriptions are not counted as executable instructions.

| Row | Term | Printed syntax | v1 says | Current | Finding / evidence |
| --- | --- | --- | --- | --- | --- |
| 4 | Navigate | Navigate to URL | Deterministic | Partial | Absolute Navigate works. Listed Go to, Open and Visit aliases are route-specific (T72). |
| 5 | Navigate | Navigate to the URL in Test Data | Deterministic | Supported | URL key required. Prefer this exact phrase. |
| 6 | Click | Click SELECTOR | Deterministic | Partial | CSS works. Tap is not a strict verb (T21). |
| 7 | Fill | Fill SELECTOR with VALUE | Deterministic | Partial | Quote values in strict. Aliases differ (T22, T61). |
| 8 | Fill | Fill SELECTOR with KEY from Test Data | Deterministic | Supported | Unique key required. Case-insensitive in strict. |
| 9 | Select | Select the option with value VALUE in SELECTOR | Deterministic | Partial | Native value only. Choose and label phrasing differ (T23, T73). |
| 10 | Check | Check SELECTOR | Deterministic | Supported | Check a checkbox or radio. No checked assertion. |
| 11 | Uncheck | Uncheck SELECTOR | Deterministic | Supported | Checkbox only. Radio groups cannot be cleared this way. |
| 12 | Press | Press KEY in SELECTOR | Deterministic | Partial | Named keys only in strict. Control+A works in the legacy probe (T70). |
| 13 | Hover | Hover over SELECTOR | Deterministic | Supported | Must target an actual element. |
| 14 | Wait | Wait for SELECTOR to be STATE | Deterministic | Supported | visible, hidden, attached or detached. Synchronization only. |
| 15 | Click | Click button "NAME" | Deterministic | Supported | button, link or tab. Exact accessible name. |
| 16 | Click | Click "TEXT" | Deterministic | Supported | Unique text. Role click is safer for repeated text. |
| 17 | Fill | Enter "VALUE" into "LABEL" field | Deterministic | Supported | Exact label. Contrast G30. |
| 18 | visible | SELECTOR is visible | Deterministic | Partial | The listed synonyms are not all strict forms. |
| 19 | hidden | SELECTOR is hidden | Deterministic | Partial | Explicit synonyms and negation differ. Hidden is not detached. |
| 20 | enabled | SELECTOR is enabled | Deterministic | Supported | Enabled does not establish visibility. |
| 21 | disabled | SELECTOR is disabled | Deterministic | Supported | Disabled state, not checked state. |
| 22 | text | SELECTOR displays "TEXT" | Deterministic | Partial | Displays is exact. The warning about contains applies to legacy (T10). |
| 23 | url | URL is URL | Deterministic | Partial | Both browser grammars emitted exact. Generic fallback emits contains (N3–13). |
| 24 | role visibility | NAME ROLE is visible | Deterministic | Partial | Workbook example with The works. Heading grammar in strict requires The. |
| 25 | text visibility | The text "TEXT" is displayed | Deterministic | Supported | Text locator, not a substring guarantee. |
| 26 | data-bound text | SUBJECT displays "TEXT" | Deterministic | Partial | Data-bound exact key in strict, different disambiguation in explicit. |
| 27 | css | Use supported action syntax | Deterministic | Supported | CSS subset only. |
| 28 | xpath | Use supported action syntax | Deterministic | Partial | Legacy XPath works. Direct strict rejects it, even though the engine and ordinal rewrite can use it. |
| 29 | role | Use supported action syntax | Deterministic | Supported | Use accessible role syntax. Not arbitrary Playwright code. |
| 30 | label | Use supported action syntax | Deterministic | Supported | Strict uses exact:false. Enter uses exact:true. |
| 31 | text | Use supported action syntax | Deterministic | Supported | Exact text target. |
| 32 | placeholder | Use supported action syntax | Extension required | Unsupported form | Engine strategy only. Prefer a label or CSS. |
| 33 | testId | Use supported action syntax | Extension required | Unsupported form | Engine strategy only. Use a CSS data attribute. |
| 34 | Assert checked | Assert SELECTOR is checked | Extension required | Unsupported form | Legacy compares literal checked text. Does not prove checked state. |
| 35 | Assert unchecked | Assert SELECTOR is unchecked | Extension required | Unsupported form | Legacy compares literal unchecked text. Does not prove unchecked state. |
| 36 | Assert value | Assert SELECTOR has value "VALUE" | Extension required | Unsupported form | Remove Assert for reliable value support (T9). Legacy incidentally maps the prefixed form. |
| 37 | Assert exact URL | Assert URL equals URL | Extension required | Unsupported form | Exact URL exists without Assert. The prefixed form can become contains. |
| 38 | Assert contains text | Assert SELECTOR contains "TEXT" | Extension required | Unsupported form | Remove Assert. Strict supports contains while explicit can emit exact text. |
| 39 | Assert count | Assert SELECTOR count is N | Extension required | Unsupported form | No count assertion. |
| 40 | Clear | Clear SELECTOR | Extension required | Unsupported form | No Clear verb. T17 fills an empty string in strict. |
| 41 | DoubleClick | DoubleClick SELECTOR | Extension required | Unsupported form | No double-click action. |
| 42 | Upload | Upload FILE to SELECTOR | Extension required | Unsupported form | No file input action. |
| 43 | Scroll | Scroll SELECTOR into view | Extension required | Unsupported form | Use Scroll to CSS, not Scroll CSS into view. Scroll is now implemented. |
| 44 | Reload | Reload page | Extension required | Unsupported form | No reload action. |
| 45 | Drag | Drag SELECTOR to SELECTOR | Extension required | Unsupported form | No drag action. |
| 46 | Assert attached | Assert SELECTOR is attached | Extension required | Unsupported form | Legacy compares text attached. Use T19 for synchronization. |
| 47 | Send | Send "MESSAGE" | Adapter / special handling | Partial | Generic Send can compile with a recognized response but fails library gates (C13–15). Use browser chat. |
| 48 | Response | The bot responds with "TEXT" | Adapter / special handling | Partial | The cited wording did not map in C9. A narrower phrase produced contains in C13. Use Chat reply N instead. |
| 49 | Expect response | No canonical input syntax | Adapter / special handling | Unsupported form | expectResponse is a schema action only. See conversion.types.ts:46 and R205. |
| 50 | External / semantic | No generic canonical syntax | Adapter / special handling | Partial | Schema-only generic forms. Specific submitted-ticket syntax exists but P520 blocks it. Use S0–12 or chat evaluation where appropriate. |
| 51 | Unsupported | Do not author unsupported commands | Adapter / special handling | Diagnostic | Unknown inputs may need human clarification or become planner candidates. Never an executable Unsupported verb. |
| 52 | One action per line | Numbered lines: 1. Verb ... | Deterministic | Convention | Strict requires consecutive numbering. Legacy strips several prefixes and accepts unnumbered steps (T63). |
| 53 | Test Data | KEY: VALUE (one per line) | Deterministic | Convention | Valid authoring convention. Runtime and environment tokens are explicit exceptions (A §21). |
| 54 | Expected Output | One observable clause per line | Deterministic | Convention | Good portable rule. Legacy also splits some clauses. Intermediate timing is not enforced (T85–86). |
| 55 | Status | Not Run | Deterministic | Convention | Not Run is a convention. Pipeline skips Passed. Library import reconstructs content (N93–149, U525–540). |
| 56 | Pre-Condition | Concrete prerequisite | Deterministic | Convention | Worker needs a precondition for readiness. Library may import a draft. Does not execute. |
| 57 | Worksheet | Test Cases / Terms Registry | Deterministic | Convention | The two named sheets are fine. Worker explicitly excludes FAQs and Terms Registry, not just by header shape. |
| 58 | Scope | Registry v1 | Deterministic | Convention | v1 is a snapshot. It omits mail, chat, newer assertions, shorthand and policy features. |
| 59 | Reference | Local source files | Deterministic | Convention | The references are incomplete. Include the resolver, validators, library gate and runner in A. |

## Mismatches by risk

| Priority | Where behavior diverges | Consequence and current advice |
|---|---|---|
| Critical | X484–503 and X692–725 interpret unknown state words as text. G34–35, G46, T74 compiled text for checked, unchecked or attached. | A plausible passing observation can be unrelated to the requested property. Do not use those assertions. A wait for attached is only synchronization. |
| High | S188–196 versus X603–617,722–745 and D410–417. URL equality can become substring. Text contains can become equality. | The same words can produce opposite outcomes. Inspect comparator and target. Use exact browser forms and explicit channels. |
| High | C226 chooses exact Web/Browser, D388 uses broader regex tests and H25 recognizes a third family. M0–29 and F0–13 demonstrate it. | Changing the channel alone can remove all final assertions. Avoid choosing a label solely for a parser side effect. |
| High | S164–176, S226–229, X552–580 and X827 duplicate submitted-ticket parsing. The fast helper can omit correlation. V58 adds zendesk_api, P522–527 rejects it, R234–245 accepts a subset. | T42 and T77 compile but cannot prepare as submitted-field rows. T78 is only a linked browser check. Optional post-run API validation is a different feature with separate evidence. |
| High | V38–77 and C95 treat mail as browser work. R246–250,580–613 and E313–339 require a mailbox and an observed reply. | E6 reached READY with no wait, leaving no last reply. A playwright declaration alone omits the connection. E3 shows an Instagram label can prepare mail. |
| High | Generic conversation mode, hybrid, WebRTC and browser chat are separate paths. P516–527 and R205 reject the generic transport. | C13–15 compile and block. C0–4 and C6–8 reach library READY despite ordinary conversion failing. Use dedicated chat fields. |
| High | P187–245 and P528–533 run authoring, draft and initial-navigation checks in addition to compiler checks. | T81 and T87 compile but lack an initial navigation. T28 was a manual-review pipeline row, yet the library derived an expected text and reported READY on a draft. |
| Medium | A425–496 uses text signals. R270 uses provider of the first action and action intent. H155–173 rewrites only some DMs. | A site mention can flag a session even when navigation is public. Same-case mail takes precedence over Gmail. Approved destination, action sequence and session must be verified independently. |
| Medium | H250 and D123 can target different locators. X325 parses by label or value, B81 always uses value. S105 and S111 use different label exactness. | T47 became a text target. T73 lost label semantics. T84 retained quotation marks in a label. Prefer concrete unique locators and option values. |
| Medium | N48–75, U486–562 and preview use different headers, sheet rules and draft behavior. | Preview success does not establish raw pipeline eligibility. Keep ID, title, precondition, steps and expected results populated. |
| Medium | P126–135 tests analysis availability separately from C149–156 conversion mode. P502 includes worker defaults. | A bare conversion call defaulted to LEGACY here while library action descriptions and negative probes showed strict Web preparation. Do not infer deployed settings. Use deterministicOnly for comparisons. |
| Medium | P438–468 gives summaries, while I131–158 exports only READY items. Metadata and fallback handling can change the executed plan. | Compare actions, assertions and required dependencies by source row. Do not infer execution from counts or from a file being generated. |

## Missing and duplicated vocabulary

* Missing or outdated in v1 — scroll variants, heading wait, ordinal dropdown, non-exact label Fill, label state/value, CSS value, URL equals, contains variants, empty-string fill, existential visibility, CRM field recipes, supplied URLs, provider DM expansion, mail send/receive, chat formats, ticket chaining, environment and challenge tokens. See T1–90, E0–7, C0–16 and D0–10.
* Structured only — optional API checks, per-assertion method overrides, native metadata, branch rules, context, recall, behavior, semantic and intent settings. See S0–29. The engine also understands placeholder and testId locators, but no independent deterministic authoring command was found.
* Conflicting sources — strict versus explicit action patterns, legacy fallback versus explicit outcomes, authoring versus action mapping, shared submitted-ticket fast path versus richer parser, connection detection versus runtime provider, workbook schema versus editor fields. The order in [A](A-registry.md) resolves precedence today.
* AI boundary — see evidence.json for every disabled fallback candidate. Unsupported engine actions cannot be made available by AI. A vague outcome, missing target, missing approved evidence or unsupported adapter needs correction or review. Semantic comparison, optional intent scoring and AI-assisted conversion are three separate costs and capabilities.

## Verification limits

No live site, account, API, queue, email, provider, browser or evaluator was exercised. No database, credentials or environment file was changed. Runtime labels are based on handlers and gates. A READY case can still fail because of an unavailable adapter, disallowed origin, missing dependency, stale selector, lack of evidence or a mismatched expectation. The matrix is not a certification of every synonym on every channel.
