# Phase 3 — Stage 1: Project Experience Audit & Implementation Plan

**Project:** QA-Internal-Automation  
**Phase:** 3 — Project Experience Redesign (`Overview`, `Workbook & Test Cases`, `Runs & History`, `Reviews`, `Members & Access`)  
**Stage:** Stage 1 — Inspection, Analysis & Implementation Planning Only *(Zero Application Code Modified)*  
**Date:** December 12, 2026  
**Foundation:** Builds on completed Phase 1 (floating sidebar/header, `Tabs`/`TabNav`, `Breadcrumbs`, `StatusBadge`, `EmptyState`, `ActionMenu`, Dark/Light tokens) and Phase 2 (operational Dashboard, expandable Projects workspace, dynamic sidebar navigation).

---

## A. Current Architecture

### 1. Project Routes Inventory (`src/app/(workbench)/projects/[projectId]/`)
| Route & File Path | Purpose | Metadata `<title>` | Access Guard |
| :--- | :--- | :--- | :--- |
| `/projects/[projectId]`<br>`src/app/(workbench)/projects/[projectId]/page.tsx` | Monolithic Project Details hub (8 stacked cards: Progress, Review History, Details, Access, Token Usage, Project Activity, QA Reviews & Certifications, Manage Access + bottom submit CTA) | `"Project Details"` | `requireUser()` + RLS (`projects_read`) + `notFound()` if unauthorized |
| `/projects/[projectId]/upload`<br>`src/app/(workbench)/projects/[projectId]/upload/page.tsx` | Unified **Workbook & Test Cases** workspace (`QaCaseLibrary`) | `"Workbook & Test Cases"` | `requireUser()` + `qa_project_member` (`canEdit`) |
| `/projects/[projectId]/cases`<br>`src/app/(workbench)/projects/[projectId]/cases/page.tsx` | Legacy redirect → `/projects/[projectId]/upload` (preserves `?edit=`) | Redirect only | `requireUser()` |
| `/projects/[projectId]/cases/[caseId]`<br>`src/app/(workbench)/projects/[projectId]/cases/[caseId]/page.tsx` | Single test case version history & vaulted credentials (`QaCaseVersionHistory`) | **Missing** (generic fallback) | `requireUser()` + `qa_project_member` (`canReveal`) |
| `/projects/[projectId]/runs/[runId]`<br>`src/app/(workbench)/projects/[projectId]/runs/[runId]/page.tsx` | Live/completed Playwright execution run results, 2FA challenge, failure classification & screenshot gallery (`QaRunDetails`) | **Missing** (generic fallback) | `requireUser()` + `qa_project_member` (`canRun`) + `qa_role` (`canClassify`) |
| `/projects/[projectId]/reviews/[reviewId]`<br>`src/app/(workbench)/projects/[projectId]/reviews/[reviewId]/page.tsx` | QA Senior & QA Manager review, claim, approve/return, exception waivers & PDF print (`QaReviewDetails`) | **Missing** (generic fallback) | `requireUser()` + `qa_role` + `qa_project_member` + `qa_project_assignee` |

### 2. Project Feature Components (`src/features/projects/` & `src/features/upload/`)
- `qa-project-review.tsx` (175 lines) — Project Progress bar, QA Senior assignment form, Review History card, `{children}` slot, and bottom `Send Project to QA Senior` button + confirmation dialog.
- `qa-case-library.tsx` (2,525 lines) — Unified Excel upload/import, encrypted credential vaulting/masking, workbook/sheet/outcome filters, case CRUD, preparation, direct/queued runs, 2FA modal, and Zendesk OAuth integration.
- `qa-case-version-history.tsx` — Version history accordion with vaulted credential reveal/masking (`••••••••`).
- `qa-run-details.tsx` (155 lines) — Polling run status (`1.5s`), 2FA code form, Excel download, Rerun Failed, 6-status KPI grid, expandable `ResultCase` accordions, failure classification, and `WorkflowScreenshotGallery`.
- `qa-review-details.tsx` (100 lines) — Print/PDF report container (`data-qa-print-report`), 6/7-status KPI grid, reviewed cases table, Claim / Send to QA Manager / Release Certification (with per-case exception waivers) / Return to QA controls.
- `project-form.tsx` (91 lines) & `project-member-picker.tsx` — Dual-purpose project creation (`/projects/new`) and `Manage Project Access` (`PUT /api/projects/[projectId]/members`).
- `project-activity-dialog.tsx` — Legacy activity detail modal for non-managed runs/preparations.
- `src/features/upload/workflow-screenshot-gallery.tsx` (48 lines) — Thumbnail grid + enlarged `Dialog` using `next/image` (`unoptimized fill`) pointing to `/api/automation/[runId]/screenshots/[filename]`.

### 3. API & Supabase Dependencies (Protected — Do Not Alter Contracts)
- **Tables & Views:** `projects`, `project_members`, `project_activity`, `project_ai_usage_by_activity`, `qa_cases`, `qa_case_versions`, `qa_case_library`, `qa_case_credentials`, `qa_jobs`, `qa_reviews`, `execution_runs`.
- **RPCs:** `project_people`, `qa_role`, `qa_project_member`, `qa_project_review_snapshot`, `qa_project_seniors`, `qa_project_senior_candidates`, `qa_project_review_events`, `qa_project_assignee`.
- **API Routes:**
  - `POST /api/qa/reviews` (`assign_senior`, `submit_project`, `claim`, `approve`, `senior_return`, `release`, `manager_return`)
  - `POST /api/projects/[projectId]/qa` (case CRUD, import, prepare, run, retire, restore, delete)
  - `GET/POST /api/qa/runs/[runId]` (poll run state, submit/cancel 2FA, classify failure)
  - `PUT /api/projects/[projectId]/members`, `GET /api/projects/people`, `GET /api/projects/[projectId]/activity/[activityId]`
  - `GET /api/automation/[runId]/workbook`, `GET /api/automation/[runId]/screenshots/[filename]` (302 redirect to 60s Supabase Storage signed URL in `qa-workbench-results` bucket — **Cloudflare R2 is not integrated**).

---

## B. Existing Workflow Documentation (Exact Verified Rules)

### 1. Project Lifecycle & Progress Calculation (`qa-project-review.tsx:11, 40-44`)
- **Exact 4 Stages:** `["QA", "QA Senior", "QA Manager", "Certified"]` (indices `0`, `1`, `2`, `3`).
- **Exact Stage Mapping (from latest `qa_reviews` where `root_run_id IS NULL`):**
  - `status === "certified" || status === "certified_with_exceptions"` → **Stage 3 (`Certified`)**
  - `status === "approved"` → **Stage 2 (`QA Manager`)**
  - `status === "submitted" || status === "in_review"` → **Stage 1 (`QA Senior`)**
  - `status === "returned"` or no review (`null`) → **Stage 0 (`QA`)**
- **`inProgress` Lock:** `stage === 1 || stage === 2` hides `Send Project to QA Senior` until the active review is returned or certified.
- **Active Cases Passed Calculation:**
  - `snapshot` comes from `rpc("qa_project_review_snapshot", { project: projectId })` (all active non-retired current case versions).
  - `notPassed = snapshot.filter(item => item.status !== "PASS").length`
  - `notRun = snapshot.filter(item => item.status === "NOT_RUN").length`
  - Passed count = `snapshot.length - notPassed`.

### 2. QA Senior Assignment Rules (`qa-project-review.tsx:45-55, 104-121`)
- **Who can assign:** `canAssign = project.user_id === profile.id || profile.role === "admin"` (Owner or Admin).
- **Self-review prevention:** While `seniorReviewOpen` (`stage === 1`), `eligibleCandidates` filters out `current.submitted_by` so a submitter cannot be assigned to review their own submission.
- **Atomic access grant:** Saving a QA Senior (`action: "assign_senior"`) both assigns `projects.qa_senior_id` and grants project membership/access in one step. Clearing assignment (`""`) is disabled while `seniorReviewOpen`.

### 3. Submission, QA Senior Review & QA Manager Certification (`qa-project-review.tsx` & `qa-review-details.tsx`)
1. **Submit (`submit_project`):** Requires `canSubmit` (`qa_project_member === true`), `!inProgress`, `snapshot.length > 0`, and `canSend` (`assignedSenior` exists AND `assignedSenior.id !== viewerId`). If `notPassed > 0`, requires explicit checkbox confirmation (`confirmIncomplete: true`).
2. **QA Senior Claim (`claim`):** Requires `qa_role === "qa_senior"`, `qa_project_member === true`, `submitted_by !== user.id`, `status === "submitted"`, and (when assigned) `qa_project_assignee === user.id`. Moves status `submitted` → `in_review`.
3. **QA Senior Decision (`approve` / `senior_return`):** Requires `status === "in_review"` and `reviewer_id === user.id`.
   - `hasBlockingCases` (`FAIL`, `BLOCKED`, `ERROR` on project review) disables `Send to QA Manager` — must return to QA with a required note.
   - If `FLAKY`, `SKIPPED`, or `NOT_RUN` (`exceptional`) exist, a decision note is required to send to QA Manager (`in_review` → `approved`).
4. **QA Manager Certification (`release` / `manager_return`):** Requires `qa_role === "qa_manager"` and `status === "approved"`.
   - Blocked if `hasBlockingCases`.
   - Requires a per-case exception reason (`waivers[caseId]`, max 1,000 chars) for every `FLAKY`, `SKIPPED`, or `NOT_RUN` case before releasing (`certified` or `certified_with_exceptions`).

### 4. Test Cases & Execution Workflow
- `QaCaseLibrary` (`/projects/[projectId]/upload`) handles Excel upload/import, vaulted credential extraction (`qa-credential-crypto.ts`), manual case editing/versioning (`qa_case_versions`), preparation, and queuing background runs (`POST /api/projects/[projectId]/qa`).
- Background runs poll `/api/qa/runs/[runId]` every `1.5s`, support live 2FA challenges, failure classification (`canClassify`), rerunning failed cases (`Rerun Failed`), downloading `results.xlsx`, and viewing per-attempt screenshots via `WorkflowScreenshotGallery`.

---

## C. UI/UX Issues Identified Across Project Experience

1. **Monolithic 8-Card Vertical Sprawl (`/projects/[projectId]`):** Stacks Progress, Review History, Details, Access, Token Usage, Project Activity, QA Reviews & Certifications, and Manage Access (~2,300px tall).
2. **Duplicated Sections:** Both `Review History` + `QA Reviews and Certifications` and `Project Access` + `Manage Project Access` appear separately on the same page.
3. **Disconnected Review Handoff:** `QaProjectReview` wraps `{children}` between `Review History` and `Send Project to QA Senior`, pushing the primary handoff CTA ~2,000px below `Assign QA Senior`.
4. **Primitive `<progress>` Bar & Formatting Glitches:** `Project Progress` uses a bare native HTML `<progress>` bar; `Assigned QA Senior Unassigned` lacks separator/badge styling; local time (`Review History`) clashes by 8 hours with UTC (`Project Activity` / `QA Reviews`).
5. **Workbook & Test Cases Friction (`qa-case-library.tsx`):** Duplicate workbook filter pills + `All Excel files` dropdown, active vs. retired count mismatch (`All (12)` vs. 11 visible rows), crowded 2-line 5-action row column (red `Delete` right beneath `Version History`), inverted CTA hierarchy (`Run All Ready Cases` muted), leaked `apps/worker/.env` helper copy, and no warning banner when mutating a `Certified` project.
6. **Runs & Evidence Defects (`qa-run-details.tsx`, `workflow-screenshot-gallery.tsx`):** Blank dark-teal thumbnail when a signed screenshot image fails to load (no `onError` fallback state in `WorkflowScreenshotGallery`), monochrome KPI cards & plain-text `<details>` case rows, no status filter or `Expand All`, and missing `<title>`.
7. **Review & Certification Visibility Gaps (`qa-review-details.tsx`):** **`Execution error` / `Failed` render in plain white text** indistinguishable from `Passed` rows, orphan 7th KPI card (`Not yet tested: 0`), `Claim Review` buried at bottom below all rows, `View Run Evidence` doesn't deep-link to the specific case, and missing `<title>`.

---

## D. Proposed Project Workspace Architecture (Least Disruptive)

### Recommended Tab-Based Architecture: Shared Project Layout + `?tab=` on Overview + Existing Sub-Routes
Add a lightweight shared **Project Workspace Layout** (`src/app/(workbench)/projects/[projectId]/layout.tsx`) using Phase 1's `Breadcrumbs` + `TabNav` (`print:hidden`), preserving **100% of existing URLs and deep links**:

| Tab # | Tab Label | Target URL | What Renders |
| :---: | :--- | :--- | :--- |
| 1 | **Overview** | `/projects/[projectId]` *(or `?tab=overview`)* | Redesigned **Project Progress Stepper** (with co-located `Assign QA Senior` & `Send Project to QA Senior`), Project Details, compact Token Usage summary, and quick status snapshot. |
| 2 | **Workbook & Test Cases** | `/projects/[projectId]/upload` *(also highlights on `/cases/[caseId]`)* | Existing `QaCaseLibrary` (refined in Phase 3.2; `/cases` redirect preserved). |
| 3 | **Runs & History** | `/projects/[projectId]?tab=runs` *(also highlights on `/runs/[runId]`)* | Consolidated `Project Activity` / execution runs table with semantic `StatusBadge`s, prominent `Download Workbook` action, and `Open Test Run` links (preserving `?page=`). |
| 4 | **Reviews** | `/projects/[projectId]?tab=reviews` *(also highlights on `/reviews/[reviewId]`)* | Consolidated `QA Reviews and Certifications` + `Review History` timeline with unified UTC timestamps and semantic status badges (preserving `?reviewPage=`). |
| 5 | **Members & Access** | `/projects/[projectId]?tab=access` | Consolidated `Project Access` roster (Owner + Members) + `Manage Project Access` (`ProjectForm` for Owner/Admin only). |

**Why this is optimal:**
- Zero breaking URL changes: `/projects/[id]/upload`, `/cases`, `/cases/[caseId]`, `/runs/[runId]`, `/reviews/[reviewId]`, `#project-review`, `?page=`, `?reviewPage=`, and `?edit=` all keep working seamlessly.
- `print:hidden` on the project header/tab bar preserves **Print or Save PDF** on `/reviews/[reviewId]`.

---

## E. Project Progress Redesign Specification (Horizontal Stepper)

Preserves **100% of existing stage logic (`stage 0..3`), `reviewStatusLabels`, `snapshot` pass counts, `canAssign`, `canSend`, and confirmation dialog**, upgrading only visual presentation:

- **Connected Horizontal Stepper (`QA → QA Senior → QA Manager → Certified`):**
  - **4 Circular Stage Nodes** (`h-9 w-9 rounded-full`) connected by a continuous horizontal track line (`bg-[var(--border-subtle)]`) with filled emerald/aqua segments (`bg-[var(--primary)]`) for completed transitions.
  - **Completed Stages (`index < stage` or `stage === 3`):** Filled `--primary` circle with crisp `Check` icon (`lucide-react`), bold primary label, and subtle completion subtext (e.g., `"Completed"`).
  - **Current Active Stage (`index === stage` and `stage < 3`):** Highlighted ring (`ring-4 ring-[var(--primary)]/20 border-2 border-[var(--primary)] bg-[var(--nav-active-bg)]`), stage number or active dot, bold `--nav-active-fg` label, and current status pill (`reviewStatusLabels[status] ?? "QA testing"`).
  - **Upcoming Stages (`index > stage`):** Muted circle (`border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-muted)]`) and muted label.
- **Stage Details & Co-located Controls Underneath:**
  - Clean 2-column summary bar directly beneath the stepper:
    - Left: Active cases passed pill/counter (`X of Y active cases passed · Z not yet tested`), Assigned QA Senior badge (`Assigned QA Senior:` + crisp pill for name or muted `Unassigned`), and inline `Assign QA Senior` compact form (when `canAssign`).
    - Right: Primary `Send Project to QA Senior` button (when `canSubmit && !inProgress`, with clear inline `handoffReason` helper when disabled) + `Open Project Review` button (when `current` exists).
- **Responsive & Theme Behavior:**
  - Desktop/Tablet: Full 4-column horizontal connected stepper.
  - Mobile (`<640px`): Compact horizontal stepper with centered labels or clean vertical stacked stepper with connecting vertical line so labels never collide.
  - Full Dark & Light Mode compatibility via CSS custom properties (`--primary`, `--nav-active-bg`, `--border-subtle`, `--text-primary`, `--text-muted`).

---

## F. Detailed Phased Implementation Plan (Stages 3.1 – 3.5 + Final QA)

### Stage 3.1 — Project Workspace Shell, Overview & Project Progress Stepper
- **New Files:** `src/app/(workbench)/projects/[projectId]/layout.tsx` (shared header + `Breadcrumbs` + 5-tab `TabNav` with `print:hidden`), `src/components/projects/project-workspace-tabs.tsx` (client `TabNav` reading `usePathname()` + `useSearchParams()` inside `<Suspense>`).
- **Modified Files:** `src/app/(workbench)/projects/[projectId]/page.tsx` (support `?tab=overview|runs|reviews|access` cleanly), `src/features/projects/qa-project-review.tsx` (horizontal stepper + co-located `Send Project to QA Senior` + split `ReviewHistoryCard` export for the `Reviews` tab).
- **Reuse:** Phase 1 `Breadcrumbs`, `TabNav`, `StatusBadge`, `Badge`, `Card`, `Dialog`, `EmptyState`.
- **Risks:** Preserving `?page=` & `?reviewPage=` links with `&tab=runs`/`&tab=reviews`, preserving `#project-review` anchor links, preserving `print:hidden`.
- **Tests:** Verify all 4 progress stages (`0..3`), `Assign QA Senior`, `Send Project to QA Senior` confirmation dialog, and tab switching across Desktop/Tablet/Mobile Dark & Light.

### Stage 3.2 — Workbook & Test Cases Polish (`/projects/[projectId]/upload` & `/cases/[caseId]`)
- **Modified Files:** `src/features/projects/qa-case-library.tsx`, `src/app/(workbench)/projects/[projectId]/cases/[caseId]/page.tsx` (add `<title>` metadata + UTC timezone).
- **Improvements:** Remove redundant `All Excel files` dropdown (keep unified workbook pills with accurate active vs. retired counts), move secondary owner row actions (`Version History`, `Retire`, `Delete`) into Phase 1 `ActionMenu` (`⋯`), elevate `Run All Ready Cases` / `Prepare Test Cases` hierarchy, add non-blocking warning banner when project is `Certified`, replace `apps/worker/.env` copy, fix `[ ] Select` inline alignment, distinguish `Passed` (green) from `Ready for preparation` (teal).
- **Risks:** **CRITICAL — Encrypted Credential Vault (`qa-credential-vault.ts` / `maskFieldForHiddenEditing` / `restoreHiddenMasksToTokens`)** must remain 100% untouched. Keep all `qa-case-library.test.ts` tests green.

### Stage 3.3 — Runs & History + Evidence Polish (`?tab=runs` & `/runs/[runId]`)
- **Modified Files:** `src/app/(workbench)/projects/[projectId]/page.tsx` (Runs tab table layout + move `Download Workbook` to Actions column), `src/app/(workbench)/projects/[projectId]/runs/[runId]/page.tsx` (add `<title>`), `src/features/projects/qa-run-details.tsx` (semantic `StatusBadge` KPIs & case rows, status filter pills, `Expand All / Collapse All`, `#caseKey` deep-link support), `src/features/upload/workflow-screenshot-gallery.tsx` (add `onError` image fallback UI so broken/missing storage objects show a clear `"Screenshot unavailable"` state instead of a blank dark rectangle).
- **Risks:** Preserve `1.5s` polling loop, 2FA challenge submission/cancellation, `Rerun Failed`, and failure classification.

### Stage 3.4 — Reviews & Certification Polish (`?tab=reviews` & `/reviews/[reviewId]`)
- **Modified Files:** `src/app/(workbench)/projects/[projectId]/page.tsx` (consolidated Reviews tab with unified UTC timestamps), `src/app/(workbench)/projects/[projectId]/reviews/[reviewId]/page.tsx` (add `<title>`), `src/features/projects/qa-review-details.tsx` (semantic `StatusBadge`s making `Execution error` & `Failed` unmistakable in red/rose, balanced KPI grid, top-of-page `Review Actions` / `Claim Review` bar with workflow guidance, deep-link `View Run Evidence` to `/runs/[runId]#caseKey`, preserve `data-qa-print-report` & `print:*` classes).
- **Risks:** Preserve `canClaim`, `canReview`, `canCertify`, `hasBlockingCases`, and `waivers` validation identically; verify Print/PDF preview.

### Stage 3.5 — Members & Access Polish (`?tab=access`)
- **Modified Files:** `src/app/(workbench)/projects/[projectId]/page.tsx` (consolidated Members & Access tab combining `Project Access` roster + `ProjectForm` for Owner/Admin), `src/features/projects/project-form.tsx` (clean spacing & `max-w-2xl` alignment).
- **Risks:** Preserve `canManage` (`owner || admin`), `PUT /api/projects/[projectId]/members`, and `/projects/new` creation flow.

### Stage 3.6 — Final Integration & Regression Testing
- Run full `npx.cmd eslint src`, `npm.cmd run typecheck`, `npm.cmd test`, `npm.cmd run build`, plus live Chrome multi-role (`Admin`, `QA Senior`, `QA`) Dark/Light & Desktop/Tablet/Mobile verification across all 5 tabs and Print/PDF view.

---

## G. Regression Protection Checklist (Required After Every Stage)

1. **Auth & RBAC:** Non-members blocked via RLS (`notFound()`), non-owners/non-admins cannot see `Manage Project Access` or `Assign QA Senior`, QA Senior cannot claim own submission, QA Manager certification rules preserved.
2. **Project Progress Accuracy:** Stages `0..3` match exact `qa_reviews.status` mapping; `notPassed` confirmation checkbox still required before incomplete handoff.
3. **Encrypted Credential Vault:** Hidden credential masking (`••••••••`) and reveal toggle still pass all `qa-case-library.test.ts` assertions.
4. **Execution & Evidence:** Polling, 2FA modal, `Rerun Failed`, `Download Excel Results`, and signed-URL screenshot links remain intact.
5. **Print / Save PDF:** Sidebar, top header, project tabs, and action buttons stay `print:hidden`; report prints cleanly in black-on-white.
6. **Deep Links & Query Params:** `/projects/[id]/upload`, `/cases` redirect, `/cases/[caseId]`, `/runs/[runId]`, `/reviews/[reviewId]`, `?edit=`, `?page=`, `?reviewPage=` all work without broken navigation.

---

## H. Baseline Technical Verification Results (Pre-Phase 3)

| Command | Exit Code | Result | Notes |
| :--- | :---: | :---: | :--- |
| `npx.cmd eslint src` | `0` | **PASS** | 0 errors, 0 warnings |
| `npm.cmd run typecheck` | `0` | **PASS** | 0 TypeScript errors |
| `npm.cmd test` | `0` | **PASS** | **92/92 tests passed** across 11 suites (pre-existing Node `[MODULE_TYPELESS_PACKAGE_JSON]` warning) |
| `npm.cmd run build` | `0` | **PASS** | All 44 routes built cleanly (same 3 pre-existing webpack warnings in `apps/worker/src/execution/runner.ts` and `src/app/api/system/status/route.ts`) |
