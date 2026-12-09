# QA Internal Automation

An internal Excel-driven QA automation workbench built with Next.js, Supabase, Playwright, and an npm workspace worker. It imports `.xlsx` test workbooks, separates the cases into pipeline classifications, converts approved instructions, executes browser actions against authorized origins, writes outcomes back into a result workbook, and exposes run history and administration through a protected web UI.

The browser target is the configured website under test (including Zendesk). The system does not provide a Zendesk REST API integration or ticket-management workflow.

## Implemented Features

- Supabase email/password authentication with server-side session checks.
- Active-user and administrator access control.
- Administrator pages for inviting users, changing roles/status, and reviewing audit logs.
- `.xlsx` upload with a 10 MB limit and user-scoped workbook ownership.
- Workbook pipeline processing and test-case readiness classification.
- Deterministic-first instruction conversion, with optional OpenAI-assisted clarification/planning.
- Playwright browser execution with approved-origin restrictions and execution guards.
- Three-attempt classification for `PASS`, `FAIL`, `FLAKY`, and `CANNOT RUN`.
- Screenshots embedded in result workbooks and execution JSON reports.
- Run history, run detail, and downloadable result workbooks.
- System status checks for Supabase, worker configuration, OpenAI, and browser execution settings.
- Row Level Security (RLS), profile-role protection, append-only audit logging, and secure admin bootstrap.

## Technology Stack

### Web Application

- Next.js 16 App Router
- React 19
- TypeScript 6
- Tailwind CSS 4
- Radix UI
- shadcn/ui-style components
- CVA and `tailwind-merge`
- Lucide React
- Supabase SSR and Supabase JavaScript
- SheetJS (`xlsx`) for route-level workbook parsing

### Automation Worker

- Node.js ES modules
- TypeScript 7
- Playwright
- Zod 4
- ExcelJS
- OpenAI SDK
- AWS SDK for S3-compatible object storage
- `dotenv`
- `tsx`

### Data and Infrastructure

- Supabase Auth
- Supabase PostgreSQL
- Supabase Row Level Security
- Local Supabase CLI configuration
- npm workspaces
- Microsoft Excel `.xlsx` artifacts

## Repository Layout

```text
QA-Internal-Automation/
├── src/
│   ├── app/
│   │   ├── (workbench)/       # Dashboard, upload, history, settings, and admin UI
│   │   ├── api/               # Authenticated Next.js API routes
│   │   ├── auth/              # Auth callback routes
│   │   ├── login/             # Login UI
│   │   └── set-password/      # Invited-user password setup
│   ├── components/
│   │   ├── layout/            # Shared workbench shell components
│   │   └── ui/                # Reusable Radix/CVA UI primitives
│   ├── features/              # Dashboard, upload, history, auth, admin, settings
│   ├── lib/
│   │   ├── supabase/          # Browser, SSR, admin, and API auth helpers
│   │   └── env.ts             # Public and server-only configuration helpers
│   ├── services/              # Domain, upload, history, auth, and admin services
│   ├── types/                 # Shared application types
│   └── proxy.ts               # Route and session proxy
├── apps/
│   ├── api/                   # Standalone Next.js API workspace
│   └── worker/                # Playwright, conversion, pipeline, and Excel worker
├── packages/
│   └── shared/                # Shared workspace package entry
├── public/                    # Fonts and UI images
├── supabase/
│   ├── migrations/            # PostgreSQL schema, grants, RLS, and triggers
│   ├── config.jsonc           # Local Supabase configuration
│   └── DATABASE.md            # Database and security documentation
└── package-lock.json
```

## End-to-End Workflow

1. An authenticated user uploads an `.xlsx` workbook.
2. The Next.js API verifies ownership and starts a user-scoped execution run.
3. The worker's pipeline parses and normalizes the workbook:
   - already-passed cases are skipped,
   - eligible cases move to readiness/planning,
   - incomplete or unsupported cases require manual review.
4. Eligible instructions are converted into Playwright plans.
5. The browser runner validates the plan, approved origins, repeat policy, and required capabilities.
6. Playwright runs supported instructions in a fresh browser context and captures optional screenshots.
7. ExcelJS writes results back into a copy of the uploaded workbook.
8. The API records run/case/screenshot metadata in Supabase and serves the result workbook for download.

## Integrations

### Supabase

Supabase provides authentication, PostgreSQL persistence, RLS, user profiles, invitations, admin operations, run history, audit logs, and server-side user enforcement.

The initial migration creates:

- `profiles`
- `workbooks`
- `execution_runs`
- `execution_case_results`
- `execution_screenshots`
- `audit_logs`

See [supabase/DATABASE.md](./supabase/DATABASE.md) for ownership rules, grants, RLS policies, role escalation protections, and first-administrator setup.

### OpenAI

The worker can use the OpenAI SDK for assisted conversion and planning. The default conversion processor is deterministic-first and can fall back to assisted mode according to `CONVERSION_AI_MODE`.

OpenAI configuration is server/worker-only:

- `OPENAI_API_KEY`
- `OPENAI_MODEL`

### Playwright

The worker executes browser actions and assertions through Playwright Chromium. Browser actions include navigation, clicking, typing, selecting, and waiting. Assertions include text, value, visible, URL, and rendered-message checks.

Execution is blocked unless:

- `QA_ALLOW_REPEAT=1` is explicitly enabled,
- at least one approved HTTP(S) origin is configured,
- the instruction starts with navigation,
- every navigation URL belongs to an approved origin,
- the instruction is a supported, fully unblocked Playwright plan.

### Excel

The web route and worker use different workbook libraries for different responsibilities:

- `xlsx` reads workbook data and extracts target URL hints on the Next.js route.
- `ExcelJS` prepares, updates, and writes result workbooks in the worker.
- Screenshots are embedded in the result workbook during writeback.

### Target Browser Applications

Browser automation targets are authorized by origin rather than by a vendor-specific API client. Zendesk or other applications are reached only through the Playwright browser UI. Any Zendesk credentials or session state must remain outside browser/client storage and outside `NEXT_PUBLIC_*` variables.

### Cloudflare R2 / S3-Compatible Storage

The database schema and documentation reserve object keys for uploaded workbooks and screenshots. The worker also declares AWS SDK dependencies for S3-compatible storage. No active R2 bucket operations or R2 credential configuration are currently implemented in the source routes, so local artifact storage is the currently active implementation.

## Installed Dependencies

### Root Web Workspace

**Runtime**

- `next` 16.5.0
- `react` 19.3.1
- `react-dom` 19.3.1
- `@supabase/ssr` 0.12.7
- `@supabase/supabase-js` 2.120.0
- `xlsx` 0.18.5
- `lucide-react` 1.86.0
- `@radix-ui/react-dialog`
- `@radix-ui/react-label`
- `@radix-ui/react-progress`
- `@radix-ui/react-select`
- `@radix-ui/react-slot`
- `@radix-ui/react-tooltip`
- `class-variance-authority`
- `clsx`
- `tailwind-merge`

**Development**

- `typescript` 6.0.3
- `eslint` 9.39.5
- `eslint-config-next` 16.5.0
- `tailwindcss` 4.3.5
- `@tailwindcss/postcss`
- React and Node type packages

### Automation Worker Workspace

- `playwright` 1.65.2
- `zod` 4.6.7
- `exceljs` 4.4.0
- `openai` 7.69.0
- `dotenv` 18.0.10
- `@aws-sdk/client-s3` 3.1184.0
- `@aws-sdk/s3-request-presigner` 3.1184.0
- `@supabase/supabase-js` 2.120.0
- `tsx` 4.23.15
- `typescript` 7.0.2

### Standalone API Workspace

- `next` 16.5.0
- `react` 19.3.1
- `react-dom` 19.3.1
- `typescript` 5
- `eslint` 10
- `eslint-config-next` 16.5.0

The `@playwright-automation/shared` workspace exists as a package entry but has no external dependencies.

## Getting Started

### Prerequisites

- Node.js 20 or later
- npm
- A Supabase project or a local Supabase CLI environment
- Chromium/Playwright browser support
- OpenAI credentials only when assisted conversion is enabled

Install dependencies:

```powershell
npm install
```

Install the Playwright browser if it is not already available:

```powershell
npx playwright install chromium
```

### Supabase Setup

1. Start local Supabase or configure a hosted project.
2. Apply `supabase/migrations/20261208000001_initial_schema.sql`.
3. Disable public signup in hosted Supabase Auth if only invited employees may access the application.
4. Create the first administrator using the secure bootstrap procedure in [supabase/DATABASE.md](./supabase/DATABASE.md).

## Environment Variables

Create the required local environment files. Do not commit secrets.

### Root Web Application

```dotenv
NEXT_PUBLIC_APP_NAME=QA Automation Workbench
NEXT_PUBLIC_APP_URL=http://localhost:3000
APP_URL=http://localhost:3000

NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
SUPABASE_SECRET_KEY=your-server-secret-key

NEXT_PUBLIC_EXECUTION_MODE=playwright-worker
NEXT_PUBLIC_AUTH_API_BASE_URL=
NEXT_PUBLIC_AUTH_IDENTIFIER_MODE=email
```

- `NEXT_PUBLIC_SUPABASE_URL` is required.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` is required.
- `SUPABASE_SECRET_KEY` is server-only and must never be exposed through a browser bundle.
- `NEXT_PUBLIC_EXECUTION_MODE` supports `simulated` or `playwright-worker`.

### Worker

Configure `apps/worker/.env` or process environment variables:

```dotenv
CONVERSION_AI_MODE=assisted
CONVERSION_BROWSER_MODE=legacy
CONVERSION_STRICT_QUALIFIERS=true

OPENAI_API_KEY=your-openai-key
OPENAI_MODEL=your-model

QA_ALLOWED_ORIGINS=https://example.zendesk.com
QA_ALLOW_REPEAT=1
QA_HEADLESS=true
QA_ACTION_TIMEOUT_MS=15000
QA_ASSERTION_TIMEOUT_MS=10000
QA_CAPTURE_OBSERVED_TEXT=0
QA_STORAGE_STATE=
```

| Variable | Purpose |
| --- | --- |
| `CONVERSION_AI_MODE` | Enables, assists, or disables OpenAI conversion modes. |
| `CONVERSION_BROWSER_MODE` | Controls browser-conversion behavior. |
| `CONVERSION_STRICT_QUALIFIERS` | Enforces strict qualifier handling during conversion. |
| `OPENAI_API_KEY` | Server/worker OpenAI credential. |
| `OPENAI_MODEL` | OpenAI model used for assisted planning. |
| `QA_ALLOWED_ORIGINS` | Comma-separated approved HTTP(S) origins. |
| `QA_ALLOW_REPEAT` | Must equal `1` before repeated browser actions are allowed. |
| `QA_HEADLESS` | Set to `false` for a visible browser. |
| `QA_ACTION_TIMEOUT_MS` | Browser action timeout; valid range is 100–120000 ms. |
| `QA_ASSERTION_TIMEOUT_MS` | Assertion timeout; valid range is 100–120000 ms. |
| `QA_CAPTURE_OBSERVED_TEXT` | Set to `1` to capture observed text evidence. |
| `QA_STORAGE_STATE` | Optional Playwright storage-state JSON path. |

Never put `SUPABASE_SECRET_KEY`, OpenAI credentials, browser storage state, or target credentials in `NEXT_PUBLIC_*` variables.

## Development Commands

Start the web application:

```powershell
npm run dev
```

Open `http://localhost:3000`.

Start the standalone API workspace:

```powershell
npm run dev:api
```

Start the worker in watch mode:

```powershell
npm run dev:worker
```

Build and start:

```powershell
npm run build
npm run start
```

Build the API workspace:

<<<<<<< HEAD
```powershell
npm run build:api
=======
## Upload-to-Automation Workflow

In **Projects**, create a named project or open one you already have access to. Add teammates by their existing workbench email addresses, then select **Upload Workbook**. Run the server-side pipeline and review the generated plans. **Proceed with Automation** converts eligible instructions, executes approved browser cases, and writes the results into a new workbook. Open the project to review its activity, download results, and check token usage.

Browser execution remains guarded by worker configuration. Set `QA_ALLOWED_ORIGINS` to the exact authorized HTTP(S) origins used by the tests. The worker also requires `QA_ALLOW_REPEAT=1` before it will perform its three-attempt execution policy; enable this only when repeated test actions are authorized in the target environment. Missing or invalid settings are reported as `CANNOT RUN` outcomes rather than bypassed.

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
>>>>>>> origin/ryan
```

## Worker CLI Commands

Pipeline only:

```powershell
npm run pipeline --workspace=apps/worker -- <input.xlsx> <output-directory>
```

Conversion only:

```powershell
npm run conversion --workspace=apps/worker -- <input.xlsx> <output-directory>
```

Full workflow:

```powershell
npm run workflow --workspace=apps/worker -- run <input.xlsx> <output-directory>
```

Build and run the worker:

```powershell
npm run build --workspace=apps/worker
npm run start --workspace=apps/worker
```

## Verification Commands

Lint the repository:

```powershell
npm run lint
```

Run TypeScript checking:

```powershell
npm run typecheck
```

Run the root Node test suite:

```powershell
npm run test
```

Run worker execution and Excel update tests:

```powershell
npm run test:execution --workspace=apps/worker
```

Run an individual worker test file:

```powershell
npx tsx --test apps/worker/src/execution/tests/results.test.ts
```

## API Surface

| Route | Purpose |
| --- | --- |
| `POST /api/conversions` | Upload and convert a workbook for preview |
| `POST /api/automation` | Start an authenticated browser automation run |
| `GET /api/automation/[runId]/workbook` | Download an owned result workbook |
| `GET /api/system/status` | Inspect non-secret system and worker readiness |
| `GET /api/admin/users` | List users for administrators |
| `POST /api/admin/users/invite` | Invite an employee |
| `PATCH /api/admin/users/[userId]` | Update role or active status |
| `POST /api/admin/users/[userId]/resend-invite` | Resend an invitation |
| `GET /api/admin/audit-logs` | Review administrative audit entries |

## Security and Execution Boundaries

- Supabase RLS is the primary database isolation boundary.
- API routes require authenticated users and validate workbook/run ownership.
- Admin routes verify active administrator status before privileged operations.
- Public signup should be disabled for hosted internal deployments.
- Privileged profile fields cannot be changed through normal client SQL updates.
- Audit logs are append-only through the service role.
- Worker navigation is restricted to exact approved origins.
- Repeated browser execution requires explicit opt-in.
- Raw Playwright logs and sensitive input values are not returned in user-facing errors.
- Temporary uploads and local worker artifacts should run on a private, non-public worker host.

## Current Limitations

- Local files under `apps/worker/artifacts/` are the active artifact implementation; R2/S3 uploads are declared but not connected to the API routes.
- Browser authentication should be supplied through an authorized storage state or target-specific environment setup; credentials are not managed by the web UI.
- Conversation/hybrid execution plans are not implemented by the browser adapter.
- The standalone API workspace is separate and currently provides its own minimal Next.js setup; primary application routes live in the root Next.js application.
