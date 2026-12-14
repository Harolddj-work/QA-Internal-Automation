# QA Automation Workbench (`QA-Internal-Automation`)

Internal enterprise QA automation workbench built with **Next.js (App Router)**, **React**, **TypeScript**, **Tailwind CSS v4**, **Supabase**, and a separate **Playwright** browser automation worker (`apps/worker`).

## Architecture & Folder Structure

The codebase is organized as a feature-first **modular monolith**:

```text
QA-Internal-Automation/
├── src/
│   ├── app/                  # Next.js App Router pages, layouts, loading boundaries, API routes
│   ├── proxy.ts              # Next.js middleware / proxy boundary
│   ├── modules/              # Feature-owned business modules
│   │   ├── auth/             # Login, password setup, account settings
│   │   ├── dashboard/        # Workspace KPIs, recent runs, recent projects
│   │   ├── projects/         # Personal & Shared directories, Active/Certified tabs, membership
│   │   ├── workbooks/        # Excel/CSV parsing, column mapping, validation, OAuth detection
│   │   ├── test-cases/       # Versioned test case library, preparation, cross-page selection
│   │   ├── automation/       # Execution orchestration, progress & 2FA modals, run history & evidence
│   │   ├── reviews/          # QA review lifecycle, revision guard, signature pad & printable A4 cert
│   │   ├── certification/    # QA Manager Certified Projects directory (/certified)
│   │   └── administration/   # Five-tab Admin workspace (Overview, Users, Invitations, AI Usage, Audit Logs)
│   ├── shared/               # Reusable UI primitives (shadcn/ui), layout shell, utils, constants, types
│   ├── infrastructure/       # Supabase clients/guards, AES-256-GCM credential vault, system services
│   └── config/               # Environment configuration (env.ts)
├── apps/
│   ├── worker/               # Independent Node.js + Playwright Chromium automation worker
│   └── api/                  # Supporting workspace API package
├── packages/
│   └── shared/               # Shared workspace package
├── supabase/
│   └── migrations/           # Ordered PostgreSQL & RLS migrations
├── public/                   # Concentrix brand assets, images, fonts
└── docs/
    ├── architecture/         # OVERVIEW.md, MODULES.md
    ├── development/          # DEBUGGING_GUIDE.md, PENDING_WORK.md
    └── reports/              # Historical UI/UX audits and phase plans
```

### Dependency Rules
- `src/app/` consumes `@/modules/*`, `@/shared/*`, `@/infrastructure/*`, and `@/config/*`.
- `src/modules/*` consumes `@/shared/*`, `@/infrastructure/*`, `@/config/*`, and well-defined peer module interfaces.
- `src/shared/*` does not depend on feature modules or routes.
- `src/infrastructure/*` does not depend on feature UI or routes; privileged Supabase admin and credential-vault helpers remain strictly server-only.
- `apps/worker/` remains an isolated runtime process.

### Architecture & Developer Documentation
- [Architecture Overview](docs/architecture/OVERVIEW.md)
- [Business Modules Reference](docs/architecture/MODULES.md)
- [Developer Debugging Guide](docs/development/DEBUGGING_GUIDE.md)
- [Pending Work Handover](docs/development/PENDING_WORK.md)
- [UI/UX Redesign Guidelines](docs/guidelines/QA_REDESIGN_GUIDELINES.md)

---

## Local Development

### Prerequisites
- Node.js 20+ and npm
- Playwright Chromium installed for the worker runtime

### Setup & Commands

```bash
npm install
cp .env.example .env.local
```

Start the Next.js application:

```bash
npm run dev
```

Start the Playwright queue worker in a separate terminal (reads process env → `apps/worker/.env` → root `.env.local` → `.env`):

```bash
npm run dev:worker
```

Check worker configuration, Chromium availability, and Supabase connectivity without claiming a run:

```bash
npm run dev:worker -- --check
```

### Environment Requirements
- **Supabase:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (server-only)
- **Worker Execution:** `QA_ALLOWED_ORIGINS` (exact authorized target origins), `QA_ALLOW_REPEAT=1` (when retries are authorized), optional `QA_STORAGE_STATE`, `QA_ZENDESK_OAUTH_TOKEN`, `QA_SEMANTIC_VALIDATION=1`, `OPENAI_API_KEY`, `OPENAI_MODEL`
- **Pending Signature Migration Flag:** `QA_SIGNATURES_MIGRATION_APPLIED` (keep unset until `supabase/migrations/20261215000001_qa_signatures_and_certified_protection.sql` is applied)

---

## Automated Verification

```bash
npx eslint src
npm run typecheck
npm test
npm run build
```

> On Windows PowerShell, use `npx.cmd` and `npm.cmd`.
