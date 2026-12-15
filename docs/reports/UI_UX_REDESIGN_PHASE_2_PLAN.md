# Phase 2 — Main Workspace Refinement (Dashboard & Projects): Implementation Plan

**Project:** QA-Internal-Automation  
**Phase:** 2 — Main Workspace (Dashboard and Projects)  
**Stage:** Stage 1 — Inspection & Implementation Plan Only *(No Application Code Modified Yet)*  
**Date:** December 12, 2026  
**Foundation:** Builds directly on the completed Phase 1 floating widget-panel shell (`WorkbenchLayout`, `WorkbenchSidebar`, `WorkbenchHeader`, Dark/Light theme system, and Phase 1 UI primitives).

---

# PART I — DASHBOARD REDESIGN (`/dashboard`)

## 1. Current Dashboard Implementation & Limitations

**Inspected Files:**
- `src/app/(workbench)/dashboard/page.tsx` — Calls `await requireUser()` and renders `<WorkbenchOverview />` with **zero database queries**.
- `src/features/dashboard/workbench-overview.tsx` — Renders `<DashboardHero />` followed by a single static `"How It Works & Test Guide"` card (5-step workflow grid + 6-item `Test Result Guide`).
- `src/features/dashboard/dashboard-hero.tsx` — Oversized `.workbench-hero-bg` banner with static copy and a single `Open Projects` button.

**Observed Limitations:**
1. **Zero operational data:** Returning QA testers, QA Seniors, QA Managers, and Admins see no live projects, active test cases, execution runs, outcome breakdowns, or pending reviews.
2. **Oversized introductory hero:** Consumes top-of-page prime real estate and overlaps decorative swirl imagery behind white text on narrow mobile screens.
3. **Orphan 5th onboarding card:** The 2-column grid leaves Step 5 alone on row 3.
4. **Weak semantic colors in `Test Result Guide`:** `FAIL`, `BLOCKED`, `ERROR`, and `SKIPPED` all render using `Badge variant="muted"` (identical muted gray) instead of semantic `StatusBadge` colors.
5. **No role-aware shortcuts:** Authorized `QA Senior` / `QA Manager` users have no quick shortcut to `/reviews`, and users have no one-click `Create Project` shortcut.

---

## 2. Proposed Dashboard Widget Layout

Transform `/dashboard` into a compact, responsive, widget-based operational QA workspace:

### A. Compact Welcome & Quick Actions Header
- Concise personalized greeting (e.g., `Welcome back, <Display Name>`) with 1-line workspace context.
- Right-aligned quick actions (strictly permission-gated):
  - **Primary:** `Create Project` (`/projects/new`)
  - **Secondary:** `Open Projects` (`/projects`)
  - **Role-Gated Secondary** *(rendered only when fail-closed `qaRole` is `qa_senior` or `qa_manager`)*: `Review Queue` (`/reviews`) with live pending count pill.

### B. QA Overview KPI Strip (4 Compact Metric Cards — `grid-cols-1 sm:grid-cols-2 xl:grid-cols-4`)
All 4 KPIs are backed 100% by real RLS-scoped Supabase queries:
1. **Total Projects** — Total accessible projects (with compact subtitle: `X created · Y shared`).
2. **Active Test Cases** — Total non-retired test cases across accessible projects (`qa_cases` where `retired = false`).
3. **Execution Runs** — Total recorded automation runs (`execution_runs` count) with latest run status pill.
4. **QA Reviews** — Role-aware metric:
   - For `qa_senior` / `qa_manager`: **Pending Your Review** (exact count from `qa_review_queue`).
   - For standard `qa` / `admin` (without senior/manager QA role): **Active Project Reviews** (count of `submitted` / `in_review` / `approved` rows in `qa_reviews` across accessible projects, clearly labeled as **Review Status**, distinct from Execution Status).

### C. Execution Overview & Recent Projects (2-Column Balanced Workspace Grid — `grid-cols-1 lg:grid-cols-12`)
1. **Execution Overview Widget (`lg:col-span-7`):**
   - **Outcome Breakdown Bar:** Clean, accessible horizontal segmented bar (built with semantic CSS tokens `--status-pass-fg`, `--status-fail-fg`, `--status-flaky-fg`, `--status-cannot-run-fg` — zero new charting libraries required) summarizing aggregated `passed_cases`, `failed_cases`, `flaky_cases`, and `cannot_run_cases` across recent completed runs, with numeric counts and percentages.
   - **Recent Execution Runs List (latest 5 runs):** Each row displays project name, `StatusBadge` (`COMPLETED`, `RUNNING`, `FAILED`, `QUEUED`), compact `passed / failed / flaky` counts, UTC timestamp, and direct link to `/projects/[projectId]/runs/[runId]` (for managed `qa_jobs` runs) or `/projects/[projectId]`.
   - Uses Phase 1 `EmptyState` when 0 runs exist.
2. **Recent Projects Widget (`lg:col-span-5`):**
   - Displays the 5–6 most recently created accessible projects with folder icon, project name, owner/access pill (`Owner` vs. `Shared`), created date (UTC), and direct link to `/projects/[projectId]`.
   - Footer link: `View all projects →` (`/projects`).
   - Uses Phase 1 `EmptyState` with `Create Project` CTA when 0 projects exist.

### D. Collapsible Supporting Workflow & Test Result Guide
- Retains the helpful 5-step onboarding instructions and 6-outcome `Test Result Guide` inside a **compact collapsible `<details>` card** (`How It Works & Test Result Guide`, collapsed by default when the user already has projects, expanded by default for brand-new users with 0 projects).
- Upgrades the `Test Result Guide` badges to use the Phase 1 semantic `StatusBadge` (`PASS`, `FAIL`, `FLAKY`, `BLOCKED`, `EXECUTION_ERROR`, `SKIPPED`) so every status has accurate color + icon semantics in both Dark and Light modes.

---

## 3. Data Sources Available for Each Proposed Dashboard Widget

Verified directly against `supabase/migrations/` RLS policies (`20261209000002_shared_projects.sql`, `20261209000004_project_views.sql`, `20261210000001_qa_workflow.sql`, `20261210000005_require_assigned_qa_senior.sql`):

| Dashboard Widget | Supabase Table / View / RPC | RLS Policy Enforcing Access | Notes |
| :--- | :--- | :--- | :--- |
| **Role & Greeting** | `requireUser()` + `rpc("qa_role")` | Server-verified `profiles` + fail-closed `qa_role()` | Exact same fail-closed pattern as `(workbench)/layout.tsx`. |
| **Total / Created / Shared Projects** | `public.projects` + `public.project_members` | `projects_read` + `project_members_select_own` | Uses `{ count: "exact", head: true }` queries scoped to `user_id = profile.id` and shared membership. |
| **Active Test Cases** | `public.qa_cases` (`retired = false`) | `qa_cases_read` (`can_access_project`) | `{ count: "exact", head: true }`; zero row over-fetching. |
| **Total Execution Runs & Outcome Breakdown** | `public.execution_runs` + `public.qa_jobs` | `execution_runs_select_by_project`, `qa_jobs_read` | Exact total count + latest 20 completed runs aggregated for outcome breakdown + latest 5 runs with `projects(name)` for the list. |
| **Pending / Active QA Reviews** | `public.qa_review_queue` (for `qa_senior` / `qa_manager`) or `public.qa_reviews` (for others) | `qa_review_queue` view (`security_invoker = true`) / `qa_reviews_read` | Strictly separates QA review state from execution run state. |
| **Recent Projects** | `public.projects` ordered by `created_at desc` (limit 6) | `projects_read` | Note: `projects` table has `created_at` (no `updated_at` column; see Section 9). |

*Zero new API routes, zero schema changes, zero new SQL migrations, and zero mock data required.*

---

# PART II — PROJECTS PAGE REDESIGN (`/projects`)

## 4. Current Projects Implementation & Limitations

**Inspected File:** `src/app/(workbench)/projects/page.tsx` (159 lines)

**Current Behavior:**
- Server Component reading URL params: `scope` (`all` | `created` | `shared`), `q` (search), `owner` (UUID), `from` (UTC date), `to` (UTC date), `page` (10 items/page).
- Renders scope switcher buttons (`All Projects` for `Admin`/`QA Manager`, `Created by Me`, `Shared with Me`), a 5-column filter form (`Apply Filters` styled as bright mint primary CTA competing with `Create Project`), and a flat `HistoryList` table (`Project`, `Owner`, `Access`, `Created (UTC)`).
- Resolves shared project owners via `rpc("project_owner_options")` with per-project fallback to `rpc("project_people")`.

**Observed Limitations:**
1. **Requires tab switching to see owned vs. shared projects:** Users cannot view `Created by Me` and `Shared with Me` together on one screen or search across both simultaneously.
2. **Competing primary CTAs & inconsistent link styling:** `Apply Filters` uses the same bright mint fill as `Create Project`; project names render in olive/gold (`--gold-primary`).
3. **Redundant `Owner` filter on `Created by Me`** and sparse table metadata.
4. **Severe mobile clipping (`390px`):** `HistoryList` clips `Access`, `Owner`, and `Created (UTC)` off-screen.

---

## 5. Proposed `Created by Me` / `Shared with Me` Expandable Grouping

Inspired directly by the attached Projects reference image, preserving all existing Supabase queries, sharing permissions, and URL filters:

### A. Top Control Bar
- **Left:** `Projects` heading (with concise subtitle).
- **Right Toolbar:**
  - **Unified Search Input (`q`):** Searches project names across **all** displayed categories simultaneously.
  - **Filter & Sort Toggle Button (`SlidersHorizontal` icon):** Opens a clean collapsible filter/sort panel preserving existing URL params:
    - **Sort (`sort`):** `Newest first` (default), `Oldest first`, `Name (A–Z)`, `Name (Z–A)`.
    - **Owner (`owner`):** Existing `project_owner_options` dropdown (gracefully preserves existing migration warning alert if RPC unavailable).
    - **Date Range (`from`, `to`):** Existing `Created from (UTC)` and `Created through (UTC)` date filters + secondary `Apply Filters` & `Clear` buttons.
  - **Create Project (`+`) Primary Button:** Links to `/projects/new`.

### B. Expandable / Collapsible Project Categories (Mutually Exclusive)
1. **`Created by Me`**
   - **Rule:** Strictly `project.user_id === profile.id`.
   - **Header:** Expand/collapse chevron (`ChevronDown` / `ChevronRight`) + `FolderOpen` icon + `"Created by Me"` label + right-aligned rounded count badge (`N`).
   - **Rows:** Rounded interactive project rows (`rounded-xl`, `Folder` icon, project name, created date UTC, hover/active surface highlight, full-row `<Link href="/projects/[id]">`).
   - **Empty State:** Phase 1 `EmptyState` (*"No projects created yet"* + `Create Project` button, or *"No matching projects in Created by Me"* when filters are active).
2. **`Shared with Me`**
   - **Rule:** Strictly projects where the authenticated user is in `project_members` **AND** `project.user_id !== profile.id`.
   - **Header:** Expand/collapse chevron + `FolderGit2` / shared-folder icon + `"Shared with Me"` label + right-aligned rounded count badge (`N`).
   - **Rows:** Rounded interactive project rows displaying folder icon, project name, **Owner** name (`Shared by <owner>`), created date UTC, and full-row `<Link href="/projects/[id]">`.
   - **Empty State:** Phase 1 `EmptyState` (*"No projects have been shared with you yet"* or *"No matching shared projects"*).
3. **Admin & QA Manager Visibility — `Other Organization Projects` (Decision Flagged in Section 14):**
   - Currently, `Admin` and `QA Manager` default to `All Projects` (34 projects in the live DB, including projects they neither created nor were added as members to).
   - **Recommended safe preservation:** For `Admin` and `QA Manager` only, display a 3rd collapsible category **`Other Organization Projects`** (collapsed by default unless search/filters match, containing strictly projects where `user_id !== profile.id` AND the user is not a member of `project_members`). This preserves 100% of existing Admin/QA Manager visibility while strictly honoring mutual exclusivity across all groups! *(Confirm in Section 14.)*

### C. Mutual Exclusivity & URL Compatibility Guarantees
- Every project ID is partitioned server-side into **at most one** group (`Created by Me` vs. `Shared with Me` [vs. `Other Organization Projects` for Admin/QA Manager]). A project can **never** appear in two groups.
- Existing URL parameters (`?q=`, `?owner=`, `?from=`, `?to=`, `?scope=`, `?page=`) remain supported without breaking bookmarks or links (if `?scope=shared` is passed, `Shared with Me` auto-expands and `Created by Me` can default collapsed or remain accessible).

---

## 6. Minor Shell Polish Observation (Profile Dropdown)

Per Section 6 of the Phase 2 brief, the Phase 1 Refinement profile dropdown in `src/components/layout/workbench-header.tsx` currently displays both the user's email and two separate bordered `System: ...` / `QA: ...` badges, which feels slightly repetitive.
- **Proposed minimal refinement (optional, strictly isolated to `workbench-header.tsx`):** Keep the user's identity shown once (Display Name, with email underneath only when a display name exists), and render role info as a single compact, quiet metadata line (e.g., `Admin · QA Senior` or `User · QA` — keeping both role types clearly labeled and fail-closed, without bulky stacked pills) above the unchanged `Settings`, `Change Password`, and `Logout` actions.

---

## 7. Exact Files Expected to Be Modified & Created

### Modified Files (3 — or 4 if Profile Dropdown micro-polish is approved)
1. `src/app/(workbench)/dashboard/page.tsx` — Add server-side RLS-scoped Supabase queries for dashboard KPIs, execution overview, recent projects, and fail-closed `qa_role()`, passing typed props to `WorkbenchOverview`.
2. `src/features/dashboard/workbench-overview.tsx` — Replace static hero + guide layout with the widget-based operational dashboard (Welcome header + Quick Actions, 4 KPI cards, Execution Overview + Recent Projects grid, and collapsible Guide with semantic `StatusBadge`s).
3. `src/app/(workbench)/projects/page.tsx` — Partition server-fetched projects into mutually exclusive `Created by Me` and `Shared with Me` groups (plus Admin/QA Manager handling per Section 14), preserve URL search/owner/date filters + add sort param, and render the new expandable project-list component.
4. *(Optional micro-polish)* `src/components/layout/workbench-header.tsx` — Streamline repetitive identity/role block inside the Account dropdown only.

### New Files / Components Required (3)
1. `src/features/dashboard/execution-outcome-bar.tsx` — Pure, accessible, theme-aware horizontal segmented outcome breakdown bar + legend (no new dependencies).
2. `src/features/projects/projects-workspace.tsx` — Client component for the `/projects` toolbar (unified search, collapsible filter/sort panel, `Create Project (+)` button) and expandable/collapsible `Created by Me` / `Shared with Me` category sections with keyboard-accessible disclosure buttons (`aria-expanded`, `aria-controls`).
3. `src/features/dashboard/dashboard-guide-card.tsx` — Compact collapsible supporting `"How It Works & Test Result Guide"` card using Phase 1 `StatusBadge` semantics.

*(Existing `src/features/dashboard/dashboard-hero.tsx` is preserved in place and NOT deleted, honoring the restriction against deleting existing components.)*

---

## 8. Existing Components Reused

- **Phase 1 Shell:** `WorkbenchLayout`, `WorkbenchSidebar`, `WorkbenchHeader`, `PageContainer`, `ThemeProvider`, `ThemeToggle` / `ThemeSwitch`.
- **Phase 1 & Core UI Primitives:** `Card` (`CardHeader`, `CardTitle`, `CardContent`), `Button`, `IconButton`, `Badge`, `StatusBadge`, `EmptyState`, `Input`, `Label`, `Alert`, `NavigationPending`.
- **Existing Utilities:** `historyTimestamp` (`src/components/layout/history-list.tsx`), `APP_ROUTES` (`src/lib/constants.ts`), `isValidUuid` (`src/lib/supabase/api-auth-core.ts`), `requireUser` (`src/lib/supabase/require-user.ts`).

---

## 9. Backend & Data Limitations Discovered

1. **No `projects.updated_at` column:** `public.projects` only has `created_at` (no `updated_at` column in migrations). Therefore, Recent Projects and project entries will display `Created (UTC)` rather than fabricating a "Last updated" timestamp.
2. **No Recharts / charting library installed:** `package.json` has no charting dependency. The Execution Overview outcome breakdown will use a clean, accessible semantic CSS/flex segmented bar + legend—matching our design tokens with zero added bundle weight.
3. **Per-project test case / last-run counts on `/projects`:** Fetching per-project case counts and latest run statuses for all projects in one page load could add heavy N+1 queries without a summary view. In Phase 2, each project row will display real, already-available metadata (`name`, `owner`, `created_at`) cleanly without adding new SQL views or N+1 queries.
4. **Pagination on grouped `/projects`:** Because `Created by Me` and `Shared with Me` are shown together on one page, each group will load its matching projects (e.g., up to 100 per group with a clean "Show more" or per-group pagination if counts exceed the threshold) rather than a single global 10-item page that could hide an entire category.

---

## 10. Authorization & Project-Sharing Regression Risks

| Risk | Mitigation |
| :--- | :--- |
| **Exposing unauthorized projects on Dashboard or Projects** | All queries execute strictly via user-scoped `createSupabaseServerClient()` (never `createSupabaseAdminClient()`), so PostgreSQL RLS (`projects_read`, `qa_cases_read`, `execution_runs_select_by_project`, `qa_review_queue`) remains the single enforcement boundary. |
| **Project appearing in both `Created by Me` and `Shared with Me`** | Enforced at both query and partition levels: `Created by Me` strictly requires `project.user_id === profile.id`; `Shared with Me` strictly requires `project_members` membership AND `project.user_id !== profile.id`. |
| **Admin / QA Manager losing access to other org projects** | Explicitly addressed via the proposed 3rd mutually exclusive group (`Other Organization Projects`, Admin/QA Manager only) pending user confirmation in Section 14. |
| **Leaking `Review Queue` shortcut to standard `QA` users** | `qa_role()` is evaluated fail-closed (`!error && (data === "qa_senior" || data === "qa_manager")`); standard `QA` and `null`/error states never render the Review Queue shortcut. |
| **Shared owner names hidden by `profiles` RLS** | Preserve the exact `project_owner_options` + `project_people` RPC fallback already implemented in `src/app/(workbench)/projects/page.tsx`. |

---

## 11. Responsive & Dark/Light Theme Considerations

- **Dark & Light Mode:** Every KPI card, outcome bar segment, expandable category header, project row hover state, and empty state will use CSS custom properties (`--surface-elevated`, `--surface-secondary`, `--border-subtle`, `--text-primary`, `--text-secondary`, `--status-*`) with zero hardcoded dark-only hex colors.
- **Responsive Breakpoints:**
  - **Desktop (`1440×900`):** 4-column KPI grid, 7/5 split for Execution Overview & Recent Projects; single-row `/projects` toolbar with spacious expandable rows.
  - **Tablet (`768×1024`):** 2-column KPI grid, stacked Execution Overview & Recent Projects; clean wrapping toolbar on `/projects`.
  - **Mobile (`390×844`):** Single-column KPI cards and stacked project rows (completely eliminating the Phase 0 horizontal table clipping on `/projects`!).

---

## 12. Automated Testing & Browser Verification Strategy (Stage 2)

1. **Automated Checks:**
   - `npx.cmd eslint src` (0 errors, 0 warnings)
   - `npm.cmd run typecheck` (0 errors)
   - `npm.cmd test` (92/92 unit tests passing)
   - `npm.cmd run build` (successful build; pre-existing warnings reported separately)
2. **Live Verification (across Desktop `1440×900`, Tablet `768×1024`, Mobile `390×844`, Dark & Light Modes, and RBAC roles):**
   - **Dashboard:** Verify live KPI numbers match actual DB counts, Execution Outcome bar renders accurately, Recent Projects & Recent Runs navigate cleanly, QA Senior sees `Review Queue` shortcut while standard `QA` does not, collapsible guide expands/collapses cleanly, and ThemeToggle persists across reload.
   - **Projects:** Verify `Created by Me` and `Shared with Me` expand/collapse cleanly, counts match real rows, zero project duplicates across groups, search filters across both categories simultaneously, sort & owner/date filters work, `Create Project (+)` navigates to `/projects/new`, clicking any project navigates to `/projects/[id]`, and zero horizontal overflow occurs on mobile `390px`.

---

## 13. Proposed Implementation Order (Stage 2)

1. **Step 1 — Dashboard Components (`execution-outcome-bar.tsx`, `dashboard-guide-card.tsx`, `workbench-overview.tsx`):** Build the widget-based operational dashboard UI with semantic `StatusBadge`s and empty states.
2. **Step 2 — Dashboard Live Data (`src/app/(workbench)/dashboard/page.tsx`):** Wire parallel RLS-scoped Supabase queries + fail-closed `qa_role()`.
3. **Step 3 — Projects Expandable Workspace (`projects-workspace.tsx`, `src/app/(workbench)/projects/page.tsx`):** Implement mutually exclusive `Created by Me` / `Shared with Me` (plus Admin/QA Manager handling), unified cross-category search, sort/filter drawer, and `Create Project (+)` button.
4. **Step 4 — Optional Profile Dropdown Micro-Polish (`workbench-header.tsx`):** Streamline identity/role repetition inside the account dropdown (if approved).
5. **Step 5 — Automated Regression Checks & Responsive/Theme Browser Verification:** Run all 4 CLI checks and capture Desktop/Tablet/Mobile Dark & Light verification screenshots.

---

## 14. Conflicts or Unresolved Decisions Requiring Review

1. **Admin & QA Manager Projects Visibility:** Should `Admin` and `QA Manager` users see a 3rd mutually exclusive collapsible group **`Other Organization Projects`** (collapsed by default unless searching) so they retain access to all 34 org projects they neither created nor were added as members to, OR should `/projects` strictly show only `Created by Me` and `Shared with Me` for everyone (with a separate toggle for `All Projects` for Admin/QA Manager)?
2. **Profile Dropdown Micro-Polish:** Confirm whether you want the small profile-dropdown simplification (reducing repetitive email/role badges inside `workbench-header.tsx`) included in Phase 2 Stage 2 or deferred.
3. **Collapsible Guide Default State on Dashboard:** Confirm whether `"How It Works & Test Result Guide"` should default **collapsed** for users who already have at least 1 project (and expanded for brand-new users with 0 projects).
