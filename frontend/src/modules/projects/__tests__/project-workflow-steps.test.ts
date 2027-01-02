import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildProjectWorkflowGuide } from "../services/project-workflow-steps.ts";
import type { QaReviewCase } from "../../reviews/services/qa-workflow.ts";

function makeReviewCase(id: string, status: QaReviewCase["status"]): QaReviewCase {
  return {
    caseId: id,
    key: id.toUpperCase(),
    title: `Case ${id}`,
    version: 1,
    status,
    runId: status === "NOT_RUN" ? null : "run-1",
  };
}

describe("buildProjectWorkflowGuide", () => {
  it("guides an empty project to Step 1 (Import workbook)", () => {
    const guide = buildProjectWorkflowGuide({
      projectId: "proj-1",
      snapshot: [],
      assignee: null,
      reviewStatus: null,
      reviewId: null,
    });
    assert.equal(guide.steps[0]?.status, "current");
    assert.equal(guide.steps[1]?.status, "upcoming");
    assert.equal(guide.nextAction?.ctaHref, "/projects/proj-1/upload");
    assert.match(guide.nextAction?.headline ?? "", /Step 1/);
  });

  it("guides a project with unrun cases to Step 2 (Run Remaining)", () => {
    const guide = buildProjectWorkflowGuide({
      projectId: "proj-1",
      snapshot: [
        makeReviewCase("tc-1", "PASS"),
        makeReviewCase("tc-2", "NOT_RUN"),
        makeReviewCase("tc-3", "NOT_RUN"),
      ],
      assignee: null,
      reviewStatus: null,
      reviewId: null,
    });
    assert.equal(guide.steps[0]?.status, "done");
    assert.equal(guide.steps[1]?.status, "current");
    assert.equal(guide.nextAction?.ctaLabel, "Run Remaining (2)");
  });

  it("guides an executed project without assignee to Step 3, then Step 4 once assigned", () => {
    const unassigned = buildProjectWorkflowGuide({
      projectId: "proj-1",
      snapshot: [makeReviewCase("tc-1", "PASS"), makeReviewCase("tc-2", "PASS")],
      assignee: null,
      reviewStatus: null,
      reviewId: null,
    });
    assert.equal(unassigned.steps[1]?.status, "done");
    assert.equal(unassigned.steps[2]?.status, "current");
    assert.equal(unassigned.nextAction?.ctaLabel, "Assign QA Senior");

    const assigned = buildProjectWorkflowGuide({
      projectId: "proj-1",
      snapshot: [makeReviewCase("tc-1", "PASS"), makeReviewCase("tc-2", "PASS")],
      assignee: "senior-1",
      reviewStatus: null,
      reviewId: null,
    });
    assert.equal(assigned.steps[2]?.status, "done");
    assert.equal(assigned.steps[3]?.status, "current");
    assert.match(assigned.nextAction?.headline ?? "", /Step 4/);
  });

  it("surfaces returned reviews as attention and certified projects as complete", () => {
    const returned = buildProjectWorkflowGuide({
      projectId: "proj-1",
      snapshot: [makeReviewCase("tc-1", "FAIL")],
      assignee: "senior-1",
      reviewStatus: "returned",
      reviewId: "rev-1",
    });
    assert.equal(returned.steps[3]?.status, "attention");
    assert.equal(returned.nextAction?.ctaHref, "/projects/proj-1/reviews/rev-1");

    const certified = buildProjectWorkflowGuide({
      projectId: "proj-1",
      snapshot: [makeReviewCase("tc-1", "PASS")],
      assignee: "senior-1",
      reviewStatus: "certified",
      reviewId: "rev-2",
    });
    assert.equal(certified.isCertified, true);
    assert.ok(certified.steps.every((step) => step.status === "done"));
    assert.equal(certified.nextAction?.ctaLabel, "Open Certificate");
  });
});
