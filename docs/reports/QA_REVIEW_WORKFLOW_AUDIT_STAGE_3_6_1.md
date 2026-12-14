# QA Review Workflow Audit — Phase 3, Stage 3.6.1

**Project:** `QA-Internal-Automation`  
**Audit Date:** 2026-12-14  
**Mode:** Inspection & Implementation Planning Only (Zero source/schema/migration modifications)  
**Git Branch:** `jeh` (`jeh...origin/jeh [ahead 3]`, uncommitted Stages 3.1–3.5 UI work preserved untouched)

---

## 1. Executive Summary

This audit investigated two functional defects in the QA review and certification workflow and assessed compatibility for the upcoming Stage 3.7 Certified Projects directory:

1. **Confirmed issue — Redundant "Claim Review" action:** `qa_submit_project_review` already validates and requires an active, non-submitter QA Senior (`projects.qa_senior_id`) before allowing submission, yet inserts the new `qa_reviews` row with `status = 'submitted'` and `reviewer_id = NULL`. Because `qa_review_action_core` and the Review Details page require `status = 'in_review'` and `reviewer_id = auth.uid()` before `approve` or `senior_return` are permitted, the assigned QA Senior is forced to click **Claim Review** first.
2. **Confirmed issue — QA Manager return bypasses QA Senior:** Inside `qa_review_action_core`, `decision = 'manager_return'` sets `qa_reviews.status = 'returned'` — the exact same terminal status used by `senior_return`. That closes the review, removes it from the QA Senior's `qa_review_queue`, resets the Project Progress stepper to Stage 0 (`QA`), and strips the QA Senior of review actions, routing the project directly back to QA instead of the assigned QA Senior.
3. **Database migration required (small, atomic, backward-compatible):** Both root causes live inside PostgreSQL `SECURITY DEFINER` RPCs (`qa_submit_project_review`, `qa_assign_project_senior`, `qa_review_action_core`, `qa_review_action`, and `qa_project_review_events`). Resolving them safely requires **one focused Supabase SQL migration** (modifying RPCs only — no new table columns or constraint changes are required under the recommended approach) plus small frontend updates to reflect manager-returned state clearly.
4. **Certified Projects directory (Stage 3.7) is RLS-ready:** Existing `qa_reviews` columns (`status`, `manager_id`, `manager_name`, `certified_at`, `decision_note`, `exceptions`) and `can_access_project()` already permit `qa_manager` users to query all certified projects and filter by `manager_id = auth.uid()` without broadening permissions.

---

## 2. Current Review Workflow

1. **Assign QA Senior:** Project owner or admin selects an active QA Senior via `QaProjectReview` → `POST /api/qa/reviews` (`action: "assign_senior"`) → RPC `qa_assign_project_senior`. This sets `projects.qa_senior_id = senior` and ensures the QA Senior is added to `project_members`.
2. **Submit Project:** A project member clicks **Send Project to QA Senior** → `POST /api/qa/reviews` (`action: "submit_project"`) → RPC `qa_submit_project_review`. This verifies `qa_project_assignee(project, auth.uid()) IS NOT NULL`, snapshots active cases, and inserts `qa_reviews` with `status = 'submitted'`, `reviewer_id = NULL`.
3. **Manual Claim (Redundant):** Assigned QA Senior sees the review in `/reviews` (`qa_review_queue`), opens `/projects/[projectId]/reviews/[reviewId]`, sees **Claim Review** (`canClaim = true`, `canReview = false`), and clicks **Claim Review** → `qa_review_action('claim')` → sets `status = 'in_review'`, `reviewer_id = auth.uid()`.
4. **QA Senior Decision:** QA Senior clicks **Send to QA Manager** (`approve` → `status = 'approved'`, `reviewed_at = clock_timestamp()`) or **Return to QA** (`senior_return` → `status = 'returned'`, `reviewed_at = clock_timestamp()`).
5. **QA Manager Decision:** QA Manager sees `'approved'` reviews in `/reviews` (`qa_review_queue`) and either:
   - Clicks **Release Certification** (`release` → `'certified'` or `'certified_with_exceptions'`, sets `manager_id`, `manager_name`, `certified_at`, `exceptions`), **or**
   - Clicks **Return to QA** (`manager_return` → sets `status = 'returned'`, closing the review and sending the project directly back to QA).

---

## 3. Expected Corrected Review Workflow

**Forward path:** `QA` → `QA Senior` → `QA Manager` → `Certified`
- **QA assigns QA Senior (before submission):** Updates `projects.qa_senior_id` only; no review is created or claimed prematurely.
- **QA submits project:** `qa_submit_project_review` atomically resolves `assignee := qa_project_assignee(project, auth.uid())` and inserts `qa_reviews` with `status = 'in_review'` and `reviewer_id = assignee`. No manual **Claim Review** is required; the review immediately appears in the assigned QA Senior's Review Queue with `approve` / `senior_return` enabled.
- **QA Senior approves:** Transitions `in_review` → `approved` (into QA Manager's queue).
- **QA Manager certifies:** Transitions `approved` → `certified` or `certified_with_exceptions`.

**Return path:**
- **QA Manager returns (`manager_return`):** Records manager feedback (`manager_id`, `manager_name`, `decision_note`, audit event `qa.review_manager_return`) and transitions `approved` → **`in_review`** (preserving `reviewer_id` as the active assigned QA Senior). The review remains open, immediately reappears in the assigned QA Senior's Review Queue, keeps Project Progress at Stage 1 (`QA Senior`), and lets the QA Senior immediately resume review (either re-approve to QA Manager or return to QA) without claiming again.
- **QA Senior returns (`senior_return`):** Transitions `in_review` → **`returned`** (closed; Stage 0 `QA`). QA corrects issues and creates a new submission when ready.

---

## 4. Root Cause of Redundant "Claim Review" Action

**Classification:** **Confirmed issue**

1. `qa_submit_project_review` (`supabase/migrations/20261210000005_require_assigned_qa_senior.sql:49-72`):
   - Line 56 verifies `qa_project_assignee(project, auth.uid()) IS NOT NULL`.
   - Lines 66–67 insert `(project_id, submitted_by, snapshot, submission_note)` without setting `status` or `reviewer_id`, so table defaults apply (`status = 'submitted'`, `reviewer_id = NULL`).
2. `qa_review_action_core` (`supabase/migrations/20261210000007_certify_unrun_cases_with_exceptions.sql:8-13`):
   - Line 11 rejects `approve` and `senior_return` unless `item.status = 'in_review'` AND `item.reviewer_id = auth.uid()`.
3. `ReviewPage` (`src/app/(workbench)/projects/[projectId]/reviews/[reviewId]/page.tsx:78-83`):
   - Line 78 sets `canClaim = canActAsSenior && detail.status === "submitted"`.
   - Lines 79–82 set `canReview = canActAsSenior && detail.status === "in_review" && detail.reviewer_id === user.id`.
4. **Related secondary finding (`qa_assign_project_senior`, `20261210000005:42-43`):** Reassigning an open `in_review` project to a replacement QA Senior resets `status = 'submitted', reviewer_id = NULL`, re-introducing a manual claim step after reassignment.

---

## 5. Root Cause of Incorrect QA Manager Return Routing

**Classification:** **Confirmed issue** (database RPC root cause, propagated to Review Queue, Progress Stepper, and Review Details UI)

1. `qa_review_action_core` (`supabase/migrations/20261210000007_certify_unrun_cases_with_exceptions.sql:37-41`):
   - Line 37 sets `next_status := CASE WHEN decision = 'manager_return' THEN 'returned' ... END` — identical to `senior_return` on line 18.
2. **Downstream cascading effects of `status = 'returned'`:**
   - `qa_reviews_one_open_project_idx` (`20261210000003:3-4`) only treats `('submitted', 'in_review', 'approved')` as open; `'returned'` closes the review.
   - `qa_review_queue` (`20261210000005:96-102`) only returns `status IN ('submitted', 'in_review')` for QA Senior; `'returned'` vanishes from the QA Senior queue.
   - `qa_review_action_core` (`20261210000007:11`) blocks QA Senior from acting on `'returned'` reviews.
   - `QaProjectReview` (`src/features/projects/qa-project-review.tsx:192-199`) maps `'returned'` to `stage = 0` (`QA`).
   - `QaReviewDetails` (`src/features/projects/qa-review-details.tsx:467`) labels the QA Manager's return button `"Return to QA"`.
3. **Related audit-note overwrite risk (`Confirmed issue`):** `qa_project_review_events` (`20261210000003:120-123`) reads `qa.review_manager_return` notes from `r.decision_note` rather than `a.metadata->>'note'`. Once a review can be returned to QA Senior, re-approved, and later certified on the same `qa_reviews` row, overwriting `r.decision_note` during certification would overwrite the historical manager-return note displayed in Review History unless `audit_logs.metadata` stores `'note'` and `qa_project_review_events` reads `coalesce(a.metadata->>'note', r.decision_note)`.

---

## 6. Current vs. Proposed Status Transition Matrices

### A. Current Implemented Workflow

| Current Status | Acting Role | Action | Resulting Status | Assigned Reviewer (`reviewer_id`) | Next Responsible Role |
|---|---|---|---|---|---|
| *(none / closed)* | QA / Member | `submit_project` | `submitted` | `NULL` | QA Senior (must claim) |
| `submitted` | Assigned QA Senior | `claim` | `in_review` | `auth.uid()` | QA Senior |
| `in_review` | Claimed QA Senior | `approve` | `approved` | `auth.uid()` (preserved) | QA Manager |
| `in_review` | Claimed QA Senior | `senior_return` | `returned` | `auth.uid()` (preserved) | QA |
| `in_review` | Owner / Admin | `assign_senior` (new) | `submitted` | `NULL` (cleared) | New QA Senior (must claim) |
| `approved` | QA Manager | `release` (0 exceptions) | `certified` | preserved | None (final) |
| `approved` | QA Manager | `release` (>0 exceptions) | `certified_with_exceptions` | preserved | None (final) |
| `approved` | QA Manager | `manager_return` | `returned` *(BUG)* | preserved | QA *(BUG — skips Senior)* |

### B. Recommended Corrected Workflow (Reusing Existing Statuses — No Schema Constraint Change)

| Current Status | Acting Role | Action | Resulting Status | Assigned Reviewer (`reviewer_id`) | Next Responsible Role |
|---|---|---|---|---|---|
| *(none / closed)* | QA / Member | `submit_project` | **`in_review`** *(auto-claimed)* | **`qa_project_assignee(project, auth.uid())`** | Assigned QA Senior |
| `submitted` *(legacy / unassigned only)* | Eligible QA Senior | `claim` | `in_review` | `auth.uid()` | QA Senior |
| `in_review` | Assigned QA Senior | `approve` | `approved` | `auth.uid()` (preserved) | QA Manager |
| `in_review` | Assigned QA Senior | `senior_return` | `returned` | `auth.uid()` (preserved) | QA |
| `in_review` / `submitted` | Owner / Admin | `assign_senior` (new active senior) | **`in_review`** | **new `senior` UUID** | New QA Senior |
| `approved` | QA Manager | `release` (0 exceptions) | `certified` | preserved | None (final) |
| `approved` | QA Manager | `release` (>0 exceptions) | `certified_with_exceptions` | preserved | None (final) |
| `approved` | QA Manager | `manager_return` | **`in_review`** *(with `decision_note` + `manager_id`)* | **active assigned QA Senior** (fallback `item.reviewer_id`) | Assigned QA Senior |

> **Why existing statuses are sufficient (Recommendation):** Reusing `'in_review'` avoids altering the `qa_reviews` `CHECK` constraint and both unique open-review partial indexes (`qa_reviews_one_open_idx`, `qa_reviews_one_open_project_idx`). A manager-returned review is unambiguously identifiable by `status = 'in_review' AND decision_note IS NOT NULL` (or `manager_id IS NOT NULL`), while keeping `qa_review_queue`, `qa_reviews_one_open_project_idx`, and `QaProjectReview` stage `1` naturally aligned.  
> *Alternative (Option B):* Add a dedicated `'returned_to_senior'` status (requires `ALTER TABLE` constraint drop/recreate + index rebuilds + view/UI updates across 10+ locations). Recommended **only** if business reporting strictly requires a distinct status enum value in SQL queries.

---

## 7. Relevant Database Tables and Fields

| Table | Relevant Columns | Notes |
|---|---|---|
| `public.projects` | `id`, `user_id`, `qa_senior_id` (`uuid REFERENCES profiles ON DELETE SET NULL`) | Stores project-level assigned QA Senior (`20261210000003:1`). |
| `public.project_members` | `project_id`, `user_id` | Membership required for `qa_project_member(project)` and QA Senior review. |
| `public.profiles` | `id`, `email`, `display_name`, `role`, `qa_role` (`'qa'\|'qa_senior'\|'qa_manager'`), `is_active`, `must_change_password` | `qa_role` is separate from system `role` (`admin`/`user`). |
| `public.qa_reviews` | `id`, `project_id`, `root_run_id` (`NULL` for project reviews), `submitted_by`, `reviewer_id`, `manager_id`, `manager_name`, `status` (`CHECK IN ('submitted','in_review','approved','returned','certified','certified_with_exceptions')`), `snapshot`, `submission_note`, `review_note`, `decision_note`, `exceptions`, `submitted_at`, `reviewed_at`, `certified_at` | Unique open indexes: `qa_reviews_one_open_idx` (`root_run_id`) and `qa_reviews_one_open_project_idx` (`project_id WHERE root_run_id IS NULL AND status IN ('submitted','in_review','approved')`). |
| `public.audit_logs` | `id`, `actor_id`, `action`, `target_type`, `target_id`, `metadata`, `created_at` | Records `qa.review_submitted`, `qa.review_claim`, `qa.review_approve`, `qa.review_senior_return`, `qa.review_manager_return`, `qa.review_release`, `qa.project_reviewer_changed`. |

---

## 8. Relevant RPC Functions and RLS Policies

| Object | File & Lines | Responsibility |
|---|---|---|
| `can_access_project(uuid)` | `20261210000001_qa_workflow.sql:17-23` | Grants access to project members, `is_admin()`, and `qa_role() = 'qa_manager'`. |
| `qa_reviews_read` (RLS) | `20261210000001_qa_workflow.sql:126` | `FOR SELECT TO authenticated USING (can_access_project(project_id))`. Direct writes revoked; all mutations go through `SECURITY DEFINER` RPCs. |
| `qa_project_seniors(uuid)` | `20261210000003_project_review.sql:6-15` | Active `qa_senior` project members with completed password setup. |
| `qa_project_senior_candidates(uuid)` | `20261210000005_require_assigned_qa_senior.sql:1-9` | All active `qa_senior` users selectable by owner/admin. |
| `qa_project_assignee(uuid, uuid)` | `20261210000003_project_review.sql:17-21` | Resolves `projects.qa_senior_id` only if active `qa_senior` member AND `IS DISTINCT FROM submitter`. |
| `qa_assign_project_senior(uuid, uuid)` | `20261210000005_require_assigned_qa_senior.sql:14-47` | Owner/admin assigns `projects.qa_senior_id`, adds to `project_members`, updates open review. |
| `qa_submit_project_review(uuid, bool, text)` | `20261210000005_require_assigned_qa_senior.sql:49-72` | Locks project row (`FOR UPDATE`), checks assignee, snapshots cases, inserts `qa_reviews`. |
| `qa_review_action(uuid, text, text, jsonb)` | `20261210000007_certify_unrun_cases_with_exceptions.sql:48-77` | Serializes with project row (`FOR UPDATE`), enforces assigned QA Senior and snapshot rules, calls `qa_review_action_core`. |
| `qa_review_action_core(uuid, text, text, jsonb)` | `20261210000007_certify_unrun_cases_with_exceptions.sql:1-46` | Core status transitions, role checks, waiver validation, and `audit_logs` insertion. |
| `qa_review_queue` (View) | `20261210000005_require_assigned_qa_senior.sql:96-102` | `security_invoker = true` queue for `qa_manager` (`approved`) and `qa_senior` (`submitted` or `in_review` where `reviewer_id = auth.uid()`). |
| `qa_project_review_events(uuid)` | `20261210000003_project_review.sql:116-129` | Builds Review History timeline by joining `audit_logs` + `profiles` + `qa_reviews`. |

---

## 9. Relevant API Routes and Authorization Checks

| Endpoint | Method | Actions / Payload | Auth & RPC |
|---|---|---|---|
| `src/app/api/qa/reviews/route.ts` | `POST` | `assign_senior` (`id`, `senior`), `submit_project` (`id`, `note`, `confirmIncomplete`), `claim`, `approve`, `senior_return`, `release`, `manager_return` (`id`, `note`, `waivers`) | `requireApiUser()` (L9), UUID & length validation (L12–26), delegates to `qa_assign_project_senior` (L27), `qa_submit_project_review` (L34), or `qa_review_action` (L35). Maps PG errors `42501`→403, `23505`→409, `22023`→400. **No API contract changes needed.** |

---

## 10. Relevant Frontend Components

| Component / Page | File Path | Impact of Fix |
|---|---|---|
| Project Progress Stepper | `src/features/projects/qa-project-review.tsx` (L190–224) | Already maps `in_review` → Stage 1 (`QA Senior`). Optionally show subtle *"Returned by QA Manager"* indicator when `status === 'in_review'` and manager feedback is present. |
| Review Queue | `src/app/(workbench)/reviews/page.tsx` (L17–26) | Reads `qa_review_queue`. Auto-claimed and manager-returned reviews (`status = 'in_review'`) automatically appear for the assigned QA Senior. Optionally display `"Returned by QA Manager"` badge if `decision_note` is exposed in view. |
| Review Details Page (Server) | `src/app/(workbench)/projects/[projectId]/reviews/[reviewId]/page.tsx` (L68–84) | Already sets `canClaim = canActAsSenior && status === 'submitted'` and `canReview = canActAsSenior && status === 'in_review' && reviewer_id === user.id`. Automatically hides Claim Review and enables Approve/Return for auto-claimed and manager-returned reviews! *(Minor pre-existing note: L45 calls `qa_project_people` instead of `project_people` — separate from review workflow, safe to align during Stage 3.6.4.)* |
| Review Details UI (Client) | `src/features/projects/qa-review-details.tsx` (L459–472) | Update QA Manager's return button label from `"Return to QA"` to **`"Return to QA Senior"`** (L467) and update decision note prompt when `canCertify` is true so manager expectations match actual routing. Keep QA Senior's button as `"Return to QA"`. Show Manager Decision Notes prominently when `status === 'in_review' && review.decision_note`. |
| Project Page | `src/app/(workbench)/projects/[projectId]/page.tsx` (L178–186) | Queries latest project review (`id,status,submitted_by`); can optionally select `decision_note` if displaying manager-return badge on Overview. |

---

## 11. Exact Source-Code References

- `supabase/migrations/20261210000001_qa_workflow.sql`: L17–23 (`can_access_project`), L83–102 (`qa_reviews` schema & indexes), L126 (`qa_reviews_read` RLS).
- `supabase/migrations/20261210000003_project_review.sql`: L1–4 (`projects.qa_senior_id`, `qa_reviews_one_open_project_idx`), L6–21 (`qa_project_seniors`, `qa_project_assignee`), L116–129 (`qa_project_review_events`).
- `supabase/migrations/20261210000005_require_assigned_qa_senior.sql`: L14–47 (`qa_assign_project_senior`), L49–72 (`qa_submit_project_review`), L96–102 (`qa_review_queue`).
- `supabase/migrations/20261210000007_certify_unrun_cases_with_exceptions.sql`: L1–46 (`qa_review_action_core`), L48–77 (`qa_review_action`).
- `src/app/api/qa/reviews/route.ts`: L5–44 (`POST` handler).
- `src/app/(workbench)/reviews/page.tsx`: L9–28 (Review Queue).
- `src/app/(workbench)/projects/[projectId]/reviews/[reviewId]/page.tsx`: L11–87 (Review Details server authorization).
- `src/features/projects/qa-review-details.tsx`: L142–173 (`decide`), L274–340 (Review Decisions card), L395–475 (Review Actions).
- `src/features/projects/qa-project-review.tsx`: L37–45 (`eventLabels`), L190–224 (`stage` calculation).

---

## 12. Existing Data and Backward Compatibility Assessment

- **Existing certified / certified_with_exceptions projects:** **100% unaffected.** Neither RPC change touches terminal certification statuses, snapshots, `manager_id`, `manager_name`, `certified_at`, or `exceptions`.
- **Existing returned reviews (`status = 'returned'`):** **100% unaffected.** Remain closed historical records.
- **Existing assigned but unclaimed reviews (`status = 'submitted'`, `reviewer_id IS NULL`):**
  - **Recommendation (Compatibility):** Keep the existing `claim` action working in `qa_review_action_core` and `ReviewPage` ONLY for rows where `status = 'submitted'`. That way any legacy/pre-migration `'submitted'` review remains claimable (or can optionally be claimed in one click) without silently mutating historical rows or fabricating a fake human `qa.review_claim` audit event.
- **Audit trail integrity:** Auto-claiming at submission sets `status = 'in_review'` and `reviewer_id = assignee` inside `qa_submit_project_review` and logs `qa.review_submitted` with metadata `{ projectId, assignedReviewerId: assignee }` — **do NOT fabricate a fake `qa.review_claim` event** by the QA Senior, preserving truthful audit history.

---

## 13. Security and Authorization Risks

| Risk | Classification | Mitigation |
|---|---|---|
| QA submitting and auto-claiming own review (self-review) | **Potential risk** | `qa_project_assignee(project, auth.uid())` explicitly enforces `s.id IS DISTINCT FROM submitter` AND `p.qa_role = 'qa_senior'` AND `p.is_active` AND `NOT p.must_change_password`. |
| Assigned QA Senior becomes inactive, demoted, or removed from project **while review is with QA Manager**, and then QA Manager clicks `manager_return` | **Potential risk** | Inside `qa_review_action` (`manager_return`), check `assigned := qa_project_assignee(item.project_id, item.submitted_by)`. If `assigned IS NOT NULL`, set `status = 'in_review', reviewer_id = assigned`. If `assigned IS NULL` (original senior became inactive/demoted/removed), fall back to `status = 'submitted', reviewer_id = NULL` so the project owner/admin can assign a replacement QA Senior via existing `qa_assign_project_senior` without deadlocking the review! |
| Unauthorized QA Senior approving/returning another senior's review | **Potential risk** | Preserved by both `qa_review_action` (`qa_project_assignee(...) IS DISTINCT FROM auth.uid()`) and `qa_review_action_core` (`item.reviewer_id IS DISTINCT FROM auth.uid()`). |
| Concurrent submit + reviewer reassignment race condition | **Potential risk** | Already serialized via `SELECT ... FROM public.projects WHERE id = ... FOR UPDATE` in `qa_assign_project_senior`, `qa_submit_project_review`, and `qa_review_action` (`20261210000005`). Keep `FOR UPDATE` locking intact. |
| Manager return note overwritten on subsequent certification | **Confirmed issue** | Store `'note'` inside `audit_logs.metadata` on `qa_review_action_core` and update `qa_project_review_events` to read `coalesce(a.metadata->>'note', r.decision_note)` (and similarly for `review_note`). |

---

## 14. Certified Projects Directory (Stage 3.7) Compatibility Findings

**Classification:** **Confirmed compatible (code inspection of migrations & RLS)**

- **Storage location:** `public.qa_reviews` rows where `status IN ('certified', 'certified_with_exceptions')` (and `root_run_id IS NULL` for project-level certifications).
- **Certifying QA Manager & timestamp:** Stored in `qa_reviews.manager_id` (`uuid`), `qa_reviews.manager_name` (`text`), and `qa_reviews.certified_at` (`timestamptz`).
- **RLS & Permissions:** `qa_reviews_read` (`20261210000001:126`) uses `can_access_project(project_id)`, which explicitly grants `SELECT` access when `public.qa_role() = 'qa_manager'` or `public.is_admin()` (`20261210000001:19`). Thus QA Managers can already query all certified projects and filter by `manager_id = auth.uid()` ("Certified by Me") without any RLS expansion.
- **Recommendation for Stage 3.7:** Optional read-only index `CREATE INDEX qa_reviews_certified_idx ON public.qa_reviews (certified_at DESC) WHERE status IN ('certified', 'certified_with_exceptions')` for fast directory pagination.

---

## 15. Recommended Implementation Approach & Stage Sequence

**Recommendation:** Implement **Stage 3.6.2** and **Stage 3.6.3** via **one atomic Supabase migration** (`supabase/migrations/20261214000001_qa_review_auto_claim_and_manager_return.sql`) + targeted frontend updates, because both changes modify `qa_review_action_core` and `qa_review_action` and share the same `in_review` / `reviewer_id` invariants.

- **Stage 3.6.2 — Automatic Review Claiming:**
  - Update `qa_submit_project_review` to resolve `assignee := public.qa_project_assignee(project, auth.uid())` and insert `status = 'in_review'`, `reviewer_id = assignee` (logging `assignedReviewerId` in `audit_logs.metadata`).
  - Update `qa_assign_project_senior` so reassigning an open review (`status IN ('submitted', 'in_review')`) to a new active `senior` sets `status = 'in_review', reviewer_id = senior`.
  - Keep `claim` functional as backward-compatibility fallback for any legacy `status = 'submitted'` rows.
- **Stage 3.6.3 — QA Manager Return Workflow Correction:**
  - Update `qa_review_action_core` (`manager_return`) to transition `approved` → `in_review` (setting `reviewer_id` to active `qa_project_assignee` if project review, else preserving `item.reviewer_id`; if no active senior exists on a project review, safely falling back to `status = 'submitted', reviewer_id = NULL`).
  - Persist `note` in `audit_logs.metadata` and update `qa_project_review_events` to read `coalesce(a.metadata->>'note', ...)` so multi-round review/return notes are never lost.
  - Update `QaReviewDetails` button label (`"Return to QA Senior"` for QA Manager; `"Return to QA"` for QA Senior) and display a clear `"Returned by QA Manager"` callout when `status === 'in_review' && review.decision_note`.
- **Stage 3.6.4 — Review Workflow Integration & Regression Testing:**
  - Apply migration to Supabase, run full 3-role E2E verification matrix (QA, QA Senior, QA Manager), fix the minor `qa_project_people` → `project_people` RPC name in `reviews/[reviewId]/page.tsx`, and verify printable Concentrix certification + Review Queue + Progress Stepper.

---

## 16. Exact Files Expected to Be Modified (Future Stages 3.6.2–3.6.4)

1. **New migration:** `supabase/migrations/20261214000001_qa_review_auto_claim_and_manager_return.sql` (`qa_submit_project_review`, `qa_assign_project_senior`, `qa_review_action_core`, `qa_review_action`, `qa_project_review_events`).
2. `src/features/projects/qa-review-details.tsx` (Manager return label `"Return to QA Senior"`, manager-return feedback callout when `in_review`).
3. `src/features/projects/qa-project-review.tsx` (Optional `"Returned by QA Manager"` badge/detail when `current.status === 'in_review'` and `decision_note` exists).
4. `src/app/(workbench)/projects/[projectId]/page.tsx` (Select `decision_note` in `currentReview` query if showing manager-return indicator).
5. `src/app/(workbench)/projects/[projectId]/reviews/[reviewId]/page.tsx` (Fix `qa_project_people` → `project_people` RPC name so Submitted By / Assigned Reviewer display cleanly).

---

## 17. Proposed Database Migration Requirements

- **Why necessary:** All review transitions and authorization are enforced server-side in PostgreSQL `SECURITY DEFINER` RPCs (`qa_submit_project_review`, `qa_assign_project_senior`, `qa_review_action_core`, `qa_review_action`, `qa_project_review_events`). No frontend-only workaround can legally bypass `item.status = 'in_review'` or change `manager_return`'s target status.
- **Schema impact:** **Zero** table alterations, **zero** constraint changes, **zero** index rebuilds, **zero** backfill mutations of historical rows.
- **Rollback:** Re-applying the prior `CREATE OR REPLACE FUNCTION` definitions from `20261210000003`, `20261210000005`, and `20261210000007` cleanly restores prior behavior with zero data loss.

---

## 18. Regression Testing Plan (3 Authorized Test Accounts: QA, QA Senior, QA Manager)

| # | Scenario | Expected Result |
|---|---|---|
| 1 | QA assigns QA Senior without submitting | `projects.qa_senior_id` updated; no `qa_reviews` row created/claimed |
| 2 | QA submits assigned project | `qa_reviews` created with `status = 'in_review'`, `reviewer_id = assignedSeniorId` |
| 3 | Assigned QA Senior opens review | No Claim Review button; `Send to QA Manager` and `Return to QA` immediately available |
| 4 | Different QA Senior attempts claim/approve | Rejected with `403` (`Only the assigned QA Senior can review this project.`) |
| 5 | QA attempts self-review | Blocked at submission & review (`qa_project_assignee` excludes submitter) |
| 6 | QA Senior approves | `status = 'approved'`; appears in QA Manager Queue |
| 7 | QA Manager returns project | `status = 'in_review'`, `decision_note` recorded, `qa.review_manager_return` logged; reappears in assigned QA Senior Queue; Progress Stepper stays on Stage 1 (`QA Senior`) |
| 8 | QA Senior opens manager-returned review | Manager feedback visible; QA Senior can re-approve or return to QA without claiming |
| 9 | QA Senior returns project | `status = 'returned'`; Progress Stepper returns to Stage 0 (`QA`); QA can resubmit |
| 10 | QA corrects & resubmits | New review created with `status = 'in_review'`, auto-claimed by assigned QA Senior |
| 11 | QA Senior re-approves | `status = 'approved'`; returns to QA Manager Queue |
| 12 | QA Manager certifies | `status = 'certified'` or `'certified_with_exceptions'`; prior manager-return note preserved in Review History |
| 13 | Duplicate / simultaneous actions | `FOR UPDATE` row locks + `qa_reviews_one_open_project_idx` prevent duplicate open reviews (`409`) |
| 14 | Legacy assigned-but-unclaimed (`submitted`) review opened | Claim Review button still works cleanly for backward compatibility |
| 15 | Existing certified project opened | Certification, snapshot, evidence links, and printable Concentrix PDF remain intact |

---

## 19. Rollback Considerations

Because the recommended migration replaces only PL/pgSQL functions (`CREATE OR REPLACE FUNCTION`) and does not alter table schemas or existing rows, rollback is non-destructive and immediate: restore the 5 function bodies from migrations `20261210000003`, `20261210000005`, and `20261210000007` and revert the 3–4 frontend file diffs.

---

## 20. Baseline Verification Results

- **Git Branch:** `jeh` (`jeh...origin/jeh [ahead 3]`, uncommitted Stages 3.1–3.5 work intact; zero files modified during this audit).
- **`npx.cmd eslint src`:** **PASS** — 0 errors, 0 warnings (matches baseline).
- **`npm.cmd run typecheck`:** **PASS** — 0 errors (matches baseline).
- **`npm.cmd test`:** **PASS** — **92 / 92 passed** (matches baseline).
- **`npm.cmd run build`:** **PASS** — exit code 0 with the 3 pre-existing webpack warnings (`@sparticuz/chromium` in `apps/worker/src/execution/runner.ts` and `module.createRequire` ×2 in `src/app/api/system/status/route.ts`).
- **Live Browser / Supabase DB Inspection:** Live Chrome remote debugging remained disconnected and live DB queries were not executed during this audit; all findings above are confirmed directly from repository SQL migrations, API routes, and frontend source code.

---

## 21. Remaining Uncertainties & Decisions Needed Before Implementation

1. **Requires your decision — Reuse `'in_review'` vs. add `'returned_to_senior'` status:** Reusing `'in_review'` (recommended) requires zero constraint/index changes and keeps `qa_review_queue` and the stepper working automatically; adding `'returned_to_senior'` provides a separate enum label in raw SQL at the cost of a constraint + index migration.
2. **Requires further verification — Live QA Manager test account:** Earlier in this conversation, `jehiel.feruell0@gmail.com` had `qa_role = 'qa'` in Supabase while `jehiel.feruelo@concentrix.com` was `qa_manager`. Please confirm which authorized `qa_manager` test account we should use for Stage 3.6.4 E2E testing.
3. **Requires confirmation — Supabase migration application:** Confirm whether you will apply the Stage 3.6.2/3.6.3 SQL migration in Supabase Dashboard/CLI or want it prepared in `supabase/migrations/` for your review first.
