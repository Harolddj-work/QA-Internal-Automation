# QA Automation Workbench

An internal workbench for turning spreadsheet-based QA cases into repeatable browser tests and collecting the evidence needed for release certification. A project holds the case library, execution history, review decisions, and certification record. The workbench supports web UI tests, including Zendesk scenarios.

## Using the workbench

| Workspace | What you can do |
| --- | --- |
| Dashboard (`/dashboard`) | See project and execution summaries, recent activity, and shortcuts into the QA workflow. |
| Projects (`/projects`) | Create a named project, browse projects you own or that are shared with you, and filter Active and Certified projects. Project owners and administrators can manage membership. The project workspace links to workbook import, test cases, run evidence, and review history. |
| Workbook & Test Cases (`/upload` and project pages) | Preview worksheets, detect and map columns, and inspect validation issues. Save Excel cases to a project, edit them as versions, or retire, restore, and delete cases where permitted. Filter by workbook, sheet, or status and prepare or run individual cases or a selection. |
| History (`/history` and project run pages) | Browse runs and inspect per-case outcomes, attempts, and available screenshots. Classify failures where permitted and download the results workbook from the run or project activity. |
| Review Queue (`/reviews`) | QA Seniors review assigned submissions. QA Managers see approved projects awaiting a release decision. |
| Certified Projects (`/certified`) | QA Managers can browse completed certifications and open the printable release record. |
| Administration (`/admin`) | Administrators use Overview, Users, Invitations, AI Usage, and Audit Logs to monitor the system, manage accounts and QA roles, send or resend invitations, and review recorded activity. |
| Settings (`/settings`) | Update your username, password, and appearance preferences. |

### Import, prepare, and run test cases

1. Create or open a project and add any collaborators. Open **Workbook & Test Cases** and choose the project that will own the cases and their results.
2. Preview an `.xlsx`, `.xls`, or `.csv` file up to 10 MiB. Check the selected worksheet and header mapping. The preview expects **Test Case Title**, **Test Steps**, and **Expected Result**, and recognizes common aliases such as **Test Scenario** and **Expected Output**. A test case ID is recommended. For a sample workbook, see [Golden Input](apps/worker/QA_Automation_Golden_Input_v1.xlsx).
3. Use `.xlsx` to save cases to the project library or to prepare and run an uploaded workbook. A project import can target a worksheet or process the workbook's applicable sheets. The library tracks source workbook, worksheet, row, and case version. Reimporting the same source can update existing cases.
4. Prepare the selected cases and resolve any readiness issues. Preparation reports cases that are ready, need clarification or credential review, are skipped or unsupported, or have validation or conversion errors. Run the cases from the library. When a test requires interactive two-factor authentication, the progress dialog accepts the verification code.
5. Open the run to inspect the results and evidence. QA case outcomes are `PASS`, `FAIL`, `FLAKY`, `ERROR`, `SKIPPED`, and `BLOCKED`. Review snapshots use `NOT_RUN` for cases without an outcome on their current version.

### Review and certify a project

1. Assign an active QA Senior other than the submitter. Submit the project to capture a snapshot of all active cases and their current results. Confirm the submission explicitly if any case has yet to pass.
2. Submission places the project in the assigned Senior's review queue. The Senior can return it to QA with a note or sign the approval and forward it to a QA Manager. Forwarding unrun cases requires an explanation.
3. The Manager can return the review to the Senior with a note or sign the certification. Failed, blocked, and errored cases must be resolved before certification. Flaky, skipped, and unrun cases require individual exception reasons. A release with any of those exceptions is recorded as **Certified with exceptions**.
4. The certified review provides a printable A4 release record. The system blocks resubmission of certified projects. Review decisions check the submitted revision to prevent concurrent updates from overwriting a newer decision.

The account role (`user` or `admin`) controls workbench administration. The QA role (`qa`, `qa_senior`, or `qa_manager`) controls review and certification. Project membership and reviewer assignment control access to project cases and evidence.

## How the system is implemented

| Location | Responsibility |
| --- | --- |
| [`src/app`](src/app) and [`src/proxy.ts`](src/proxy.ts) | Next.js App Router pages and internal route handlers. Supabase Auth supplies the session, and Proxy and server-side guards enforce sign-in and first-password setup. |
| [`src/modules`](src/modules) | Feature code for auth, dashboard, projects, workbooks, test cases, automation, reviews, certification, and administration. |
| [`src/infrastructure`](src/infrastructure), [`src/config`](src/config), and [`src/shared`](src/shared) | Supabase clients, access guards, credential encryption, environment configuration, and shared UI and types. |
| [`apps/worker`](apps/worker) | Node.js workspace for workbook normalization, instruction conversion, Playwright Chromium execution, screenshots, Excel writeback, and queue polling. |
| [`supabase/migrations`](supabase/migrations) | PostgreSQL schema, row-level security, role and membership checks, workflow functions, and QA evidence bucket. |
| [`apps/api`](apps/api) and [`packages/shared`](packages/shared) | Additional npm workspaces. The running workbench's API lives under [`src/app/api`](src/app/api). |

The root app uses Next.js 16, React 19, TypeScript, and Tailwind CSS v4. Supabase provides Auth, PostgreSQL, and Storage.

### Execution paths

- **Saved case runs.** The project QA endpoint snapshots the selected case versions into a Supabase job and runs it in-process through the worker's shared workflow. This is the path used by the case-library Run actions.
- **Queued runs.** The standalone worker polls Supabase for available jobs, claims a lease, and syncs progress and verification challenges through the database. It runs the shared workflow, uploads evidence, and commits results against the lease.
- **Workbook endpoints.** `/api/conversions` prepares an uploaded workbook and `/api/automation` runs it directly. These handlers call worker CLI commands on a local Node.js host and use in-process execution on Vercel.

The worker normalizes Excel rows and converts eligible cases into validated Playwright instructions. Supported steps can be converted deterministically. Assisted conversion can use OpenAI for eligible cases, and optional semantic validation can help assess observed results. The workflow records per-case outcomes and screenshots and writes results to a new workbook. AI usage is tracked by project when usage recording is configured, with cost estimates when matching model rates are available.

### Data, evidence, and credentials

- Supabase stores profiles, projects and membership, versioned cases, runs and job state, review snapshots and signatures, audit logs, and AI usage events. Row-level security and database functions enforce project and QA permissions.
- Saved-case and queue evidence uses the private `qa-workbench-results` Supabase Storage bucket. Downloads pass an access check before the API issues short-lived signed URLs. Direct runs can fall back to local worker files when Storage is unavailable. Project activity can display earlier artifacts if the original files are still present.
- The standalone workbook endpoint uses the `automation-artifacts` Supabase Storage bucket for workbook downloads on Vercel. The checked-in migrations provision `qa-workbench-results`. Provision the separate workbook bucket and its user-scoped access policies if this endpoint is needed on Vercel.
- Recognized inline credentials in saved cases can be replaced with placeholders and stored in the project-scoped AES-256-GCM vault. The UI masks the values, explicit reveals are audited, and the direct runner resolves vault references before browser execution. Zendesk OAuth sessions can also supply credentials for supported runs.

### Internal API reference

| Endpoint | Use |
| --- | --- |
| `POST /api/projects`, `GET /api/projects/people`, `PUT /api/projects/[projectId]/members` | Create projects, find eligible users, and update membership. |
| `POST /api/projects/[projectId]/qa` | Import workbook cases, prepare, save, retire, restore, delete, reveal credentials, or run a selection. |
| `GET /api/projects/[projectId]/activity/[activityId]`, `GET /api/qa/runs/[runId]` | Read project activity and QA run details. The run endpoint accepts verification responses and failure classifications via `POST`. |
| `POST /api/qa/reviews` | Assign a reviewer, submit a project, and record a review or certification decision. |
| `POST /api/conversions`, `POST /api/automation` | Prepare or run an uploaded workbook for an accessible project. |
| `/api/automation/interaction/[interactionId]` and `/api/automation/[runId]/...` | Read progress, submit interactive verification, and access a run's workbook or screenshots. |
| `/api/oauth/zendesk/*`, `/api/admin/*`, `GET /api/system/status` | Manage Zendesk authorization, administrator operations, and administrator diagnostics. |

## Local setup

Use Node.js 24 LTS and npm from the repository root. Install Chromium on the host that will run Playwright.

```powershell
npm.cmd ci
Copy-Item .env.example .env.local
npx.cmd playwright install chromium
```

1. Point `.env.local` at a Supabase project and supply its public URL, publishable key, and server secret. Apply the SQL files in [`supabase/migrations`](supabase/migrations) in filename order. The migrations are the schema reference for a fresh installation and for upgrading an existing database.
2. For invitations, set `APP_URL` to the workbench origin, add `<APP_URL>/auth/confirm` to the Supabase Auth redirect allowlist, and configure email delivery. The repository includes the [password recovery template](supabase/templates/recovery.html). A workbench administrator provisions users and assigns QA roles from **Administration**. New employees set a password through the email link or sign in with the temporary password and change it on first sign-in.
3. Set `QA_ALLOWED_ORIGINS` to the approved test targets. Set `QA_ALLOW_REPEAT=1` for queue or CLI runs that are authorized to retry cases. A case can have up to three attempts in total.
4. After applying [the signature and certification migration](supabase/migrations/20261215000001_qa_signatures_and_certified_protection.sql), set `QA_SIGNATURES_MIGRATION_APPLIED=true` in the app environment so approval and release signatures are persisted. Apply this setting and migration together for the target database.
5. Start the app and open `http://localhost:3000`.

```powershell
npm.cmd run dev
```

For deployments that process queued jobs, use a separate terminal or long-running service. The configuration check verifies required settings, the Chromium executable, and access to the Supabase queue without claiming a job.

```powershell
npm.cmd run dev:worker -- --check
npm.cmd run dev:worker
```

The queue worker reads process environment variables first, then `apps/worker/.env`, root `.env.local`, and root `.env`. Outside PowerShell, use `npm` and `npx` in place of `npm.cmd` and `npx.cmd`.

### Environment reference

| Variables | Purpose |
| --- | --- |
| `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_EXECUTION_MODE` | Optional app display name and diagnostics mode label. The case-library Run actions execute Playwright through the project QA endpoint. |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Required by the app's Supabase clients. The queue worker uses the same Supabase URL. |
| `SUPABASE_SECRET_KEY` | Server-only key for privileged operations and the queue worker. |
| `APP_URL` or `NEXT_PUBLIC_APP_URL` | Workbench origin used to construct the account invitation redirect. `APP_URL` takes precedence. |
| `QA_ALLOWED_ORIGINS`, `QA_ALLOW_REPEAT` | Comma-separated browser test origins and permission to retry. Both are required for queue startup. The in-process case runner enables retries for its workflow. |
| `QA_HEADLESS`, `QA_ACTION_TIMEOUT_MS`, `QA_ASSERTION_TIMEOUT_MS`, `QA_STORAGE_STATE` | Browser visibility, timeout overrides in milliseconds, and optional saved browser session state. |
| `QA_CHAT_SELECTORS_BY_ORIGIN` | Optional shared browser chat configuration for sites that use custom chat markup. |
| `CONVERSION_BROWSER_MODE`, `CONVERSION_AI_MODE`, `CONVERSION_STRICT_QUALIFIERS` | Conversion behavior. The sample environment selects `strict` browser conversion, `disabled` AI, and strict qualifier checks. |
| `OPENAI_API_KEY`, `OPENAI_MODEL`, `QA_SEMANTIC_VALIDATION` | Optional OpenAI configuration. Set semantic validation to `1` to enable it with a configured key and model. |
| `QA_AI_MODEL_RATES_USD` | Optional JSON object keyed by model ID. Each rate supplies `inputPerMillion`, `outputPerMillion`, and optionally `cachedInputPerMillion` in USD. |
| `QA_CREDENTIAL_ENCRYPTION_KEY` | Server-only vault key. The app falls back to `SUPABASE_SECRET_KEY` when a dedicated key of at least 16 characters is absent. Keep the effective key stable so existing credentials remain decryptable. |
| `ZENDESK_OAUTH_CLIENT_ID`, `ZENDESK_OAUTH_CLIENT_SECRET`, `ZENDESK_OAUTH_SUBDOMAIN`, `ZENDESK_OAUTH_SCOPES`, `ZENDESK_OAUTH_REDIRECT_URI` | Optional app-side Zendesk OAuth configuration. The callback route is `/api/oauth/zendesk/callback`. |
| `QA_ZENDESK_OAUTH_TOKEN` | Optional server-side Zendesk token for execution. |
| `QA_SIGNATURES_MIGRATION_APPLIED` | Set to `true` after applying the signature migration to enable signature persistence. |

### Browser chat setup

QA enters the `Chat URL:` in Test data, `Send chat message:` lines in Test steps, and numbered `Chat reply 1:` lines in Expected result. The same fields are available in the Project Test Case Excel import.

If you maintain the chat page, add `data-qa-chat="input"` to the message field and `data-qa-chat="send"` to the Send button. Apply `data-qa-chat="reply"` to each completed bot reply. The page should append each new reply in order.

For sites with custom markup—or embedded iframe widgets with a collapsed launcher button (such as Zendesk Messaging / Web Widget)—a Workbench administrator can register the selectors once per origin in the app and any queue worker environments. Case-level selectors saved by earlier versions take precedence if they are still present.

```dotenv
QA_CHAT_SELECTORS_BY_ORIGIN='{"https://sandbox.example.test":{"launcherFrameSelector":"iframe[title*=\"Button\"]","launcherSelector":"button","frameSelector":"iframe[title*=\"Messaging window\"]","inputSelector":"textarea","sendSelector":"button[aria-label*=\"Send\"]","replySelector":"[data-testid=\"bot-msg\"]","submitKey":"Enter"}}'
```

### Deployment and diagnostics

The root app builds with `npm run build` and starts with `npm start`. [Vercel configuration](vercel.json) selects Next.js, and [Next.js configuration](next.config.ts) packages the serverless Chromium assets for the workbook automation route. Vercel runs browser tests headlessly and uses the server-configured `QA_ALLOWED_ORIGINS`. The direct workbook automation endpoint allows 4 MiB uploads on Vercel and 10 MiB on other hosts. Use Supabase Storage for evidence that needs to survive across server instances.

On a local host, check **Administration → Overview** for configuration and Chromium diagnostics. For an unavailable workbook or screenshot, check the run's status, Storage upload, and whether the original local artifact still exists. If a review decision reports a stale revision, reload the review before submitting again.

## Development checks

```powershell
npx.cmd eslint src
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:execution --workspace=apps/worker
```

The root test script covers workbench logic such as workbook import, case versions, project scopes, reviews, access checks, and invitations. The worker suite covers execution and Excel writeback, including browser integration tests that use Chromium. Conversion tests live in [`apps/worker/src/conversion/tests`](apps/worker/src/conversion/tests). The worker also exposes `pipeline`, `conversion`, and `workflow` commands for running those stages independently.

- [Architecture overview](docs/architecture/OVERVIEW.md) and [module reference](docs/architecture/MODULES.md)
- [Debugging guide](docs/development/DEBUGGING_GUIDE.md)
- [Worker conversion guide](apps/worker/src/conversion/README.md)
- [Historical audits and implementation reports](docs/reports)
