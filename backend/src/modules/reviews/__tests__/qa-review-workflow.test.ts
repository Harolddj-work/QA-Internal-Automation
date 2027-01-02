import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  filterAndSortCertifiedProjects,
  paginateCertifiedProjects,
  type CertifiedProjectRecord,
} from "../../certification/services/certified-projects.ts";
import {
  parseReviewRevision,
  STALE_REVIEW_CONFLICT_MESSAGE,
} from "../services/qa-workflow.ts";

/**
 * Mirrors the SQL event-note resolution rule in qa_project_review_events:
 * - New events store an explicit 'note' key (string or null) in audit_logs.metadata.
 * - Legacy pre-migration events omit the 'note' key and fall back to the review row column.
 */
function resolveReviewEventNote(
  action: string,
  metadata: Record<string, unknown>,
  review: {
    submission_note: string;
    review_note: string | null;
    decision_note: string | null;
  },
): string | null {
  const hasExplicitNote = Object.prototype.hasOwnProperty.call(metadata, "note");
  const explicitNote =
    typeof metadata.note === "string" ? metadata.note : null;

  switch (action) {
    case "qa.review_submitted":
      return hasExplicitNote
        ? explicitNote
        : review.submission_note.trim() || null;
    case "qa.review_senior_return":
    case "qa.review_approve":
      return hasExplicitNote ? explicitNote : review.review_note;
    case "qa.review_manager_return":
    case "qa.review_release":
      return hasExplicitNote ? explicitNote : review.decision_note;
    case "qa.project_reviewer_changed":
      return typeof metadata.reviewerName === "string"
        ? metadata.reviewerName
        : null;
    default:
      return null;
  }
}

/**
 * Deterministic in-memory model of the optimistic concurrency revision guard
 * implemented in qa_review_action_core and qa_assign_project_senior.
 */
class ReviewRevisionHarness {
  status: "submitted" | "in_review" | "approved" | "returned" | "certified" =
    "in_review";
  revision = 1;
  reviewerId: string | null = "senior-1";

  decide(
    decision: "claim" | "approve" | "senior_return" | "manager_return" | "release",
    expectedRevision: unknown,
  ): { ok: true; status: string; revision: number } | { ok: false; httpStatus: number; error: string } {
    const parsed = parseReviewRevision(expectedRevision);
    if (parsed === null) {
      return {
        ok: false,
        httpStatus: 400,
        error: "A valid review revision is required.",
      };
    }
    if (parsed !== this.revision) {
      return {
        ok: false,
        httpStatus: 409,
        error: STALE_REVIEW_CONFLICT_MESSAGE,
      };
    }
    if (decision === "claim") {
      if (this.status !== "submitted") {
        return { ok: false, httpStatus: 403, error: "This review action is not available to you." };
      }
      this.status = "in_review";
    } else if (decision === "approve") {
      if (this.status !== "in_review") {
        return { ok: false, httpStatus: 403, error: "This review action is not available to you." };
      }
      this.status = "approved";
    } else if (decision === "senior_return") {
      if (this.status !== "in_review") {
        return { ok: false, httpStatus: 403, error: "This review action is not available to you." };
      }
      this.status = "returned";
    } else if (decision === "manager_return") {
      if (this.status !== "approved") {
        return { ok: false, httpStatus: 403, error: "Only a QA Manager can decide an approved review." };
      }
      this.status = "in_review";
    } else if (decision === "release") {
      if (this.status !== "approved") {
        return { ok: false, httpStatus: 403, error: "Only a QA Manager can decide an approved review." };
      }
      this.status = "certified";
    }
    this.revision += 1;
    return { ok: true, status: this.status, revision: this.revision };
  }

  reassignSenior(nextSeniorId: string) {
    if (this.status === "submitted" || this.status === "in_review") {
      this.status = "in_review";
      this.reviewerId = nextSeniorId;
      this.revision += 1;
    } else if (this.status === "approved" && this.reviewerId !== nextSeniorId) {
      this.reviewerId = nextSeniorId;
      this.revision += 1;
    }
  }
}

describe("QA Review Workflow — Optimistic Concurrency Revision Guard", () => {
  it("rejects missing or invalid revision values with 400", () => {
    for (const invalid of [undefined, null, 0, -1, 1.5, "1", NaN, Infinity, {}]) {
      assert.equal(parseReviewRevision(invalid), null);
    }
    assert.equal(parseReviewRevision(1), 1);
    assert.equal(parseReviewRevision(42), 42);

    const harness = new ReviewRevisionHarness();
    const res = harness.decide("approve", undefined);
    assert.deepEqual(res, {
      ok: false,
      httpStatus: 400,
      error: "A valid review revision is required.",
    });
  });

  it("advances revision on successful transitions and blocks stale QA Manager decisions across repeated cycles", () => {
    const harness = new ReviewRevisionHarness();
    // Cycle 1: Senior approves (rev 1 -> 2, status = approved)
    const approve1 = harness.decide("approve", 1);
    assert.deepEqual(approve1, { ok: true, status: "approved", revision: 2 });

    const staleManagerRevision = 2;

    // Another manager returns to QA Senior (rev 2 -> 3, status = in_review)
    const mgrReturn = harness.decide("manager_return", 2);
    assert.deepEqual(mgrReturn, { ok: true, status: "in_review", revision: 3 });

    // Cycle 2: QA Senior re-approves (rev 3 -> 4, status = approved again!)
    const approve2 = harness.decide("approve", 3);
    assert.deepEqual(approve2, { ok: true, status: "approved", revision: 4 });

    // Stale QA Manager tab from Cycle 1 tries to certify using rev 2 -> MUST fail with 409!
    const staleRelease = harness.decide("release", staleManagerRevision);
    assert.deepEqual(staleRelease, {
      ok: false,
      httpStatus: 409,
      error: STALE_REVIEW_CONFLICT_MESSAGE,
    });
    assert.equal(harness.status, "approved");
    assert.equal(harness.revision, 4);

    // Fresh QA Manager tab using current rev 4 succeeds (rev 4 -> 5, status = certified)
    const freshRelease = harness.decide("release", 4);
    assert.deepEqual(freshRelease, { ok: true, status: "certified", revision: 5 });
  });

  it("blocks stale QA Senior decisions across repeated return cycles and duplicate concurrent decisions", () => {
    const harness = new ReviewRevisionHarness();
    const staleSeniorRevision = 1;

    // Senior approves in Tab A (rev 1 -> 2)
    assert.deepEqual(harness.decide("approve", 1), {
      ok: true,
      status: "approved",
      revision: 2,
    });

    // Duplicate concurrent approve with rev 1 fails with 409
    assert.deepEqual(harness.decide("approve", staleSeniorRevision), {
      ok: false,
      httpStatus: 409,
      error: STALE_REVIEW_CONFLICT_MESSAGE,
    });

    // Manager returns to QA Senior (rev 2 -> 3, status = in_review again!)
    assert.deepEqual(harness.decide("manager_return", 2), {
      ok: true,
      status: "in_review",
      revision: 3,
    });

    // Stale QA Senior tab from Cycle 1 (rev 1) tries senior_return -> MUST fail with 409!
    assert.deepEqual(harness.decide("senior_return", staleSeniorRevision), {
      ok: false,
      httpStatus: 409,
      error: STALE_REVIEW_CONFLICT_MESSAGE,
    });
  });

  it("invalidates outdated pages when reviewer reassignment occurs during open review stages", () => {
    const harness = new ReviewRevisionHarness();
    assert.equal(harness.revision, 1);

    // Owner reassigns to senior-2 while in_review -> rev 1 -> 2
    harness.reassignSenior("senior-2");
    assert.equal(harness.revision, 2);

    // Outdated tab with rev 1 fails with 409
    assert.deepEqual(harness.decide("approve", 1), {
      ok: false,
      httpStatus: 409,
      error: STALE_REVIEW_CONFLICT_MESSAGE,
    });

    // Current tab with rev 2 succeeds -> approved, rev 3
    assert.deepEqual(harness.decide("approve", 2), {
      ok: true,
      status: "approved",
      revision: 3,
    });

    // Reassignment while approved also increments revision (rev 3 -> 4), invalidating stale manager tab
    harness.reassignSenior("senior-3");
    assert.equal(harness.revision, 4);
    assert.deepEqual(harness.decide("manager_return", 3), {
      ok: false,
      httpStatus: 409,
      error: STALE_REVIEW_CONFLICT_MESSAGE,
    });
  });
});

describe("QA Review Workflow — Historical Note Preservation & Migration Guardrails", () => {
  it("preserves intentionally empty approval notes across multiple return/approval cycles", () => {
    const latestReviewState = {
      submission_note: "Initial submission",
      review_note: "Round 2 senior explanation after manager feedback",
      decision_note: "Final certification release note",
    };

    const round1Approve = resolveReviewEventNote(
      "qa.review_approve",
      { projectId: "p1", status: "approved", note: null },
      latestReviewState,
    );
    const round1ManagerReturn = resolveReviewEventNote(
      "qa.review_manager_return",
      {
        projectId: "p1",
        status: "in_review",
        note: "Please verify WEB-004 edge case",
      },
      latestReviewState,
    );
    const round2Approve = resolveReviewEventNote(
      "qa.review_approve",
      {
        projectId: "p1",
        status: "approved",
        note: "Round 2 senior explanation after manager feedback",
      },
      latestReviewState,
    );
    const round2Release = resolveReviewEventNote(
      "qa.review_release",
      { projectId: "p1", status: "certified", note: null },
      latestReviewState,
    );

    assert.equal(round1Approve, null);
    assert.equal(round1ManagerReturn, "Please verify WEB-004 edge case");
    assert.equal(
      round2Approve,
      "Round 2 senior explanation after manager feedback",
    );
    assert.equal(round2Release, null);
  });

  it("falls back to review columns only for legacy pre-migration audit events lacking a note key", () => {
    const legacyReview = {
      submission_note: "Legacy submission note",
      review_note: "Legacy senior note",
      decision_note: "Legacy manager note",
    };

    assert.equal(
      resolveReviewEventNote(
        "qa.review_submitted",
        { projectId: "p1" },
        legacyReview,
      ),
      "Legacy submission note",
    );
    assert.equal(
      resolveReviewEventNote(
        "qa.review_approve",
        { projectId: "p1", status: "approved" },
        legacyReview,
      ),
      "Legacy senior note",
    );
    assert.equal(
      resolveReviewEventNote(
        "qa.review_manager_return",
        { projectId: "p1", status: "returned" },
        legacyReview,
      ),
      "Legacy manager note",
    );
  });

  it("enforces SQL migration security, revision guard, legacy overload removal, and note preservation guardrails", () => {
    const migrationPath = path.resolve(
      process.cwd(),
      "..",
      "supabase/migrations/20261214000001_qa_review_auto_claim_and_manager_return.sql",
    );
    const sql = readFileSync(migrationPath, "utf8");

    // 1. Revision column added with NOT NULL DEFAULT 1
    assert.match(
      sql,
      /ALTER TABLE public\.qa_reviews[\s\S]*ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1 CHECK \(revision >= 1\);/,
    );

    // 2. Legacy 4-argument overloads explicitly dropped (no bypass path)
    assert.match(
      sql,
      /DROP FUNCTION IF EXISTS public\.qa_review_action\(uuid, text, text, jsonb\);/,
    );
    assert.match(
      sql,
      /DROP FUNCTION IF EXISTS public\.qa_review_action_core\(uuid, text, text, jsonb\);/,
    );

    // 3. Internal 5-argument core function cannot be executed directly by PUBLIC/anon/authenticated
    assert.match(
      sql,
      /REVOKE ALL ON FUNCTION public\.qa_review_action_core\(uuid,text,integer,text,jsonb\) FROM PUBLIC, anon, authenticated;/,
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION[\s\S]*public\.qa_review_action\(uuid,text,integer,text,jsonb\)[\s\S]*TO authenticated;/,
    );

    // 4. Every function uses SECURITY DEFINER and restricted search_path = ''
    const fnCount = (sql.match(/CREATE OR REPLACE FUNCTION /g) ?? []).length;
    const definerCount = (
      sql.match(/SECURITY DEFINER SET search_path = ''/g) ?? []
    ).length;
    assert.equal(fnCount, 5);
    assert.equal(definerCount, 5);

    // 5. Stale revision raises 40001 with exact user-facing message
    assert.match(
      sql,
      /RAISE EXCEPTION 'This review was updated in another session\. Reload before submitting a decision\.' USING ERRCODE = '40001';/,
    );

    // 6. Explicit 'note' key preserved without jsonb_strip_nulls, queried via metadata ? 'note'
    assert.doesNotMatch(sql, /jsonb_strip_nulls/);
    assert.match(sql, /a\.metadata \? 'note'/);

    // 7. Auto-claim on submit without fabricating qa.review_claim audit events
    assert.match(
      sql,
      /VALUES \(project, auth\.uid\(\), assignee, 'in_review', 1, summary, clean_note\)/,
    );
    assert.doesNotMatch(sql, /'qa\.review_claim'/);

    // 8. Legacy run-level manager return validates previous reviewer against qa_project_seniors
    assert.match(
      sql,
      /FROM public\.qa_project_seniors\(item\.project_id\) s[\s\S]*WHERE s\.id = item\.reviewer_id AND s\.id IS DISTINCT FROM item\.submitted_by/,
    );

    // 9. Row locking, approved-review self-assignment guard, and open-review removal block preserved
    assert.match(sql, /status IN \('submitted', 'in_review', 'approved'\) FOR UPDATE/);
    assert.match(
      sql,
      /IF senior IS NULL THEN[\s\S]*IF open_review\.id IS NOT NULL THEN[\s\S]*Choose a replacement QA Senior while the project has an open review\./,
    );
  });
});

describe("Certified Projects Directory — Filtering, Sorting, and Pagination", () => {
  const sampleRecords: CertifiedProjectRecord[] = [
    {
      reviewId: "r-1",
      projectId: "p-1",
      projectName: "Beta Checkout",
      status: "certified",
      managerId: "mgr-1",
      managerName: "Alice Manager",
      certifiedAt: "2026-12-10T10:00:00Z",
      totalCases: 12,
      passedCases: 12,
    },
    {
      reviewId: "r-2",
      projectId: "p-2",
      projectName: "Alpha Portal",
      status: "certified_with_exceptions",
      managerId: "mgr-2",
      managerName: "Bob Manager",
      certifiedAt: "2026-12-12T10:00:00Z",
      totalCases: 10,
      passedCases: 9,
    },
    {
      reviewId: "r-3",
      projectId: "p-3",
      projectName: "Gamma Billing",
      status: "certified_with_exceptions",
      managerId: "mgr-1",
      managerName: "Alice Manager",
      certifiedAt: "2026-12-14T10:00:00Z",
      totalCases: 8,
      passedCases: 7,
    },
  ];

  it("filters Certified by Me vs All Certified and certification status accurately", () => {
    const mine = filterAndSortCertifiedProjects(sampleRecords, {
      scope: "mine",
      status: "all",
      query: "",
      sort: "newest",
      viewerId: "mgr-1",
    });
    assert.deepEqual(
      mine.map((r) => r.reviewId),
      ["r-3", "r-1"],
    );

    const exceptionsOnly = filterAndSortCertifiedProjects(sampleRecords, {
      scope: "all",
      status: "certified_with_exceptions",
      query: "",
      sort: "newest",
      viewerId: "mgr-1",
    });
    assert.deepEqual(
      exceptionsOnly.map((r) => r.reviewId),
      ["r-3", "r-2"],
    );
  });

  it("supports search and sorting (newest, oldest, name_asc, name_desc)", () => {
    const byOldest = filterAndSortCertifiedProjects(sampleRecords, {
      scope: "all",
      status: "all",
      query: "",
      sort: "oldest",
      viewerId: "mgr-1",
    });
    assert.deepEqual(
      byOldest.map((r) => r.reviewId),
      ["r-1", "r-2", "r-3"],
    );

    const byNameAsc = filterAndSortCertifiedProjects(sampleRecords, {
      scope: "all",
      status: "all",
      query: "",
      sort: "name_asc",
      viewerId: "mgr-1",
    });
    assert.deepEqual(
      byNameAsc.map((r) => r.projectName),
      ["Alpha Portal", "Beta Checkout", "Gamma Billing"],
    );

    const bySearch = filterAndSortCertifiedProjects(sampleRecords, {
      scope: "all",
      status: "all",
      query: "bob",
      sort: "newest",
      viewerId: "mgr-1",
    });
    assert.deepEqual(
      bySearch.map((r) => r.reviewId),
      ["r-2"],
    );
  });

  it("paginates certified project results cleanly", () => {
    const page1 = paginateCertifiedProjects(sampleRecords, {
      scope: "all",
      status: "all",
      query: "",
      sort: "newest",
      viewerId: "mgr-1",
      page: 1,
      pageSize: 2,
    });
    assert.equal(page1.totalItems, 3);
    assert.equal(page1.totalPages, 2);
    assert.deepEqual(
      page1.items.map((r) => r.reviewId),
      ["r-3", "r-2"],
    );

    const page2 = paginateCertifiedProjects(sampleRecords, {
      scope: "all",
      status: "all",
      query: "",
      sort: "newest",
      viewerId: "mgr-1",
      page: 2,
      pageSize: 2,
    });
    assert.deepEqual(
      page2.items.map((r) => r.reviewId),
      ["r-1"],
    );
  });
});
