# Playwright Automation Workbench

## Versioned QA workflow

Open a project and choose **Test Cases** to create cases, import an `.xlsx`, edit versions, and run selected cases. Open **Project Activity** to return to a background run or review its workbook and evidence. The separate workbook preview route still supports the original Excel-first workflow.

1. Apply the SQL migrations in [`supabase/migrations`](supabase/migrations) in order. The project review migration installs the Unretire function, and `20261210000005_require_assigned_qa_senior.sql` enables one-step reviewer assignment and requires an eligible QA Senior before project submission.
2. In **Admin → Employee Management**, assign the **QA Senior** and **QA Manager** roles separately from system admin access. Add reviewers to the projects they review.
3. Run the Next.js application and start `npm run dev:worker` from the repo root in a separate terminal. Install Playwright Chromium on the worker host. The worker uses process environment variables first, then `apps/worker/.env`, then root `.env.local` and `.env`. Use the same Supabase project as the app. Set `QA_ALLOWED_ORIGINS` to the exact QA target origins and `QA_ALLOW_REPEAT=1` to authorize retries. `npm run dev:worker -- --check` checks configuration, Chromium, and the Supabase connection without claiming a run. For hosted use, keep the worker running as a separate Node process.
4. Use the configured test account or `QA_STORAGE_STATE` on the worker host for browser authentication. For Zendesk API requests that require OAuth, configure the worker's server-only `QA_ZENDESK_OAUTH_TOKEN`. A live verification prompt is answered from the run page within two minutes. The worker stores the response encrypted until it is consumed or expires.
5. On the project page, use **Send Project to QA Senior** to submit all active current case versions together. An owner or Admin can assign a QA Senior from the project. When the project is unassigned, eligible project seniors can claim the review. A handoff with non-passing cases requires confirmation. Project Progress shows the current stage and Review History shows who sent, approved, or returned a review and why.

**Semantics and reports.** Browser comparisons use the selected matching method on text, value, and URL assertions. Set `QA_SEMANTIC_VALIDATION=1` with worker-side `OPENAI_API_KEY` and `OPENAI_MODEL` to enable semantic comparisons on redacted observations. Inconclusive comparisons require manual review. Use **Print or Save PDF** from a QA review or certification. Keeping a test case's login dependency group consistent lets the worker block later dependent cases after a 2FA failure while leaving independent cases eligible to run.

**Retention.** Operational logs expire after 90 days. The running queue worker prunes expired records, and databases with `pg_cron` also schedule a daily purge. This policy applies to operational logs. Audit history, certifications, workbooks, and screenshot evidence are retained separately.

Frontend foundation for an Excel-driven QA automation workbench that will eventually parse test workbooks, execute Playwright browser steps against a configured **Zendesk** target website, classify outcomes, review run history, and export updated Excel result workbooks.

> **Current Milestone (Task 1):** Project foundation, folder structure, global design system, reusable UI primitives, typed service boundaries, and minimal route-group shells only. Real Playwright execution, Zendesk browser authentication, Excel parsing, dashboard analytics, and run history workflows are **deferred to subsequent tasks**.

---

## Important Architectural Distinction: Zendesk

- **Zendesk is the target website under test**, not an API integration.
- Do **not** build a Zendesk REST/GraphQL API client, ticket-management module, or API write-back workflow.
- Future Playwright workers will interact with the configured Zendesk web application solely through authorized browser UI actions.
- Target browser authentication remains **configurable** (`TargetAuthStrategy` in `src/types/automation.ts`); no authentication method is hard-coded or implemented in Task 1, and no credentials or session tokens may be stored in client code, browser storage, or `NEXT_PUBLIC_*` environment variables.

---

## Technology Stack

- **Framework:** Next.js (App Router)
- **Language:** TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`)
- **Styling:** Tailwind CSS v4 with centralized CSS custom properties
- **UI Primitives:** shadcn/ui-aligned components built on Radix UI primitives + CVA
- **Icons:** Lucide React
- **Deferred Libraries (Not Installed in Task 1):** Zod, SheetJS (`xlsx`), Recharts, Playwright runner

---

## Getting Started

### Prerequisites

- Node.js 20+ and npm

### Installation

```bash
npm install
```

Copy `.env.example` to `.env.local` if you want to customize local non-secret configuration:

```bash
cp .env.example .env.local
```

### Development Server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) (the root route `/` redirects to `/dashboard`).

### Verification Commands

```bash
npm run lint
npm run typecheck
npm run build
```

---

```powershell
npm run build:api
```
## Upload-to-Automation Workflow

In **Projects**, create a named project or open one you already have access to. Add teammates by their existing workbench email addresses, then select **Upload Workbook**. Run the server-side pipeline and review the generated plans. **Proceed with Automation** converts eligible instructions, executes approved browser cases, and writes the results into a new workbook. Open the project to review its activity, download results, and check token usage.

Browser execution uses the exact HTTP(S) origins configured in `QA_ALLOWED_ORIGINS` and requires `QA_ALLOW_REPEAT=1` when repeated test actions are authorized. A case that passes on the first attempt stops immediately. An assertion failure can trigger up to three retries, and a pass after a retry is marked `FLAKY`. A browser error stops the case as `CANNOT RUN`. Captured screenshots are available in the test run results and exported workbook.

---

## Visual Theme & Asset Requirement

The design system is built around a deep midnight-teal and emerald palette accented sparingly with luminous gold:

- **Midnight background:** `#071714` (`--bg-midnight`)
- **Deep background:** `#050E0C` (`--bg-deep`)
- **Elevated surface:** `#12231F` (`--surface-elevated`)
- **Secondary surface:** `#172D26` (`--surface-secondary`)
- **Emerald accent:** `#10382F` (`--accent-emerald`)
- **Border:** `#31443D` (`--border-subtle`)
- **Primary / light gold:** `#D9B45B` / `#E8CB83` (`--gold-primary`, `--gold-light`)
- **Semantic status tokens:** `PASS`, `FAIL`, `FLAKY`, `CANNOT_RUN`, `RUNNING`, `COMPLETED`, `FAILED`, `QUEUED` (always paired with text labels and icons, never color alone)

### Hero Background Asset

- Expected location: `public/images/background-hero.webp`
- Used by `.workbench-hero-bg` in `src/app/globals.css` for the login layout (`src/app/login/layout.tsx`) and dashboard hero banner (`src/features/dashboard/workbench-overview.tsx`), layered beneath a dark gradient overlay for readable contrast.
- Dense tables, forms, logs, and dialogs use solid dark-teal surfaces rather than the background image.
- **Note:** No background image file was accessible in the repository environment during Task 1; place the supplied hero image at `public/images/background-hero.webp` so it renders without changing any code.

---

## Project Structure

```text
playwright-automation-workbench/
├── public/
│   └── images/                 # Place background-hero.webp here
├── src/
│   ├── app/
│   │   ├── (workbench)/        # Shared workbench shell route group
│   │   │   ├── dashboard/      # Minimal Task 1 foundation overview
│   │   │   ├── upload/         # Route stub for future Excel upload task
│   │   │   ├── history/        # Route stub for future run history & [runId]
│   │   │   └── layout.tsx
│   │   ├── login/              # Separate unauthenticated layout & route stub
│   │   ├── layout.tsx          # Root metadata, dark theme, tooltip provider
│   │   ├── page.tsx            # Redirects / -> /dashboard
│   │   └── globals.css         # Design tokens, hero background, reduced-motion
│   ├── components/
│   │   ├── layout/             # WorkbenchShell, PageContainer, PageHeader
│   │   └── ui/                 # Button, IconButton, Card, Badge, StatusBadge,
│   │                           # Input, Label, Select, Dialog, Alert, Progress,
│   │                           # Skeleton, Tooltip
│   ├── features/
│   │   ├── dashboard/          # Task 1 foundation overview component
│   │   ├── upload/             # Reserved for Excel upload & SheetJS parsing
│   │   ├── execution/          # Reserved for simulated & future worker runner
│   │   ├── history/            # Reserved for run history & result exports
│   │   └── auth/               # Reserved for demo login & auth config UI
│   ├── services/               # Typed service interfaces (Workbook, Execution,
│   │                           # RunHistory, AuthConfig)
│   ├── mocks/                  # Reserved for future seeded data & scenarios
│   ├── types/                  # Shared domain models (TestCase, AutomationRun, etc.)
│   └── lib/                    # cn(), constants, status metadata, safe env config
├── .env.example
├── components.json
├── eslint.config.mjs
├── next.config.ts
├── postcss.config.mjs
└── tsconfig.json
<<<<<<< HEAD
>>>>>>> origin/ryan
=======
>>>>>>> pre-prod
```

---

## Current Scope vs. Future Milestones

### Implemented in Task 1
- Next.js App Router + strict TypeScript + Tailwind CSS v4 setup
- Centralized theme tokens, semantic status tokens, reduced-motion support, and `.workbench-hero-bg` utility
- Reusable UI primitives under `src/components/ui/`
- Route groups `(workbench)` and `login` with minimal layout shells and route placeholders
- Domain types (`src/types/`) and typed service contracts (`src/services/`)

### Deferred to Later Tasks
1. **Workbench Navigation & Demo Auth:** Full sidebar navigation, breadcrumbs, demo login form, and target auth strategy selector.
2. **Excel Upload & Validation:** SheetJS (`xlsx`) parsing, schema validation with Zod, test case preview, and selection controls.
3. **Simulated Execution Runner:** Mock step execution clearly marked as simulated, progress streaming, and outcome classification.
4. **Dashboard & Run History:** Metrics, charts (Recharts), run filters, detailed observation logs, and Excel result workbook export.
5. **Server-Side Playwright Worker:** Real out-of-browser Playwright execution against the configured Zendesk target URL using the selected authentication strategy.
