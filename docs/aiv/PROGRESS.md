# AIV Progress

| Package | Status | Owner | Notes |
| --- | --- | --- | --- |
| Package 0 | Complete (Approved) | Agent 01 — Architecture | Read-only audit complete. |
| Package 1A | Complete (Approved w/ conditions) | Main Orchestrator + Agent 02 | Deterministic AIV-03 validator & contracts. |
| Package 1B | Complete — Fixture-Verified (Approved; Live Pending) | Main Orchestrator + Agent 02 + Agent 03 | Allowlisted capture adapter, execution & logs. |
| Package 2 | Complete — Fixture-Verified (Approved; Live Pending) | Main Orchestrator + Agent 03 | Stable turn IDs, branching, context ledger, multi-bubble. |
| Package 3 | Complete — Fixture-Verified (Approved; Live Pending) | Main Orchestrator + Agent 02 + Agent 03 | All 8 behavioral & policy checks integrated. |
| Package 4.0 | Complete (Approved) | Agent 04 — Frontend (read-only) | Audit found silent `delete next.conversation` deletion bug in `CaseEditor`. |
| Package 4A | Complete — Test/Lint/Typecheck Verified (Pending Approval for 4B) | Main Orchestrator + Agent 04 | Fixed persistence & re-import loss; added `ConversationBuilderPanel`, `BehaviorCheckEditor`, drawer summary, and import conflict notice. **44/44** root tests pass; ESLint 0 errors; both typechecks pass. Browser visual QA pending manual check. |

## File Ownership (Package 4A)
- **Main Orchestrator:** `src/modules/test-cases/services/case-editor-state.ts`, `src/modules/test-cases/services/qa-case-import.ts`, `src/app/api/projects/[projectId]/qa/route.ts`, `src/modules/test-cases/__tests__/package4a-persistence-and-import.test.ts`, `docs/aiv/*.md`
- **Agent 04 — Frontend:** `src/modules/test-cases/components/behavior-check-editor.tsx`, `src/modules/test-cases/components/conversation-builder-panel.tsx`, `src/modules/test-cases/components/qa-case-library.tsx`, `src/modules/test-cases/components/case-details-drawer.tsx`
- **Preserved / Untouched:** `api-validation.ts`, worker validation engines, `qa-run-details.tsx`, `run-report-excel.ts`, `update.ts`, migrations, `package.json`.
