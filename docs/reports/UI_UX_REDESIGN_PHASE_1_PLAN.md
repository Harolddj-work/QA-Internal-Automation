# Phase 1 — Global Design System & Navigation Foundation: Implementation Plan

**Project:** QA-Internal-Automation  
**Phase:** 1 — Global Design System & Navigation Foundation  
**Stage:** Stage 1 (Inspection & Implementation Plan Only — No Code Modified Yet)  
**Date:** December 11, 2026  
**Source of Truth:** Verified directly against the current repository codebase and cross-referenced with [docs/UI_UX_REDESIGN_PHASE_0_AUDIT.md](UI_UX_REDESIGN_PHASE_0_AUDIT.md).

---

## 1. Current Components That Will Be Reused (Preserved As-Is)

These components already work cleanly and will be reused directly without unnecessary rewrites:

| Component | File Path | Role in Phase 1 |
| :--- | :--- | :--- |
| `ThemeProvider`, `THEME_INIT_SCRIPT`, `useTheme`, `THEME_STORAGE_KEY` | `src/components/theme/theme-provider.tsx` | **Preserved untouched.** Already implements pre-hydration theme initialization (`paw-theme` in `localStorage`), `useSyncExternalStore` reactivity, and cross-tab `storage` sync with zero wrong-theme flash. |
| `ThemeToggle` & `ThemeSwitch` | `src/components/layout/theme-toggle.tsx`, `src/components/layout/theme-switch.tsx` | **Preserved untouched.** Existing `76×38px` accessible `role="switch"` toggle with tooltip; retained as the sole theme toggle in the shared Top Utility Header. |
| `AuthSessionProvider` & `useAuthSession` | `src/features/auth/auth-context.tsx` | **Preserved** for `signOut()` and client auth state; no auth logic weakened or rewritten. |
| `RootLayout` | `src/app/layout.tsx` | **Preserved untouched.** Montserrat local font (`--font-montserrat`), `THEME_INIT_SCRIPT`, `ThemeProvider`, `AuthSessionProvider`, and `TooltipProvider` stay intact. |
| `NavigationPending` | `src/components/layout/navigation-pending.tsx` | Reused inside sidebar navigation links for pending route transitions. |
| `Button`, `IconButton` | `src/components/ui/button.tsx` | Reused across sidebar, header, drawer, and shared primitives. |
| `Card`, `Alert`, `Input`, `Label`, `Select`, `Dialog`, `Progress`, `Skeleton`, `Tooltip`, `Pagination` | `src/components/ui/*.tsx` | Reused as the core primitive set; only targeted token/scrollbar refinements applied where needed. |
| `selectVisibleWorkbenchNavItems` | `src/lib/supabase/route-access-core.ts` | **Preserved** so all 92 existing unit tests (including `route-access.test.ts`) remain green. |

---

## 2. Existing Components That Need Modification

| Component / File | File Path | Planned Phase 1 Modifications |
| :--- | :--- | :--- |
| **Global Styles & Design Tokens** | `src/app/globals.css` | 1. Add semantic tokens for sidebar surface/border/active states (both `.dark` and `.light`), plus missing QA workflow status tokens (`--status-blocked-*`, `--status-skipped-*`, `--status-review-*`, `--status-certified-*`) so both Dark and Light modes stay consistent.<br>2. Add subtle dark/light scrollbar styling for scrollable containers and modals (`Dialog`), eliminating harsh white native OS scrollbars in dark mode.<br>3. Add a unified semantic link color variable (`--link-accent` / `--link-accent-hover`) compatible with both themes (without breaking existing `--gold-primary` references on pages redesigned in later phases). |
| **Workbench Group Layout** | `src/app/(workbench)/layout.tsx` | Pass **server-verified** user & role metadata from `requireUser()` and `db.rpc("qa_role")` directly to `WorkbenchLayout`: `{ displayName, email, systemRole: profile.role, qaRole }` where `qaRole` is typed `QaRole | null` (`"qa" | "qa_senior" | "qa_manager" | null` — **never defaulting `null` or RPC errors to `"qa"`**). No extra client fetches; preserves `requireUser()` exactly. |
| **Workbench Shell / Layout** | `src/components/layout/workbench-layout.tsx` (re-exported via `workbench-shell.tsx`) | Upgrade from single-column top-bar layout to the responsive **Collapsible Left Sidebar + Top Utility Header + `<main>` content area** shell. Manage desktop sidebar collapsed/expanded state (persisted in `localStorage` under a clean UI key, e.g. `paw-sidebar-collapsed`) and mobile drawer open/close state. Preserve `print:hidden` on chrome and `print:bg-white print:text-black` for PDF certifications. |
| **Top Utility Header** | `src/components/layout/workbench-header.tsx` | Convert into a clean, aligned **Top Utility Header** containing: mobile menu toggle (`<lg`), subtle current route/page context label, **System Role** badge (`Admin` / `User`) & **QA Role** badge (rendered only when `qaRole` is verified: `QA` / `QA Senior` / `QA Manager`), the **existing `<ThemeToggle />`**, and the existing Account dropdown preserving its verified functional actions (`Settings` → `/settings`, `Change Password` → `/settings#change-password`, and `Logout` → `useAuthSession().signOut()` with inline error alert; zero placeholder items). Remove duplicate horizontal nav links (now in the left sidebar). |
| **Navigation Component** | `src/components/layout/workbench-navigation.tsx` | Refactor to support grouped sidebar sections (**Workspace**, **QA Workspace**, **Administration**), expanded (icon + label) and collapsed (icon-only + Radix `Tooltip`) modes, clear active indicators, and server-verified role props (eliminating the `Login` hydration flash). |
| **PageContainer & PageHeader** | `src/components/layout/page-container.tsx` | Add optional `breadcrumbs?: React.ReactNode` slot to `PageHeader` and refine responsive padding/max-width so content adapts cleanly next to both expanded and collapsed sidebar widths without horizontal overflow. |
| **Badge & StatusBadge** | `src/components/ui/badge.tsx` & `src/lib/constants.ts` | Extend `StatusBadge` **strictly backward-compatibly**: preserve all existing `TEST_OUTCOME_META` (`PASS`, `FAIL`, `FLAKY`, `CANNOT_RUN`) and `RUN_STATUS_META` (`QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`) keys, labels, descriptions, icons, and existing `StatusBadgeProps` callers unchanged. Add optional presentation metadata for QA workflow & review statuses (`execution_error`, `blocked`, `skipped`, `awaiting_review`, `in_review`, `certified`, `returned`) pairing semantic tokens with icons in both Dark and Light modes. |
| **Dialog** | `src/components/ui/dialog.tsx` | Apply dark/light scrollbar utility class to `DialogContent` so long dialogs scroll cleanly in both themes. |
| **UI Barrel Export** | `src/components/ui/index.ts` | Export the newly added shared foundation primitives (`Tabs`, `EmptyState`, `Breadcrumbs`, `DropdownMenu`). |

---

## 3. New Components That Are Genuinely Necessary

**Radix UI Dependency Audit (Verified in `package.json` & `node_modules/@radix-ui`):**  
The repository currently installs `@radix-ui/react-dialog`, `@radix-ui/react-label`, `@radix-ui/react-progress`, `@radix-ui/react-select`, `@radix-ui/react-slot`, and `@radix-ui/react-tooltip`. Neither `@radix-ui/react-tabs` nor `@radix-ui/react-dropdown-menu` is installed. To strictly honor the Phase 1 rule against installing unnecessary dependencies, we will reuse the installed `@radix-ui/react-tooltip` for collapsed sidebar tooltips and build the two remaining lightweight primitives (`Tabs` and `ActionMenu`) with full WAI-ARIA roles and keyboard navigation (matching the accessible outside-click/Escape pattern already established in `WorkbenchHeader`). If Radix Tabs or Dropdown Menu packages are added in a future phase, their internals can be swapped cleanly behind these identical exported APIs.

| New Component | File Path | Purpose & Justification |
| :--- | :--- | :--- |
| `WorkbenchSidebar` | `src/components/layout/workbench-sidebar.tsx` | Dedicated collapsible left sidebar (desktop expanded `240px` / collapsed `68px` rail + mobile slide-over drawer) with Concentrix branding, grouped nav sections, collapse toggle button, Radix `Tooltip`s in collapsed mode, and compact user/logout footer (using verified `Settings` and `Logout` actions only). |
| `Tabs` (`Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`) | `src/components/ui/tabs.tsx` | Accessible keyboard-navigable tabs primitive (`role="tablist"`/`"tab"`/`"tabpanel"`, Left/Right/Home/End roving focus, plus link-based route tabs) ready for Phase 2–4 Project 5-tab and Admin 4-section layouts. |
| `Breadcrumbs` | `src/components/ui/breadcrumbs.tsx` | Semantic `<nav aria-label="Breadcrumb">` component to standardize contextual navigation across nested routes. |
| `EmptyState` | `src/components/ui/empty-state.tsx` | Consistent icon + heading + description + optional action slot primitive for empty tables and views in upcoming phases. |
| `ActionMenu` (Overflow Dropdown) | `src/components/ui/action-menu.tsx` | Accessible keyboard-navigable `⋯` overflow menu (`role="menu"`/`"menuitem"`, Up/Down arrow navigation, Escape focus return, outside-click dismissal) for dense row actions in upcoming phases. |

---

## 4. Files Expected to Change

### Modified Files (10)
1. `src/app/globals.css`
2. `src/app/(workbench)/layout.tsx`
3. `src/components/layout/workbench-layout.tsx`
4. `src/components/layout/workbench-header.tsx`
5. `src/components/layout/workbench-navigation.tsx`
6. `src/components/layout/page-container.tsx`
7. `src/components/ui/badge.tsx`
8. `src/components/ui/dialog.tsx`
9. `src/components/ui/index.ts`
10. `src/lib/constants.ts` *(extended status metadata only — existing `APP_ROUTES`, `TEST_OUTCOME_META`, and `RUN_STATUS_META` keys preserved verbatim)*

### New Files (5)
1. `src/components/layout/workbench-sidebar.tsx`
2. `src/components/ui/tabs.tsx`
3. `src/components/ui/breadcrumbs.tsx`
4. `src/components/ui/empty-state.tsx`
5. `src/components/ui/action-menu.tsx`

*Untouched (Protected Scope):* All page implementations (`/dashboard`, `/projects/**`, `/reviews`, `/admin`, `/settings`, `/login`, `/upload`, `/history/**`), all 22 API routes, `src/proxy.ts`, `src/lib/supabase/**`, `src/services/**`, `apps/worker/**`, `supabase/**` (database schemas, RLS, and RPCs), screenshot storage & Cloudflare R2 integration, `package.json`, `ThemeProvider`, `THEME_INIT_SCRIPT`, `ThemeToggle`, and `ThemeSwitch`.

---

## 5. Proposed Sidebar & Top Utility Header Architecture

```text
┌────────────────────┬───────────────────────────────────────────────────────────────┐
│ [Logo] QA Workbench│  [☰ Mobile]  Page Context (e.g. Projects)    [Admin] [QA] [☀/🌙] [Account ▾] │
│        [« Collapse]├───────────────────────────────────────────────────────────────┤
├────────────────────┤                                                               │
│ WORKSPACE          │                                                               │
│  [▪] Dashboard     │                                                               │
│  [▪] Projects      │                     <main id="main-content">                  │
│                    │                     Existing PageContainer                    │
│ QA WORKSPACE *     │                     & Page Content                            │
│  [▪] Review Queue  │                     (adapts cleanly to width)                 │
│                    │                                                               │
│ ADMINISTRATION *   │                                                               │
│  [▪] Admin         │                                                               │
│                    │                                                               │
├────────────────────┤                                                               │
│ [Avatar] User Name │                                                               │
│          Settings  │                                                               │
│          Logout    │                                                               │
└────────────────────┴───────────────────────────────────────────────────────────────┘
* Shown ONLY when authorized by server-verified role props.
```

- **Desktop Expanded (`lg+`):** Fixed-width `240px` left sidebar (`bg-[var(--surface-sidebar)]`, `border-r border-[var(--border-subtle)]`) with section labels (`WORKSPACE`, `QA WORKSPACE`, `ADMINISTRATION`), icons + text labels, active left accent bar + active surface fill, and compact user/logout footer.
- **Desktop Collapsed (`lg+`):** `68px` icon-only rail; section labels become subtle horizontal dividers; every nav item and footer action wraps in a Radix `Tooltip` (`side="right"`) showing its label; a clear expand button (`»`) restores expanded mode.
- **Top Utility Header (`h-16`, sticky):**
  - Left: Mobile hamburger button (`<lg`) + lightweight route context label derived from `usePathname()` (e.g., `Dashboard`, `Projects`, `Review Queue`, `Admin`, `Settings`).
  - Right: Visually distinct **System Role** pill (`Admin` or `User`) + **QA Role** pill (`QA`, `QA Senior`, or `QA Manager`), the **existing `<ThemeToggle />`**, and the compact Account dropdown (`Settings`, `Change Password`, `Logout`).
  - On narrow mobile (`<640px`), role pills move inside the mobile drawer/account menu so the top bar holds only `[☰] [Logo] ... [ThemeToggle] [Account]` with zero brand truncation or horizontal overflow.

---

## 6. How Role-Based Navigation Will Work

- **Server-Side Source of Truth (`qa_role()` Verified in SQL):**  
  In `supabase/migrations/20261210000001_qa_workflow.sql`, `public.qa_role()` executes `SELECT qa_role FROM public.profiles WHERE id = auth.uid() AND public.is_active_user()`, returning `'qa'`, `'qa_senior'`, or `'qa_manager'` for active users, and **`NULL`** if inactive, missing a profile, or on RPC error.  
  Accordingly, `src/app/(workbench)/layout.tsx` will pass a typed `WorkbenchUserContext` prop:
  - `displayName: profile.display_name`
  - `email: profile.email`
  - `systemRole: profile.role` (`"admin" | "user"`)
  - `qaRole: QaRole | null` — set to `data` **only** when `data === "qa" || data === "qa_senior" || data === "qa_manager"`; otherwise `null` (**never defaulting `null` or RPC error to `"qa"`**). When `qaRole === null`, the QA Role badge is omitted and `Review Queue` remains hidden.
- **Verified Account Dropdown Actions (No Placeholders):**  
  Verified in `src/components/layout/workbench-header.tsx:148-170`:
  - `Settings` → `/settings` (`APP_ROUTES.settings`)
  - `Change Password` → `/settings#change-password` (`${APP_ROUTES.settings}#change-password`)
  - `Logout` → `useAuthSession().signOut()` + `router.push(APP_ROUTES.login)` + `router.refresh()` + inline error alert banner.
  All three actions are existing, verified functionality; no placeholder menu items will be introduced.
- **Strict Section Visibility Rules:**
  - **Workspace:** `Dashboard` (`/dashboard`), `Projects` (`/projects`) — visible to all authenticated active users.
  - **QA Workspace:** `Review Queue` (`/reviews`, labeled `QA Manager Queue` when `qaRole === "qa_manager"`, `Review Queue` when `qaRole === "qa_senior"`) — rendered **only** when `qaRole === "qa_senior" || qaRole === "qa_manager"`.
  - **Administration:** `Admin` (`/admin`) — rendered **only** when `systemRole === "admin"`.
- **Separation of Roles:** System role (`Admin` vs. `User`) and QA role (`QA` vs. `QA Senior` vs. `QA Manager`) remain completely distinct in both props and UI badges (e.g., an Admin with QA role `QA` sees `[Admin]` and `[QA]` separately, matching the actual database model).
- **Security Guarantee:** Hiding sidebar items is strictly presentational; `src/proxy.ts`, `requireUser()`, `requireAdminUser()`, `/reviews` server redirect, API auth guards, and Postgres RLS remain untouched.

---

## 7. How Dark Mode and Light Mode Will Be Preserved

- Every new CSS variable in `src/app/globals.css` (`--surface-sidebar`, `--sidebar-item-hover`, `--sidebar-item-active-bg`, `--sidebar-item-active-fg`, `--link-accent`, `--status-blocked-*`, `--status-skipped-*`, `--status-review-*`, `--status-certified-*`, `--scrollbar-thumb`, `--scrollbar-track`) will be defined in **both** `:root, .dark, [data-theme="dark"]` AND `.light, [data-theme="light"]`.
- Zero hardcoded dark-only hex colors will be introduced in `WorkbenchSidebar`, `WorkbenchHeader`, `Tabs`, `Breadcrumbs`, `EmptyState`, or `ActionMenu`.
- Print rules (`print:hidden`, `print:bg-white`, `print:text-black`) remain preserved on `WorkbenchLayout` so PDF certifications print cleanly regardless of active theme.

---

## 8. How the Existing Theme Toggle Will Be Retained and Positioned

- **Single Retained Toggle:** The exact existing `<ThemeToggle />` (`src/components/layout/theme-toggle.tsx` wrapping `ThemeSwitch`) will remain mounted in the **Top Utility Header** (right-side utility cluster).
- **Why Top Utility Header instead of inside the collapsed sidebar rail:** `ThemeSwitch` is a custom `76px × 38px` animated pill switch. Keeping it in the Top Utility Header ensures:
  1. It is **never duplicated** (no second toggle).
  2. It remains **100% visible and clickable** when the sidebar is **expanded**, **collapsed** (`68px` rail), on **tablet**, and on **mobile** (without needing to open the mobile drawer).
  3. Zero changes are needed to `ThemeToggle`, `ThemeSwitch`, or `ThemeProvider`.

---

## 9. How Theme Persistence and Initialization Will Remain Intact

- `src/components/theme/theme-provider.tsx` (`THEME_STORAGE_KEY = "paw-theme"`, `THEME_INIT_SCRIPT`, `ThemeProvider`, `useTheme`) and `src/app/layout.tsx` (`<script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />`) will **not be modified**.
- Toggling theme updates `document.documentElement` classes (`.dark`/`.light`), `data-theme`, `colorScheme`, and `localStorage["paw-theme"]`, immediately re-theming the entire sidebar, header, `<main>`, cards, dialogs, badges, and tooltips via CSS custom properties, and persisting across all page navigations and hard refreshes.

---

## 10. How Mobile & Tablet Navigation Will Work

- **Desktop (`>= 1024px` / `lg`):** Persistent collapsible left sidebar (`240px` expanded / `68px` collapsed) beside `<div className="flex min-w-0 flex-1 flex-col">`; `min-w-0` prevents wide tables inside `<main>` from pushing the layout into horizontal overflow.
- **Tablet (`768px–1023px` / `md`):** Uses the clean slide-over drawer triggered from the Top Utility Header (so the main content area gets 100% of tablet width and is never squeezed alongside a fixed rail).
- **Mobile (`< 768px`):**
  - Clear hamburger menu button (`aria-expanded`, `aria-controls`) opens a full-height slide-over navigation drawer with backdrop overlay.
  - Selecting any route, clicking the backdrop, clicking the close button (`X`), or pressing `Escape` closes the drawer cleanly.
  - Role badges and user details appear inside the drawer footer on mobile, keeping the top bar clean (`[☰] [Logo] ... [ThemeToggle] [Account]`) with zero brand truncation or horizontal overflow.

---

## 11. How the Authentication Hydration Flash Will Be Addressed

- **Root Cause Verified in Code:**
  - `AuthSessionProvider` (`src/features/auth/auth-context.tsx:42-44`) initializes `session.status = "loading"` on the client until async `supabase.auth.getUser()` finishes.
  - `WorkbenchNavigation` passed that client `session.status` into `selectVisibleWorkbenchNavItems`, which treats any non-`"authenticated"` status (including `"loading"`) as unauthenticated—causing the `Login` link to flash next to `Review Queue` on `/reviews` while the account dropdown stayed hidden.
- **Safe Fix (Zero Auth Weakening):**
  - Pass server-verified `user` (`displayName`, `email`, `systemRole`, `qaRole`) from `src/app/(workbench)/layout.tsx` (which already awaited `requireUser()`) down into `WorkbenchLayout` → `WorkbenchSidebar`, `WorkbenchHeader`, and `WorkbenchNavigation`.
  - Use server-verified `systemRole` and `qaRole` immediately on first render (SSR + hydration), passing `{ status: "authenticated", role: systemRole }` to `selectVisibleWorkbenchNavItems` and rendering the user account menu immediately—completely eliminating the `Login` flash and hidden account menu on `/reviews` and all other workbench pages.
  - Keep `useAuthSession().signOut` for logout and preserve `selectVisibleWorkbenchNavItems` behavior for all unit tests.

---

## 12. Potential Regression Risks & Mitigations

| Risk | Mitigation |
| :--- | :--- |
| **Print/PDF layout breaks on `/projects/[id]/reviews/[reviewId]`** | Keep `print:hidden` on both `WorkbenchSidebar` and `WorkbenchHeader`, and `print:block print:bg-white print:text-black` on outer layout wrapper. |
| **Horizontal overflow when sidebar is expanded beside dense tables** | Apply `min-w-0 flex-1` on the main column flex wrapper so internal `overflow-x-auto` tables scroll inside `<main>` instead of expanding the viewport. |
| **Sidebar collapse preference causes SSR/hydration mismatch** | Default initial render to expanded (`false`) on server and hydrate collapsed state from `localStorage` inside `useEffect` (or `useSyncExternalStore` with `() => false` server snapshot), avoiding React hydration warnings. |
| **Unit tests in `route-access.test.ts` fail if `selectVisibleWorkbenchNavItems` signature changes** | Do NOT alter `selectVisibleWorkbenchNavItems` signature or return contract; reuse it as-is. |
| **Light Mode contrast regressions on new sidebar/badges** | Explicitly define and visually verify every new token in both Dark Mode and Light Mode screenshots. |

---

## 13. Testing Strategy (Stage 2 Verification)

1. **Automated Checks:**
   - `npx.cmd eslint src` (must pass with `0` errors, `0` warnings) + `npm.cmd run lint` (report any pre-existing `apps/` generated-file failures separately).
   - `npm.cmd run typecheck` (must pass with `0` errors).
   - `npm.cmd test` (all 92/92 unit tests must pass).
   - `npm.cmd run build` (must succeed cleanly).
2. **Live Browser & Theme Verification (Desktop `1440×900`, Tablet `768×1024`, Mobile `390×844`):**
   - Switch Dark → Light → Dark using the retained `ThemeToggle`; verify sidebar, header, badges, cards, and dialogs update cleanly; navigate across routes and hard-refresh to confirm `paw-theme` persistence with zero wrong-theme flash.
   - Verify expanded & collapsed sidebar states (including collapsed tooltips) and mobile drawer open/close/Escape/route-select.
   - Verify RBAC navigation visibility across **Admin** (`Admin` section visible), **QA Senior** (`Review Queue` visible, `Admin` hidden, zero `Login` hydration flash on `/reviews`), and **QA** (only `Workspace` visible).
   - Verify existing login/logout, protected route redirects, keyboard focus navigation, zero horizontal overflow, and print/PDF class preservation.
   - Capture required verification screenshots: Desktop Dark, Desktop Light, Tablet Dark, Mobile Dark, Mobile Light.

---

## 14. Expected Implementation Order (Stage 2)

1. **Step 1 — Design Tokens & Global CSS (`src/app/globals.css`, `src/lib/constants.ts`):** Add Dark/Light sidebar tokens, extended QA status tokens, link accent tokens, and dark/light scrollbar styling.
2. **Step 2 — Shared UI Primitives (`badge.tsx`, `dialog.tsx`, `tabs.tsx`, `breadcrumbs.tsx`, `empty-state.tsx`, `action-menu.tsx`, `index.ts`):** Extend `StatusBadge`, add dark scrollbar support to `Dialog`, and create the 4 reusable foundation primitives.
3. **Step 3 — Server Role Context & Hydration Fix (`src/app/(workbench)/layout.tsx`):** Pass server-verified `{ displayName, email, systemRole, qaRole }` into `WorkbenchLayout`.
4. **Step 4 — Collapsible Sidebar, Top Utility Header & Responsive Shell (`workbench-sidebar.tsx`, `workbench-navigation.tsx`, `workbench-header.tsx`, `workbench-layout.tsx`, `page-container.tsx`):** Implement expanded/collapsed desktop sidebar, tablet/mobile slide-over drawer, top utility header with separated System & QA role pills + retained `<ThemeToggle />` + account menu.
5. **Step 5 — Automated Checks & Live Browser Verification:** Run lint, typecheck, unit tests, production build, and live multi-role + Dark/Light + responsive verification with screenshots.

---

## Conflicts or Limitations Identified

- **None blocking Phase 1.** All Phase 1 requirements can be implemented safely without modifying any database schemas, migrations, RLS policies, API routes, worker logic, storage behavior, or theme persistence infrastructure.
- **Note on `/history` and `/upload`:** As instructed, `/history` and `/upload` will not be altered or repurposed in Phase 1, and no global Executions/History page will be added to the sidebar.
- **Note on `QA Manager` live testing:** As noted in Phase 0, `jehiel.feruell0@gmail.com` currently has `qa_role = 'qa'` while `jehiel.feruelo@concentrix.com` has `qa_role = 'qa_manager'`. Stage 2 live RBAC verification will verify Admin, QA Senior, and QA live, and verify QA Manager nav rendering via code/type checks unless updated QA Manager credentials are provided.
