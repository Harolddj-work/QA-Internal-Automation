# Phase 1 Refinement — Sidebar & Header Visual Redesign: Implementation Plan

**Project:** QA-Internal-Automation  
**Phase:** 1 Refinement — Sidebar & Header Visual Polish  
**Stage:** Stage 1 (Inspection & Refinement Plan Only — No Code Modified Yet)  
**Date:** December 11, 2026  
**Visual Direction:** Modern, clean, floating widget-style workspace shell inspired by the RequEase reference composition, strictly preserving QA-Internal-Automation's **dark midnight-teal / emerald** identity and **Light Mode** support.

> **Reference Image Note:** `image(3).webp` was not attached directly to the prompt payload, so this refinement plan is grounded directly in the explicit RequEase visual characteristics documented in the refinement brief (distinct floating/rounded left sidebar panel, separate rounded horizontal top header panel, clean canvas separation between chrome and main workspace, comfortable nav spacing, minimal right-aligned header utility group with bell icon, retained theme toggle, and avatar + display name + distinct role profile trigger). If you want to attach `image(3).webp` before Stage 2, I can fine-tune exact corner radii, padding, or proportions against it.

---

## 1. Current Phase 1 Shell Inspection Summary

Inspected files:
- `src/components/layout/workbench-layout.tsx`
- `src/components/layout/workbench-sidebar.tsx`
- `src/components/layout/workbench-header.tsx`
- `src/components/layout/workbench-navigation.tsx`
- `src/components/layout/theme-toggle.tsx` & `theme-switch.tsx`
- `src/components/theme/theme-provider.tsx`
- `src/app/globals.css`
- `src/app/(workbench)/layout.tsx`

### What Currently Looks "Flat" vs. the Desired Widget-Panel Shell
1. **Flush edge-to-edge chrome:** Currently `WorkbenchSidebar` (`border-r`, `h-screen`) and `WorkbenchHeader` (`border-b`, flush top) touch the viewport edges directly, creating a traditional flat split-frame rather than distinct rounded floating workspace panels separated by subtle canvas breathing room.
2. **Header user control looks like a plain text button:** Currently `WorkbenchHeader` renders role badges separately from a plain bordered text button (`ryanchristian.robles@co... ▾`) with no avatar circle, and no notification bell entry point.
3. **Sidebar footer duplicates user identity:** Currently `WorkbenchSidebar` renders the user's initials avatar and email in the desktop sidebar footer while the Top Header also shows the user's name/email. Moving the visual avatar + display name + distinct role labels into the unified Top Header profile trigger lets the desktop sidebar stay ultra-clean (branding, grouped nav items, subtle dividers, collapse/expand control only—with zero clock/date widget and zero duplicated account actions).
4. **Navigation spacing & active pill polish:** Nav items can be refined with slightly more comfortable vertical breathing room (`py-2.5`, `rounded-xl`), quieter inactive styling, a crisp subtle active surface with restrained emerald/aqua accent, and subtle horizontal group dividers.

---

## 2. Exact Visual Refinements Planned

### A. Floating Widget-Panel Shell (`workbench-layout.tsx` & `globals.css`)
- **Canvas Background:** Outer shell uses `--bg-deep` (`#011a23` in Dark Mode, `#e8f1f5` in Light Mode) so the floating rounded sidebar and header panels naturally separate from the canvas without heavy shadows.
- **Desktop (`lg+`) Frame Composition:**
  - Outer padding (`lg:p-3 lg:gap-3`) creates clean, consistent gutters around the floating left sidebar panel and the right column.
  - Right column stacks the floating rounded `WorkbenchHeader` panel (`rounded-2xl`, subtle border + `--shell-panel-shadow`) above `<main id="main-content">` (keeping `min-w-0 flex-1` and `print:p-0 print:bg-white` so PDF printing stays pristine).
- **Tablet & Mobile (`<lg`):** Uses clean compact top spacing (`p-2.5 sm:p-3`) around the rounded header bar with zero horizontal overflow.

### B. Refined Left Sidebar (`workbench-sidebar.tsx` & `workbench-navigation.tsx`)
- **Surface:** Rounded floating panel on desktop (`rounded-2xl`, `h-[calc(100vh-1.5rem)]`, `sticky top-3`, `border border-[var(--sidebar-border)]`, `bg-[var(--surface-sidebar)]`, `shadow-[var(--shell-panel-shadow)]`).
- **Structure (Strictly No Date/Time Widget, No Duplicated Account Actions):**
  1. **Brand Header:** Concentrix logo tile + app name (`QA Automation Workbench`) + subtle collapse toggle button (`PanelLeftClose` when expanded).
  2. **Grouped Navigation (`WorkbenchNavigation`):**
     - **Workspace:** `Dashboard` (`/dashboard`), `Projects` (`/projects`)
     - **QA Workspace** *(visible only when `qaRole` is `qa_senior` or `qa_manager`)*: `Review Queue` / `QA Manager Queue` (`/reviews`)
     - **Administration** *(visible only when `systemRole === "admin"`)*: `Admin` (`/admin`)
     - Comfortable item padding (`py-2.5 px-3`), `rounded-xl` hover/active pills, consistent `h-4 w-4` Lucide icons, quiet inactive text (`--text-secondary`), clear active fill (`--nav-active-bg`) + subtle border (`--nav-active-border`) + restrained left accent bar, and subtle horizontal dividers (`border-t border-[var(--sidebar-border)]`) between groups.
  3. **Collapsed Desktop Mode (`w-[68px]`):**
     - Recognizable Concentrix logo centered at top, icon-only `rounded-xl` nav items centered with Radix `Tooltip` (`side="right"`), subtle group dividers, and a clean bottom expand toggle (`PanelLeftOpen` with Radix `Tooltip`).
  4. **Responsive Drawer (`<lg`):**
     - Rounded right edge (`rounded-r-2xl`), dimmed backdrop, closes on route select, backdrop click, `X` button, or `Escape`, and shows a compact read-only user/role summary in the mobile drawer footer (still zero duplicate `Settings` or `Logout` buttons).

### C. Refined Top Utility Header (`workbench-header.tsx`)
- **Surface:** Distinct rounded floating horizontal panel (`rounded-2xl`, `min-h-16`, `border border-[var(--border-subtle)]`, `bg-[var(--surface-header-panel)]`, `shadow-[var(--shell-panel-shadow)]`, `backdrop-blur-md`).
- **Left Section:**
  - Mobile/tablet menu button (`lg:hidden`) + compact brand mark on mobile (`lg:hidden`) so sidebar branding isn't repeated on desktop.
  - Clean current page context title on desktop (`Dashboard`, `Projects`, `Workbook & Test Cases`, `Review Queue`, `Administration`, `Settings`, etc.).
- **Right Section (Simplified 3-Control Horizontal Utility Group — No Separate Role Badges in Header Bar):**
  - Remove the separate `Admin`/`User` and `QA`/`QA Senior`/`QA Manager` role badges completely from the Top Utility Header bar.
  - The right side of the header contains **only** these 3 controls in order:
    1. **Notification Bell Icon (Presentational / Disabled):** `Bell` icon from `lucide-react` inside a subtle `IconButton` with `disabled`, `aria-label="Notifications (coming soon)"`, and a Radix `Tooltip` explaining *"Notifications are not enabled yet."* — **zero fake badges, zero unread counts, zero mock data, zero backend changes.**
    2. **Retained `<ThemeToggle />`:** Exact existing component untouched, always visible and accessible across desktop expanded, desktop collapsed, tablet, and mobile.
    3. **Circular User Profile Avatar + Dropdown Indicator:** Compact rounded trigger displaying only the circular **Initials Avatar** (`h-9 w-9`, derived from server-verified `displayName || email`) paired with a `ChevronDown` indicator (no text display name or role pills crowding the top bar).
  - **Account Dropdown Menu (Opened by Profile Avatar):**
    - Top identity section inside the dropdown: user display name, email, and **distinct System Role (`Admin` or `User`) & QA Role (`QA`, `QA Senior`, or `QA Manager` — rendered only when server-verified `qaRole !== null`, never merged and never defaulting `null` to `qa`)**.
    - Preserved working actions below a subtle divider:
      - `Settings` → `/settings`
      - `Change Password` → `/settings#change-password`
      - `Logout` → existing `useAuthSession().signOut()` with inline error alert banner.
    - Authentication and role permissions remain completely unchanged.

---

## 3. Files Expected to Modify (5 Files Only — 0 New Files)

All refinements reuse the existing Phase 1 shell components; no new files or npm dependencies are needed:

| # | File Path | Planned Refinement |
| :---: | :--- | :--- |
| 1 | `src/app/globals.css` | Add subtle floating panel tokens for Dark & Light Mode (`--surface-header-panel`, `--shell-panel-shadow`) without altering existing surface, text, or status tokens. |
| 2 | `src/components/layout/workbench-layout.tsx` | Update outer wrapper to `--bg-deep` canvas with balanced floating-panel gutters (`lg:p-3 lg:gap-3`) while preserving `useSyncExternalStore` collapse persistence (`paw-sidebar-collapsed`), `min-w-0 flex-1`, and `print:p-0 print:block print:bg-white`. |
| 3 | `src/components/layout/workbench-sidebar.tsx` | Style desktop sidebar as a floating `rounded-2xl` panel (`240px` expanded / `68px` collapsed), refine spacing/dividers, remove duplicate desktop user card from sidebar footer (keeping collapse/expand control cleanly accessible), and polish mobile drawer rounding. |
| 4 | `src/components/layout/workbench-navigation.tsx` | Refine nav item rounding (`rounded-xl`), vertical spacing (`py-2.5`), subtle group dividers, active indicator styling, and quiet inactive states in both Dark and Light modes. |
| 5 | `src/components/layout/workbench-header.tsx` | Style as a distinct floating `rounded-2xl` top utility header; remove separate role badges from the top bar; keep only `[Bell (disabled)]`, `[ThemeToggle]`, and `[Circular Avatar + Chevron]` on the right; place display name, email, and distinct System Role & QA Role labels inside the Account dropdown above `Settings`, `Change Password`, and `Logout`. |

### Explicitly Untouched (Protected)
- `src/components/theme/theme-provider.tsx`, `THEME_INIT_SCRIPT`, `THEME_STORAGE_KEY`, `ThemeToggle`, `ThemeSwitch`
- `src/app/(workbench)/layout.tsx` (already passes fail-closed server-verified `user` and `qaRole`)
- All page implementations (`/dashboard`, `/projects/**`, `/reviews`, `/admin`, `/settings`, `/login`, `/upload`, `/history/**`)
- All 22 API routes, `src/proxy.ts`, `src/lib/supabase/**`, `src/services/**`, `apps/worker/**`, `supabase/**`, `package.json`, and storage / Cloudflare R2.

---

## 4. Potential Regression Risks & Mitigations

| Risk | Mitigation |
| :--- | :--- |
| **Desktop floating sidebar height mismatch (`100vh` vs. outer padding)** | Use `h-[calc(100vh-1.5rem)] sticky top-3` matching `lg:p-3` so the sidebar fits the viewport cleanly with internal `.qa-scrollbar` scrolling and no double scrollbars. |
| **Header crowding on tablet (`768px`) or mobile (`390px`)** | Because the top bar right cluster contains only `[Bell]`, `[ThemeToggle]`, and `[Circular Avatar ▾]` (with display name and distinct System/QA roles cleanly inside the dropdown), the header stays spacious and uncluttered at every breakpoint (`390px`, `768px`, and `1440px`). |
| **Print / PDF certification margin or background leakage** | Keep `print:hidden` on sidebar and header and `print:p-0 print:gap-0 print:block print:bg-white print:text-black` on outer layout wrapper. |
| **Light Mode contrast on floating panels** | Define `--surface-header-panel: #ffffff` and soft `--shell-panel-shadow` in `.light` / `[data-theme="light"]` against `--bg-deep: #e8f1f5` so panels separate cleanly with crisp dark text. |

---

## 5. Verification Plan (Stage 2)

1. **Automated Regression Checks:**
   - `npx.cmd eslint src` (0 errors, 0 warnings)
   - `npm.cmd run typecheck` (0 errors)
   - `npm.cmd test` (92/92 unit tests passing)
   - `npm.cmd run build` (successful production build; report any pre-existing warnings separately)
2. **Live Responsive & Theme Screenshots (Chrome):**
   1. Desktop (`1440×900`) Dark Mode — expanded sidebar
   2. Desktop (`1440×900`) Dark Mode — collapsed sidebar
   3. Desktop (`1440×900`) Light Mode (including reload persistence check)
   4. Tablet (`768×1024`) layout
   5. Mobile (`390×844`) Dark Mode (plus drawer open/close check)
   6. Mobile (`390×844`) Light Mode

---

## 6. Recorded Phase 2 Requirement — Projects Page Redesign *(Strictly Out of Scope for Phase 1 Refinement)*

Recorded here for **Phase 2** implementation only (**will NOT be implemented during Phase 1 Refinement**):

- **Expandable Project-List Layout:** Redesign `/projects` into an expandable/collapsible project-list workspace organized into two mutually exclusive groups:
  1. **`Created by Me`** — projects created by the currently authenticated user.
  2. **`Shared with Me`** — projects created by other users and shared with the currently authenticated user.
  - *Mutual exclusivity rule:* A project must never appear in both categories.
- **Required Controls & Visual Elements:**
  - Projects heading or selector.
  - Filter / sorting control.
  - Create Project (`+`) button.
  - Expandable and collapsible project categories.
  - Clear folder / project icons.
  - Clean active / hover state for project entries.
  - Unified search capable of finding projects across both categories.
- **Data & Permission Preservation:**
  - Backed exclusively by existing Supabase queries, project records, ownership, sharing permissions, membership access, and project detail navigation (zero mock data).
  - Fully compatible with existing project-sharing rules (authorized project members retain access to shared workbooks and project resources per their permissions, and Admin/QA Manager visibility rules remain intact).
