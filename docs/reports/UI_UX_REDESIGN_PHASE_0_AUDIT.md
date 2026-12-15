# Phase 0 — QA-Internal-Automation UI/UX Redesign: Preparation, Codebase Inspection & Baseline Audit

**Audit Date:** December 11, 2026  
**Repository:** `QA-Internal-Automation` (branch with `preprod` merged)  
**Scope:** Strictly read-only codebase inspection, live screenshot cross-reference (`docs/reports/audit-screenshots/`), and baseline technical verification. Zero application source files, configurations, schemas, migrations, or dependencies were modified.

---

## 1. Executive Summary

**QA-Internal-Automation** is a Next.js 16 (App Router) + React 19 + TypeScript 6 + Tailwind CSS v4 internal QA automation workbench backed by **Supabase** (Auth, PostgreSQL with RLS & RPCs, and **Supabase Storage** bucket `qa-workbench-results`), an out-of-process **Node.js + Playwright** worker (`apps/worker`), and **OpenAI** for selective AI-assisted test planning and semantic validation.

### Key Baseline Takeaways
- **Solid Backend & Guardrails:** TypeScript typechecking (`0` errors), all `92` unit tests across `11` suites, `src/` ESLint (`0` errors/warnings), and production build (`next build --webpack`) all pass. Role-based access control (RBAC) is enforced at both the proxy/Server Component layer and PostgreSQL RLS/RPC layer.
- **Important Architecture Discovery vs. Assumptions:**
  1. **Storage is Supabase Storage + local worker artifacts, NOT Cloudflare R2:** Verified in `src/services/projects/qa-artifacts.ts` (`admin.storage.from("qa-workbench-results").createSignedUrl(...)`) and `supabase/DATABASE.md`. No Cloudflare R2 SDK or `R2_*` code exists in `src/` or `apps/worker/src/`.
  2. **`preprod` Already Unified `/cases` → `/upload`:** `src/app/(workbench)/projects/[projectId]/cases/page.tsx` now redirects to `/projects/[projectId]/upload`, which renders `QaCaseLibrary` (`src/features/projects/qa-case-library.tsx`) rather than the older `WorkbookUploadWorkbench` (`src/features/upload/workbook-upload-workbench.tsx`, now unreferenced by any route).
  3. **No Sidebar Exists Yet:** `src/components/layout/workbench-layout.tsx` uses a top horizontal `WorkbenchHeader` only. Both `/projects/[projectId]` (8 stacked cards) and `/admin` (~3,400px, 9 stacked sections) rely on long vertical scrolling and anchor links (`#manage-access`, `#employee-management`).
- **Highest-Risk UX Gaps to Address in Redesign:**
  - Monochrome/plain-text failure statuses (`Execution error`, `Failed`) on `QA Review`, `Test Run`, and `Review Queue`.
  - Blank screenshot thumbnails in `Test Run` evidence (`Attempt 1 · PASS`).
  - Severe vertical sprawl on `/projects/[projectId]` and `/admin`, with duplicated Review/Access cards and buried primary workflow buttons (`Send Project to QA Senior`, `Claim Review`).
  - Static, non-actionable `/dashboard` with zero live projects/runs/pending reviews.
  - Mixed local vs. UTC timestamps (8-hour apparent gap on the same screen), raw UUIDs in Admin Audit Logs, navbar `Login` hydration flash on `/reviews`, and severe tablet/mobile table clipping on `/admin` and `/projects`.

---

## 2. Application Architecture Overview

### Repository Directory Layout (Verified)
- `src/app/` — Next.js App Router pages, route groups, layouts, global styles (`globals.css`), and **22 API route handlers** (`src/app/api/**`).
- `src/components/` — Reusable UI primitives (`src/components/ui/`), layout shell & chrome (`src/components/layout/`), and theme provider (`src/components/theme/theme-provider.tsx`).
- `src/features/` — Domain-grouped feature modules: `admin/`, `auth/`, `dashboard/`, `history/`, `projects/`, `settings/`, `upload/`.
- `src/services/` — Frontend/server service boundaries: `admin/`, `auth/`, `history/`, `projects/`, `system/`, `upload/`.
- `src/lib/` — Constants (`constants.ts`, `import-constants.ts`), env validation (`env.ts`), pagination (`pagination.ts`), utilities (`utils.ts`), and Supabase auth/RBAC helpers (`src/lib/supabase/**`).
- `src/types/` — Domain TypeScript contracts (`auth.ts`, `automation.ts`, `history.ts`, `import.ts`, `report.ts`).
- `src/proxy.ts` — Next.js 16 Proxy (Middleware) handling Supabase SSR cookie refresh and entry-route redirects.
- `apps/worker/` — Standalone Node.js + Playwright queue worker (`src/qa/worker.ts`), workbook pipeline (`src/pipeline/`), AI conversion/planning (`src/conversion/`), browser runner (`src/execution/`), Excel updater (`src/excel-update/`), and workflow orchestrator (`src/workflow/`).
- `apps/api/` — Separate Next.js workspace scaffold (currently default starter template; its generated `apps/api/.next/**` causes root `eslint .` failures).
- `packages/shared/` — Shared workspace package (`packages/shared/src/index.ts`).
- `supabase/` — 13 ordered SQL migrations (`supabase/migrations/20261208000001_initial_schema.sql` through `20261211000001_qa_case_credentials.sql`), `DATABASE.md`, and `templates/recovery.html`.
- `public/` — Local Montserrat `.otf` fonts (`public/fonts/montserrat/`) and Concentrix brand/hero imagery (`public/images/`).

### Shared Layouts
| File Path | Scope | Purpose |
| :--- | :--- | :--- |
| `src/app/layout.tsx` | All routes | Loads local Montserrat font, injects `THEME_INIT_SCRIPT`, wraps app in `ThemeProvider` → `AuthSessionProvider` → `TooltipProvider`. |
| `src/app/(workbench)/layout.tsx` | Authenticated workbench routes | Server guard calling `requireUser()` and `db.rpc("qa_role")`, then rendering `WorkbenchLayout` (`WorkbenchHeader` + `<main>`). |
| `src/app/(workbench)/loading.tsx` | Workbench route transitions | Shared route-level loading fallback. |
| `src/app/login/layout.tsx` | `/login` | Unauthenticated full-bleed dark hero layout (`.workbench-hero-bg`). |
| `src/app/set-password/layout.tsx` | `/set-password` | Unauthenticated/onboarding password-setup layout. |

---

## 3. Complete Page and Route Inventory

Total App Router pages verified: **19 page routes** (+ 1 auth callback route handler `/auth/confirm` + **22 API routes**).

### A. Authentication & Onboarding (3 Pages + 1 Callback Route)

| Route & File Path | Purpose | Key UI Components | Data & Backend Dependencies | Allowed Roles | Current UX Issues & Redesign Opportunities |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/login`<br>`src/app/login/page.tsx` | Email/password sign-in | `LoginForm` (`src/features/auth/login-form.tsx`), `Card`, `Input`, `Button`, `Alert` | `getVerifiedUserContext()`, Supabase `signInWithPassword` via `AuthSessionProvider` | Unauthenticated (redirects signed-in users → `/dashboard`) | **Issues:** Dead-end `← Return to Workbench` button loops back to `/login`; `Auth Connected` badge leaks infra jargon; no password recovery/contact-admin copy. **Opportunity:** Remove dead-end link/jargon, add access help copy (Phase 1–2). |
| `/set-password`<br>`src/app/set-password/page.tsx` | Mandatory password setup for invited/temp-password users | `SetPasswordForm` (`src/features/auth/set-password-form.tsx`) | `requireUser({ allowPasswordSetup: true })`, `password-setup-session.ts`, Supabase `updateUser` | Authenticated users with `must_change_password = true` | **Issues:** Not live-inspected (requires active temp-password/recovery flow). **Opportunity:** Ensure visual alignment with `/login` card and clear password policy hints (Phase 2). |
| `/auth/confirm/setup`<br>`src/app/auth/confirm/setup/page.tsx` | Completes invite/recovery token verification | Setup confirmation UI | `src/app/auth/confirm/route.ts`, `invite-confirm-core.ts` | Invite/recovery token holders | **Issues:** Not live-inspected (token-gated). **Opportunity:** Align card/loading/error states with `/login` (Phase 2). |

### B. Main Workspace (4 Pages)

| Route & File Path | Purpose | Key UI Components | Data & Backend Dependencies | Allowed Roles | Current UX Issues & Redesign Opportunities |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/`<br>`src/app/page.tsx` | Root entry redirect | None (server redirect) | `redirect("/dashboard")` | All | Clean redirect; preserve as-is. |
| `/dashboard`<br>`src/app/(workbench)/dashboard/page.tsx` | Landing page & workspace overview | `PageContainer`, `WorkbenchOverview`, `DashboardHero`, `StatusTokensPanel` (`src/features/dashboard/*`) | `requireUser()` only (no live DB queries!) | All active authenticated roles | **Issues:** Zero live operational data; orphan 5th onboarding card; `Failed`/`Execution error` pills are muted gray; mobile hero swirl overlaps text; mobile navbar crushes brand to `"QA ..."`. **Opportunity:** Role-aware live dashboard (Recent Projects, Recent Runs, Pending Reviews, Worker Health for Admin) + collapsible onboarding guide (Phase 2). |
| `/projects`<br>`src/app/(workbench)/projects/page.tsx` | Browse, search, filter, and open projects | `PageContainer`, `PageHeader`, `HistoryList`, `HistoryPageLinks`, `Input`, `Button`, `NavigationPending` | `projects`, `project_members`, `profiles`, RPCs `qa_role`, `project_owner_options`, `project_people` | All active roles (`Admin` & `QA Manager` see `All Projects` tab) | **Issues:** Competing bright mint `Create Project` & `Apply Filters`; olive/gold project links; redundant `Owner` dropdown on `Created by Me`; sparse table (no case count/last run/review stage); severe mobile horizontal clipping. **Opportunity:** Add project health columns, fix CTA/link hierarchy, mobile card list (Phase 2 & 4). |
| `/projects/new`<br>`src/app/(workbench)/projects/new/page.tsx` | Create a new project & invite collaborators | `ProjectForm`, `ProjectMemberPicker` (`src/features/projects/*`) | `POST /api/projects`, `GET /api/projects/people` | All active roles | **Issues:** Full-width card (~1080px) leaves ~55% empty right void; missing `*` required indicator/placeholder; no inline `Cancel`. **Opportunity:** Constrain form card to `max-w-2xl` with clear cues (Phase 2). |

### C. Project Experience (6 Pages)

| Route & File Path | Purpose | Key UI Components | Data & Backend Dependencies | Allowed Roles | Current UX Issues & Redesign Opportunities |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/projects/[projectId]`<br>`src/app/(workbench)/projects/[projectId]/page.tsx` | Project overview, progress, access, token usage, activity, and reviews | `QaProjectReview`, `ProjectForm`, `ProjectActivityDialog`, `HistoryList`, `StatusBadge`, `Card` | Tables: `projects`, `qa_reviews`, `qa_jobs`, `project_activity`, `project_ai_usage_by_activity`; RPCs: `project_people`, `qa_project_review_snapshot`, `qa_project_seniors`, `qa_project_senior_candidates`, `qa_project_review_events`, `qa_project_member`; APIs: `/api/projects/[id]/members`, `/api/projects/[id]/qa`, `/api/automation/[runId]/workbook` | Project owner, project members, `Admin`, `QA Manager` (manage access: owner or `Admin`) | **Issues:** 8-card vertical sprawl; duplicated Review and Access sections; 8-hour local vs. UTC timestamp clash on the same screen; `Send Project to QA Senior` buried ~2,000px below `Assign QA Senior`; `Download Workbook` tucked in `Results` column; unexplained 11 active vs. 12 run case count. **Opportunity:** Split into approved 5-tab Project Navigation (`Overview`, `Workbook & Test Cases`, `Runs & History`, `Reviews`, `Members & Access`) (Phase 1–2). |
| `/projects/[projectId]/upload`<br>`src/app/(workbench)/projects/[projectId]/upload/page.tsx` | Unified **Workbook & Test Cases** workspace (upload Excel, manage/version/edit/retire/delete cases, prepare & run tests) | `QaCaseLibrary` (`src/features/projects/qa-case-library.tsx`), `PageHeader`, `Button` | `projects`, `qa_case_library`, RPCs `qa_project_member`, `qa_project_review_snapshot`; APIs: `POST /api/projects/[id]/qa` | Project members (can edit), `Admin`/reviewers (read-only if non-member) | **Issues:** Duplicate workbook pills + `All Excel files` dropdown; `All (12)` count mismatches 11 visible active rows; identical teal pill color for `Ready for preparation` and `Passed`; 5 owner row actions wrap onto 2 crowded lines (red `Delete` under `Version History`); inverted primary CTA (`Run All Ready Cases` muted); no warning banner on `Certified` suites; `[ ]\nSelect` checkbox alignment; leaks `apps/worker/.env`. **Opportunity:** Consolidate filters, fix counts, `⋯` row action menu, elevate primary run CTA, add `Certified` warning banner (Phase 1 & 3). |
| `/projects/[projectId]/cases`<br>`src/app/(workbench)/projects/[projectId]/cases/page.tsx` | Legacy cases route (now redirects) | None | `requireUser()`, `redirect("/projects/[id]/upload")` | All active roles | Redirects cleanly to `/upload` (preserving `?edit=`). Preserve redirect for backward compatibility. |
| `/projects/[projectId]/cases/[caseId]`<br>`src/app/(workbench)/projects/[projectId]/cases/[caseId]/page.tsx` | Version history & vaulted credential view for a single test case | `QaCaseVersionHistory` (`src/features/projects/qa-case-version-history.tsx`) | `qa_cases`, `qa_case_versions`, credential vault metadata | Project members, `Admin`, authorized reviewers | **Issues:** Missing route-specific `<title>` (falls back to `QA Automation Workbench`); `Saved` timestamp omits timezone. **Opportunity:** Add metadata title, standardize timestamp, integrate cleanly under project breadcrumbs (Phase 2). |
| `/projects/[projectId]/runs/[runId]`<br>`src/app/(workbench)/projects/[projectId]/runs/[runId]/page.tsx` | Live/completed Playwright execution run results, attempts, and screenshot evidence | `QaRunDetails` (`src/features/projects/qa-run-details.tsx`) | `GET/POST /api/qa/runs/[runId]`, `GET /api/automation/[runId]/screenshots/[filename]`, `GET /api/automation/[runId]/workbook` | Project members, `Admin`, authorized reviewers | **Issues:** **Blank dark-teal screenshot thumbnail** (`Attempt 1 · PASS`) with no fallback; monochrome KPI cards and plain-text accordion rows; no search/status filter, duration, or `Expand All`; missing `<title>`. **Opportunity:** Fix screenshot rendering/fallback, apply semantic `StatusBadge`s, add status filters + `Expand All` + prominent `Download Workbook` button (Phase 1 & 3). |
| `/projects/[projectId]/reviews/[reviewId]`<br>`src/app/(workbench)/projects/[projectId]/reviews/[reviewId]/page.tsx` | QA Senior / QA Manager review, claim, approve/return, certification & PDF print | `QaReviewDetails` (`src/features/projects/qa-review-details.tsx`) | `qa_reviews`, `POST /api/qa/reviews` | Project members, assigned `QA Senior`, `QA Manager`, `Admin` | **Issues:** **`Execution error: 1` renders in plain white text** identical to `Passed` rows; orphan 7th KPI card (`Not yet tested: 0`); `Claim Review` buried below 16 rows with no helper text; `View Run Evidence` links don't deep-link to specific cases; missing `<title>`. **Opportunity:** Semantic error badges, surface non-passing cases first, sticky top review bar, `#caseId` deep-linking (Phase 1 & 3). |

### D. QA Workflow, Administration & Other Pages (6 Pages)

| Route & File Path | Purpose | Key UI Components | Data & Backend Dependencies | Allowed Roles | Current UX Issues & Redesign Opportunities |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/reviews`<br>`src/app/(workbench)/reviews/page.tsx` | Pending review queue for QA Seniors & QA Managers | `PageContainer`, `PageHeader`, `HistoryList`, `HistoryPageLinks` | `qa_review_queue` view, RPC `qa_role` | `qa_senior`, `qa_manager` (others redirect → `/projects`) | **Issues:** **Navbar `Login` hydration flash** while signed in; sparse table (missing `Submitted by`, pass/fail summary); plain white `Awaiting review` text; missing `<title>`. **Opportunity:** Fix hydration flash, add triage summary columns & status badges (Phase 1 & 3). |
| `/admin`<br>`src/app/(workbench)/admin/page.tsx` | Admin KPIs, AI token/cost analytics, employee management, invites, audit logs, system health | `AdminDashboard` (`src/features/admin/admin-dashboard.tsx`), `AdminWorkbench` (`src/features/admin/admin-workbench.tsx`), `HistoryList`, `Dialog`, `Alert` | Tables/Views: `profiles`, `projects`, `execution_runs`, `ai_usage_totals`, `ai_usage_by_activity`, `ai_usage_by_project`, `ai_usage_events`; APIs: `/api/admin/users/**`, `/api/admin/audit-logs`, `/api/system/status` | `Admin` only (`requireAdminUser()`; non-admins redirect → `/dashboard`) | **Issues:** ~3,400px monolithic single page (9 stacked sections); raw 36-char UUIDs & `Qa Case Retired` casing in Audit Logs; mixed Title Case vs. ALL CAPS headers & UTC vs. local dates; no search/filter/pagination on Employees/Audit Logs; severe Tablet & Mobile table clipping. **Opportunity:** Split into approved 4 Admin sections (`Overview & AI Usage`, `Employee Accounts`, `Audit Logs`, `System Health`) + responsive tables (Phase 1–4). |
| `/settings`<br>`src/app/(workbench)/settings/page.tsx` | Account info, display name, theme switch, password change | `ChangeUsernameForm`, `AppearanceSettings`, `ChangePasswordForm` | `requireUser()`, Supabase `profiles.update(display_name)` & `auth.updateUser` | All active roles | **Issues:** Blank `Display name` lacks placeholder/explanation; ~55% empty right void; no upfront password policy rules. **Opportunity:** Constrain to `max-w-2xl` + add helper copy (Phase 2). |
| `/upload`<br>`src/app/(workbench)/upload/page.tsx` | Standalone project picker redirecting to `/projects/[id]/upload` | `Select`, `Button`, `Card` | `projects` list | All active roles | **Issues:** Orphaned route not linked in top nav; redundant 2-step dropdown + button; inconsistent `←` back arrow. **Opportunity:** Fold into Dashboard/Projects quick action or remove from primary IA (Phase 1–2). |
| `/history`<br>`src/app/(workbench)/history/page.tsx` | Legacy run history redirect | None | `redirect("/projects")` | All active roles | Currently redirects unconditionally to `/projects`. Candidate to become global **Executions / History** page if approved. |
| `/history/[runId]`<br>`src/app/(workbench)/history/[runId]/page.tsx` | Legacy run detail view (mock/client repository) | `RunDetailView` (`src/features/history/run-detail-view.tsx`) | `src/services/history/history-repository.ts` (`demo-history.ts`) | All active roles | Legacy Task 1–4 client-side run viewer; superseded by `/projects/[id]/runs/[runId]`. Verify before retiring (Section 14). |

---

## 4. Shared Component Inventory

### A. Layout & Navigation Components (`src/components/layout/` — 9 files + `src/components/theme/` — 1 file)

| Component | File Path | Used In | Reusable | Needs Visual Improvement | Multi-Page Blast Radius |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `WorkbenchLayout` / `WorkbenchShell` | `src/components/layout/workbench-layout.tsx`, `workbench-shell.tsx` | `(workbench)/layout.tsx` | Yes | **Yes (High)** — Convert from top-bar-only shell to collapsible left sidebar + top utility bar | **Critical** — Wraps all authenticated workbench pages |
| `WorkbenchHeader` | `src/components/layout/workbench-header.tsx` | `WorkbenchLayout` | Yes | **Yes (High)** — Mobile brand crushes to `"QA ..."`; lacks role badge; should become compact top bar alongside sidebar | **Critical** — Global |
| `WorkbenchNavigation` | `src/components/layout/workbench-navigation.tsx` | `WorkbenchHeader` | Yes | **Yes (High)** — Shows `Login` hydration flash on `/reviews`; needs sidebar grouping (Workspace vs. Admin) | **Critical** — Global |
| `PageContainer` & `PageHeader` | `src/components/layout/page-container.tsx` | Every workbench page | Yes | **Yes (Medium)** — Add optional breadcrumb slot and consistent spacing/max-width tokens | **High** — All workbench pages |
| `HistoryList` & `HistoryPageLinks` | `src/components/layout/history-list.tsx` | `/projects`, `/projects/[id]`, `/reviews`, `/admin` | Yes | **Yes (High)** — Clips horizontally on tablet/mobile; lacks responsive card/scroll affordance and consistent header styling | **High** — Core data-table primitive across 4+ major pages |
| `ThemeToggle` & `ThemeSwitch` | `src/components/layout/theme-toggle.tsx`, `theme-switch.tsx` | `WorkbenchHeader`, `/settings` | Yes | Low — Move out of crowded mobile header into mobile drawer | Medium |
| `NavigationPending` | `src/components/layout/navigation-pending.tsx` | `WorkbenchNavigation`, `/projects` | Yes | Low | Medium |
| `ThemeProvider` | `src/components/theme/theme-provider.tsx` | `src/app/layout.tsx` | Yes | No — Preserve dark/light cookie/storage script | Critical |

### B. Core UI Primitives (`src/components/ui/` — 12 primitives exported via `index.ts`)

| Component | File Path | Used Across | Reusable | Needs Visual Improvement | Blast Radius |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `Button`, `IconButton` | `src/components/ui/button.tsx` | All pages | Yes | **Medium** — Variant discipline (too many screens use `default` mint fill for secondary filters/nav links) | **Critical** — Global |
| `Badge`, `StatusBadge` | `src/components/ui/badge.tsx` | `ProjectPage`, `StatusTokensPanel`, `History` | Yes | **High (Phase 1 priority)** — `StatusBadge` already exists with semantic tokens/icons, yet `QA Review`, `Test Run`, `Review Queue`, and `QaCaseLibrary` do NOT use it (rendering plain text or custom teal pills instead)! Extend `StatusBadge` to cover QA workflow & review statuses (`execution_error`, `awaiting_review`, `certified`, `returned`, `blocked`, `skipped`). | **High** — Global |
| `Card` (+ Header/Title/Content/Footer) | `src/components/ui/card.tsx` | All pages | Yes | Low–Medium — Standardize padding, header alignment, and hover states | **Critical** — Global |
| `Alert` | `src/components/ui/alert.tsx` | Auth, Admin, Projects, Upload | Yes | Low — Works cleanly | High |
| `Dialog` (Radix) | `src/components/ui/dialog.tsx` | Admin confirm modal, `RecordDetailDialog`, `ProjectActivityDialog`, 2FA/OAuth modals | Yes | **Medium** — Apply dark-mode scrollbar styling so white OS scrollbars don't jar on dark modals | High |
| `Input`, `Label`, `Select` (Radix) | `src/components/ui/input.tsx`, `label.tsx`, `select.tsx` | All forms & filters | Yes | Low–Medium — Standardize focus rings and required `*` indicator helper | High |
| `Pagination` | `src/components/ui/pagination.tsx` | Upload preview table | Yes | Low — Align with `HistoryPageLinks` so server & client pagination look identical | Medium |
| `Progress`, `Skeleton`, `Tooltip` (Radix) | `src/components/ui/progress.tsx`, `skeleton.tsx`, `tooltip.tsx` | Upload, Admin, RootLayout | Yes | Low — Reuse `Skeleton` more consistently for loading states | Medium |

### C. Missing Shared Primitives to Standardize in Phase 1
Codebase inspection confirms there are **no shared components yet** for:
- **Tabs** (needed for the approved 5-tab Project Navigation and 4-section Admin Navigation)
- **Breadcrumbs** (to replace inconsistent `Back to Dashboard` / `← Back to ...` / `Back to Project` buttons)
- **EmptyState** (to replace terse plain strings like `"No cases match this view."`)
- **Responsive DataTable wrapper / Overflow Action Menu (`⋯`)** (to fix mobile clipping and crowded 5-button row actions)
- **Toast / Feedback Banner** (currently ad-hoc inline `Alert` states per feature)

---

## 5. Existing Theme and Design System Analysis

Verified in `src/app/globals.css` (415 lines) and `src/app/layout.tsx`:

### Core Tokens (Retain & Refine Dark Midnight-Teal / Emerald Identity)
- **Surfaces (Dark — default):** `--bg-midnight: #002632`, `--bg-deep: #011a23`, `--surface-elevated: #052f3d`, `--surface-secondary: #0a3b4c`, `--accent-emerald: #003d5b`, `--border-subtle: #184e61`, `--header-bg: rgba(1, 26, 35, 0.9)`.
- **Surfaces (Light — `.light` / `[data-theme="light"]`):** `--bg-midnight: #f4f8fa`, `--bg-deep: #e8f1f5`, `--surface-elevated: #ffffff`, `--surface-secondary: #edf4f7`, `--border-subtle: #cfe0e7`, `--primary: #003d5b`.
- **Brand & Interactive Accents (Dark):** `--brand-aqua / --primary: #25e2cc` (`--primary-hover: #53ebda`, `--primary-foreground: #01202b`), `--gold-primary: #e0b858`, `--gold-light: #f0d07e`, `--destructive: #dc2626`.
- **Typography:** Local **Montserrat** (`300`–`800` `.otf` in `public/fonts/montserrat/`) mapped to `--font-sans-stack` and `--font-mono-stack` (note: `--font-mono-stack` aliases sans-serif rather than a monospace font, which makes UUIDs and test case IDs less tabular; `table` sets `font-variant-numeric: tabular-nums`).
- **Radius & Shadows:** `--radius: 0.75rem` (`12px`), `--card-shadow: 0 8px 24px rgba(0, 12, 18, 0.34)`.

### What Already Works Visually
- Cohesive Concentrix deep ocean-teal surfaces with crisp `#f2f8fa` primary text and `#b6cdd4` secondary text.
- Semantic status CSS variables (`--status-pass-*`, `--status-fail-*`, `--status-flaky-*`, `--status-running-*`, etc.) are **already well-defined** for both dark and light themes in `globals.css`.
- `THEME_INIT_SCRIPT` prevents dark/light flash on initial load.

### What Must Be Improved Visually
1. **Under-used Semantic Tokens:** Although `--status-fail-*` (red/rose) and `--status-pass-*` (green) exist in `globals.css`, newer `preprod` QA components (`qa-review-details.tsx`, `qa-run-details.tsx`, `qa-case-library.tsx`, `reviews/page.tsx`) bypass `StatusBadge`, leaving `Execution error` and `Failed` in plain white text or gray pills.
2. **Inconsistent Link Accent (`--gold-primary`):** Using muted olive/gold (`#e0b858`) for clickable project links on `/projects`, `/admin`, and `Download Workbook` clashes with `#25e2cc` aqua active states and looks muted on dark teal.
3. **Overuse of Bright Mint (`--primary`) Fill:** Secondary buttons (`Apply Filters`, `Replace File`, `New Custom Test Case`) compete visually with true primary actions (`Create Project`, `Run All Ready Cases`, `Prepare Test Cases`).
4. **Native Light Scrollbars on Dark Modals:** `globals.css` does not style dark scrollbars, causing harsh white scrollbar tracks on `Dialog` panels.
5. **Hero Contrast on Mobile:** `.workbench-hero-bg` right-anchored `power-orb-right.png` overlaps behind white hero text at `390px`.

---

## 6. Supabase and Backend Dependency Map

### A. Verified Database Tables, Views & RPCs (from `supabase/migrations/` & `src/`)
- **Core Auth & Admin:** `public.profiles` (columns: `id`, `email`, `display_name`, `role` [`user`|`admin`], `qa_role` [`qa`|`qa_senior`|`qa_manager`], `is_active`, `must_change_password`), `public.audit_logs` (append-only via `service_role`).
- **Projects & Sharing:** `public.projects` (`id`, `name`, `description`, `user_id`, `qa_senior_id`, `created_at`), `public.project_members` (`project_id`, `user_id`), views `project_activity`, `project_ai_usage_by_activity`; RPCs `project_people`, `project_owner_options`.
- **Versioned QA Cases, Credentials, Runs & Reviews:** `public.qa_cases`, `public.qa_case_versions`, `public.qa_case_library` (view), `public.qa_case_credentials` (AES-256-GCM encrypted vault via `src/services/projects/qa-credential-crypto.ts`), `public.qa_jobs`, `public.qa_reviews`, `public.qa_review_queue` (view); RPCs `qa_role`, `qa_project_member`, `qa_project_review_snapshot`, `qa_project_seniors`, `qa_project_senior_candidates`, `qa_project_review_events`.
- **Execution & AI Analytics:** `public.workbooks`, `public.execution_runs`, `public.execution_case_results`, `public.execution_screenshots`, views `ai_usage_totals`, `ai_usage_by_activity`, `ai_usage_by_project`, `ai_usage_events`.
- **Artifact Storage (Verified):** **Supabase Storage** bucket `qa-workbench-results` (signed 60-second URLs in `src/services/projects/qa-artifacts.ts`) + worker local artifacts (`apps/worker/artifacts` for legacy activity dialog). **Cloudflare R2 is NOT currently wired in code.**

### B. Complete API Route Inventory (`src/app/api/` — 22 Routes)

| Domain | API Route Path | Consumed By | Protection / Notes |
| :--- | :--- | :--- | :--- |
| **Admin** | `/api/admin/users`, `/api/admin/users/invite`, `/api/admin/users/[userId]`, `/api/admin/users/[userId]/qa-role`, `/api/admin/users/[userId]/resend-invite`, `/api/admin/audit-logs` | `AdminWorkbench` (`/admin`) | `requireApiAdminUser()` + `SUPABASE_SECRET_KEY` admin client + last-admin & self-demotion protection + audit logging |
| **Projects** | `/api/projects`, `/api/projects/people`, `/api/projects/[projectId]/members`, `/api/projects/[projectId]/activity/[activityId]` | `ProjectForm`, `ProjectMemberPicker`, `ProjectActivityDialog` | `requireApiUser()` + project ownership/membership checks |
| **QA Workflow** | `/api/projects/[projectId]/qa`, `/api/qa/runs/[runId]`, `/api/qa/reviews` | `QaCaseLibrary`, `QaRunDetails`, `QaProjectReview`, `QaReviewDetails` | `requireApiUser()` + `qa_project_member` / `qa_role` RLS & RPCs |
| **Automation & Artifacts** | `/api/conversions`, `/api/automation`, `/api/automation/interaction/[interactionId]`, `/api/automation/[runId]/workbook`, `/api/automation/[runId]/screenshots/[filename]` | `QaCaseLibrary`, `QaRunDetails`, `ProjectPage`, legacy `WorkbookUploadWorkbench` | `requireApiUser()` + run ownership/project access check + Supabase Storage signed URL redirect (`302`) |
| **Zendesk OAuth** | `/api/oauth/zendesk/start`, `/api/oauth/zendesk/callback`, `/api/oauth/zendesk/status` | `ZendeskOAuthConnector` / `ZendeskOAuthModal` | User-scoped OAuth session store |
| **System Health** | `/api/system/status` | `AdminWorkbench` (`/admin`) | Checks Supabase connection, Playwright worker, Chromium binary, RBAC |

### Protected Backend Contracts (DO NOT BREAK)
All UI redesign phases MUST preserve:
- Existing URL query params read by Server Components (`?scope=`, `?q=`, `?owner=`, `?from=`, `?to=`, `?page=` on `/projects`; `?page=`, `?reviewPage=` on `/projects/[id]`; `?projectPage=`, `?usagePage=` on `/admin`; `?edit=` on `/projects/[id]/upload`).
- All 22 API route paths, request/response shapes, and server-side RBAC checks.
- Encrypted credential vault token preservation (`qa-credential-vault.ts`) when editing test cases.
- Print CSS classes (`print:hidden`, `print:bg-white`, `print:text-black` in `WorkbenchLayout`) used by **Print or Save PDF** on QA Reviews.

---

## 7. Authentication and Role Permission Analysis

### Two Orthogonal Role Dimensions (Verified)
1. **System Role (`profiles.role`):** `user` | `admin`
2. **QA Workflow Role (`profiles.qa_role` / `rpc("qa_role")`):** `qa` | `qa_senior` | `qa_manager`

### Multi-Layer Enforcement (Frontend + Backend)
1. **Edge Proxy (`src/proxy.ts` + `route-access-core.ts`):** Refreshes Supabase SSR cookies on workbench pages; verifies user/profile on entry routes (`/`, `/login`, `/set-password`), signing out inactive/missing profiles and forcing `must_change_password` users to `/set-password`.
2. **Server Component Guards (`src/lib/supabase/require-user.ts`):** `requireUser()` in `(workbench)/layout.tsx` and every page; `requireAdminUser()` on `/admin`; `qa_role()` check on `/reviews` (redirects non-`qa_senior`/`qa_manager` → `/projects`).
3. **API Guards (`src/lib/supabase/require-api-user.ts` + `api-auth-core.ts`):** Rejects unauthenticated (`401`), inactive/missing/temp-password (`403`), and non-admin callers on `/api/admin/**` (`403`).
4. **PostgreSQL RLS & Triggers (`supabase/migrations/`):** `is_admin()`, `is_active_user()`, `protect_profile_privileged_fields()` (prevents client JWTs from escalating `role`/`is_active`), and project-scoped membership policies.

### Flagged Auth/RBAC Inconsistencies
- **Client Auth Hydration Flash on `/reviews`:** `WorkbenchNavigation` reads client `useAuthSession()` (`session.status`), which briefly initializes as unauthenticated before hydration, flashing a `Login` button next to `Review Queue` while the user is signed in.
- **No Visible Role Indicator in UI Chrome:** Neither System Role (`Admin`) nor QA Role (`QA Senior` / `QA Manager` / `QA`) is shown in `WorkbenchHeader`, making role context invisible unless the user visits `/settings`.
- **QA Manager Role Coverage Gap in Test Accounts:** `jehiel.feruell0@gmail.com` currently has `qa_role = 'qa'` while `jehiel.feruelo@concentrix.com` has `qa_role = 'qa_manager'` (password mismatch during audit).

---

## 8. Existing User Workflow Documentation (Actual vs. Expected)

1. **Workflow 1 — Project Creation:** Login → `/dashboard` (static guide) → `/projects` → `Create Project` (`/projects/new`) → `POST /api/projects` → `/projects/[projectId]`. *Works cleanly; `/dashboard` adds an unnecessary click for returning users.*
2. **Workflow 2 — Workbook Processing:** Project Overview → `Workbook & Test Cases` (`/projects/[projectId]/upload`, which also receives redirects from `/cases`). *Important difference from pre-merge:* `QaCaseLibrary` now handles both Excel upload/import and versioned test cases in one page, auto-vaulting detected inline credentials (`encrypted credential` pills). However, duplicate workbook filters and mismatched active/retired counts (`All (12)` vs. 11 rows) confuse state.
3. **Workflow 3 — QA Review:** Owner/Admin assigns QA Senior at top of `/projects/[id]` (`Project Progress`) → scrolls ~2,000px to bottom to click `Send Project to QA Senior` → QA Senior opens `/reviews` (`Review Queue`) → opens `/projects/[id]/reviews/[reviewId]` → scrolls below all cases to click `Claim Review` → evaluates cases (currently hindered by plain-white `Execution error` text and non-deep-linking `View Run Evidence`) → approves/returns → QA Manager releases/certifies (`Print or Save PDF`).
4. **Workflow 4 — Automation Execution:** User selects ready cases (or `Run All Ready Cases`) in `QaCaseLibrary` → `POST /api/projects/[id]/qa` queues a `qa_jobs` row → standalone worker (`apps/worker/src/qa/worker.ts`) claims and executes Playwright Chromium tests, uploading results/screenshots to Supabase Storage (`qa-workbench-results`) → user opens `/projects/[id]/runs/[runId]` from `Project Activity` → downloads workbook from `Project Activity` (`Download Workbook` in `Results` column). *Note: Currently `Playwright Worker: Unavailable` and `Chromium Browser: Missing Binary` in local diagnostics, and `WEB-002` screenshot thumbnail rendered blank.*
5. **Workflow 5 — Project Sharing:** Owner or Admin opens `/projects/[id]` → uses `Manage Project Access` (`ProjectMemberPicker` via `GET /api/projects/people` + `POST/DELETE /api/projects/[id]/members`) → collaborator sees project under `/projects?scope=shared` (`Shared with Me`). *Works cleanly; duplicate `Project Access` + `Manage Project Access` cards clutter `/projects/[id]`.*
6. **Workflow 6 — Administration:** Admin clicks `Admin` → `/admin` (single ~3,400px vertical page) → views 6 KPIs + 3 AI token/cost tables → scrolls down to `Invite Employee`, `Employee Accounts` (System Role + separate QA Role + Active/Deactivate + Resend Invite), `Recent Audit Logs`, and `System Overview`.

---

## 9. UI/UX Issues and Improvement Opportunities (Screenshot Cross-Reference)

All 32 live screenshots in `docs/reports/audit-screenshots/` were cross-referenced against the merged `preprod` codebase:

- **Discrepancy Verified Between Early Screenshots and Current `preprod` Code:**
  - `docs/reports/audit-screenshots/05-project-cases-desktop.png` and `07-project-upload-loaded-desktop.png` captured the pre-merge split (`/cases` raw file input + `WorkbookUploadWorkbench`). After merging `preprod`, `/cases` redirects to `/upload` and renders `QaCaseLibrary` (`25-project-workbook-cases-admin-golden-desktop.png` and `32-qa-owner-workbook-cases-golden-desktop.png`). `WorkbookUploadWorkbench` (`src/features/upload/workbook-upload-workbench.tsx`) is currently **orphaned/unused by any route**.
- **Top Verified UI/UX Issues (Mapped to Future Phases):**
  1. **Critical (Phase 1):** Monochrome `Execution error` / `Failed` / `Passed` / `Certified` text on `QA Review`, `Test Run`, and `Review Queue` (`27`, `29`, `30`, `31`).
  2. **Critical (Phase 1):** Blank screenshot thumbnail on `Test Run` evidence (`28-test-run-evidence-web002-desktop.png`).
  3. **Critical (Phase 1):** Monolithic vertical sprawl on `/projects/[id]` (8 cards, duplicated Reviews/Access, buried `Send Project to QA Senior`) (`04`, `24`) and `/admin` (~3,400px, 9 sections) (`20`).
  4. **Critical (Phase 1–3):** Crowded 2-line 5-button owner actions (`Delete` under `Version History`), duplicate workbook pills + dropdown, `All (12)` vs. 11 count mismatch, inverted CTA hierarchy, and missing `Certified` warning banner on `Workbook & Test Cases` (`25`, `32`).
  5. **High (Phase 1–2):** Navbar `Login` hydration flash on `/reviews` (`30`), missing role badge in navbar, dead-end `← Return to Workbench` and `Auth Connected` on `/login` (`18`).
  6. **High (Phase 2):** Static `/dashboard` with zero live data (`01`); 8-hour Local vs. UTC timestamp clash on `/projects/[id]` (`24`); raw 36-char UUIDs & `Qa Case Retired` casing in Admin Audit Logs (`20`); missing `<title>` on 4+ sub-routes.
  7. **Medium (Phase 2–3):** Competing bright mint buttons (`Apply Filters` vs. `Create Project`), olive/gold project links (`02`, `23`), ~55% empty right void on `/projects/new` (`03`) & `/settings` (`10`), leaked `apps/worker/.env` copy, non-deep-linking `View Run Evidence`, orphan 5th/7th KPI cards.

---

## 10. Responsive Layout Findings

- **Desktop (`1440×900`):** Clean base surfaces and zero console errors, but vertical sprawl (`/admin`, `/projects/[id]`), under-constrained single-column forms (`/projects/new`, `/settings`), and 2-line crowded owner row actions on `/upload` reduce efficiency.
- **Tablet (`768×1024`):** `/dashboard` (`11`), `/projects` (`13`), and `/projects/[id]` (`15`) adapt cleanly, **but `/admin` (`21`) clips `Employee Accounts` action buttons (`Make Admin` / `Deactivate`) in half horizontally.**
- **Mobile (`390×844`):** `/login` (`19`) adapts cleanly, **but data screens break:**
  - `/admin` (`22`) heavily clips all three AI usage tables (`Estimated Cost` cut off as `$0.`, token columns hidden).
  - `/projects` (`14`) clips `Access`, `Owner`, and `Created (UTC)` off-screen with no scroll cue or card fallback.
  - `/dashboard` (`12`) crushes the navbar brand title to `"QA ..."` and overlaps the hero swirl behind white text.
  - `/projects/[id]` (`16`) requires ~2,300px of vertical scrolling to reach `Send Project to QA Senior`.

---

## 11. Baseline Technical Check Results

All checks executed read-only on the unmodified repository (Windows PowerShell via `npm.cmd` / `npx.cmd` because `npm.ps1` is blocked by system execution policy):

| Command Executed | Exit Code | Status | Findings / Pre-Existing Errors & Warnings |
| :--- | :---: | :---: | :--- |
| `npm.cmd run lint` (`eslint .`) | `1` | **FAILED (Pre-existing config scope)** | **3,995 problems (211 errors, 3,784 warnings)** — all inside `apps/api/.next/**` (generated build chunks) and compiled `.js`/`.d.ts` files in `apps/worker/src/**` because `eslint.config.mjs` only ignores root `.next/**`. |
| `npx.cmd eslint src` | `0` | **PASSED** | **0 errors, 0 warnings** across the entire Next.js `src/` application codebase. |
| `npm.cmd run typecheck` (`tsc --noEmit`) | `0` | **PASSED** | **0 TypeScript errors** (completed in 16s). |
| `npm.cmd test` (`node --test ...`) | `0` | **PASSED** | **92/92 tests passed across 11 suites** (0 failed, 0 skipped; Node emits `[MODULE_TYPELESS_PACKAGE_JSON]` warning because `package.json` omits `"type": "module"`). |
| `npm.cmd run build` (`next build --webpack`) | `0` | **PASSED (with 3 pre-existing warnings)** | Built all 44 routes in 45s. Pre-existing webpack warnings:<br>1. `apps/worker/src/execution/runner.ts`: `Can't resolve '@sparticuz/chromium'` (optional serverless fallback).<br>2–3. `src/app/api/system/status/route.ts` (×2): `module.createRequire failed parsing argument.` |

---

## 12. Potential Regression Risks

1. **Print / PDF Certification Breakage:** Replacing `WorkbenchLayout` with a sidebar MUST preserve `print:hidden` on navigation/sidebar chrome and `print:bg-white print:text-black` so **Print or Save PDF** on `/projects/[id]/reviews/[reviewId]` stays clean.
2. **Server Component URL Query State:** Splitting `/projects/[id]` into 5 tabs and `/admin` into 4 sections must preserve existing query parameters (`?page=`, `?reviewPage=`, `?projectPage=`, `?usagePage=`, `?edit=`) or map tab state cleanly via URL search params (`?tab=`) so pagination links don't reset users to the wrong tab.
3. **RBAC Visibility & Auth Hydration:** Adding a sidebar and role badge must derive role state from server-verified props (`WorkbenchGroupLayout` already calls `requireUser()` and `qa_role()`) rather than waiting for client `useAuthSession()` hydration, avoiding both hydration flashes and accidental nav leaks.
4. **Encrypted Credential Vault Integrity:** Refactoring `QaCaseLibrary` (`src/features/projects/qa-case-library.tsx`) must never alter how vaulted credential tokens (`••••••••`) are preserved during edits or hidden states.
5. **Dual-Theme Contrast Regressions:** Both dark (`[data-theme="dark"]`) and light (`[data-theme="light"]`) themes are actively supported in `globals.css`; any new tab, sidebar, or status badge tokens must define accessible values for both themes.

---

## 13. Recommended Phase 1 Implementation Scope

Focus Phase 1 strictly on **Foundation Shell, Navigation Architecture & Critical Status Primitives** (without changing backend logic):

1. **Design System & Shared Primitives Foundation:**
   - Extend `StatusBadge` (`src/components/ui/badge.tsx`) and `globals.css` tokens to cover all QA outcomes and review states (`Passed`, `Failed`, `Execution error`, `Flaky`, `Blocked`, `Skipped`, `Awaiting review`, `In review`, `Certified`, `Returned`).
   - Add reusable `Tabs`, `Breadcrumbs`, `EmptyState`, and `DropdownMenu` (`⋯` overflow actions) primitives in `src/components/ui/`.
   - Standardize a shared timestamp formatter utility (eliminating the local vs. UTC mismatch) and dark-mode modal scrollbar styling.
2. **Collapsible Left Sidebar & Top Utility Bar:**
   - Refactor `WorkbenchLayout` + `WorkbenchHeader` + `WorkbenchNavigation` into a collapsible left sidebar with **Workspace** (`Dashboard`, `Projects`, `Review Queue` [role-gated]) and a visually separated **Administration** section (`Admin` only), passing verified server role/user props to eliminate the `/reviews` `Login` hydration flash and show a clear role badge.
   - Move mobile header controls into the mobile drawer so the brand title never truncates.
3. **Structural Tabbing for Projects & Admin:**
   - Reorganize `/projects/[projectId]` into the approved **5 tabs** (`Overview`, `Workbook & Test Cases`, `Runs & History`, `Reviews`, `Members & Access`), merging duplicate Review/Access cards and co-locating `Assign QA Senior` + `Send Project to QA Senior` in `Overview`.
   - Reorganize `/admin` into the approved **4 sections** (`Overview & AI Usage`, `Employee Accounts`, `Audit Logs`, `System Health`).
4. **Critical Immediate Fixes:**
   - Apply semantic `StatusBadge`s on `QA Review`, `Test Run`, and `Review Queue`.
   - Remove the dead-end `← Return to Workbench` link and `Auth Connected` jargon on `/login`.
   - Add route-specific `<title>` metadata to `/reviews`, `/reviews/[id]`, `/runs/[id]`, and `/cases/[id]`.

---

## 14. Questions or Uncertainties Requiring Human Review

1. **Global `Executions / History` Sidebar Item:** Currently `/history` redirects unconditionally to `/projects`, and `/history/[runId]` uses a legacy client-side demo repository (`src/mocks/demo-history.ts`). Should Phase 1/2 build a real cross-project **Executions / History** page querying `execution_runs` (scoped by RLS), or keep execution history inside each project's **Runs & History** tab?
2. **Legacy `WorkbookUploadWorkbench` (`src/features/upload/workbook-upload-workbench.tsx`) & `/upload`:** Now that `preprod` unified `/projects/[id]/upload` onto `QaCaseLibrary`, `WorkbookUploadWorkbench` is no longer rendered by any route. Should `src/features/upload/` legacy components remain untouched for reference, or are any parts (like `RecordDetailDialog` or `ZendeskOAuthModal`) intended to be integrated into `QaCaseLibrary`?
3. **Blank Screenshot Thumbnail on `Golden` (`WEB-002`):** Is the blank thumbnail on `/projects/[id]/runs/[runId]` caused by missing files in the `qa-workbench-results` Supabase Storage bucket for older test runs, or a frontend `<img>` / redirect rendering issue?
4. **QA Manager Live Verification:** Can you provide the working password for `jehiel.feruelo@concentrix.com` (or update `jehiel.feruell0@gmail.com` to `qa_manager`) before Phase 2/3 so the `QA Manager Queue` and final certification/release UI can be visually verified?
5. **Certified Project Editing Policy:** When a project is `Certified`, should `Edit`, `Retire`, `Delete`, and new uploads in `Workbook & Test Cases` display a warning banner (soft guard) or require explicitly starting a new revision cycle?
6. **ESLint Scope (`eslint.config.mjs`):** Should we add `apps/**/.next/**` and compiled worker JS to `globalIgnores` in Phase 1 so `npm run lint` passes cleanly as a CI/redesign gate?
