# Business Modules Reference

## `src/modules/auth`
- **Components:** `login-form.tsx`, `set-password-form.tsx`, `change-password-form.tsx`, `auth-context.tsx`, `appearance-settings.tsx`, `change-username-form.tsx`
- **Services:** `auth-service.ts`, `auth-validation.ts`, `supabase-auth.ts`
- **Tests:** `__tests__/auth.test.ts`
- **Ownership:** Employee authentication, invitation password setup, profile display-name updates, theme settings.

## `src/modules/dashboard`
- **Components:** `workbench-overview.tsx`, `execution-outcome-bar.tsx`, `dashboard-guide-card.tsx`, supporting foundation panels
- **Ownership:** Authenticated workspace KPIs, recent execution runs, recent projects, conditional quick-start guide.

## `src/modules/projects`
- **Components:** `projects-workspace.tsx`, `project-workspace-tabs.tsx`, `project-form.tsx`, `project-members-panel.tsx`, `project-member-picker.tsx`, `project-activity-dialog.tsx`
- **Services:** `projects-directory.ts`, `activity-artifacts.ts`, `activity-details.ts`, `validation.ts`
- **Tests:** `__tests__/projects-directory.test.ts`
- **Ownership:** Personal Projects & Shared with Me directories, Active vs Certified categorization, project creation, membership sharing, and workspace tabs.

## `src/modules/workbooks`
- **Components:** `workbook-upload-workbench.tsx`, `file-dropzone.tsx`, `column-mapping-panel.tsx`, `validation-panel.tsx`, `test-case-preview-table.tsx`, `conversion-results-panel.tsx`, `zendesk-oauth-connector.tsx`, `zendesk-oauth-modal.tsx`
- **Services:** `workbook-parser.ts`, `header-detection.ts`, `column-mapping.ts`, `import-validation.ts`, `test-case-normalization.ts`, `conversion-service.ts`, `auth-requirements.ts`, `workbook-project.ts`, `zendesk-oauth-store.ts`
- **Tests:** `__tests__/upload-import.test.ts`, `__tests__/auth-requirements.test.ts`
- **Ownership:** Excel/CSV parsing, column mapping, validation, conversion, and Zendesk OAuth detection.

## `src/modules/test-cases`
- **Components:** `qa-case-library.tsx`, `qa-case-version-history.tsx`
- **Services:** `qa-case-import.ts`, `qa-preparation.ts`
- **Tests:** `__tests__/qa-case-library.test.ts`, `__tests__/qa-preparation.test.ts`
- **Ownership:** Versioned test case library, cross-page selection, AI-assisted Playwright preparation, and execution triggers.

## `src/modules/automation`
- **Components:** `qa-run-details.tsx`, `qa-run-certification-card.tsx`, `qa-run-print-report.tsx`, `automation-progress-modal.tsx`, `two-factor-modal.tsx`, `workflow-screenshot-gallery.tsx`, `history-workbench.tsx`, `run-detail-view.tsx`
- **Hooks:** `use-history-runs.ts`
- **Services:** `automation-service.ts`, `automation-interactions.ts`, `automation-artifacts.ts`, `qa-direct-runner.ts`, `qa-artifacts.ts`, `run-report.ts`, `run-report-excel.ts`, `worker-command.ts`, `worker-service.ts`, `workflow-artifacts.ts`, `history-repository.ts`, `history-helpers.ts`
- **Tests:** `__tests__/history.test.ts`, `__tests__/run-report.test.ts`
- **Ownership:** Application-side execution orchestration, live progress & 2FA polling, run history, case results, run report PDF/Excel exports, and screenshot evidence.

## `src/modules/reviews`
- **Components:** `qa-project-review.tsx`, `qa-review-details.tsx`
- **Services:** `qa-workflow.ts`, `qa-signature.ts`, `run-certification.ts`
- **Tests:** `__tests__/qa-review-workflow.test.ts`, `__tests__/package4-enhancements.test.ts`, `__tests__/run-certification.test.ts`
- **Ownership:** Project & run-level QA review workflows, QA Senior assignment & auto-claim, QA Manager return-to-senior workflow, optimistic revision concurrency (`409 Conflict`), handwritten signature pad validation, and formal printable A4 certification rendering.

## `src/modules/certification`
- **Components:** `certified-projects-workspace.tsx`
- **Services:** `certified-projects.ts`
- **Ownership:** QA Manager-only Certified Projects directory (`/certified`) with `Certified by Me` and `All Certified` views.

## `src/modules/administration`
- **Components:** `admin-workspace-tabs.tsx`, `admin-overview-tab.tsx`, `admin-users-tab.tsx`, `admin-invitations-tab.tsx`, `admin-ai-usage-tab.tsx`, `admin-audit-logs-tab.tsx`
- **Services:** `admin-users-service.ts`
- **Ownership:** Five-tab Administration workspace, employee account & QA role management, invitation onboarding, AI usage reporting, and read-only audit log inspection.
