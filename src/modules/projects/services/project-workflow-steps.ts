import type { QaReviewCase } from "../../reviews/services/qa-workflow.ts";

export type WorkflowStepStatus = "done" | "current" | "attention" | "upcoming";

export interface ProjectWorkflowStep {
  key: "import" | "execute" | "assign" | "certify";
  label: string;
  detail: string;
  status: WorkflowStepStatus;
  href: string;
}

export interface ProjectWorkflowNextAction {
  headline: string;
  detail: string;
  ctaLabel: string;
  ctaHref: string;
}

export interface ProjectWorkflowGuide {
  steps: ProjectWorkflowStep[];
  nextAction: ProjectWorkflowNextAction | null;
  isCertified: boolean;
  counts: {
    total: number;
    executed: number;
    unrun: number;
    passedOrSkipped: number;
    issues: number;
  };
}

export interface BuildProjectWorkflowGuideInput {
  projectId: string;
  snapshot: readonly QaReviewCase[];
  assignee: string | null;
  reviewStatus: string | null | undefined;
  reviewId: string | null | undefined;
}

const ISSUE_OUTCOMES = new Set(["FAIL", "ERROR", "BLOCKED", "NEEDS_REVIEW"]);

export function buildProjectWorkflowGuide(
  input: BuildProjectWorkflowGuideInput,
): ProjectWorkflowGuide {
  const { projectId, snapshot, assignee, reviewStatus, reviewId } = input;
  const workbookHref = `/projects/${projectId}/upload`;
  const reviewAnchorHref = `#project-review`;
  const reviewDetailHref = reviewId
    ? `/projects/${projectId}/reviews/${reviewId}`
    : reviewAnchorHref;

  const total = snapshot.length;
  const unrun = snapshot.filter((item) => item.status === "NOT_RUN").length;
  const executed = total - unrun;
  const passedOrSkipped = snapshot.filter(
    (item) => item.status === "PASS" || item.status === "SKIPPED",
  ).length;
  const issues = snapshot.filter((item) => ISSUE_OUTCOMES.has(item.status)).length;

  const isCertified =
    reviewStatus === "certified" || reviewStatus === "certified_with_exceptions";
  const isInReview =
    reviewStatus === "submitted"
    || reviewStatus === "in_review"
    || reviewStatus === "approved";
  const isReturned = reviewStatus === "returned";

  const hasCases = total > 0;
  const hasAnyExecution = executed > 0;
  const allExecuted = hasCases && unrun === 0;
  const hasAssignee = Boolean(assignee);

  const importStep: ProjectWorkflowStep = {
    key: "import",
    label: "Import & Prepare",
    detail: hasCases
      ? `${total} ${total === 1 ? "case" : "cases"} in library`
      : "Upload Excel or add cases",
    status: hasCases ? "done" : "current",
    href: workbookHref,
  };

  let executeStatus: WorkflowStepStatus = "upcoming";
  if (isCertified || allExecuted) {
    executeStatus = issues > 0 && !isCertified ? "attention" : "done";
  } else if (hasCases) {
    executeStatus = "current";
  }
  const executeStep: ProjectWorkflowStep = {
    key: "execute",
    label: "Run Tests",
    detail: !hasCases
      ? "Waiting for test cases"
      : unrun === 0
        ? issues > 0
          ? `${executed}/${total} run · ${issues} need attention`
          : `${executed}/${total} executed`
        : `${executed}/${total} executed · ${unrun} remaining`,
    status: executeStatus,
    href: workbookHref,
  };

  let assignStatus: WorkflowStepStatus = "upcoming";
  if (isCertified || hasAssignee) {
    assignStatus = "done";
  } else if (hasAnyExecution) {
    assignStatus = "current";
  }
  const assignStep: ProjectWorkflowStep = {
    key: "assign",
    label: "Assign QA Senior",
    detail: hasAssignee ? "Reviewer assigned" : "Select project QA Senior",
    status: assignStatus,
    href: reviewAnchorHref,
  };

  let certifyStatus: WorkflowStepStatus = "upcoming";
  let certifyDetail = "Submit for QA sign-off";
  if (isCertified) {
    certifyStatus = "done";
    certifyDetail =
      reviewStatus === "certified_with_exceptions"
        ? "Certified with exceptions"
        : "Release certified";
  } else if (isReturned) {
    certifyStatus = "attention";
    certifyDetail = "Returned for updates";
  } else if (isInReview) {
    certifyStatus = "current";
    certifyDetail =
      reviewStatus === "approved"
        ? "Awaiting QA Manager certification"
        : reviewStatus === "in_review"
          ? "QA Senior review in progress"
          : "Submitted to QA Senior";
  } else if (hasAnyExecution && hasAssignee) {
    certifyStatus = "current";
    certifyDetail = "Ready to submit for review";
  }
  const certifyStep: ProjectWorkflowStep = {
    key: "certify",
    label: "Review & Certify",
    detail: certifyDetail,
    status: certifyStatus,
    href: isInReview || isCertified || isReturned ? reviewDetailHref : reviewAnchorHref,
  };

  let nextAction: ProjectWorkflowNextAction | null = null;
  if (isCertified) {
    nextAction = {
      headline: "Project certified",
      detail: "QA Senior and QA Manager sign-off is complete. View or print the release certificate.",
      ctaLabel: "Open Certificate",
      ctaHref: reviewDetailHref,
    };
  } else if (!hasCases) {
    nextAction = {
      headline: "Step 1: Import your Excel workbook",
      detail: "Upload test cases or create cases in the Workbook tab to begin automated testing.",
      ctaLabel: "Open Workbook",
      ctaHref: workbookHref,
    };
  } else if (isReturned) {
    nextAction = {
      headline: "Action required: Review was returned",
      detail: "Address the reviewer feedback, re-run affected cases, and resubmit for QA Senior review.",
      ctaLabel: "View Feedback",
      ctaHref: reviewDetailHref,
    };
  } else if (isInReview) {
    nextAction = {
      headline:
        reviewStatus === "approved"
          ? "Awaiting QA Manager certification"
          : "Project is in QA Senior review",
      detail: "Track approval status, signatures, and case snapshots on the active review page.",
      ctaLabel: "Open Review",
      ctaHref: reviewDetailHref,
    };
  } else if (unrun > 0) {
    nextAction = {
      headline:
        executed === 0
          ? `Step 2: Run your ${total} test ${total === 1 ? "case" : "cases"}`
          : `Step 2: ${unrun} ${unrun === 1 ? "case" : "cases"} not yet run`,
      detail:
        executed === 0
          ? "Prepare and execute your cases in the Workbook tab to collect screenshots and validation evidence."
          : `${executed} of ${total} cases already have results. Run remaining cases or submit with documented exceptions.`,
      ctaLabel: executed === 0 ? "Open Workbook & Run" : `Run Remaining (${unrun})`,
      ctaHref: workbookHref,
    };
  } else if (!hasAssignee) {
    nextAction = {
      headline: "Step 3: Assign a QA Senior reviewer",
      detail:
        issues > 0
          ? `All ${total} cases executed (${issues} need attention). Assign a QA Senior before submitting for review.`
          : `All ${total} cases executed. Assign a QA Senior reviewer below to unlock review submission.`,
      ctaLabel: "Assign QA Senior",
      ctaHref: reviewAnchorHref,
    };
  } else {
    nextAction = {
      headline: "Step 4: Ready to submit for QA Senior review",
      detail:
        issues > 0
          ? `All ${total} cases have been executed (${issues} with failures/review flags). Re-run fixes or submit with notes below.`
          : `All ${total} cases passed or skipped. Send this project to your assigned QA Senior below.`,
      ctaLabel: "Go to Review Section",
      ctaHref: reviewAnchorHref,
    };
  }

  return {
    steps: [importStep, executeStep, assignStep, certifyStep],
    nextAction,
    isCertified,
    counts: {
      total,
      executed,
      unrun,
      passedOrSkipped,
      issues,
    },
  };
}
