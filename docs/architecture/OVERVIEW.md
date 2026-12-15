# Architecture Overview — QA-Internal-Automation

QA-Internal-Automation is a feature-first **modular monolith** built on Next.js App Router, React, TypeScript, and Supabase, paired with an independent Playwright execution worker (`apps/worker`).

## High-Level Structure

```text
QA-Internal-Automation/
├── src/
│   ├── app/                  # Next.js App Router pages, layouts, loading boundaries, API routes
│   ├── proxy.ts              # Next.js middleware / proxy boundary
│   ├── modules/              # Feature-owned business modules
│   │   ├── auth/             # Login, password setup, account settings, auth validation
│   │   ├── dashboard/        # Operational QA dashboard widgets and overview
│   │   ├── projects/         # Personal/Shared project directory, creation, members & access
│   │   ├── workbooks/        # Excel/CSV parsing, column mapping, import validation, OAuth helpers
│   │   ├── test-cases/       # Test case library, preparation, versioning, bulk selection
│   │   ├── automation/       # Execution orchestration, progress modal, 2FA modal, run history & evidence
│   │   ├── reviews/          # QA review workflow, revision guard, handwritten signature pad logic
│   │   ├── certification/    # QA Manager Certified Projects directory (/certified)
│   │   └── administration/   # Five-tab Administration workspace (Overview, Users, Invitations, AI Usage, Audit Logs)
│   ├── shared/               # Reusable UI primitives, layout shell, utilities, constants, shared types
│   │   ├── components/       # ui/ (shadcn/ui + Radix), layout/ (Sidebar, Header, Shell), theme/
│   │   ├── utils/            # cn(), pagination helpers, unit tests
│   │   ├── constants/        # APP_ROUTES, status metadata, import constants
│   │   └── types/            # Shared domain TypeScript interfaces
│   ├── infrastructure/       # External service integrations and security boundaries
│   │   ├── supabase/         # Browser/server/admin clients, auth/RBAC guards, audit metadata sanitizer
│   │   ├── security/         # Encrypted credential vault (AES-256-GCM) and display masking
│   │   └── system/           # System status service and shared service contracts
│   └── config/               # Safe public/server environment access (env.ts)
├── apps/
│   ├── worker/               # Separate Node.js + Playwright Chromium automation worker
│   └── api/                  # Supporting workspace API package
├── packages/
│   └── shared/               # Workspace shared package
├── supabase/
│   └── migrations/           # Ordered PostgreSQL & RLS migrations
├── public/                   # Static assets (Concentrix branding, images, fonts)
└── docs/
    ├── architecture/         # Architecture overview and module reference
    ├── development/          # Debugging guide and pending work handover
    └── reports/              # Historical UI/UX audits and phase plans
```

## Dependency Rules

1. **`src/app/`** (routes, layouts, API handlers) may import from `@/modules/*`, `@/shared/*`, `@/infrastructure/*`, and `@/config/*`.
2. **`src/modules/*`** may import from `@/shared/*`, `@/infrastructure/*`, `@/config/*`, and well-defined interfaces in peer modules where business workflows intersect (e.g., `test-cases` consuming `workbooks` and `automation`).
3. **`src/shared/*`** must not depend on `src/app/` or feature-specific business logic.
4. **`src/infrastructure/*`** must not depend on `src/app/` or feature UI components.
5. **Server/Client boundaries:** Privileged clients (`@/infrastructure/supabase/admin`, `@/infrastructure/security/qa-credential-crypto`, `@/infrastructure/security/qa-credential-vault`) must remain strictly server-only and never be imported into `"use client"` modules.
6. **Worker isolation:** `apps/worker/` remains an independent runtime process and is never merged into the Next.js server bundle.
