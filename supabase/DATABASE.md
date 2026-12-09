# QA Automation Workbench — Supabase Database Documentation

This document describes the Phase 1 database schema defined in [20261208000001_initial_schema.sql](file:///c:/Users/jehiel.feruelo/Documents/GitHub/QA-Automation-Workbench/supabase/migrations/20261208000001_initial_schema.sql).

## Employee onboarding, projects, and AI usage

Apply `migrations/20261209000001_projects_usage_passwords.sql` and then `migrations/20261209000002_shared_projects.sql` before releasing the updated workbench. The shared-project migration preserves existing project names, IDs, and history. Employees now create a named project before uploading workbooks. Owners and admins can add existing workbench accounts as members. Project members can upload and view project activity, results, and token usage. Access is scoped by project membership in the database.

Apply `migrations/20261209000003_project_search.sql` to enable member search and project owner filtering. The activity-detail viewer reads the worker files retained under `apps/worker/artifacts` after checking access to the project activity. Stages whose artifacts are missing will display as unavailable.

Apply `migrations/20261209000004_project_views.sql` to enable the **Shared with Me** filter. It lets signed-in users read their own project membership rows. The **Created by Me** filter scopes projects to the signed-in owner, and admins can also use **All Projects**.

Set `APP_URL` to the workbench origin and allow `<APP_URL>/auth/confirm` in Supabase Auth redirect URLs. Configure Auth email delivery and use `templates/recovery.html` for the hosted **Reset Password** email template. The local Supabase configuration already references this template. The admin invite sends the setup link through this template and displays the initial password in the Admin screen for private sharing.

Set `QA_AI_MODEL_RATES_USD` in the server or worker environment to a JSON object keyed by the exact model ID returned by OpenAI. Each entry takes `inputPerMillion`, `outputPerMillion`, and optionally `cachedInputPerMillion`, in USD. Token usage is recorded even when a matching rate is absent. New totals include the priced requests and mark partial estimates when other rates are missing. Rates are captured when usage is recorded.

For example, the following illustrates the configuration format using placeholder rates and a placeholder model ID.

```dotenv
QA_AI_MODEL_RATES_USD='{"model-id":{"inputPerMillion":1,"outputPerMillion":4,"cachedInputPerMillion":0.25}}'
```

---

## 1. Tables & Purpose

| Table | Purpose | Key Columns |
| --- | --- | --- |
| `public.profiles` | Application user profile, role (`user` \| `admin`), and account active state (`is_active`), paired 1:1 with `auth.users`. | `id` (PK, FK → `auth.users.id`), `email`, `display_name`, `role`, `is_active`, `created_at`, `updated_at` |
| `public.workbooks` | Metadata and Cloudflare R2 object keys for uploaded Excel/CSV test-case workbooks. | `id` (PK), `user_id` (FK → `profiles.id`), `original_filename`, `object_key` (unique), `file_size`, `mime_type`, `created_at` |
| `public.execution_runs` | Top-level Playwright automation run summary, status, outcome counters, timestamps, and extensible run metadata (`jsonb`). | `id` (PK), `user_id` (FK → `profiles.id`), `workbook_id` (nullable FK → `workbooks.id`), `status`, counts (`total_cases`, `passed_cases`, `failed_cases`, `flaky_cases`, `cannot_run_cases`), `started_at`, `completed_at`, `metadata` |
| `public.execution_case_results` | Per-test-case outcomes, worker disposition, error messages, attempt counts, duration, and per-case metadata (`jsonb`). | `id` (PK), `run_id` (FK → `execution_runs.id`), `test_case_id`, `test_case_name`, `status`, `disposition`, `error_message`, `attempt_count`, `duration_ms`, `metadata` |
| `public.execution_screenshots` | Cloudflare R2 PNG screenshot references linked to a run and optionally to a specific case result. | `id` (PK), `run_id` (FK → `execution_runs.id`), `case_result_id` (nullable FK → `execution_case_results.id`), `object_key` (unique), `filename`, `content_type`, `file_size` |
| `public.audit_logs` | Immutable server-written audit trail for administrative and security actions (role changes, user provisioning/deactivation, deletions). | `id` (PK), `actor_id` (nullable FK → `profiles.id`), `action`, `target_type`, `target_id`, `metadata`, `created_at` |

---

## 2. Entity Relationships & Deletion Behavior

```text
auth.users (1) ──ON DELETE CASCADE──▶ (1) profiles
                                        │
        ┌───────────────────────────────┼───────────────────────────────┐
        ▼ (ON DELETE CASCADE)           ▼ (ON DELETE CASCADE)           ▼ (ON DELETE SET NULL)
   workbooks (N)                 execution_runs (N)                audit_logs (N)
        │                               │
        └──ON DELETE SET NULL──────────▶│
                                        ├──ON DELETE CASCADE──▶ execution_case_results (N)
                                        │                              │
                                        │                              ▼ (ON DELETE SET NULL)
                                        └──ON DELETE CASCADE──▶ execution_screenshots (N)
```

- **Deleting an `auth.users` account** cascades through `profiles` → `workbooks` → `execution_runs` → `execution_case_results` and `execution_screenshots`. `audit_logs.actor_id` is set to `NULL` so historical audit records remain intact.
- **Workbook ownership enforcement (`execution_runs_workbook_owner_fkey`):** `workbooks` declares `UNIQUE (id, user_id)` and `execution_runs` uses a composite foreign key `FOREIGN KEY (workbook_id, user_id) REFERENCES public.workbooks (id, user_id) ON DELETE SET NULL (workbook_id)`. This prevents a run from referencing another user's workbook **even when called via `service_role`**, while allowing `workbook_id` to be `NULL`.
- **Deleting a `workbooks` row** sets only `execution_runs.workbook_id = NULL` (`ON DELETE SET NULL (workbook_id)`), keeping `execution_runs.user_id` (`NOT NULL`) and historical run reports intact.
- **Screenshot consistency enforcement (`execution_screenshots_case_result_run_fkey`):** `execution_case_results` declares `UNIQUE (id, run_id)` and `execution_screenshots` uses a composite foreign key `FOREIGN KEY (case_result_id, run_id) REFERENCES public.execution_case_results (id, run_id) ON DELETE SET NULL (case_result_id)`. This guarantees that any screenshot linked to a case result belongs to the **same `execution_runs.id`**, even when inserted via `service_role`.
- **Deleting an `execution_runs` row** cascades to delete all child `execution_case_results` and `execution_screenshots` rows.
- **Deleting an individual `execution_case_results` row** sets only `execution_screenshots.case_result_id = NULL` (`ON DELETE SET NULL (case_result_id)`), keeping `execution_screenshots.run_id` (`NOT NULL`) intact.

---

## 3. Database Privileges & Row Level Security (RLS)

### Explicit Least-Privilege Grants
Before RLS is even evaluated, table/column grants follow least-privilege boundaries:
- **`PUBLIC` and `anon`:** All table privileges are explicitly revoked across all six tables. Trigger functions (`set_updated_at`, `protect_profile_privileged_fields`, `handle_new_user`) also revoke direct `EXECUTE` from `PUBLIC`, `anon`, and `authenticated`.
- **`authenticated`:**
  - `profiles`: `SELECT`, `UPDATE (display_name)` only (cannot `INSERT`, `DELETE`, or target `id`, `email`, `role`, `is_active` via SQL updates).
  - `workbooks`, `execution_runs`, `execution_case_results`: `SELECT`, `INSERT`, `UPDATE`, `DELETE` (scoped by RLS).
  - `execution_screenshots`: `SELECT`, `INSERT`, `DELETE` (no `UPDATE`).
  - `audit_logs`: `SELECT` only (admins only via RLS).
- **`service_role` (`SUPABASE_SECRET_KEY`):** Granted `SELECT, INSERT, UPDATE, DELETE` on `profiles`, `workbooks`, `execution_runs`, `execution_case_results`, and `execution_screenshots`, and append-only `SELECT, INSERT` on `audit_logs`.

### Non-Recursive Helpers
To prevent PostgreSQL infinite recursion (`42P17`) when a policy on `public.profiles` or child tables checks `profiles.role` or `profiles.is_active`, two `SECURITY DEFINER` helpers are used with locked `SET search_path = ''`:

- `public.is_admin()`: returns `true` only if `auth.uid()` matches a `profiles` row where `role = 'admin'` and `is_active = true`.
- `public.is_active_user()`: returns `true` only if `auth.uid()` matches a `profiles` row where `is_active = true`.

Both helpers revoke `EXECUTE` from `PUBLIC` and `anon`, and grant `EXECUTE` only to `authenticated` and `service_role`.

### Per-Table Access Matrix

| Table | `SELECT` | `INSERT` | `UPDATE` | `DELETE` |
| --- | --- | --- | --- | --- |
| `profiles` | Own row (`id = auth.uid()`) or active `admin` | Denied for client JWTs (created by `handle_new_user` trigger) | Own row if active (`role` & `is_active` locked by trigger) | Denied for client JWTs (`service_role` / `auth.users` only) |
| `workbooks` | Own rows (if active) or active `admin` | Own rows if active | Own rows if active | Own rows (if active) or active `admin` |
| `execution_runs` | Own rows (if active) or active `admin` | Own rows if active; referenced `workbook_id` must belong to caller | Own rows if active; `workbook_id` must belong to caller | Own rows (if active) or active `admin` |
| `execution_case_results` | Parent run owned by active user or active `admin` | Parent run owned by active user | Parent run owned by active user | Parent run owned by active user or active `admin` |
| `execution_screenshots` | Parent run owned by active user or active `admin` | Parent run owned by active user; optional `case_result_id` must belong to the same `run_id` | Denied (replace by delete + insert or server route) | Parent run owned by active user or active `admin` |
| `audit_logs` | Active `admin` only | Denied for client JWTs (`service_role` only) | Denied | Denied |

### Signup & Role Escalation Protections
1. `public.handle_new_user()` runs `AFTER INSERT ON auth.users` with `SECURITY DEFINER SET search_path = ''` and **hardcodes** `role = 'user'` and `is_active = true`. User-supplied signup metadata (`raw_user_meta_data`) is only read for `display_name` / `full_name` and is **never** trusted for `role` or `is_active`.
2. `public.protect_profile_privileged_fields()` (`BEFORE UPDATE ON public.profiles`) raises SQLSTATE `42501` if `id`, `email`, `role`, or `is_active` changes outside `service_role` (`SUPABASE_SECRET_KEY`) or database owner roles (`postgres`, `supabase_admin`, `supabase_auth_admin`).

---

## 4. Secure First Administrator Bootstrap & Public Signup Restrictions

This application is strictly for internal company use: **public self-registration must be disabled** so only invited employees can join.

### Required Supabase Auth Settings
1. In **Supabase Dashboard → Authentication → Sign In / Providers → Email**, **disable** **Allow new users to sign up** (*Enable email signup = OFF*).
   *(Hiding a registration button in the frontend does not disable Supabase's public `/auth/v1/signup` endpoint; disabling it in the Supabase Dashboard blocks public account creation at the auth layer while still allowing `auth.admin.inviteUserByEmail()`.)*

### Safe First Administrator Bootstrap Procedure
Because `handle_new_user()` always inserts new profiles with `role = 'user'`, initialize the first administrator manually through trusted backend/SQL steps:

1. **Create the initial user via Supabase Dashboard:**
   - Open **Authentication → Users → Add user → Create new user** (or **Invite user**).
   - Enter the first administrator's company work email (for example, `first.admin@company.example`).
   - Confirm the `on_auth_user_created` trigger created their profile with `role = 'user'`.
2. **Verify the target email resolves to exactly one profile (SQL Editor):**
   ```sql
   SELECT id, email, role, is_active
   FROM public.profiles
   WHERE lower(email) = lower('first.admin@company.example');
   ```
   Confirm the query returns **exactly 1 row** before continuing.
3. **Promote and record the bootstrap audit entry atomically (SQL Editor as `postgres`):**
   ```sql
   BEGIN;

   DO $$
   DECLARE
     v_match_count integer;
     v_admin_id uuid;
   BEGIN
     SELECT count(*), min(id)
     INTO v_match_count, v_admin_id
     FROM public.profiles
     WHERE lower(email) = lower('first.admin@company.example');

     IF v_match_count <> 1 THEN
       RAISE EXCEPTION 'Expected exactly 1 profile for bootstrap email, found %', v_match_count;
     END IF;

     UPDATE public.profiles
     SET role = 'admin', is_active = true
     WHERE id = v_admin_id;

     INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
     VALUES (
       v_admin_id,
       'bootstrap.admin_assigned',
       'profile',
       v_admin_id::text,
       jsonb_build_object('source', 'sql_editor', 'initial_bootstrap', true)
     );
   END $$;

   COMMIT;
   ```
4. **Verify result:** Confirm `role = 'admin'` and `is_active = true` in `public.profiles`, and verify the `bootstrap.admin_assigned` entry in `public.audit_logs`. Subsequent employee invitations and admin promotions should be performed from `/admin` using `SUPABASE_SECRET_KEY`.

---

## 5. How Future Next.js API Routes Should Interact with the Database

1. **User-Scoped Requests (`/api/conversions`, `/api/automation`, `/api/history`):**
   - Authenticate the caller with an SSR Supabase client configured with `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` + Next.js cookies (`@supabase/ssr`).
   - Reject unauthenticated callers (`401`) and inactive profiles (`profile.is_active === false`, `403`).
   - Perform reads/writes with the **user-scoped SSR client** so Postgres RLS enforces row isolation automatically (`user_id = auth.uid()`).
   - For Cloudflare R2 artifact registration (`POST /api/automation`), generate the R2 object keys server-side (scoped by `user_id` and `runId`), upload artifacts to R2 before temporary local cleanup, and insert `workbooks`, `execution_runs`, `execution_case_results`, and `execution_screenshots` rows tied to the authenticated user.
2. **Privileged Admin Requests (`/api/admin/users`, `/api/admin/audit-logs`):**
   - First verify the caller's session via the user-scoped SSR client and confirm `profiles.role === 'admin' && profiles.is_active === true` (`403` otherwise).
   - Execute privileged user mutations (`auth.admin.createUser`, changing `role` or `is_active`) using a separate **server-only admin client** initialized with `SUPABASE_SECRET_KEY`.
   - Write an entry to `public.audit_logs` via the admin client for every privileged mutation (`user.created`, `user.role_updated`, `user.status_updated`, `run.deleted`).
3. **Never Expose Secret Keys:**
   - Never import `SUPABASE_SECRET_KEY` or Cloudflare R2 credentials (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`) in `"use client"` components or `NEXT_PUBLIC_*` variables.

---

## 6. Assumptions & Limitations
- **PostgreSQL 15+ Required:** Column-scoped `ON DELETE SET NULL (workbook_id)` and `ON DELETE SET NULL (case_result_id)` require PostgreSQL 15 or newer (standard across current Supabase managed instances and local CLI images).
- **Private Run Ownership Model:** Workbooks, runs, case results, and screenshots are private to their owner (`user_id = auth.uid()`) unless accessed by an active `admin`. Shared team visibility would require an additional policy or team/workspace membership table later.
- **Worker Status Compatibility:** `execution_case_results.status` currently accepts both `'CANNOT_RUN'` (UI convention) and `'CANNOT RUN'` (worker output) until normalized at the API persistence boundary.
- **Append-Only Audit Logs:** `service_role` has `SELECT` and `INSERT` privileges on `public.audit_logs` only; `UPDATE` and `DELETE` are omitted intentionally to keep the audit trail tamper-resistant via API keys.
