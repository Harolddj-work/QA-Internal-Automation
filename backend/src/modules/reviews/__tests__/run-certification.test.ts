import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  evaluateRunCertificationEligibility,
  normalizeRunReviewRecord,
  summarizeRunCertifications,
  type RawRunReviewRow,
} from "../services/run-certification.ts";
import { filterAndSortCertifiedProjects } from "../../certification/services/certified-projects.ts";

function makeReviewRow(overrides: Partial<RawRunReviewRow> = {}): RawRunReviewRow {
  return {
    id: "rev-0001",
    root_run_id: "run-0001",
    status: "certified",
    submitted_by: "qa-1",
    manager_name: "Uzziel Terrenal",
    submitted_at: "2026-12-15T06:00:00.000Z",
    reviewed_at: "2026-12-15T06:15:00.000Z",
    certified_at: "2026-12-15T06:30:00.000Z",
    submission_note: "All critical flows passed.",
    review_note: "Verified evidence and screenshots.",
    decision_note: "Approved for production release.",
    exceptions: {},
    ...overrides,
  };
}

describe("RPT-03 Run-Level QA Certification", () => {
  it("1. normalizes stored Name, Date, Decision, and exception count for certified runs", () => {
    const certified = normalizeRunReviewRecord(
      makeReviewRow({
        status: "certified_with_exceptions",
        exceptions: { "case-3": "Known intermittent sandbox delay" },
      }),
    );

    assert.equal(certified.reviewId, "rev-0001");
    assert.equal(certified.rootRunId, "run-0001");
    assert.equal(certified.status, "certified_with_exceptions");
    assert.equal(certified.decisionLabel, "Certified with exceptions");
    assert.equal(certified.certifiedByName, "Uzziel Terrenal");
    assert.equal(certified.certifiedAt, "2026-12-15T06:30:00.000Z");
    assert.equal(certified.exceptionCount, 1);
    assert.equal(certified.decisionNote, "Approved for production release.");

    // Non-certified records must not expose a certifiedAt timestamp
    const inReview = normalizeRunReviewRecord(
      makeReviewRow({
        status: "in_review",
        manager_name: null,
        certified_at: null,
      }),
    );
    assert.equal(inReview.certifiedAt, null);
    assert.equal(inReview.decisionLabel, "In senior review");
  });

  it("2. summarizes run review history, preferring certified/open record and ignoring project-level rows", () => {
    const summary = summarizeRunCertifications([
      makeReviewRow({ id: "rev-proj", root_run_id: null, status: "certified" }),
      makeReviewRow({
        id: "rev-2",
        root_run_id: "run-0001",
        status: "certified",
        submitted_at: "2026-12-15T07:00:00.000Z",
      }),
      makeReviewRow({
        id: "rev-1",
        root_run_id: "run-0001",
        status: "returned",
        submitted_at: "2026-12-15T05:00:00.000Z",
        certified_at: null,
      }),
    ]);

    assert.equal(summary.history.length, 2);
    assert.equal(summary.latest?.reviewId, "rev-2");
    assert.equal(summary.latest?.status, "certified");
  });

  it("3. enforces eligibility rules (owner, completed, no blockers, requires note for flaky/skipped, locks once certified)", () => {
    // Eligible clean run
    const cleanRun = {
      runStatus: "COMPLETED",
      hasActiveRerun: false,
      canRun: true,
      viewerId: "qa-1",
      rootRunOwnerId: "qa-1",
      projectSeniorId: "senior-1",
      suite: [{ status: "PASS" }, { status: "PASS" }],
      certification: { latest: null, history: [] },
    } satisfies Parameters<typeof evaluateRunCertificationEligibility>[0];
    const clean = evaluateRunCertificationEligibility(cleanRun);
    assert.equal(clean.canSubmit, true);
    assert.equal(clean.requiresNote, false);
    assert.equal(clean.reason, null);

    const unassigned = evaluateRunCertificationEligibility({ ...cleanRun, projectSeniorId: null });
    assert.equal(unassigned.canSubmit, false);
    assert.match(unassigned.reason ?? "", /Assign a QA Senior to the project/);

    // Eligible with FLAKY/SKIPPED -> requires explanation note
    const withExceptions = evaluateRunCertificationEligibility({
      runStatus: "COMPLETED",
      hasActiveRerun: false,
      canRun: true,
      viewerId: "qa-1",
      rootRunOwnerId: "qa-1",
      projectSeniorId: "senior-1",
      suite: [{ status: "PASS" }, { status: "FLAKY" }, { status: "SKIPPED" }],
      certification: { latest: null, history: [] },
    });
    assert.equal(withExceptions.canSubmit, true);
    assert.equal(withExceptions.requiresNote, true);
    assert.equal(withExceptions.exceptionalCount, 2);

    // Blocked when FAIL / ERROR / BLOCKED remain
    const blocked = evaluateRunCertificationEligibility({
      runStatus: "COMPLETED",
      hasActiveRerun: false,
      canRun: true,
      viewerId: "qa-1",
      rootRunOwnerId: "qa-1",
      projectSeniorId: "senior-1",
      suite: [{ status: "PASS" }, { status: "FAIL" }, { status: "ERROR" }],
      certification: { latest: null, history: [] },
    });
    assert.equal(blocked.canSubmit, false);
    assert.equal(blocked.hasBlockingCases, true);
    assert.equal(blocked.blockingCount, 2);

    // Blocked when another user tries to submit
    const wrongUser = evaluateRunCertificationEligibility({
      runStatus: "COMPLETED",
      hasActiveRerun: false,
      canRun: true,
      viewerId: "qa-other",
      rootRunOwnerId: "qa-1",
      projectSeniorId: "senior-1",
      suite: [{ status: "PASS" }],
      certification: { latest: null, history: [] },
    });
    assert.equal(wrongUser.canSubmit, false);

    // Blocked while an active rerun is running
    const activeRerun = evaluateRunCertificationEligibility({
      runStatus: "COMPLETED",
      hasActiveRerun: true,
      canRun: true,
      viewerId: "qa-1",
      rootRunOwnerId: "qa-1",
      projectSeniorId: "senior-1",
      suite: [{ status: "PASS" }],
      certification: { latest: null, history: [] },
    });
    assert.equal(activeRerun.canSubmit, false);

    // Locked once certified
    const alreadyCertified = evaluateRunCertificationEligibility({
      runStatus: "COMPLETED",
      hasActiveRerun: false,
      canRun: true,
      viewerId: "qa-1",
      rootRunOwnerId: "qa-1",
      projectSeniorId: "senior-1",
      suite: [{ status: "PASS" }],
      certification: summarizeRunCertifications([makeReviewRow({ status: "certified" })]),
    });
    assert.equal(alreadyCertified.canSubmit, false);
    assert.equal(alreadyCertified.isCertified, true);
  });

  it("4. allows searching certified directory by run ID alongside project and manager", () => {
    const filtered = filterAndSortCertifiedProjects(
      [
        {
          reviewId: "rev-run",
          projectId: "proj-1",
          rootRunId: "abc12345-1111-4111-8111-111111111111",
          projectName: "Haraya Bank UAT",
          status: "certified",
          managerId: "mgr-1",
          managerName: "Uzziel Terrenal",
          certifiedAt: "2026-12-15T06:30:00Z",
          totalCases: 14,
          passedCases: 14,
        },
        {
          reviewId: "rev-proj",
          projectId: "proj-2",
          rootRunId: null,
          projectName: "Other Portal",
          status: "certified",
          managerId: "mgr-1",
          managerName: "Uzziel Terrenal",
          certifiedAt: "2026-12-14T06:30:00Z",
          totalCases: 10,
          passedCases: 10,
        },
      ],
      {
        scope: "all",
        status: "all",
        query: "abc12345",
        sort: "newest",
        viewerId: "mgr-1",
      },
    );

    assert.equal(filtered.length, 1);
    assert.equal(filtered[0]?.reviewId, "rev-run");
  });

  it("5. wires submit_run RPC, duplicate certification guard, and UI certification card", () => {
    const reviewsRoute = readFileSync(
      path.resolve("src/modules/reviews/routes/reviews.ts"),
      "utf8",
    );
    assert.ok(reviewsRoute.includes('"submit_run"'));
    assert.ok(reviewsRoute.includes('rpc("qa_submit_review"'));
    assert.ok(reviewsRoute.includes("This run has already been certified."));

    const runRoute = readFileSync(
      path.resolve("src/modules/automation/routes/qa-run-by-id.ts"),
      "utf8",
    );
    assert.ok(runRoute.includes("summarizeRunCertifications"));
    assert.ok(runRoute.includes("root_run_id"));

    const runDetails = readFileSync(
      path.resolve("../frontend/src/modules/automation/components/qa-run-details.tsx"),
      "utf8",
    );
    assert.ok(runDetails.includes("QaRunCertificationCard"));
  });

  it("uses the project's assigned QA Senior for run submissions", () => {
    const dialog = readFileSync(path.resolve("../frontend/src/modules/automation/components/qa-run-certification-card.tsx"), "utf8");
    const route = readFileSync(path.resolve("src/modules/reviews/routes/reviews.ts"), "utf8");
    const migration = readFileSync(path.resolve("../supabase/migrations/20261216000007_assign_run_qa_senior.sql"), "utf8");
    assert.doesNotMatch(dialog, /<select\b/);
    assert.match(route, /rpc\("qa_project_assignee", \{\s*project: run\.project_id,\s*submitter: auth\.user\.id/);
    assert.match(route, /if \(!assignee\)/);
    assert.match(route, /senior: runSeniorId/);
    assert.match(route, /submittedRun && error\.code === "PGRST202"[\s\S]+QA Senior assignment migration[\s\S]+status: 503/);
    assert.match(migration, /senior = auth\.uid\(\)/);
    assert.match(migration, /qa_project_seniors\(project\) s WHERE s\.id = senior/);
    assert.match(migration, /reviewer_id = senior, status = 'in_review'/);
  });

});
