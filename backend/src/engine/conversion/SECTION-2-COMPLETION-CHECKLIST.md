# Section 2 — Completion and Handoff Checklist

Section 2 is responsible for transforming the Data Pipeline JSON into a validated, traceable Playwright instruction file and companion review artifacts. It does not need to make every source case executable.

## Processing rules

1. Deterministic mappings run before AI.
2. AI receives only unresolved source steps and an Expected Output only when deterministic rules cannot safely interpret it.
3. An action is retained only when its required fields are complete. A supported action missing a locator, value, URL, message, or other required detail is withheld and becomes `NEEDS_CLARIFICATION`.
4. AI-generated actions must reference an exact source step from the unresolved subset. An action referring to an already-mapped or unprovided step is invalid planner output.
5. Deterministic and AI-generated actions/assertions carry `mappingSource` provenance.
6. Every source step receives a disposition: mapped, deferred to AI, clarification required, covered by a parent clarification, or contextual to explicit assertions.
7. No selectors, URLs, credentials, test values, correlation IDs, or expected outcomes may be invented.
8. Missing source information and missing evidence mechanisms are clarification blockers, not unsupported capabilities.
9. Infrastructure/configuration failures are `CONVERSION_ERROR`; malformed planner output is `INVALID`; genuinely unsupported capabilities are `UNSUPPORTED`.
10. Only `READY` cases are written to the Section 3 instruction file.

## Output integrity

The output compiler verifies:

- Unique source identities using worksheet, test case ID, and source row.
- Matching case identities and statuses across the instruction and conversion-report artifacts.
- Report summary counts match actual case statuses.
- AI usage case records match the same source identities.
- READY cases have no unresolved questions, unmappable steps, or verification requirements.
- READY actions include source-step traceability and mapping provenance; all READY assertions include mapping provenance.
- The three JSON artifacts are staged and committed as one recoverable output bundle.

## Regression coverage

Run from `apps/worker`:

```powershell
npx tsx --test src/conversion/tests/conversion.regression.test.ts src/conversion/tests/deterministic-first.test.ts src/conversion/tests/section2.readiness.test.ts
```

Then run the complete workbook pipeline and conversion. For a deterministic-only audit:

```powershell
$env:CONVERSION_AI_MODE = "disabled"
npm run conversion --workspace=@playwright-automation/worker -- ".\artifacts\pipeline\Megaworld Cognigy UAT.pipeline.json"
```

For AI-assisted conversion:

```powershell
$env:CONVERSION_AI_MODE = "assisted"
npm run conversion --workspace=@playwright-automation/worker -- ".\artifacts\pipeline\Megaworld Cognigy UAT.pipeline.json"
```

## Completion gate

Section 2 may be frozen for later use when:

- TypeScript build and regression tests pass.
- The complete workbook run has no unexplained `INVALID` or `CONVERSION_ERROR` cases.
- All 29 eligible cases have exactly one disposition.
- The three generated JSON artifacts pass output consistency checks.
- AI usage and mapping provenance are auditable.
- Every READY case is manually reviewed for source coverage and locator suitability.
- The v4 contract remains consumable by Section 3.

A case may correctly remain `NEEDS_CLARIFICATION` or `UNSUPPORTED` after Section 2 is complete. The completion target is correct classification and reliable outputs, not a zero-clarification count.

## Validation limitations

Automated validation confirms schema completeness, source traceability, mapping provenance, and output consistency. It cannot confirm that a text/label/role locator exists in the live Zendesk or Cognigy UI. Live UI locator checks, adapter preflight, real OpenAI behavior, and actual backend correlation evidence require the relevant runtime environment and credentials.
