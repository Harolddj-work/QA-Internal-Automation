# C · Business channels and execution compatibility

**Read this as a map of what a row can express, not evidence that a provider was contacted.** The first fourteen columns are Channel values or groups. They refer to the canonical operation in [A](A-registry.md) with an appropriate final check. The last column isolates a particular nonstandard execution method, explained below. For example a navigation row on Email may use a URL check but loses exact semantics. A browser interaction on Instagram does not imply an Instagram API.

* **F** fully supported for the defined canonical operation and its required inputs. This does not include every alias or all Playwright features.
* **P** partially supported, restricted grammar, requires a differently expressed outcome, provider evidence or structured metadata.
* **U** unsupported as that ordinary deterministic intent. A disabled AI fallback or unrelated text match does not count.
* **A** AI-dependent specifically for semantic evaluation. **–** not applicable to a separate execution route.
* UI group includes Web Browser, Web UI, Browser UI, Web Form, UI, Portal, Desktop and Site for direct explicit outcomes. They differ for shorthand. WebRTC / other groups only the indicated browser or structured route. Generic WebRTC transport is unavailable.
* Specialized route means arbitrary HTTP in 15, SMTP/IMAP in 16, browser chat in 17–18, semantic judgment in 19 and automatic screenshots in 20. Optional Zendesk post-run validation can accompany a browser case on any label with the right context. There is no free-form API channel for HTTP methods.

| Category | Web | Browser | UI group | Blank | Email | Chatbot | Facebook / Messenger | Instagram | TikTok | API | Zendesk | Gmail | Text / Chat / Messaging | WebRTC / other | Specialized route |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 Navigation | F | F | F | F | P | P | P | P | P | P | P | P | P | P | – |
| 2 Authentication | P | P | P | P | P | P | P | P | P | P | P | P | P | P | – |
| 3 Clicking and Interaction | F | F | F | F | P | P | P | P | P | P | P | P | P | P | – |
| 4 Text and Data Entry | F | F | F | F | P | P | P | P | P | P | P | P | P | P | – |
| 5 Dropdown and Selection | F | F | F | F | P | P | P | P | P | P | P | P | P | P | – |
| 6 Checkbox and Radio Controls | F | F | F | F | P | P | P | P | P | P | P | P | P | P | – |
| 7 Keyboard Actions | F | F | F | F | P | P | P | P | P | P | P | P | P | P | – |
| 8 Scrolling and Hovering | F | F | F | F | P | P | P | P | P | P | P | P | P | P | – |
| 9 Waiting and Synchronization | F | F | F | F | P | P | P | P | P | P | P | P | P | P | – |
| 10 Visibility Assertions | F | F | F | F | U | U | P | P | U | U | U | U | U | U | – |
| 11 Text Assertions | P | P | P | P | P | P | P | P | P | P | P | P | P | P | – |
| 12 Field Value Assertions | F | F | F | F | P | U | U | U | U | U | U | U | U | U | – |
| 13 URL Assertions | F | F | F | F | P | P | P | P | P | P | P | P | P | P | – |
| 14 Ticket and CRM Validation | P | P | P | P | P | U | U | U | U | U | P | U | U | U | – |
| 15 API Validation | P | P | P | P | P | P | P | P | P | P | P | P | P | P | U |
| 16 Email Sending and Receiving | F | F | F | F | F | F | F | F | F | F | F | F | F | F | F |
| 17 Chatbot and Conversation Testing | P | P | P | P | P | F | P | P | P | P | P | P | P | P | P |
| 18 Context Retention and Branching | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P |
| 19 AI Response Validation | P | P | P | P | P | P | P | P | P | P | P | P | P | P | A |
| 20 Evidence and Screenshot Capture | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P |
| 21 Test Data and Runtime Variables | P | P | P | P | P | P | P | P | P | P | P | P | P | P | – |

The matrix summarizes source-level compatibility, not an exhaustive live cross product. F for mail describes the full canonical send–wait–check trio. P for chat outside Chatbot reflects that dedicated chat fields can take precedence regardless of channel and require a browser widget. P for social visibility covers recognized DM rewriting, not ordinary CSS state outcomes. P for Email field assertions reflects specific ticket wording. U for ticket grammar excludes generic navigation and separately configured API checks. P for token support always depends on substitution location. Exact outcomes below take priority over broad categories.

## Same case, different channel

M0–29 use `1. Navigate to https://example.invalid/`, `2. Click #go`, `#result is visible`. Only Channel varies apart from identity. The first two actions usually survive. The condition determines whether the case prepares.

| ID | Channel | Actions | Final assertion | Library |
| --- | --- | --- | --- | --- |
| M0 | Web | navigate + click | visible | READY |
| M1 | Browser | navigate + click | visible | READY |
| M2 | Web Browser | navigate + click | visible | READY |
| M3 | Web UI | navigate + click | visible | READY |
| M4 | Browser UI | navigate + click | visible | READY |
| M5 | Web Form | navigate + click | visible | READY |
| M6 | UI | navigate + click | visible | READY |
| M7 | Portal | navigate + click | visible | READY |
| M8 | Desktop | navigate + click | visible | READY |
| M9 | Site | navigate + click | visible | READY |
| M10 | Email | navigate + click | none | NEEDS_CLARIFICATION |
| M11 | Chatbot | navigate + click | none | NEEDS_CLARIFICATION |
| M12 | Facebook | navigate + click | none | NEEDS_CLARIFICATION |
| M13 | Facebook Messenger | navigate + click | none | NEEDS_CLARIFICATION |
| M14 | Messenger | navigate + click | none | NEEDS_CLARIFICATION |
| M15 | Instagram | navigate + click | none | NEEDS_CLARIFICATION |
| M16 | TikTok | navigate + click | none | NEEDS_CLARIFICATION |
| M17 | API | navigate + click | none | NEEDS_CLARIFICATION |
| M18 | Text | navigate + click | none | NEEDS_CLARIFICATION |
| M19 | Chat | navigate + click | none | NEEDS_CLARIFICATION |
| M20 | WebRTC | navigate + click | none | NEEDS_CLARIFICATION |
| M21 | Gmail | navigate + click | none | NEEDS_CLARIFICATION |
| M22 | Zendesk | navigate + click | none | NEEDS_CLARIFICATION |
| M23 | (blank) | navigate + click | visible | READY |
| M24 | Other | navigate + click | none | NEEDS_CLARIFICATION |
| M25 | Messaging | navigate + click | none | NEEDS_CLARIFICATION |
| M26 | Facebook / Messenger | navigate + click | none | NEEDS_CLARIFICATION |
| M27 | Instagram Direct Message | navigate + click | none | NEEDS_CLARIFICATION |
| M28 | Facebook Message | navigate + click | none | NEEDS_CLARIFICATION |
| M29 | Facebook Direct Message | navigate + click | none | NEEDS_CLARIFICATION |

N0–13 repeat with a URL is assertion. F0–13 add a fill and a role click. All 28 prepared. For Web, Browser and Web UI the plan checked the full URL. For Email, Chatbot, Facebook, Messenger, Instagram, TikTok, API, Gmail, Text, WebRTC and Other the same words generated **contains**. These are different tests even when both are READY.

### Actual decision points

1. No closed channel enum in the pipeline. P187–235 and Q250–254,318–481 recognize browser chat by fields. H46–74 also uses chatbot/widget wording. A stored conversation can take precedence. C0–8 illustrate the dedicated path.
2. H25,127–162 permits browser authoring shortcuts on blank or Web, Web Form, Web Browser, Web UI, Browser, Browser UI and UI. Social shorthand admits Instagram, Instagram Direct Message, Facebook, Facebook Messenger, Facebook Message, Facebook Direct Message or Messenger with recognized intent. The literal combined label Facebook / Messenger is not the same as those alternatives. D4–6 are rewritten to Web Browser before routing.
3. C226–229 uses strict only for trimmed Web or Browser with strict mode active. D69 tries explicit actions on the legacy path regardless of the label. D304–402 chooses Email-specific ticket outcomes first, then broad explicit browser outcomes on blank or word matches web/browser/ui/portal/site/desktop excluding WebRTC, email, text, chat and messag. Explicit email reply syntax can also enter this branch.
4. D404–439 otherwise has restricted URL or quoted phrase fallback. D268 and C95–112 test WebRTC or substrings text/chat/messag. **Messenger** does not contain “messag”. A transport label alone does not provide an adapter. C13–15 generated conversationResponse and reached compiler READY but P516–527 blocked them. R205–207 rejects hybrid or conversation plans even when both adapters are declared.
5. The best way to retain a business label today is to use an actual supported specialty grammar, or review the generated plan. Never relabel an unrelated case solely to get READY.

## Connection and adapter crosswalk

| Operation | Signal and dependency | Boundary |
|---|---|---|
| Public browser | Playwright plus approved origin, test scope and repeat authorization | No inherent account. R198–282 includes additional checks. |
| Zendesk staff | zendesk_account for Agent UI unless the case explicitly logs in | A82–179,193–239,255–295 checks OAuth, direct API, Help Center and login exceptions. |
| Zendesk direct API URL | Account signal for direct API without strict OAuth. zendesk_oauth for explicit token or OAuth flows | A126–147,172–179. API validation separately accepts OAuth or scoped cookies. Direct API is distinct from generic REST. |
| Gmail browser | gmail, webmail URL or explicit Gmail operation | An email address alone is insufficient. A425–446. |
| Mail | email_smtp for Send email, Wait for email reply, or an email reply outcome | A431–432,481–485 prioritizes SMTP over Gmail in the same case. Runner needs mailbox config even if the plan lists only playwright. |
| Messenger | facebook browser state, HTTPS direct thread with /t/ or Facebook /messages/t/, optional e2ee segment | H168–172,224–235,263–279. Message text is required. The destination must identify a thread. |
| Instagram | instagram browser state, profile path and Message text | One allowable profile segment, not direct, explore, stories, accounts or a post. No API guarantee. |
| TikTok | tiktok browser-state detection by URL | No parallel DM shorthand. D2 blocked, D8 navigates. |
| Native metadata, semantic, browser chat | Widget selectors, allowlisted capture, evidence sources or evaluator as needed | These are separate dependencies from the seven UI connection counters. |

A401–507 scans data, steps and expectations. Social matches are hostname text signals. Runtime provider selection uses first navigation, HTTPS, allowed hosts and actions in `apps/worker/src/execution/browser-account-session.ts:3–79`. Gmail always requires sign-in there, whereas a public social navigation can differ from a messaging route. R270–273 checks session state. A detector hit, requiredAdapters, and an authenticated connection are three separate facts. No connections were created.
