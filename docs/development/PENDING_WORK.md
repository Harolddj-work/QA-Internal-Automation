# Pending Work Handover (Package 4 Continuation)

The modular monolith restructuring (Package 5) is complete and verified. The following Package 4 items remain paused pending project owner approval and live verification:

## 1. Pending Supabase Migration Approval
- **Unapplied migration:** `supabase/migrations/20261215000001_qa_signatures_and_certified_protection.sql`
- **Contents:**
  - Creates private `public.qa_review_signatures` table with project-scoped RLS `SELECT` and no direct client write grants.
  - Replaces 5-arg `qa_review_action` / `qa_review_action_core` with 6-arg versions requiring valid PNG `signature_data` for `approve` and `release` atomically with revision increment.
  - Updates `qa_submit_project_review` to reject already certified projects under a `projects` `FOR UPDATE` row lock.
- **Required compatibility flag:** `QA_SIGNATURES_MIGRATION_APPLIED=true`
  - **Current state:** Disabled (unset). `src/app/api/qa/reviews/route.ts` validates signatures server-side but continues calling the live 5-arg `qa_review_action` RPC until the migration is approved and applied.
  - **Activation order:** (1) Apply `20261215000001_qa_signatures_and_certified_protection.sql` to Supabase, (2) set `QA_SIGNATURES_MIGRATION_APPLIED=true` in the runtime environment, (3) verify end-to-end signature persistence and printable PDF rendering.

## 2. Remote Database Security Verification
- Run the consolidated read-only SQL verification query against `qa-automation-workbench` (`ravfeqcamevnrulymnve`) to confirm:
  - `20261214000001` (and `20261215000001` once applied) are recorded in `supabase_migrations.schema_migrations`.
  - `qa_reviews.revision` is `NOT NULL DEFAULT 1` with positive check constraint.
  - `qa_review_action_core` is NOT executable by `authenticated` or `anon`.
  - Obsolete `qa_review_action` overloads are absent.

## 3. Manual Browser & Responsive Acceptance
Verify at **1440×900**, **768×1024**, and **390×844** in both **Dark Mode** and **Light Mode**:
- Login cleanup (no `Return to Workbench` button or `Auth Connected` badge; sign-in spinner works).
- Projects sidebar toggle (`Personal` / `Shared with Me`), `/projects` redirect, Active & Certified tabs, certified breadcrumb return (`&tab=certified`), and 10-per-page pagination across all interactive tables.
- Selected test case execution spinners (`Running` / `Queued` badges on targeted cases only) on an authorized test project.
- End-to-end signature workflow (after migration approval): QA Senior `Sign & Approve`, QA Manager return → fresh QA Senior signature → QA Manager `Sign & Certify`, formal A4 Print / Save PDF with both signatures and legacy unsigned fallback.
- Certified project submission protection (`Send Project to QA Senior` disabled + `409 Conflict` server enforcement).
- Administration tabs (Overview, Users, Invitations status distinction, AI Usage 200-event window notice, sanitized Audit Logs) and route loading skeletons.
