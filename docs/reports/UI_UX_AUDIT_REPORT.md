# UI/UX Audit and Application Workflow Assessment — QA-Internal-Automation

**Audit Date:** December 11, 2026  
**Application:** QA Automation Workbench (`QA-Internal-Automation` — updated after merging `preprod`)  
**Audited Environment:** Local Next.js 16.5.0 development server (`http://localhost:3000`)  
**RBAC Accounts Inspected Live:**
- **Admin:** `ryanchristian.robles@concentrix.com` (System Role: `Admin`, QA Role: `QA`)
- **QA Senior:** `dejesusharoldken@gmail.com` (System Role: `User`, QA Role: `QA Senior`)
- **QA (Project Owner):** `fritzharold.bautista@concentrix.com` (System Role: `User`, QA Role: `QA`)
- **QA (Standard User):** `jehiel.feruell0@gmail.com` (System Role: `User`, QA Role: `QA` — *note: provided as QA Manager, but listed as `QA` in Admin Employee Accounts; see Section 12*)
**Theme Inspected:** Dark Theme (default active session theme)  
**Audit Scope:** Strictly read-only live UI/UX inspection across desktop (`1440×900`), tablet (`768×1024`), and mobile (`390×844`) viewports, including `/login`, `/admin`, RBAC review queues, populated projects (`Golden`, `New Test Project`), test run results/evidence, version history, and client-side Excel workbook upload (`QA_Automation_Golden_Input_v1.xlsx`). No source code, data, configuration, or backend state was modified.

---

## 1. Executive Summary

### Overall Assessment
**QA-Internal-Automation** (after the `preprod` merge) has a strong functional core: clean RBAC route guards, zero browser console errors across all inspected routes, encrypted credential vaulting (`••••••••` masking), a unified `Workbook & Test Cases` workspace (merging the earlier separate `/cases` and `/upload` entry points), and an end-to-end governance flow from Excel upload through Playwright execution to QA Senior/Manager certification.

However, from a **UI/UX and enterprise usability** perspective, the application still feels like an engineering-first collection of long vertical pages rather than a cohesive, scannable QA platform.

### General UI/UX Condition
- **Visual Consistency:** Moderate. The dark-teal surface palette looks modern, but **monochrome status rendering** is a major weakness: `Execution error`, `Failed`, `Passed`, `Awaiting review`, and `Certified` frequently render as plain white text or muted gray pills, making critical failures easy to miss during QA reviews.
- **Information Architecture:** Fragmented and vertically overloaded. There is **no sidebar navigation**; top-bar links vary by role (`Dashboard`, `Projects`, plus `Admin` or `Review Queue`), with **no visible role indicator** in the navbar. Both `/admin` (~3,400px tall, 9 stacked sections) and `/projects/[projectId]` (8 stacked cards with duplicated review/access blocks) suffer from severe vertical sprawl.
- **Data Hygiene & Polish:** Noticeable inconsistencies across tables—mixed local vs. UTC timestamps on the *same* screen (an 8-hour apparent discrepancy on `Golden`), mixed ALL CAPS vs. Title Case table headers on `/admin`, raw 36-character UUIDs in `Recent Audit Logs`, blank screenshot thumbnails on `/runs/[runId]`, a navbar `Login` hydration flash on `/reviews`, and missing page-specific `<title>` tags on sub-pages.

### Most Important Usability Problems
1. **Critical failures (`Execution error` / `Failed`) are visually invisible in Review & Run screens**—rendering in plain white text or muted gray instead of semantic red/rose badges—creating high risk of reviewers overlooking failures.
2. **Severe vertical sprawl & duplicated sections on `/admin` (~3,400px monolith) and `/projects/[projectId]` (8 stacked cards)**, separating workflow controls (`Assign QA Senior` at top vs. `Send Project to QA Senior` at bottom) and clipping `/admin` tables on tablet and mobile.
3. **Upload & Unified `Workbook & Test Cases` UX friction:** Expanded 260px dropzone duplicates `ImportSummaryBar` after upload, `Workbook & Test Cases` duplicates workbook filter pills + dropdown with mismatched counts (`All (12)` vs. 11 visible rows), owner row actions wrap 5 buttons onto 2 lines (putting red `Delete` right under `Version History`), and `Certified` projects show no edit/delete warning banner.
4. **Static, non-actionable `/dashboard`** with zero live projects, active runs, KPIs, or pending review counts for returning users.
5. **Cross-cutting polish & evidence defects:** Blank screenshot thumbnails in `Test Run` evidence (`Attempt 1 · PASS`), mixed local/UTC timestamps on the same page, dead-end `← Return to Workbench` button on `/login`, navbar `Login` hydration flash on `/reviews`, and mobile table clipping on `/projects` and `/admin`.

### Overall Recommendation
Preserve all existing Supabase/RBAC/worker business logic and perform a structured UI/UX modernization centered on:
1. Enforcing a unified, accessible semantic `StatusBadge` system across every page (especially `Test Run`, `QA Review`, `Review Queue`, and `Dashboard`).
2. Replacing monolithic vertical pages with a **collapsible sidebar** + **tabbed workspaces** for both `/projects/[projectId]` and `/admin`.
3. Converting `/dashboard` into a role-aware operational overview (live projects, runs, and pending reviews) with collapsible onboarding help.
4. Streamlining the unified `Workbook & Test Cases` page (collapsing the dropzone after upload, consolidating duplicate filters, moving secondary row actions into a `⋯` menu, and fixing primary CTA hierarchy).
5. Fixing evidence rendering, timestamp/timezone consistency, `<title>` metadata, and tablet/mobile table responsiveness.

---

## 2. Application Pages Inspected

| Page Name | Route | Intended Purpose | Inspection Status | Main Observations |
| :--- | :--- | :--- | :--- | :--- |
| **Root Redirect** | `/` | Redirects entry traffic to dashboard | **Inspected (Live)** | Redirects immediately to `/dashboard` (or `/login` if unauthenticated). |
| **Login** | `/login` | Authenticate users into the workbench | **Inspected (Live — Desktop & Mobile)** | Clean glassmorphic card and working error alert (`Sign-In Failed`), but `← Return to Workbench` is a dead-end redirect loop, `Auth Connected` leaks technical jargon, and there is no password recovery / access help text. |
| **Dashboard** | `/dashboard` | Main landing page and operational overview | **Inspected (Live — Desktop, Tablet, Mobile)** | Static hero + 5-step onboarding guide + Test Result Guide only; zero live workspace data; orphan 5th step card; muted gray `Failed`/`Execution error` badges; mobile navbar crushes brand to `"QA ..."`. |
| **Projects Listing** | `/projects` (`?scope=shared`, Admin `All Projects`) | Browse, filter, and open projects | **Inspected (Live — Admin, QA Senior, QA, Tablet, Mobile)** | Admin gets 3 tabs (`All Projects` [34], `Created by Me`, `Shared with Me`); competing bright mint CTAs (`Create Project` & `Apply Filters`); inconsistent olive/gold project link color; sparse metadata; severe mobile table clipping. |
| **Create Project** | `/projects/new` | Create a new project and add initial members | **Inspected (Live)** | Clean fields, but full-width card leaves ~55% empty right void; `Project name` lacks `*` required cue/placeholder; no inline `Cancel` button. |
| **Project Details** | `/projects/[projectId]` (`test1` empty + `Golden` populated) | Central hub for progress, access, token usage, activity, and QA reviews | **Inspected (Live — Desktop, Tablet, Mobile)** | `preprod` unified header CTA to `Workbook & Test Cases`; still stacks 8 cards with duplicate `Review History` + `QA Reviews and Certifications` and `Project Access` + `Manage Project Access`; mixes local (`3:25 PM`) and UTC (`7:13 AM`) timestamps on the same screen; `Send Project to QA Senior` buried at bottom. |
| **Workbook & Test Cases** | `/projects/[projectId]/upload` *(and `/cases` redirect)* | Unified Excel upload, client-side preview, versioned test case management, preparation, and run execution | **Inspected (Live — Empty, Loaded Excel, Admin Populated, QA Owner Populated, Mobile)** | `/cases` now redirects here in `preprod`. Strong client-side KPIs, `RecordDetailDialog`, and `encrypted credential` badges. Issues: expanded dropzone duplicates `ImportSummaryBar` after upload; duplicate workbook pills + dropdown with `All (12)` vs 11 count mismatch; 5 owner actions wrap onto 2 crowded lines; inverted CTA hierarchy (`Run All Ready Cases` muted); no warning banner on `Certified` projects; leaks `apps/worker/.env` in copy. |
| **Test Case Version History** | `/projects/[projectId]/cases/[caseId]` (`WEB-002`) | Inspect case versions, vaulted credentials, and change history | **Inspected (Live)** | Clean credential vault banner (`2 vaulted`) and masked `••••••••` passwords. Generic `<title>` (`QA Automation Workbench`) and timestamp lacks timezone label. |
| **Execution Run & Results** | `/projects/[projectId]/runs/[runId]` (`Golden`) | Monitor run status, inspect per-case outcomes, screenshots, and download workbook | **Inspected (Live — Collapsed & Expanded Evidence)** | **Blank dark-teal screenshot thumbnail** (`Attempt 1 · PASS`) with no preview or fallback; monochrome KPI cards and plain-text accordion rows; no search/filter, duration, or `Expand All`; generic `<title>`. |
| **QA Review & Certification** | `/projects/[projectId]/reviews/[reviewId]` (`Golden` Certified + `New Test Project` Pending) | Review submitted cases, claim/approve/return, and print/save PDF certification | **Inspected (Live — Admin Certified & QA Senior Pending)** | Clear summary metadata and `Print or Save PDF`, but **`Execution error: 1` renders in plain white text** indistinguishable from `Passed` rows; orphan 7th KPI card (`Not yet tested: 0`); `Claim Review` buried below 16 rows; `View Run Evidence` links do not deep-link to specific cases; generic `<title>`. |
| **Review Queue** | `/reviews` | Queue of pending submissions for QA Senior / QA Manager | **Inspected (Live — QA Senior)** | Accessible to QA Senior (1 pending item); redirects `QA`/Admin to `/projects`. **Navbar auth hydration flash** briefly shows `Login` while signed in; sparse table lacks `Submitted by` and pass/fail summary; plain white `Awaiting review` text; generic `<title>`. |
| **Admin Dashboard & Management** | `/admin` | System KPIs, AI token usage & cost, employee accounts, invites, audit logs, system health | **Inspected (Live — Desktop, Tablet, Mobile)** | Complete RBAC & diagnostics coverage, but **~3,400px monolithic single page** (9 stacked sections, no tabs); raw 36-char UUIDs and `Qa Case Retired` casing in Audit Logs; mixed Title Case vs. ALL CAPS headers and UTC vs. local dates; no search/filter/pagination on Employees or Audit Logs; **severe Tablet & Mobile table clipping**. |
| **Standalone Upload** | `/upload` | Project-picker entry point to workbook upload | **Inspected (Live)** | Orphaned route not linked in top nav; redundant 2-step project dropdown + button; inconsistent `← Back to Dashboard` arrow icon. |
| **Settings** | `/settings` | View account/role details, update display name, switch theme, change password | **Inspected (Live)** | Clean 3-card layout, but empty `Display name` lacks placeholder/hint; ~55% empty right void; password form omits upfront policy requirements. |
| **History (Legacy Route)** | `/history` | Legacy run history route | **Verified Redirect** | Unconditionally redirects to `/projects` (`src/app/(workbench)/history/page.tsx`). |
| **Account Setup / Set Password** | `/auth/confirm/setup`, `/set-password` | Complete invited account setup | **Not Live-Inspected** | Requires live invite/recovery email token; out of scope for read-only audit. |
| **QA Manager Queue & Release Controls** | `/reviews` & `/reviews/[id]` (as `qa_manager`) | Final QA Manager certification/release workflow | **Not Live-Inspected** | Account provided as QA Manager (`jehiel.feruell0@gmail.com`) currently has role `QA`; actual `QA Manager` account (`jehiel.feruelo@concentrix.com`) rejected the provided password (see Section 12). |

---

## 3. Existing User Workflows (RBAC End-to-End Assessment)

### RBAC Role Access Matrix (Observed Live)

| Role | Account Inspected | Top Navigation Items | `/admin` | `/reviews` | `/projects` Tabs | Key Capabilities Observed |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Admin** | `ryanchristian.robles@concentrix.com` | `Dashboard`, `Projects`, `Admin` | Allowed | Redirects to `/projects` *(QA role is `QA`)* | `All Projects` (34), `Created by Me`, `Shared with Me` | System KPIs, AI usage/costs, employee invite/role/activation management, audit logs, system diagnostics, view all projects |
| **QA Senior** | `dejesusharoldken@gmail.com` | `Dashboard`, `Projects`, **`Review Queue`** | Redirects to `/dashboard` | Allowed (`Review Queue`) | `Created by Me` (3), `Shared with Me` | Triage pending QA submissions, open review detail, claim review, inspect run evidence, print/save PDF |
| **QA (Project Owner)** | `fritzharold.bautista@concentrix.com` | `Dashboard`, `Projects` | Redirects to `/dashboard` | Redirects to `/projects` | `Created by Me` (18), `Shared with Me` | Full project ownership, upload Excel, add/edit/retire/delete cases, prepare & run automation, assign QA Senior, submit for review |
| **QA (Standard)** | `jehiel.feruell0@gmail.com` | `Dashboard`, `Projects` | Redirects to `/dashboard` | Redirects to `/projects` | `Created by Me` (1), `Shared with Me` | Create projects, upload/preview workbooks, manage owned projects |

### A. QA Tester / Project Owner Workflow
1. **Login (`/login`) → Dashboard (`/dashboard`):** User signs in and lands on a static onboarding guide with no recent projects or runs.
2. **Projects (`/projects` → `/projects/[projectId]`):** User navigates to Projects, opens a project (e.g., `Golden`), and sees an 8-card vertical hub.
3. **Unified `Workbook & Test Cases` (`/projects/[projectId]/upload`):**
   - *Good `preprod` improvement:* Clicking **`Workbook & Test Cases`** opens one unified workspace (and `/cases` redirects here), eliminating the older split between `/cases` and `/upload`.
   - *Client-side upload (`QA_Automation_Golden_Input_v1.xlsx`):* Dropping a file parses immediately in-browser, showing `ImportSummaryBar`, `ValidationPanel`, `TestCasePreviewTable`, `RecordDetailDialog`, `Prepare Test Cases`, and auto-extracted `QA Allowed Origins`.
   - *Remaining friction:* After file selection, the full 260px dropzone stays expanded above `ImportSummaryBar` (duplicating `Replace File`), and on populated projects the workbook pills duplicate the `All Excel files` dropdown while showing mismatched counts (`All (12)` vs. 11 active rows). Owner row actions (`Version History`, `Edit`, `Run Case`, `Retire`, `Delete`) wrap tightly onto 2 lines, and `Run All Ready Cases (11)` is styled as a muted outline button while `Choose File` and `New Custom Test Case` get bright mint primary fills.
4. **Execution Results & Evidence (`/projects/[projectId]/runs/[runId]`):**
   - From `Project Activity` → `Open Test Run`, the user views 6 monochrome KPIs and 12 expandable case rows. Expanding `WEB-002` reveals attempt details and a **blank dark-teal screenshot thumbnail** with no image preview or error fallback. Downloading the result workbook is placed inside the `Results` column of `Project Activity` on the Project Details page rather than highlighted prominently in the Test Run header.
5. **QA Handoff (`/projects/[projectId]`):**
   - User assigns a QA Senior in `Project Progress` (top of page) and must scroll ~2,000px past `Review History`, `Token Usage`, `Project Activity`, `QA Reviews and Certifications`, and `Manage Project Access` to reach `Send Project to QA Senior` at the bottom.

### B. QA Senior Review Workflow
1. **Review Queue (`/reviews`):** QA Senior clicks `Review Queue` in the top bar (experiencing a brief `Login` button hydration flash) and sees a minimal 4-column table (`Project`, `Status`, `Submitted`, `Review`) with no pass/fail summary or submitter info.
2. **Review Detail (`/projects/[projectId]/reviews/[reviewId]`):** QA Senior opens `New Test Project` (16 cases: `15 Passed`, `1 Execution error`). Because `Execution error` renders in **plain white text** identical to `Passed`, the failing case (`UAT-FM-003`) blends into the table. To begin reviewing, the senior must scroll past all 16 rows to find `Claim Review` at the bottom with no explanation of what claiming does. Clicking `View Run Evidence` on any case opens the top of `/runs/[runId]` without jumping to that case.

---

## 4. Administrator Workflow

Inspected live as **Admin** (`ryanchristian.robles@concentrix.com`) across desktop, tablet, and mobile viewports:

### What Works Well
- **Clean RBAC Enforcement:** Non-admin roles cannot see the `Admin` nav link and are redirected to `/dashboard` if they visit `/admin`.
- **Self-Protection Guardrails:** On `Employee Accounts`, the signed-in admin's own row (`You`) disables `Make Admin` / `Deactivate` controls to prevent self-lockout.
- **Comprehensive Operational Visibility:** Combines account counts (`8`), projects (`34`), runs (`78`), AI token consumption (`16,365`), estimated USD cost (`$0.003546`), employee role controls (System Role + separate QA Role dropdowns), audit trail, and live worker/Chromium health diagnostics (`Playwright Worker: Unavailable`, `Chromium Browser: Missing Binary`).

### Administrator Usability Problems
1. **Extreme Vertical Monolith (~3,400px tall):** All 9 admin sections (`KPIs`, `Usage by AI Activity`, `Usage by Project`, `AI Usage History`, `RBAC Active` banner, `Invite Employee`, `Employee Accounts`, `Recent Audit Logs`, `System Overview`) are stacked on a single scrolling page with only one anchor jump (`Manage Employees`).
2. **Unreadable Audit Log Targets & Casing:** `Recent Audit Logs` prints raw 36-character UUIDs (`f1a2bb39-6883-4e25-b68b-c036d71403e8`) in `TARGET` instead of clickable project/user/case names, and formats actions as `Qa Case Retired` / `Qa Review Release`.
3. **Inconsistent Table Formatting on the Same Page:** Top 3 AI usage tables use Title Case headers and `Dec 10, 2026, 12:16 AM` (UTC); `Employee Accounts` and `Recent Audit Logs` use ALL CAPS headers (`EMPLOYEE`, `ACTION`) and `12/11/2026, 3:27:17 PM` (no timezone).
4. **No Search, Filter, or Pagination on Key Admin Tables:** `Employee Accounts`, `AI Usage History`, and `Recent Audit Logs` lack search/filtering, which will degrade rapidly as employees and audit events scale.
5. **Broken Tablet & Mobile Layouts:** At `768×1024`, `Employee Accounts` clips `Make Admin` / `Deactivate` buttons in half; at `390×844`, all three AI usage tables clip token and cost columns off-screen (`$0.`).
6. **No Role Context in Navbar:** Admin users see only their truncated email (`ryanchristian.robles@co...`) with no `Admin` badge, making multi-role testing or switching ambiguous.

---

## 5. Page-by-Page UI/UX Assessment

### 5.1 Login (`/login`)
- **Purpose:** Authenticate users into the workbench.
- **Works Well:** Clean glassmorphic card, good input contrast, working password visibility toggle, clean error alert (`Sign-In Failed: Invalid email or password.`), and solid mobile responsiveness (`390×844`).
- **Problems:**
  - `← Return to Workbench` links to `/dashboard`, which redirects immediately back to `/login` when signed out (dead-end loop).
  - `Auth Connected` badge exposes backend/infra jargon to end users.
  - No "Forgot password?" link or "Need access? Contact your QA Administrator" guidance.
- **Recommendations:**
  - **High:** Remove the dead-end `← Return to Workbench` button when unauthenticated.
  - **Medium:** Remove the `Auth Connected` badge and add concise access/password-reset guidance beneath the submit button.

### 5.2 Dashboard (`/dashboard`)
- **Purpose:** Main landing page and operational overview.
- **Works Well:** Clean dark-teal aesthetic, clear `Open Projects` CTA, and readable 5-step onboarding copy for first-time users.
- **Problems:**
  - Zero live operational data (no recent projects, active runs, pass/fail KPIs, or pending reviews for QA Senior/Manager).
  - Orphan 5th card in the 2-column onboarding grid leaves a large empty void on row 3.
  - `TEST RESULT GUIDE` uses nearly identical muted gray pills for `Failed`, `Blocked`, `Execution error`, and `Skipped`.
  - On mobile (`390px`), navbar brand crushes to `"QA ..."` and decorative hero swirl overlaps white text.
- **Recommendations:**
  - **High:** Surface role-aware live widgets at the top (Recent Projects, Recent Runs, Pending Reviews for Seniors/Managers, Quick Actions) and make "How It Works & Test Guide" collapsible.
  - **High:** Fix semantic badge colors (`Failed` / `Execution error` in red/rose, `Passed` in green/emerald, `Flaky` in amber).
  - **Medium:** Fix the 5-step grid imbalance and mobile hero background contrast.

### 5.3 Projects Listing (`/projects`)
- **Purpose:** Browse, filter, and open projects (with Admin `All Projects` tab).
- **Works Well:** Clear segmented tabs (`All Projects` for Admin, `Created by Me`, `Shared with Me`), UTC date filters, and pagination (`Page 1 of 4`).
- **Problems:**
  - Both `Create Project` and `Apply Filters` use bright mint primary fill (competing CTAs).
  - Project names use muted olive/gold text that clashes with the mint/cyan accent system and lack an explicit `Open` button.
  - Redundant `Owner` dropdown on `Created by Me`.
  - Sparse 3–4 column table lacks case count, last run status, and review stage.
  - Severe horizontal clipping at mobile `390px`.
- **Recommendations:**
  - **High:** Demote `Apply Filters` to a secondary/outline button and convert the mobile table into stacked project cards at `<640px`.
  - **Medium:** Standardize project links to the primary accent color, hide `Owner` on `Created by Me`, and add `Cases`, `Last Run`, and `Review Stage` columns.

### 5.4 Create Project (`/projects/new`)
- **Purpose:** Create a new project and add initial members.
- **Works Well:** Simple 3-field form with clear email-search helper text.
- **Problems:** Full-width card (~1080px) leaves ~55% empty void on the right; `Project name` lacks `*` required cue/placeholder; no inline `Cancel` button.
- **Recommendations:** **Medium:** Constrain card to `max-w-2xl`, add `*` + realistic placeholder, and place a secondary `Cancel` button next to `Create Project`.

### 5.5 Project Details (`/projects/[projectId]`)
- **Purpose:** Central hub for project progress, review history, details, access, token usage, activity, and certifications.
- **Works Well:** `preprod` merged the two confusing header buttons into one `Workbook & Test Cases` CTA; `Project Progress` stepper (`QA` → `QA Senior` → `QA Manager` → `Certified`) clearly shows governance status.
- **Problems:**
  - 8 stacked cards repeat Reviews (`Review History` + `QA Reviews and Certifications`) and Access (`Project Access` + `Manage Project Access`).
  - **8-hour timestamp/timezone clash on the same screen:** `Review History` shows local time (`12/11/2026, 3:25:07 PM`) while `Project Activity` and `QA Reviews and Certifications` show UTC (`Dec 11, 2026, 7:13 AM`).
  - `Send Project to QA Senior` sits ~2,000px below `Assign QA Senior` at the bottom footer; `Assigned QA Senior Unassigned` lacks visual separation/badge styling.
  - `Download Workbook` is tucked under `12 passed · 0 failed` inside the `Results` column instead of the `Details` / Actions column.
  - Unexplained count mismatch (`11 of 11 active cases passed` vs. `Cases: 12` in run history due to a retired case).
- **Recommendations:**
  - **Critical:** Reorganize `/projects/[projectId]` into persistent project tabs (`Overview`, `Workbook & Test Cases`, `Runs & History`, `Reviews`, `Members & Access`), merge duplicate cards, and co-locate `Assign QA Senior` + `Send Project to QA Senior` in `Project Progress`.
  - **High:** Standardize all timestamps to one format + explicit timezone across the entire app, and move `Download Workbook` into the Actions column.

### 5.6 Unified `Workbook & Test Cases` (`/projects/[projectId]/upload`)
- **Purpose:** Upload Excel/CSV workbooks, preview/validate rows, manage versioned test cases, prepare plans, and execute browser automation.
- **Works Well:** Unifying `/cases` and `/upload` in `preprod` simplifies project navigation; fast client-side parsing with 4-column readiness KPIs; `RecordDetailDialog` (`WEB-004`) has a clean 2×2 layout; `encrypted credential` pills and auto-extracted `QA Allowed Origins` are genuinely useful.
- **Problems:**
  - **After Excel upload:** Full 260px dropzone stays expanded directly above `ImportSummaryBar` (repeating filename and a second `Replace File` button), and 3 bright mint CTAs compete on screen.
  - **Populated project view (Admin & QA Owner):** Duplicate workbook filters (`Workbooks in project:` pills AND `All Excel files` dropdown); count mismatch (`All (12)` while only 11 active rows display); identical muted teal color for `Ready for preparation` and `Passed` pills.
  - **QA Owner row actions:** 5 buttons (`Version History`, `Edit`, `Run Case`, `Retire`, `Delete`) wrap onto 2 crowded lines, placing destructive red `Delete` directly beneath `Version History`.
  - **Inverted primary CTA hierarchy:** `Choose File` and `New Custom Test Case` are bright mint, while `Run All Ready Cases (11)` is muted outline.
  - **No `Certified` lock/warning banner:** Certified projects (`Golden`) allow `Edit`, `Retire`, `Delete`, and new uploads with zero warning that modifications invalidate/change a certified suite.
  - **Preview table & copy issues:** `TestCasePreviewTable` lacks search/status filtering and wraps URLs mid-word (`inventor` / `y.html`); `QA Allowed Origins` sits below `Prepare Test Cases` and leaks `apps/worker/.env`; select-all checkbox stacks above `Select` (`[ ]\nSelect`); `RecordDetailDialog` has a bright white native OS scrollbar on dark mode.
- **Recommendations:**
  - **Critical:** Collapse the dropzone into `ImportSummaryBar` once a file is loaded; remove the duplicate `All Excel files` dropdown; fix active vs. retired count badges; move `Version History`, `Retire`, and `Delete` into a `⋯` row action menu; add a prominent warning banner when editing a `Certified` project.
  - **High:** Elevate `Prepare Test Cases` / `Run All Ready Cases` as the primary CTA when ready cases exist; differentiate `Passed` (green) from `Ready for preparation` (teal/blue); add search + readiness filters to `TestCasePreviewTable` and fix URL wrapping.
  - **Medium:** Move `QA Allowed Origins` into a collapsible "Execution Settings" section above the run trigger, remove `apps/worker/.env` from copy, fix inline `[ ] Select` alignment, and style dark-mode scrollbars.

### 5.7 Test Case Version History (`/projects/[projectId]/cases/[caseId]`)
- **Purpose:** View case version history, steps, and vaulted credentials.
- **Works Well:** Clear `2 vaulted` credential banner and properly masked `••••••••` passwords in Test Data and Steps.
- **Problems:** Generic browser `<title>` (`QA Automation Workbench`) and `Saved` timestamp lacks timezone label.
- **Recommendations:** **Medium:** Add route-specific `<title>` (`WEB-002 Version History | QA Automation Workbench`) and explicit timezone formatting.

### 5.8 Execution Run & Results (`/projects/[projectId]/runs/[runId]`)
- **Purpose:** Inspect execution status, per-case outcomes, attempt evidence/screenshots, and export results.
- **Works Well:** Clean collapsible per-case accordions with attempt breakdown.
- **Problems:**
  - **Blank screenshot thumbnail (`Attempt 1 · PASS`):** Renders as an empty dark-teal rectangle with no image preview and no "Screenshot unavailable" fallback state.
  - **Monochrome KPIs & plain-text rows:** All 6 KPI cards (`Passed 12`, `Failed 0`, etc.) and all 12 accordion headers lack semantic colors/badges, duration, search/status filtering, or `Expand All / Collapse All`.
  - Generic `<title>` (`QA Automation Workbench`).
- **Recommendations:**
  - **Critical:** Fix screenshot thumbnail loading/preview and render a clear fallback state + error reason when evidence cannot be loaded.
  - **High:** Apply semantic color badges to KPIs and case rows, add status filter pills (`All`, `Failed`, `Error`, `Passed`) + `Expand All`, surface `Download Workbook` prominently in the run header, and set page `<title>`.

### 5.9 Review Queue (`/reviews`) & QA Review Detail (`/projects/[projectId]/reviews/[reviewId]`)
- **Purpose:** Triage pending project submissions and certify or return test suites.
- **Works Well:** Clear certification summary (`Submitted`, `Senior decision recorded`, `Released by`), `Print or Save PDF`, and per-case evidence links.
- **Problems:**
  - **Critical failure visibility bug:** On `New Test Project`, `Execution error: 1` (KPI card) and `UAT-FM-003` (`Execution error` cell) render in **plain white text**, visually identical to the 15 `Passed` rows.
  - **Navbar auth hydration flash:** `/reviews` briefly renders a `Login` link next to `Review Queue` while authenticated.
  - **Orphan 7th KPI card:** `Not yet tested: 0` wraps alone onto row 2.
  - **Buried `Claim Review` CTA:** Positioned at the very bottom below all 16 rows with no helper copy explaining the claim → approve/return workflow.
  - **Non-deep-linking evidence links:** All `View Run Evidence` links open the top of `/runs/[runId]` instead of scrolling to/expanding the corresponding case.
  - Sparse `/reviews` table (missing `Submitted by`, pass/fail summary, and badge styling for `Awaiting review`) and generic `<title>` on both routes.
- **Recommendations:**
  - **Critical:** Style `Execution error` and `Failed` with high-contrast red/rose badges and icons in both KPI cards and table rows, and sort/highlight non-passing cases at the top of the review table (or add a "Non-passing only" filter).
  - **High:** Fix the navbar auth hydration flash, move `Claim Review` (with brief workflow explanation) into a prominent sticky/top review action bar, and deep-link `View Run Evidence` via `#caseId` / `?case=WEB-001`.
  - **Medium:** Rebalance the 7-KPI grid, add `Submitted by` + `Pass/Fail Summary` to `/reviews`, and add page `<title>` metadata.

### 5.10 Admin Dashboard (`/admin`)
- **Purpose:** System-wide monitoring, AI token/cost tracking, employee/role management, audit logging, and system health.
- **Works Well:** Comprehensive data, self-lockout protection on `You`, separate System Role and QA Role controls, clear worker/Chromium health diagnostics.
- **Problems:** ~3,400px single-page monolith; raw UUIDs and `Qa Case Retired` casing in Audit Logs; mixed header casing and date formats; no search/filter/pagination on Employees or Audit Logs; severe Tablet & Mobile table clipping.
- **Recommendations:**
  - **High:** Split `/admin` into clean tabs (`Overview & AI Usage`, `Employee Accounts`, `Audit Logs`, `System Health`), add search/filter/pagination, replace raw UUIDs with readable names/links, fix `QA` casing, standardize headers/timestamps, and add responsive mobile card views or horizontal scroll containers.

### 5.11 Standalone Upload (`/upload`) & Settings (`/settings`)
- **Problems:** `/upload` is an unlinked orphaned route with a 2-step project picker and inconsistent `←` arrow icon. `/settings` has wide ~55% empty right voids, no `Display name` placeholder/explanation, and no upfront password policy rules.
- **Recommendations:** **Medium:** Remove or fold `/upload` into a quick action modal on `/dashboard` & `/projects`; constrain `/settings` cards to `max-w-2xl` with placeholder and password policy helper text.

---

## 6. Navigation and Information Architecture

### Current Structure Problems
- Top horizontal navbar only shows 2–3 items (`Dashboard`, `Projects`, plus `Admin` or `Review Queue`), omits any visible **current role badge**, and suffers an auth hydration flash on `/reviews`.
- Inside projects and inside `/admin`, navigation breaks down into giant vertical scroll pages (8–9 stacked cards) with ad-hoc anchor links (`Manage Access`, `Manage Employees`) and inconsistent back buttons.
- `/history` and `/upload` remain as legacy/orphaned top-level routes.

### Recommended Information Architecture
Adopt a **collapsible left sidebar** with a clear **role badge** in the user footer, paired with **persistent sub-tabs** inside Projects and Admin:

#### Workspace Section (All Authenticated Users)
1. **Dashboard** (`/dashboard`) — Role-aware live overview (Recent Projects, Recent Runs, Pending Reviews for Seniors/Managers, Quick Actions, collapsible Onboarding Guide).
2. **Projects** (`/projects`) — Owned, Shared, and (for Admin) All Projects with health columns.
   - *Persistent Project Sub-Tabs (`/projects/[projectId]/*`):*
     - **Overview** (`Project Progress` with co-located `Assign QA Senior` & `Send to QA Senior`, details, compact token summary)
     - **Workbook & Test Cases** (Unified Excel upload, preview, versioned suite, preparation & execution)
     - **Runs & History** (`Project Activity`, execution runs, evidence screenshots, downloadable workbooks)
     - **Reviews** (Consolidated `Review History` + `QA Reviews and Certifications`)
     - **Members & Access** (Consolidated `Project Access` + `Manage Project Access`)
3. **Executions / History** *(Optional global view replacing the `/history` redirect)* — Cross-project recent automation runs.
4. **Review Queue** (`/reviews` — *visible only to `QA Senior` and `QA Manager`*) — Dedicated review inbox with unread/pending count badge.

#### Administration Section (Visually Separated Sidebar Group — `Admin` Role Only)
Split `/admin` into 4 focused tabs or sub-routes:
1. **Overview & AI Usage** — 6 KPI cards + `Usage by AI Activity`, `Usage by Project`, `AI Usage History` (with search/date filter).
2. **Employee Accounts** — Invite Employee drawer/card + searchable Employee Directory with System Role, QA Role, and activation controls.
3. **Audit Logs** — Searchable, paginated audit trail with human-readable target names/links.
4. **System Health** — Connection, Playwright Worker, Chromium Binary, and Auth/RBAC diagnostics.

*Impact:* Strictly navigation and presentation refactoring; preserves 100% of existing API routes, Supabase RLS policies, RBAC rules, and worker architecture.

---

## 7. Top UI/UX Problems (Prioritized)

| Priority | Issue | Affected Page(s) | Why It Is a Problem | Recommended Improvement |
| :--- | :--- | :--- | :--- | :--- |
| **Critical** | **Failures (`Execution error` / `Failed`) render in plain white text or muted gray** | `/projects/[id]/reviews/[id]`, `/projects/[id]/runs/[id]`, `/dashboard`, `/reviews` | Reviewers can easily miss failing/errored cases (`UAT-FM-003`) during QA certification when errors look visually identical to `Passed` rows. | Build a single semantic `StatusBadge` system (Red/Rose for `Failed`/`Execution error`, Green for `Passed`/`Certified`, Amber for `Flaky`/`Pending`) and highlight non-passing rows first. |
| **Critical** | **Blank screenshot thumbnail in Test Run evidence** | `/projects/[id]/runs/[id]` | QA testers and reviewers cannot visually verify execution evidence (`Attempt 1 · PASS` renders an empty dark rectangle with no fallback). | Fix evidence thumbnail rendering/signed URL loading and display a clear fallback/retry state if an image is missing. |
| **Critical** | **Severe vertical sprawl, duplicated cards, and disconnected actions** | `/projects/[id]`, `/admin` | 8–9 stacked sections (~2,300–3,400px tall) duplicate Reviews/Access on Projects, bury `Send Project to QA Senior` and `Claim Review` at the bottom, and overwhelm Admins. | Introduce persistent tabs inside `/projects/[projectId]` and `/admin`; merge duplicate cards; place `Send to QA Senior` and `Claim Review` at the top of their respective workflows. |
| **Critical** | **Crowded owner actions, duplicate filters, count mismatch & missing `Certified` warning** | `/projects/[id]/upload` | 5 row actions wrap onto 2 lines (red `Delete` right below `Version History`), expanded dropzone duplicates `ImportSummaryBar`, `All (12)` mismatches 11 visible rows, and `Certified` suites have no edit/delete warning. | Collapse dropzone after upload, remove duplicate `All Excel files` dropdown, fix active/retired counts, move secondary row actions into a `⋯` menu, and show a `Certified` warning banner. |
| **High** | **Severe Tablet & Mobile table clipping and navbar brand truncation** | `/admin` (Tablet & Mobile), `/projects` (Mobile), `/dashboard` (Mobile) | Admin `Make Admin`/`Deactivate` buttons clip in half at `768px`; AI cost & project columns clip off-screen at `390px`; navbar brand crushes to `"QA ..."`. | Add mobile card layouts (or clear horizontal scroll wrappers) for data tables and move theme toggle/user email into the mobile drawer. |
| **High** | **Static, non-actionable `/dashboard`** | `/dashboard` | Returning users across all roles see zero live projects, runs, or pending reviews and must click away immediately. | Replace hero-first static layout with role-aware live workspace widgets and make "How It Works & Test Guide" collapsible. |
| **High** | **8-hour Local vs. UTC timestamp clash on the same screen** | `/projects/[id]`, `/admin`, `/cases/[id]` | `Review History` shows local time (`3:25 PM`) while `Project Activity` shows UTC (`7:13 AM`) on the same page, causing timeline confusion. | Standardize all timestamps app-wide to one consistent format (user local time with explicit timezone abbreviation, or UTC everywhere with `UTC` label). |
| **High** | **Navbar auth hydration flash (`Login` button while signed in) & no role indicator** | `/reviews`, Global Header | Showing `Login` while authenticated undermines trust; omitting a role badge makes RBAC context unclear. | Gate unauthenticated nav items until session hydration resolves and display a compact role pill (`Admin`, `QA Senior`, `QA Manager`, `QA`) in the user menu/sidebar. |
| **High** | **Dead-end `← Return to Workbench` button & infra jargon on `/login`** | `/login` | Clicking `← Return to Workbench` loops back to `/login`; `Auth Connected` confuses end users. | Remove the dead-end button and technical badge; add password-recovery / admin-contact helper text. |
| **High** | **Raw UUIDs, inconsistent casing, and missing search/filters in Admin** | `/admin` | `Recent Audit Logs` shows 36-char UUIDs and `Qa Case Retired`; `Employee Accounts` and `Audit Logs` cannot be searched or filtered. | Resolve entity names/links in audit logs, normalize `QA` acronym casing, unify table header casing, and add search/filter/pagination. |
| **Medium** | **Competing primary buttons, inverted CTA hierarchy & inconsistent link colors** | `/projects`, `/projects/[id]/upload`, `/admin` | `Apply Filters` competes with `Create Project`; `Run All Ready Cases (11)` is muted while `New Custom Test Case` is bright mint; olive/gold links clash with mint accent. | Reserve bright mint strictly for the single primary action per view and standardize clickable link colors. |
| **Medium** | **Non-deep-linking `View Run Evidence`, orphan 7th KPI card & missing `<title>` tags** | `/reviews`, `/reviews/[id]`, `/runs/[id]`, `/cases/[id]` | Reviewers must manually locate a case inside `/runs/[runId]`; `Not yet tested: 0` sits alone on row 2; 4+ routes share generic `QA Automation Workbench` tab title. | Support `#caseId` deep-linking into `/runs/[runId]`, rebalance the 7-card grid, and define route-specific `<title>` metadata. |
| **Medium** | **Leaked internal repo path, unbalanced form widths & orphaned `/upload` route** | `/projects/[id]/upload`, `/projects/new`, `/settings`, `/upload` | Copy mentions `apps/worker/.env`; single-column forms leave ~55% empty right void; `/upload` is unlinked from nav. | Rewrite copy in plain QA language, constrain form cards to `max-w-2xl`, and integrate/remove `/upload`. |
| **Low** | **Dark-mode native white modal scrollbar & minor alignment polish** | `/projects/[id]/upload` (`RecordDetailDialog`, header checkbox), `/projects/[id]` | White OS scrollbar jars on dark modal; `[ ]\nSelect` wraps awkwardly; `Assigned QA Senior Unassigned` lacks separator/badge. | Style dark scrollbars, align `[ ] Select` inline, and render `Unassigned` as a muted pill badge. |

---

## 8. Recommended Modernization Direction

Design the future redesign around **clarity, scannability, and role awareness** appropriate for an internal enterprise QA platform:

1. **Strict Action Hierarchy:** One unmistakable primary CTA per screen (bright mint fill); secondary utilities (`Apply Filters`, `Replace File`, `Print or Save PDF`, navigation links) use outline/ghost styling; destructive actions (`Delete`, `Deactivate`) are isolated in overflow menus or confirmation dialogs.
2. **Unified Semantic Status System:** One shared `StatusBadge` component with icon + accessible contrast across all 14+ views (`Passed`/`Certified` green, `Failed`/`Execution error`/`Invalid` red/rose, `Flaky`/`Needs Clarification`/`Awaiting review` amber, `Running`/`In review` cyan, `Blocked`/`Skipped`/`Retired` distinct neutral/orange).
3. **Predictable Enterprise Shell:** Collapsible left sidebar (Workspace + Admin-only section) + top breadcrumb trail (`Projects / Golden / Test Run`) + consistent page header (`Title`, `1-line description`, `Actions`) + clean tabbed sub-navigation inside Projects and Admin.
4. **Consistent Data Formatting:** One global timestamp formatter (with explicit timezone), uniform table header casing, human-readable audit log targets, and `max-w-2xl` constraints on single-column forms.
5. **Restrained Visual Polish:** Remove overlapping mobile decorative swirls, style dark-mode scrollbars, and prioritize high-density scannability over decorative effects.

---

## 9. Workflow Improvement Recommendations

1. **Make the Unified `Workbook & Test Cases` Flow Linear & Safe:**
   - Collapse the dropzone after file upload into a single compact file bar (`QA_Automation_Golden_Input_v1.xlsx · 16.6 KB · [Replace File]`).
   - Remove the redundant `All Excel files` dropdown and sync workbook pill counts with active/retired filters.
   - Add a sticky/prominent action bar elevating `Prepare Test Cases` / `Run All Ready Cases` as the primary CTA, and move `Version History`, `Retire`, and `Delete` into a `⋯` row menu.
   - Display a clear warning banner on `Certified` projects before allowing edits, retirements, or deletions.
2. **Accelerate QA Senior / Manager Reviews:**
   - Add `Submitted by` and `Pass/Fail Summary` (`15 passed · 1 error`) directly in `/reviews` so seniors can prioritize broken submissions immediately.
   - Place `Claim Review` (and Approve/Return/Release controls) in a top sticky review bar with brief 1-line guidance, surface non-passing cases at the top of the table, and deep-link `View Run Evidence` directly to the matching case accordion.
3. **Keep Project Handoff Together:**
   - Co-locate `Assign QA Senior`, readiness summary, and `Send Project to QA Senior` inside `Project Progress` on the Project `Overview` tab.
4. **Surface Live Activity on `/dashboard`:**
   - Give QA Testers quick access to their recent projects and runs, QA Seniors/Managers a direct "Pending Reviews" widget, and Admins a compact system/worker health alert when `Playwright Worker` or `Chromium` needs attention.

---

## 10. Responsive Design Assessment

| Viewport | Inspected Pages | Summary of Observations |
| :--- | :--- | :--- |
| **Desktop (`1440×900`)** | All accessible pages across Admin, QA Senior, QA Owner, QA Standard, plus `/login` and loaded Excel upload | Clean base rendering and zero console errors. Main issues are extreme vertical page lengths (`/admin` ~3,400px, `/projects/[id]` ~2,300px), under-constrained single-column forms (`/projects/new`, `/settings`), crowded 2-line owner row actions on `/upload`, and expanded dropzone pushing `Prepare Test Cases` below the fold. |
| **Tablet (`768×1024`)** | `/dashboard`, `/projects`, `/projects/[id]`, `/admin` | `/dashboard`, `/projects`, and `/projects/[id]` adapt cleanly (hamburger nav, 2-col grids, single-column stacking). **However, `/admin` fails on tablet:** `Employee Accounts` clips the `ACTIONS` column (`Make Admin` / `Deactivate` buttons are cut in half horizontally). |
| **Mobile (`390×844`)** | `/login`, `/dashboard`, `/projects`, `/projects/[id]`, `/projects/[id]/upload`, `/admin` | `/login` adapts cleanly. **Major mobile issues on data pages:**<br>1. `/admin` heavily clips `Usage by AI Activity`, `Usage by Project`, and `AI Usage History` (`Estimated Cost` cut off as `$0.`, token columns hidden).<br>2. `/projects` clips `Access`, `Owner`, and `Created (UTC)` off-screen.<br>3. `/dashboard` navbar crushes the brand title to `"QA ..."` and overlaps hero swirl behind white text.<br>4. `/projects/[id]` requires ~2,300px of vertical scrolling to reach `Send Project to QA Senior`. |

---

## 11. Recommended Implementation Roadmap

### Phase 1: Critical Usability, Status Clarity & Navigation Structure
- Implement a unified semantic `StatusBadge` system (red/rose for `Failed`/`Execution error`, green for `Passed`/`Certified`, amber for `Flaky`/`Awaiting review`) across `QA Review`, `Test Run`, `Review Queue`, `Workbook & Test Cases`, and `Dashboard`.
- Fix blank screenshot thumbnails in `/projects/[id]/runs/[runId]` with proper preview and fallback error states.
- Introduce a collapsible sidebar (Workspace + Admin-only section) with visible role badge, fix the `/reviews` navbar `Login` hydration flash, and remove the dead-end `← Return to Workbench` link on `/login`.
- Split `/projects/[id]` and `/admin` into persistent tabs, merge duplicate Review/Access cards, and move `Send Project to QA Senior` and `Claim Review` to top-of-workflow action bars.

### Phase 2: Page Layout, Consistency & Data Hygiene
- Convert `/dashboard` into a role-aware live operational overview with a collapsible onboarding guide.
- Standardize timestamps/timezones across all pages, unify table header casing, resolve raw UUIDs to readable names in `Recent Audit Logs`, fix `QA` casing (`QA Case Retired`), and add route-specific `<title>` metadata.
- Enforce button/link hierarchy (demote `Apply Filters`, elevate `Run All Ready Cases` / `Prepare Test Cases`, unify link accent colors) and constrain single-column forms (`/projects/new`, `/settings`) to `max-w-2xl`.

### Phase 3: Workflow & Power-User Improvements
- Streamline `/projects/[id]/upload`: collapse dropzone after upload, remove duplicate `All Excel files` dropdown, sync active/retired pill counts, move secondary owner actions into a `⋯` menu, add search/readiness filters to `TestCasePreviewTable`, and add a `Certified` project warning banner.
- Enhance `/reviews` and `/runs/[runId]` with `Submitted by` + pass/fail triage columns, case deep-linking (`#caseId`), `Expand All`, and prominent `Download Workbook` placement.
- Add search, filtering, and pagination to Admin `Employee Accounts`, `AI Usage History`, and `Recent Audit Logs`; remove internal `apps/worker/.env` copy and clean up orphaned `/upload` & `/history` routes.

### Phase 4: Responsive Refinement & Final Polish
- Convert clipped tables (`/admin` Employee Accounts & AI Usage tables, `/projects`, `TestCasePreviewTable`) into responsive card lists or clearly indicated horizontal scroll containers at tablet/mobile widths.
- Move secondary mobile navbar controls into the mobile drawer so the brand title never truncates to `"QA ..."`, and fix mobile hero text contrast on `/dashboard`.
- Polish dark-mode modal scrollbars (`RecordDetailDialog`), inline `[ ] Select` checkbox alignment, orphan KPI grids (5-step dashboard, 7-KPI review summary), and `Unassigned` badge styling.

---

## 12. Items Requiring Clarification

1. **QA Manager Account Discrepancy:** `jehiel.feruell0@gmail.com` was listed as `QA Manager` in the provided credentials, but in `/admin` → `Employee Accounts` it currently has QA role **`QA`**, while **`jehiel.feruelo@concentrix.com`** holds the **`QA Manager`** role (and returned `Invalid email or password` with the provided password). As a result, the QA Manager-specific queue (`QA Manager Queue`) and final Release/Certification action controls were not live-inspected.
2. **Invite & Password Setup Screens (`/auth/confirm/setup`, `/set-password`):** Not live-inspected because they require an active invite/recovery token.
3. **Live Post-Conversion & Execution Modals:** `ConversionResultsPanel`, `AutomationProgressModal`, `TwoFactorModal`, and `ZendeskOAuthModal` were not triggered during this read-only audit to avoid calling OpenAI, mutating data, or invoking the Playwright worker (which `/admin` → `System Overview` currently reports as `Playwright Worker: Unavailable` / `Chromium Browser: Missing Binary`).
4. **Certified Suite Mutability Policy:** Confirm whether `Edit`, `Retire`, `Delete`, and new Excel uploads on a `Certified` project (`Golden`) are intentionally allowed (e.g., to start a new revision cycle with a warning banner) or should be locked until a new cycle is explicitly started.
5. **Screenshot Evidence Storage on `Golden` Run:** Confirm whether the blank screenshot thumbnail in `WEB-002` (`Attempt 1 · PASS`) is due to missing/expired R2 evidence objects in the local environment or a frontend rendering bug.

---

## 13. Screenshot References

All **32 live screenshots** captured from `http://localhost:3000` are saved in [`docs/reports/audit-screenshots/`](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots):

### Authentication & Landing
1. **Login — Desktop:** [18-login-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/18-login-desktop.png)
2. **Login — Mobile:** [19-login-mobile.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/19-login-mobile.png)
3. **Dashboard — Desktop:** [01-dashboard-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/01-dashboard-desktop.png)
4. **Dashboard — Tablet:** [11-dashboard-tablet.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/11-dashboard-tablet.png)
5. **Dashboard — Mobile:** [12-dashboard-mobile.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/12-dashboard-mobile.png)

### Projects & Settings
6. **Projects Listing (QA Standard) — Desktop:** [02-projects-list-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/02-projects-list-desktop.png)
7. **Projects Listing (Admin — All Projects) — Desktop:** [23-projects-admin-all-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/23-projects-admin-all-desktop.png)
8. **Projects Listing — Tablet:** [13-projects-tablet.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/13-projects-tablet.png)
9. **Projects Listing — Mobile:** [14-projects-mobile.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/14-projects-mobile.png)
10. **Create Project (`/projects/new`) — Desktop:** [03-projects-new-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/03-projects-new-desktop.png)
11. **Project Details (Empty Project `test1`) — Desktop:** [04-project-detail-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/04-project-detail-desktop.png)
12. **Project Details (Populated Certified Project `Golden`) — Desktop:** [24-project-detail-populated-golden-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/24-project-detail-populated-golden-desktop.png)
13. **Project Details — Tablet:** [15-project-detail-tablet.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/15-project-detail-tablet.png)
14. **Project Details — Mobile:** [16-project-detail-mobile.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/16-project-detail-mobile.png)
15. **Settings (`/settings`) — Desktop:** [10-settings-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/10-settings-desktop.png)

### Workbook Upload, Unified Test Cases & Version History
16. **Pre-Merge Test Cases (`/cases` — historical baseline):** [05-project-cases-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/05-project-cases-desktop.png)
17. **Workbook Upload — Empty State:** [06-project-upload-empty-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/06-project-upload-empty-desktop.png)
18. **Workbook Upload — Loaded `QA_Automation_Golden_Input_v1.xlsx`:** [07-project-upload-loaded-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/07-project-upload-loaded-desktop.png)
19. **Workbook Upload — Record Detail Dialog (`WEB-004`):** [08-project-upload-record-dialog-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/08-project-upload-record-dialog-desktop.png)
20. **Workbook Upload — Mobile:** [17-project-upload-mobile.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/17-project-upload-mobile.png)
21. **Standalone Upload Picker (`/upload`):** [09-standalone-upload-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/09-standalone-upload-desktop.png)
22. **Unified `Workbook & Test Cases` (`Golden` — Admin View):** [25-project-workbook-cases-admin-golden-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/25-project-workbook-cases-admin-golden-desktop.png)
23. **Unified `Workbook & Test Cases` (`Golden` — QA Owner View):** [32-qa-owner-workbook-cases-golden-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/32-qa-owner-workbook-cases-golden-desktop.png)
24. **Case Version History (`WEB-002` with Vaulted Credentials):** [26-case-version-history-web002-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/26-case-version-history-web002-desktop.png)

### Execution Results, Evidence & QA Reviews
25. **Test Run Results (`Golden` — Collapsed):** [27-test-run-results-golden-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/27-test-run-results-golden-desktop.png)
26. **Test Run Evidence (`WEB-002` Expanded — Blank Thumbnail):** [28-test-run-evidence-web002-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/28-test-run-evidence-web002-desktop.png)
27. **QA Review — Certified (`Golden`):** [29-qa-review-certified-golden-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/29-qa-review-certified-golden-desktop.png)
28. **QA Senior — Review Queue (`/reviews`):** [30-qa-senior-review-queue-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/30-qa-senior-review-queue-desktop.png)
29. **QA Senior — Pending Review Detail (`New Test Project` with `Execution error`):** [31-qa-senior-pending-review-detail-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/31-qa-senior-pending-review-detail-desktop.png)

### Administration (`/admin`)
30. **Admin Dashboard — Desktop:** [20-admin-dashboard-desktop.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/20-admin-dashboard-desktop.png)
31. **Admin Dashboard — Tablet (`Employee Accounts` clipping):** [21-admin-dashboard-tablet.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/21-admin-dashboard-tablet.png)
32. **Admin Dashboard — Mobile (AI Usage tables clipping):** [22-admin-dashboard-mobile.png](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Internal-Automation/docs/reports/audit-screenshots/22-admin-dashboard-mobile.png)
