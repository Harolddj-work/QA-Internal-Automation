import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { validateSignatureDataUrl } from "@/modules/reviews/services/qa-signature";
import {
  isRecord,
  parseReviewRevision,
  STALE_REVIEW_CONFLICT_MESSAGE,
} from "@/modules/reviews/services/qa-workflow";

const reviewActions = [
  "claim",
  "approve",
  "senior_return",
  "release",
  "manager_return",
];
const signedReviewActions = new Set(["approve", "release"]);
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  const auth = await requireApiUser();
  if (!auth.ok) return auth.response;
  const body: unknown = await request.json().catch(() => null);
  if (
    !isRecord(body) ||
    typeof body.id !== "string" ||
    !isValidUuid(body.id) ||
    typeof body.action !== "string"
  ) {
    return Response.json(
      { error: "Invalid review action." },
      { status: 400, headers },
    );
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (
    note.length > 2000 ||
    (!["submit_project", "submit_run", "assign_senior"].includes(body.action) &&
      !reviewActions.includes(body.action))
  ) {
    return Response.json(
      { error: "Check the review action and note." },
      { status: 400, headers },
    );
  }
  const waivers = isRecord(body.waivers) ? body.waivers : {};
  if (
    Object.entries(waivers).some(
      ([key, value]) =>
        !isValidUuid(key) ||
        typeof value !== "string" ||
        value.length > 1000,
    )
  ) {
    return Response.json(
      { error: "Check the exception reasons." },
      { status: 400, headers },
    );
  }

  if (body.action === "assign_senior") {
    if (
      body.senior !== null &&
      (typeof body.senior !== "string" || !isValidUuid(body.senior))
    ) {
      return Response.json(
        { error: "Choose an active QA Senior." },
        { status: 400, headers },
      );
    }
    const { error } = await auth.supabase.rpc("qa_assign_project_senior", {
      project: body.id,
      senior: body.senior,
    });
    if (error) {
      return Response.json(
        {
          error:
            error.code === "22023" || error.code === "42501"
              ? error.message
              : "Unable to assign the project reviewer.",
        },
        {
          status:
            error.code === "42501" ? 403 : error.code === "22023" ? 400 : 500,
          headers,
        },
      );
    }
    return Response.json({ id: body.id }, { headers });
  }

  const submittedProject = body.action === "submit_project";
  const submittedRun = body.action === "submit_run";
  const submitted = submittedProject || submittedRun;
  let runSeniorId: string | null = null;

  if (submittedProject) {
    // Feature 4.3: Enforce certified-project protection server-side immediately
    // (reinforced atomically with a project row lock in migration 20261215000001).
    const { data: existingCertified, error: certifiedCheckError } =
      await auth.supabase
        .from("qa_reviews")
        .select("id")
        .eq("project_id", body.id)
        .is("root_run_id", null)
        .in("status", ["certified", "certified_with_exceptions"])
        .limit(1)
        .maybeSingle();

    if (certifiedCheckError) {
      return Response.json(
        { error: "Unable to verify project certification status." },
        { status: 500, headers },
      );
    }
    if (existingCertified) {
      return Response.json(
        { error: "This project has already been certified." },
        { status: 409, headers },
      );
    }
  }

  if (submittedRun) {
    // RPT-03: Prevent duplicate certifications against an already certified run.
    const { data: existingCertifiedRun, error: certifiedRunCheckError } =
      await auth.supabase
        .from("qa_reviews")
        .select("id")
        .eq("root_run_id", body.id)
        .in("status", ["certified", "certified_with_exceptions"])
        .limit(1)
        .maybeSingle();

    if (certifiedRunCheckError) {
      return Response.json(
        { error: "Unable to verify run certification status." },
        { status: 500, headers },
      );
    }
    if (existingCertifiedRun) {
      return Response.json(
        { error: "This run has already been certified." },
        { status: 409, headers },
      );
    }

    const { data: run, error: runError } = await auth.supabase
      .from("execution_runs")
      .select("project_id")
      .eq("id", body.id)
      .maybeSingle();
    if (runError) {
      return Response.json({ error: "Unable to load the run’s project." }, { status: 500, headers });
    }
    if (!run?.project_id) {
      return Response.json({ error: "Run not found." }, { status: 404, headers });
    }

    const { data: assignee, error: assigneeError } = await auth.supabase.rpc("qa_project_assignee", {
      project: run.project_id,
      submitter: auth.user.id,
    });
    if (assigneeError) {
      return Response.json({ error: "Unable to verify the project’s QA Senior assignment." }, { status: 500, headers });
    }
    if (!assignee) {
      return Response.json(
        { error: "Assign an active QA Senior other than yourself in Project Progress before submitting this run." },
        { status: 400, headers },
      );
    }
    runSeniorId = assignee;
  }

  let expectedRevision: number | null = null;
  let validatedSignature: string | null = null;

  if (!submitted) {
    expectedRevision = parseReviewRevision(body.revision);
    if (expectedRevision === null) {
      return Response.json(
        { error: "A valid review revision is required." },
        { status: 400, headers },
      );
    }

    if (signedReviewActions.has(body.action)) {
      const check = validateSignatureDataUrl(body.signature);
      if (!check.ok) {
        return Response.json(
          { error: check.error },
          { status: 400, headers },
        );
      }
      validatedSignature = check.dataUrl;
    } else if (body.signature !== undefined && body.signature !== null && body.signature !== "") {
      return Response.json(
        {
          error:
            "Signatures are only accepted for approval and certification decisions.",
        },
        { status: 400, headers },
      );
    }
  }

  // Always pass signature_data to qa_review_action so signatures are never silently dropped.
  // If migration 20261215000001 / 20261221000001 is not applied yet, return HTTP 503.
  const { data, error } = submittedProject
    ? await auth.supabase.rpc("qa_submit_project_review", {
        project: body.id,
        confirm_incomplete: body.confirmIncomplete === true,
        note,
      })
    : submittedRun
      ? await auth.supabase.rpc("qa_submit_review", {
          root: body.id,
          note,
          senior: runSeniorId,
        })
      : await auth.supabase.rpc("qa_review_action", {
          review_id: body.id,
          decision: body.action,
          expected_revision: expectedRevision,
          note,
          waivers,
          signature_data: validatedSignature,
        });

  if (error) {
    if (submittedRun && error.code === "PGRST202") {
      return Response.json(
        { error: "Run certification needs the QA Senior assignment migration in Supabase. Ask an administrator to apply it, then retry." },
        { status: 503, headers },
      );
    }
    if (error.code === "PGRST202" || error.code === "42P01") {
      return Response.json(
        {
          error:
            "Electronic signature persistence requires applying the pending QA signature database migration in Supabase before approvals or certifications can be recorded.",
        },
        { status: 503, headers },
      );
    }
    if (error.code === "40001") {
      return Response.json(
        { error: STALE_REVIEW_CONFLICT_MESSAGE },
        { status: 409, headers },
      );
    }
    if (["22023", "42501", "23505"].includes(error.code)) {
      return Response.json(
        {
          error:
            error.code === "23505"
              ? submittedRun
                ? "This run already has an open review."
                : "This project already has an open review."
              : error.message,
        },
        {
          status:
            error.code === "42501" ? 403 : error.code === "23505" ? 409 : 400,
          headers,
        },
      );
    }
    return Response.json(
      { error: "Unable to save the review." },
      { status: 500, headers },
    );
  }
  return Response.json(
    {
      id: submitted ? data : body.id,
      signaturePersisted:
        !submitted && signedReviewActions.has(body.action) ? true : undefined,
    },
    { headers },
  );
}
