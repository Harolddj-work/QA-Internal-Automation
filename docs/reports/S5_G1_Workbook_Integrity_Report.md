# S5-C / G1 — Workbook integrity and reporting compatibility

Reviewed revision `ddc2652` and working tree. G1 changes only. **Two of 16 Sprint 5 cases qualify for Bulk Run.** This review did not run the Sprint against Zendesk.

## 1. Independent review

The [S5-B inspection](../BIMB_Sprint5_Readiness_Report.md) correctly separates successful regression checks from manual requirements. Reopened the three supplied workbooks and v1, the [Golden verification](../Golden_Input_v2.0_Verification_Report.md), the reviewed Unified Terms Registry (Registry A1:O259) and its notes, and the QA Regression Suite technical requirements v1.0 draft in Downloads. Compared the first two records directly to Batch 1. The existing two passes are user evidence. G1 tested preparation and eligibility offline.

- In the worker, `execution/ticket-chaining.ts` and `execution/runner.ts` support run tokens, selected submission dependencies, ticket resolution and per-attempt contexts. No general dependency graph or shared typed hierarchy, filter, procedure or Topic outputs were found.
- `qa-direct-runner.ts` materializes one account state under the ordinary connection path. `qa-preparation.ts` rejects the account-switch case. Isolated pages do not give a second identity. Managed environment isolation stays in place.
- SMTP and fixed navigation can coexist. Reply matching and linked ticket lookup do not by themselves implement end-to-end same-case send, discovery, authenticated navigation and completed Topic validation. Preserve the original double-charge, balance/tenure and unregistered-device requirements.
- AIV-01 to 05 provide conversation evidence, matching, NLU checks, branch/context handling and behavior checks. Ordinary generated composer and summary text still need capture, completion signals and grounded comparisons. No general ownership, idempotency and configuration restoration mechanism was verified.
- Retain the proposed sequence. G1 covers integrity. G2 should address dependencies. G3 identities and G4 safe mutation must precede write pilots. G5 UI controls, G6 email correlation, G7 generated output and G8 evidence reconciliation remain separate.

## 2. Root causes and Package 2B status

The initial tree contained untracked Batch 1, the draft, a workbook lock file and the S5-B report. No pending implementation diff or separately identified Package 2B patch was available. Existing staff-route recognition, session reuse and Package 1D compatibility were present. No claim about work outside this checkout. The earlier audit observed 15 imported Examples rows on the blank master. Inspection confirmed inconsistent eligibility, preview scoring by volume, explicit sheet selection bypassing exclusions, and independent worker readers. The checked-in JavaScript pipeline also lagged the TypeScript source.

Duplicate handling mixed preview warnings, worksheet-local conversion keys and import-time renaming. The execution maps require unambiguous IDs. SQL in `supabase/migrations/20261210000001_qa_workflow.sql` already scopes uniqueness to project and lowercased key. Saves trim IDs and version existing project cases. No SQL change was needed.

## 3. Implemented behavior

**G1-A.** The pure policy in `pipeline/workbook-integrity.ts` uses trimmed, case-insensitive sheet names. A Golden Input banner (including the A / GOLDEN INPUT guide heading), a REFERENCE ONLY banner in A1, all three reference names, or Test Cases with at least two of Guide, Terms Registry and Examples triggers protected handling. Require one Test Cases tab with the eleven canonical A–K headers in row 1. Reject missing, ambiguous or broken input headers. Only Test Cases is eligible even if more tabs are present. An incomplete workbook that loses all identifying markers and the name combination is indistinguishable from a legacy workbook. Legacy FAQs and Terms Registry remain excluded. An ordinary Examples sheet remains valid.

Preview removes ineligible tabs before ranking, selection, origin and connection scans. Selected references fail explicitly. ExcelJS, SheetJS recovery, worker planning, execution workbook preparation and result enrichment share the policy. Validation failures cannot fall through to a more permissive reader. A partial primary read is discarded on failure. Blank input yields zero imported rows and planning cases. Execution refuses an empty workbook. The existing namespace and notes repair logic is unchanged. The legacy JS pipeline entry forwards to the current reader.

**G1-B.** Compare ID strings with trim then lowercasing. Preserve internal spaces, punctuation, leading zeroes and original display case. Ignore empty identities during comparison and retain the draft identity workflow. The scope is a single import or execution selection. Report both original sheet names and physical row numbers on collisions before persistence. Frontend raw previews retain row-level error information. The browser upload validates the workbook selection, and both server readers validate before conflict/version handling. Separate selected imports and separate projects do not share a key set. Different source file collisions still use the existing separation rules. The conflict helper also checks direct callers using incoming entry positions when worksheet row numbers are unavailable. Conversion and runner entry points reject duplicate plans, including across tabs.

**G1-C.** DEF-02 specifies categories. The [approved workbook decision](../aiv/DECISIONS.md) and [progress record](../aiv/PROGRESS.md), exporter, download flow and order/provenance tests establish **Failure Classification**. It contains aggregate counts and detailed provenance. The exporter already removes the legacy Failure Classification Summary sheet. Two obsolete assertions used the old name. Retained the current name and corrected those assertions. Two further defects surfaced in baseline tests. The summary counted only manual categories, and the map and details filtered cases before verdict overrides. Summary, label, evidence eligibility and details now use effective status, with manual category precedence and automatic fallback. No change to screenshot capture, original ID, result columns or intentional summary/detail order.

**G1-D.** Bulk scope now starts from all selected or scoped active cases. Prepare missing current versions before dispatch. The final subset requires a matching version, READY status, inclusion in the requested ID set and the existing partition checks. This applies after automatic preparation and review too. Exclusions are listed by ID and reason. Partial dispatch asks for confirmation. No eligible cases means no dispatch. Saved drafts and stale results cannot qualify via the optimistic selection list. Worker conversion and preflight remain independent safeguards. G1 adds no server-side persistence of preparation verdicts. No authenticated UI click-through was performed.

## 4. Files

New code and tests:
- `apps/worker/src/pipeline/workbook-integrity.ts`
- `src/modules/workbooks/__tests__/workbook-integrity.test.ts`

Modified relative to `apps/worker/src/`:
- `pipeline/cli.ts`, `pipeline/processWorkbook.ts`, `pipeline/processWorkbook.js`, `workflow/workflow.ts`
- `excel-update/update.ts`, `excel-update/tests/update.test.ts`, `execution/runner.ts` (entry check only)
- `conversion/processors/conversion.processor.ts`, `conversion/tests/section2.readiness.test.ts`

Modified relative to `src/modules/`:
- `workbooks/services/workbook-parser.ts`, `workbooks/services/import-validation.ts`
- `test-cases/services/qa-case-import.ts`, `test-cases/services/case-editor-state.ts`, `test-cases/components/qa-case-library.tsx`, `test-cases/__tests__/qa-case-library.test.ts`
- `automation/services/qa-workbook-export.ts`, `automation/__tests__/failure-classification.test.ts`, `automation/__tests__/failure-evidence.test.ts`

Root `package.json` uses the existing workspace tsx loader for mixed TS/JS specifiers and includes integrity and compatibility tests. No dependencies added. This report is `docs/reports/S5_G1_Workbook_Integrity_Report.md`.

## 5. Workbook verification

|Input|Before / evidence|Preview / primary / forced fallback after|
|---|---|---|
|Golden v1|Legacy template|12 / 12 / 12|
|Golden v2 blank|S5-B preview Examples, 15 imported|0 / 0 / 0, only Test Cases, no Zendesk Account requirement|
|Batch 1|Two user-confirmed passes|2 / 2 / 2|
|Sprint 5 draft|16 imported in S5-B|16 / 16 / 16|
|Injected duplicate|S5-B accepted a seventeenth row|Rejected with locations in tested same-sheet and cross-sheet fixtures|

Tests exercised zero, one and two populated rows, mixed Web and Email, Gmail requester-only data, reference-only auth signals, explicit reference selection, malformed headers, missing Test Cases, forced fallback, namespace-prefixed SpreadsheetML, notes, legitimate multi-tab selection, case/whitespace variants, re-import and isolated conflict inputs. Project isolation was checked with separate in-memory project sets and SQL review. No database integration writes were performed.

The local draft test checked all 11 headers, one worksheet, blank I–K, exact IDs 001–016 and A–H equality against Batch 1 for the first two rows. It runs when both untracked workbooks are available. This run included both. With deterministicOnly enabled and AI analysis disabled, 001 and 002 were READY, 005 UNSUPPORTED, 003–004 and 006–016 NEEDS_CLARIFICATION. The dispatch test included 2, excluded 14 and selected zero with missing or stale preparation. Draft and Golden v2 hashes matched their prior reports.

## 6. Verification ledger

|Check|Before implementation|After|
|---|---|---|
|Root npm test|Reporting failures (three), duplicate migration prefix and two suites unable to resolve browser-authoring.js through bare Node|201 passed, 1 failed, 0 skipped of 202. Both loader failures resolved via installed tsx. Migration failure remains.|
|Classification and evidence subset|17/20 passed. Two effective-category assertions and one legacy name failed|Passed in targeted set including the later legacy name check reached after fixing the override path|
|Targeted TS tests|S5-B had narrower coverage|143/143 passed, zero skipped. Additional conversion duplicate test 1/1 and Excel update 2/2 passed.|
|TypeScript|Root passed on standalone run|Root and worker passed|
|ESLint|212 errors, 3,807 warnings|212 errors, 3,806 warnings. Changed TypeScript subset at review had 0 errors and 9 warnings. Full lint remains red.|
|Next production build|Passed, 41 pages|Passed, 41 pages. Webpack emitted module.createRequire parsing warnings.|

The initial simultaneous baseline typecheck raced build-generated .next/types files and reported TS6053. The isolated baseline rerun passed. Sandbox EPERM subprocess errors were retried with authorization. Intentional corrupt archive and namespace fallback fixture diagnostics are expected.

Commands from repository root, with the worker rerun from apps/worker:

```sh
npm test
npm run lint
npm run typecheck
node node_modules/typescript/bin/tsc -p apps/worker --noEmit
npm run build
node --import tsx --test --test-isolation=none src/modules/automation/__tests__/failure-classification.test.ts src/modules/automation/__tests__/failure-evidence.test.ts src/modules/workbooks/__tests__/upload-import.test.ts src/modules/workbooks/__tests__/workbook-import-compatibility.test.ts src/modules/test-cases/__tests__/qa-case-library.test.ts src/modules/test-cases/__tests__/auto1d-exception-ux.test.ts src/modules/workbooks/__tests__/auth-requirements.test.ts src/modules/workbooks/__tests__/workbook-integrity.test.ts src/modules/test-cases/__tests__/package4a-persistence-and-import.test.ts apps/worker/src/conversion/tests/strict-browser.registry.test.ts src/modules/test-cases/__tests__/auto1a-preparation.test.ts
node --import tsx --test --test-isolation=none --test-name-pattern="duplicate test case IDs" apps/worker/src/conversion/tests/section2.readiness.test.ts
node --import tsx --test --test-isolation=none apps/worker/src/excel-update/tests/update.test.ts
npm run test:execution --workspace=apps/worker
# From apps/worker
node --import tsx --test --test-concurrency=4 src/execution/tests/*.test.ts src/excel-update/tests/*.test.ts
```

**Worker comparison.** The first full worker run after the code change reported 247/257 passing. One G1-incompatible fixture reused T-1 across two tabs. The updated test verifies rejection, assigns the second sheet a unique ID and then checks reversed results, historical cells, reference preservation and source immutability. The two update tests passed separately. The other initial failures involved semantic thresholds, two greeting tests, mixed browser/conversation, retry timing, three project-environment scenarios and managed challenge handling. These were investigated with a temporary extraction of the original tracked worker at ddc2652, removed after comparison. That baseline subset ran 51 tests at concurrency 2. It reproduced five failures (mixed conversation, three project-environment checks and managed timeout). The four other initial failures did not reproduce on that subset. An intermediate rerun used an incomplete file glob, so its totals are excluded. The final full rerun below supersedes it.

**Final worker run — 252 passed, 5 failed, 0 skipped of 257.** The five match the reproduced baseline failures exactly:

- browser-conversation.test.ts — dispatch in a mixed run with chat turns.
- project-environment.test.ts — credential fill/screenshot withholding, origin enforcement on API redirect and rejected managed OAuth navigation.
- qa-workflow.test.ts — managed verification timeout and login-group isolation. A diagnostic expected “ended on a verification challenge” and received “Screenshot withheld for a verification challenge.”

## 7. Remaining blockers and gate

**G1 implemented and targeted checks passed. Repository-wide verification remains non-green.** No new persistent test failure was identified. The root migration test detects duplicate prefix 20261221000001 on optional_environment_when_no_variables and qa_notifications_and_signature_integrity. Resolve via a separate database-history review. Investigate the five existing worker failures and repository lint debt separately. The concurrency-sensitive initial worker failures warrant monitoring. Signed-in browser confirmation and live export inspection remain untested. No test workbook, source regression data, credentials, deployment configuration, schema or migration was changed. No external AI, live Zendesk actions, email delivery, commit or push.

**Proposed G2, pending approval.** Define typed project-, environment- and run-scoped outputs and validate explicit prerequisites before scheduling. Test missing producers, cycles, reverse selection, failed prerequisites with CANNOT RUN reasons, independent continuation and cross-run isolation. Preserve existing ticket chaining and current workbook compatibility. Do not enable Sprint mutations until identity and safe restoration controls have their own approval.

