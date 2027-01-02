# S5 G2 · Dependency orchestration

## 1. Existing architecture

The library prepares versioned case content. Bulk selection filters eligible current versions. The direct runner and queue worker both take selected snapshots, apply the project environment and provide case validation to the workflow. Workbook conversion hands plans to a sequential runner. Existing ticket chaining orders a submission before its agent and resolves ticket tokens. Attempt policy owns retries. Per-case summaries, screenshots, Excel updates by source identity and history by case ID/version remain in their existing paths. Output state has no database table.

Reviewed the G1 integrity and Sprint 5 readiness reports, Batch 1, Sprint draft, Golden Input, terms registry, suite requirements and the conversion, preparation, dispatch, ticket chaining, attempt, result and reporting contracts. The working tree already included G1 and untracked workbooks. HEAD was ddc2652. No workbook edits, migration, environment changes, live service calls, external AI, messages or commits were required.

## 2. Selected contract

Optional **dependencies** on structured versioned case content. Submit these fragments with the usual fields through the existing case save path. There is no Excel extension or dedicated editor. For a synthetic producer CHECK-A at version 1 use

```json
{"dependencies":{"outputs":[{"name":"tries","source":"attempt","type":"number"}]}}
```

For a Web consumer with exact matching and first expected output `#value displays "tries"` use

```json
{"dependencies":{"requires":[{"caseKey":"CHECK-A","version":1,"inputs":[{"output":"tries","type":"number","assertion":1}]}]}}
```

Prepare and select both together. In this fixture #value must display the successful attempt number. The literal tries guards against accidentally rebinding a changed assertion. Omit assertion for a required availability check or omit inputs for success-only ordering. After editing a producer, review and repin consumers to its new version. Same-file import retains existing dependency metadata.

## 3. Validation

Strict schemas bound each case to 500 prerequisites and 32 outputs, with up to 32 inputs per edge. Reject unknown properties, duplicate references, conflicting destinations, invalid names and type/source mismatches. G1 ID checks reject ambiguous batches. Keys trim and fold case. Output lookup is exact and names differing only by case cannot coexist on a producer. Graph checks reject missing or unselected parents, self references, cycles, version mismatches and undeclared or incompatible inputs.

Preparation checks the supplied set, checks compiled targets and withholds readiness downstream of unready parents. Bulk selection repeats graph checks over eligible allowed rows. The runner rebuilds from selected snapshots before execution, including legacy submission edges in mixed graphs. A standalone preparation of a consumer cannot authorize an absent parent. No additional cases are fetched.

## 4. Scheduling

Stable depth-first traversal visits parents in declaration order, once per normalized ID, then the consumer. Independent components retain input order where possible. No parallelism or new retry path. A run without dependency metadata uses the original submission ordering. Mixed plans still use the existing ticket resolver and token restrictions. Legacy edges inferred from compiled assertions are checked at run time.

## 5. Output contract

| Source | Type | Allowed value |
|---|---|---|
| correlation | string | Existing QA run correlation label, never an authentication token |
| attempt | number | Final successful attempt number |
| passed | boolean | true |
| ticketId | identifier | Positive decimal ID up to 20 digits captured from a network response |
| origin | url | Approved bare HTTP(S) origin without credentials, path or query |
| receipt | json | Frozen object containing passed and attempt |

Only declared inputs from named parents are resolved. Values can replace an entire expected operand in an exact browser text or field-value comparison, indexed from 1 to 99. Objects use JSON serialization. No substitution into selectors, actions, scripts, navigation, conversation prompts or partial matches. Existing ticket chaining remains the specialized path for dynamic ticket navigation.

## 6. Lifecycle and retries

Each invocation owns a private map. No write occurs inside an attempt. After summary and API validation the runner checks execution disposition, final PASS, identity, source row, attempt, review and authentication flags. A recovered FLAKY result requires passedAfterRetry and a passing final attempt. Failed or incomplete validation cannot publish. Capture is taken from the final attempt only. Successful commits are single assignment. The map clears in finally. No additional retries, persistence or resumption after process restart.

## 7. Failure propagation

Unsuccessful or blocked cases leave no commit. A consumer gets CANNOT RUN with PREFLIGHT_BLOCKED and a prerequisite-specific reason before attempts or assertions. Its descendants block in turn. A missing fact identifies the parent, output and attempt. The original producer result is retained. Unrelated eligible cases continue. Whole-run cancellation still aborts the batch. A case timeout that exhausts existing retries cannot release a consumer. No synthetic product assertion is recorded.

## 8. Security and isolation

The trusted dispatcher supplies project, environment (null for default), run and selected case IDs/versions. Scope comes from existing authorization and environment selection. A fresh closure separates even invocations with identical labels. Config cannot specify another project, environment or run. Only selected item identities can resolve. No arbitrary result paths, browser content, credential fields, cookie material, secret placeholders or evaluation. Public comparison values may appear in normal evidence. Do not extend this channel to unrestricted content. Existing origin, session and authentication policies remain in force.

## 9. Files

New implementation and tests followed by integration files

- `apps/worker/src/qa/dependencies.ts`
- `apps/worker/src/execution/dependency-run.ts`
- `apps/worker/src/execution/tests/dependency-run.test.ts`
- `src/modules/test-cases/__tests__/dependency-preparation.test.ts`
- `apps/worker/src/execution/runner.ts`
- `apps/worker/src/qa/contracts.ts`
- `apps/worker/src/qa/worker.ts`
- `apps/worker/src/workflow/workflow.ts`
- `src/modules/automation/services/qa-direct-runner.ts`
- `src/modules/reviews/services/qa-workflow.ts`
- `src/modules/test-cases/components/qa-case-library.tsx`
- `src/modules/test-cases/services/case-editor-state.ts`
- `src/modules/test-cases/services/qa-case-import.ts`
- `src/modules/test-cases/services/qa-preparation.ts`
- `package.json` includes dependency preparation in the existing root test command.
- `docs/reports/S5_G2_Dependency_Orchestration_Report.md` records this review.

## 10. Sprint 5 synthetic verification

Reverse input of all 16 IDs produced 16 unique visits with successful mock receipt publication and consumption. No actual Sprint cases were run.

| Producer → consumer | Relationship modeled |
|---|---|
| REG-S5-003 → REG-S5-004 | Hierarchy before scorecard |
| REG-S5-005 → REG-S5-006 | Private filter before edit |
| REG-S5-007 → REG-S5-008 | Topic before classification |
| REG-S5-015 → REG-S5-016 | Summary before refresh |

REG-S5-010 through 012 have no edges. These fixtures validate ordering and handoff only. They create no records and cannot establish permission, persistence or classification accuracy.

## 11. Compatibility

The local loopback Playwright test took C, B, A, D and executed A, B, C, D with one visit to A. B compared the committed attempt number. With A blocked, B and C made no requests and D passed. Mocks separately exercised failed attempts, timeout, review, cancellation, successful retry, isolated scopes, invalid targets and missing captures.

G1 checks retained duplicate prevention, reference exclusion, current-version eligibility, evidence and export behavior. Golden master had zero cases, Batch 1 had two preparable cases, and the 16-row draft retained two READY, one unsupported and 13 needing clarification. Prior live passes for 001 and 002 remain user-supplied evidence. Session checks used mocks. Mixed conversation and managed authentication coverage has outstanding failures below.

## 12. Verification results

| Check | Before G2 | After |
|---|---|---|
| npm test | 201/202 | 203/204 |
| Worker execution and Excel update, concurrency 2 | 252/257 | 262/267 before the final additional output-type test |
| Focused worker dependency suite | New | 11/11 including the additional output test |
| Structured preparation and selection | New | 2/2 |
| Combined G1, deterministic registry, preparation, session, evidence and related tests | — | 156/156 including both new preparation tests |
| Linked ticket runner and conversion subset | Mapper failure reproduced at HEAD | 2/3 |

Totals overlap. Root still fails the unique migration version check for 20261221000001. Worker failures matched by name before and after

- Mixed run conversation routing.
- Browser fill credentials and login screenshot suppression.
- Zendesk environment origin on API redirect.
- Rejected managed Zendesk OAuth navigation before URL assertion.
- Managed verification timeout and independent continuation.

The two focused runner checks passed for subject correlation and linked ordering/token substitution. The separate conversion.regression.test.ts line 282 assertion expected a submission correlation and got undefined. An isolated git archive of ddc2652 reproduced that exact failure (0/1). Runtime can also read Submission case from test data. No mapper repair is included.

Reproduction from repository root

```powershell
npm.cmd test
node --import tsx --test apps/worker/src/execution/tests/dependency-run.test.ts src/modules/test-cases/__tests__/dependency-preparation.test.ts
node --import tsx --test --test-isolation=none src/modules/automation/__tests__/failure-classification.test.ts src/modules/automation/__tests__/failure-evidence.test.ts src/modules/workbooks/__tests__/upload-import.test.ts src/modules/workbooks/__tests__/workbook-import-compatibility.test.ts src/modules/test-cases/__tests__/qa-case-library.test.ts src/modules/test-cases/__tests__/auto1d-exception-ux.test.ts src/modules/workbooks/__tests__/auth-requirements.test.ts src/modules/workbooks/__tests__/workbook-integrity.test.ts src/modules/test-cases/__tests__/package4a-persistence-and-import.test.ts apps/worker/src/conversion/tests/strict-browser.registry.test.ts src/modules/test-cases/__tests__/auto1a-preparation.test.ts src/modules/workbooks/__tests__/zendesk-session-reuse.test.ts src/modules/test-cases/__tests__/dependency-preparation.test.ts
node --import tsx --test --test-name-pattern="linked|submitted ticket" apps/worker/src/conversion/tests/conversion.regression.test.ts apps/worker/src/execution/tests/results.test.ts
Push-Location apps/worker
node --import tsx --test --test-concurrency=2 src/execution/tests/*.test.ts src/excel-update/tests/*.test.ts
Pop-Location
```

## 13. Static checks and production build

- Worker `node node_modules/typescript/bin/tsc -p apps/worker --noEmit` and root `npm.cmd run typecheck` both exited 0 before build.
- ESLint on the 14 G2 TypeScript/TSX files listed in section 9 returned 0 errors and 10 warnings.
- Repository `npm.cmd run lint` returned 212 errors and 3,806 warnings both before and after. An intermediate scan overlapped removal of the temporary baseline archive directory and returned ENOENT. The completed rerun above used the normal tree.
- `npm.cmd run build` exited 0 with 41/41 static pages and two module.createRequire parsing warnings.
- `git diff --check` produced no diagnostics. No unrelated cleanup was performed.

## 14. Remaining blockers

G2 supplies orchestration for explicitly configured cases. No new persistent test failure was observed in the compared suites. The repository still has the failures in sections 12–13. The complete worker suite ran before adding the final public-value test, which passed in the focused rerun. No live integration, external authentication or restart recovery was tested.

All 16 Sprint cases cannot yet run together. Receipt fixtures do not extract hierarchy, filter, Topic or procedure IDs. The current allowlist does not provide arbitrary generated text or dynamic mutation arguments. Multi-identity verification, owned fixture provisioning, cleanup, hybrid email discovery, classification completion, browser output evaluation and enhanced reporting remain outside G2. Existing workbook rows have no newly assigned edges.

## 15. Proposed next integration points · approval required

- **G3** Extend authorized selection snapshots with an approved identity reference. Resolve it within the project and environment and partition browser contexts and session reuse by identity. Fail closed on expiration or mismatch. Test creator and observer isolation with separate mock sessions. Never publish authentication material.
- **G4** Register typed adapter facts and narrowly defined sinks for owned records. Track ownership and idempotency before mutation, reconcile uncertain outcomes before retry, and defer restoration until the last dependent finishes. Test cancellation, partial failure, duplicate delivery and refusal to delete unrelated objects. Seek separate approval for any persistent schema.

G3 through G8 have not been implemented.
