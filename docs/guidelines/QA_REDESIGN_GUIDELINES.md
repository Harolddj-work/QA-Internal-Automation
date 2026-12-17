# QA-Internal-Automation — Persistent Redesign Guidelines

Concise reference for all UI/UX and workflow implementation stages.

## 1. Visual Identity & Themes
- **Palette:** Concentrix midnight-teal / deep emerald foundation with luminous gold accents.
- **Themes:** Full Dark Mode and Light Mode support via existing CSS variables in `src/app/globals.css`. Preserve `ThemeProvider`, `THEME_INIT_SCRIPT`, `ThemeToggle`, `ThemeSwitch`, and `paw-theme` persistence untouched. Never introduce hardcoded colors that break either theme.
- **Typography & Density:** Montserrat font, crisp visual hierarchy, compact tables, one-word action buttons with tooltips where practical, restrained cards, no generic AI dashboard chrome.
- **Printable Certification:** Dedicated formal corporate A4 white-background layout (`@media print` in `globals.css`) with official Concentrix logo (`/brand/concentrix-logo.png`), navy/teal typography, no app shell/navigation, no fabricated metadata.

## 2. Shared Component Architecture
- **Hybrid `shadcn/ui` (`components.json`, `new-york`):** Reuse primitives from `src/shared/components/ui/` (`Button`, `IconButton`, `Badge`, `StatusBadge`, `Card*`, `Dialog*`, `ActionMenu`, `Tabs`/`TabNav`, `Breadcrumbs`, `EmptyState`, `Pagination`, `Progress`, `Alert*`, `Skeleton`, `Tooltip*`, `Input`, `Textarea`, `Label`, `Select*`, `Table*`, `SignaturePad`).
- **Layout:** Reuse `WorkbenchLayout`, `WorkbenchSidebar`, `WorkbenchHeader`, `PageContainer`, `PageHeader`.
- **Rules:** Do not introduce duplicate UI components, do not migrate working custom components unnecessarily, and do not install new npm dependencies without approval.

## 3. Responsive Requirements
- Desktop (`1440×900`), Tablet (`768×1024`), and Mobile (`390×844`) with zero horizontal page overflow.
- Wrap tables in `TableContainer` (`overflow-x-auto`); stack filter bars and grids gracefully.

## 4. Security, Auth & Protected Systems
- Keep system roles (`admin`, `user`) separate from QA roles (`qa`, `qa_senior`, `qa_manager`). Fail closed on missing/errored roles.
- Never broaden RLS policies, weaken server-side authorization, or bypass project membership checks without explicit approval.
- Never modify `qa-credential-vault.ts`, `maskFieldForHiddenEditing`, `restoreHiddenMasksToTokens`, Playwright worker execution logic, or storage providers without approval.

## 5. Database Migration Safety
- Prefer atomic `CREATE OR REPLACE FUNCTION` / additive migrations over destructive schema changes.
- Preserve all historical reviews, certifications, snapshots, evidence links, and audit logs; never fabricate human audit actions or timestamps.
- Prepare migrations locally in `supabase/migrations/`; **never apply remote migrations without explicit approval**.

## 6. Verification Standards
- Run `npx.cmd eslint src` (`0` errors, `0` warnings), `npm.cmd run typecheck` (`0` errors), `npm.cmd test` (`92/92` baseline), and `npm.cmd run build` (`exit code 0`) at the end of each package.
- Clearly distinguish live functional verification from code inspection. Never commit, push, merge, or deploy without explicit approval.
