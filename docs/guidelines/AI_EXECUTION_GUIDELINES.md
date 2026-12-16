Create `docs/guidelines/AI_EXECUTION_GUIDELINES.md` containing the following execution rules for future frontend implementation tasks.

# AI Execution Guidelines

## Context and Token Efficiency

- Reuse completed audits and existing implementation plans.
- Do not perform full repository scans unless necessary.
- Search for relevant symbols before reading large files.
- Read only relevant files and code sections.
- Avoid repeating completed analyses.
- Avoid printing entire files, diffs, or successful test logs.
- Report only meaningful changes, failures, risks, and blockers.
- Use targeted browser screenshots only when visual verification is necessary.
- Keep implementation reports under 300 words unless additional detail is necessary to explain a failure or risk.
- Do not perform unrelated refactoring.
- Run targeted tests during implementation and full regression tests at package checkpoints.

## Frontend Rules

- Follow `QA_REDESIGN_GUIDELINES.md` as the primary design authority.
- Apply the installed frontend-design skill selectively.
- Preserve Concentrix branding, Montserrat, Dark/Light modes, semantic tokens, and shared UI primitives.
- Preserve existing functionality and business logic.
- Do not modify authentication, authorization, Supabase, Cloudflare R2, database schemas, API endpoints, or Playwright worker functionality during UI-only tasks.
- Do not install dependencies, commit, or push without approval.

## Implementation Workflow

1. Inspect relevant files.
2. Implement the approved scope.
3. Perform targeted verification.
4. Review the Git diff.
5. Provide a concise completion report.
6. Stop and wait for approval.

Create only this documentation file. Do not modify application code.