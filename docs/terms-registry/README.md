# Unified Terms Registry · Deterministic engine alignment audit

**27 December 2026 · Candidate reference for approval · No implementation changes**

Start with [the QA guide](B-quick-reference.md) and [synthetic Excel examples](Synthetic-examples.xlsx). Use [the filterable registry](Unified-Terms-Registry-Reviewed.xlsx) to compare an instruction, its actual generated plan and its limitations. Use the **Reviewed** workbook. The earlier open draft Unified-Terms-Registry.xlsx is superseded. T58 checks Group, and T77–78 show different final assertions. The most important finding is that **READY does not prove the intended assertion or runtime prerequisites**. Seven test cases reached READY under both converter options but were blocked in library preparation.

| Deliverable | Contents |
|---|---|
| A · [Current rules](A-registry.md), [instruction index](A-index.md) and [Excel registry](Unified-Terms-Registry-Reviewed.xlsx) | All 21 categories. 258 rows covering 227 Excel probes, 30 structured fixtures and one evidence policy. This is a count of observations and controls, not 258 unique commands. |
| B · [QA quick reference](B-quick-reference.md) and [example workbook](Synthetic-examples.xlsx) | Canonical wording, safe authoring practices, header aliases, worksheet rules, 21 complete synthetic rows and caveats. Import and prepare only. |
| C · [Compatibility matrix](C-channels.md) | Channel families, provider-specific restrictions, connection detection, destination rewriting and controlled comparisons. |
| D · [Gap analysis](D-gaps.md) | All 56 original Terms Registry entries and discrepancies by severity. |
| E · [Implementation roadmap](E-roadmap.md) | Proposed architecture, six packages, dependencies, acceptance tests and rollback. No change is authorized by this document. |
| Verification · [Additional controls](verification.md) and [raw evidence](evidence.json) | Header, duplicate, status and environment checks. Full synthetic inputs, plan nodes, required adapters, detected connections, preparation summaries, diagnostics and first preflight guards. |

## Decision summary

1. Keep the conservative forms in B as the current standard. Check the operation and **what gets compared**. Legacy can read a checked-state request as text, and the same URL is phrase generated exact or contains depending on the label.
2. Use the project library for browser chat. A chat field can be parsed and prepared without ordinary conversion. Generic conversation, hybrid or WebRTC plans are not equivalent to a configured browser widget. Use structured configuration for optional Zendesk API rules, NLU, context, branching and policy checks.
3. Distinguish a connection signal from a usable session. Mail plans can declare only playwright yet need SMTP/IMAP. A submitted-ticket external assertion can compile and fail preparation. Automatic evidence is separate from an authored command.
4. Prefer a shared versioned definition composed with the existing recognizers. Preserve historic interpretation until differences are reviewed. The roadmap is a proposal.

## Reproducible verification record

**Snapshot.** Git HEAD `a9f283f`, plus the existing working-tree edits to `src/modules/workbooks/services/auth-requirements.ts` and `src/modules/workbooks/__tests__/auth-requirements.test.ts`. Auth findings include those edits. All source references are relative to this checkout. No other worktree files outside this documentation directory were edited by the audit.

| Boundary | Observations |
|---|---|
| Worker Excel normalization | 227 rows. 226 eligible and one manual review (T28). |
| Converter with legacy option | 165 READY, 61 NEEDS_CLARIFICATION, one not eligible. 50 ordinary fallback candidates. |
| Converter with strict option | 125 READY, 101 NEEDS_CLARIFICATION, one not eligible. 34 ordinary fallback candidates outside the effective strict route. |
| Library preparation of those Excel rows | 127 READY including one draft, 95 NEEDS_CLARIFICATION, five UNSUPPORTED. |
| Structured content | 30 probes. 28 READY, one UNSUPPORTED without required NLU metadata (S22), one rejected at parsing for a nonexistent branch (S24). |
| Supplemental | 35/35 worker alias controls, rows 30/31, six classification/import controls, three additional environment-aware preparation checks. |
| Delivered workbook | Re-read with actual ExcelJS parser and library import. All 21 matched earlier preparation results and strict-option actions. 17 ordinary plans READY in both modes. Four browser chat cases took the separate library route. |
| Existing unit suites | 41/41 strict registry tests and 15/15 auth-requirements tests passed. No full suite run. |
| Execution | **0 live cases.** Static handler assessment and non-executing preflight only. No AI conversion, semantic evaluation, external messages, API calls or test mutations. |

The seven cross-gate cases are T42/T77 (external Zendesk), C13/C14/C15 (generic conversations) and T81/T87 (missing initial navigation). T28 is an additional draft exception. Counts are deliberate mixed positive and negative tests. They do not estimate production success rates.

### How to trace or repeat a probe

1. Use Node with the installed tsx TypeScript loader. Read `evidence.json`. Each excel record contains id, ch, name, data, steps and exp. Build a Test Cases sheet using B's eleven headers. Use id, ch, Tester, name, Isolated test service available, data, steps, exp, an empty Actual Result, Not Run and an empty Remarks field. SheetJS generated the original in-memory input. The delivered formatted samples were separately re-read. The test rows never used a client workbook as an execution target.
2. Pass the bytes to `apps/worker/src/pipeline/readWorkbook.ts:55`, then findHeaderMap and extractWorksheetCases (N). Separately call prepareCaseWorkbookFromExcel (U) on the same bytes. Compare identities by key, sheet and source row. No persistence layer was called.
3. Call convertPipelineData with the normalized cases, no planner override and options deterministicOnly true and browserMode legacy or strict. For each eligible row retain status, generated actions, assertions, profile, declared adapters, unmappable steps and questions. The mode option is a function argument, not an environment change. No output writer or runner was invoked. The converter's default option reported LEGACY in the control call. The library's configured Web behavior showed the strict registered action descriptions.
4. Call prepareLibraryCases with imported key as id and case_key, version 1, imported content and options deterministicOnly true and enableAiAnalysis false. No project database, live environments or credentials. For structured rows run parseCaseContent on raw first, then the same real preparation gate. A parse rejection ends the test. The supplemental environment probes pass only an in-memory synthetic object. AI-sensitive tests which explicitly activate assistance were not run.
5. Use detectWorkbookConnections on imported content. The connections array records text detection, not account verification. For ordinary plans preflight with optionsFromEnv({}) records the first closed gate in block. It has no approvals, case-validation map, account state, credentials or linkage context. An early refusal can mask later checks. No guard was disabled. Chat fields were also resolved separately for inspection. The library summaries are authoritative for chat preparation.
6. The evidence fields legacy and strict contain ordinary plans. aiCandidate means the converter emitted its disabled-assistance note. It does not mean AI is needed in the actual library route or capable of producing a valid plan. prep is a separate observation, not a fabricated second preparation mode. structured records contain raw and parsed values where valid, plus the observed status or parse error. The workbook condenses provenance for readability. Use JSON for full emitted action and assertion details. See verification.md for the extra controls.
7. Existing deterministic tests were run with `node --import tsx --test --test-isolation=none apps/worker/src/conversion/tests/strict-browser.registry.test.ts` and `node src/modules/workbooks/__tests__/auth-requirements.test.ts`. The broader grammar tests were inspected for coverage without enabling their assisted branches.

### Limits and ownership

The audit covers current tracked sources, the working-tree auth changes and the bundled Golden registry, not external or deployed copies. Synthetic syntax is intentionally non-production. It does not demonstrate recipient identity, session validity, widget compatibility, matching DOM, successful AI evaluation, final evidence, account permissions or successful writeback. No release certification or product behavior change is implied. Approval is pending before implementation.
