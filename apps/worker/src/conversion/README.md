# Data Conversion — deterministic-first, AI-assisted fallback

Replace the complete `conversion/` folder at `apps/worker/src/conversion/`.

## Processing strategy

1. The deterministic mapper first parses explicit, unambiguous source steps and expected outcomes using rules. It does not invent URLs, selectors, field labels, values, or expected results.
2. Only source steps that do not match a deterministic rule are sent to the AI planner. Already mapped steps are omitted from the AI request.
3. If the expected output cannot be safely mapped by a deterministic rule, it is included in the same AI request for interpretation. If it is already mapped, it is omitted from that request.
4. AI and deterministic outputs are merged, traceability is checked, and the combined plan goes through the same strict Zod and instruction validation.
5. Unresolved or ambiguous work remains `NEEDS_CLARIFICATION`; it is never promoted to `READY` just to increase automation coverage.

## AI usage control

AI-assisted fallback is enabled by default when required. To prohibit all AI calls for a conversion run, set this in `apps/worker/.env`:

```env
CONVERSION_AI_MODE=disabled
```

With AI disabled, deterministic mappings still run. Any step or expected outcome that cannot be mapped by rules is recorded for clarification. No OpenAI credentials are required for fully deterministic cases.

To enable fallback again, remove the setting or use:

```env
CONVERSION_AI_MODE=assisted
```

The conversion report includes an `aiUsage` section with deterministic mapped-step counts, step dispositions, deterministic and AI-generated action/assertion counts, AI-assisted case counts, planner invocation totals, unresolved steps included in planner inputs, expected outputs included in planner inputs, and per-case planning modes. `aiCalls` is retained as a compatibility alias for `aiPlannerInvocations`; these are planner function invocations (including configuration/preflight failures), not confirmed HTTP requests, tokens, or a billing estimate. `aiAssistedSteps` counts unresolved steps included in planner inputs; it does not guarantee that the model completed or mapped them. Each production planner invocation normally makes one OpenAI request after API credentials and model configuration are validated.

Every action and assertion carries `mappingSource: "DETERMINISTIC" | "AI"`. Every executable action also carries its exact `sourceStep`. The output compiler verifies that all READY cases are free of unresolved blockers and that the three JSON outputs agree on source identity and status before writing them as a recoverable bundle.

See `SECTION-2-COMPLETION-CHECKLIST.md` for the completion gate and `SECTION-3-EXECUTION-CONTRACT.md` for the v4 handoff.

## Commands

From the repository root:

```powershell
npm run conversion --workspace=@playwright-automation/worker -- ".\\artifacts\\pipeline\\Megaworld Cognigy UAT.pipeline.json" --limit=1
```

Remove `--limit=1` to process all eligible cases. The command retains the three existing output filenames. `.playwright-instructions.json` continues to use `qa-playwright-execution-v4` and contains READY cases only.

## Regression tests

Run from the worker directory or adjust the path accordingly:

```powershell
npx tsx --test src/conversion/tests/conversion.regression.test.ts src/conversion/tests/deterministic-first.test.ts src/conversion/tests/section2.readiness.test.ts
```

The tests cover the previous schema regressions and deterministic-first behavior, including zero AI calls for fully mapped cases, sending only unresolved steps to AI, AI-disabled mode, provenance, incomplete-action clarification, source-step traceability, duplicate identities, step dispositions, and output consistency.
