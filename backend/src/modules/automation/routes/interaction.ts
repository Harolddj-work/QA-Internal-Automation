import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import { requireApiUser } from "@/infrastructure/supabase/require-api-user";
import { cancelExecutionRun } from "@/modules/automation/services/run-cancellation";
import {
  readInteractionChallenge,
  submitInteractionResponse,
} from "@/modules/automation/services/automation-interactions";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ interactionId: string }>;
}

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) {
    return auth.response;
  }

  const { interactionId } = await context.params;
  if (!isValidUuid(interactionId)) {
    return Response.json(
      { error: "Invalid interaction identifier." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const state = await readInteractionChallenge(interactionId, auth.user.id);
  return Response.json(state, { headers: NO_STORE_HEADERS });
}

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  const auth = await requireApiUser();
  if (!auth.ok) {
    return auth.response;
  }

  const { interactionId } = await context.params;
  if (!isValidUuid(interactionId)) {
    return Response.json(
      { error: "Invalid interaction identifier." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "Invalid JSON payload." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return Response.json(
      { error: "Invalid challenge response payload." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const record = body as Record<string, unknown>;
  if (record.action === "cancel-run") {
    return cancelExecutionRun(auth.supabase, { interaction: interactionId });
  }
  const challengeId = typeof record.challengeId === "string" ? record.challengeId : "";
  const code = typeof record.code === "string" ? record.code : undefined;
  const cancelled = record.cancel === true || record.cancelled === true;

  const result = await submitInteractionResponse(interactionId, auth.user.id, {
    challengeId,
    code,
    cancelled,
  });

  if (!result.ok) {
    return Response.json(
      { error: result.error },
      { status: result.status, headers: NO_STORE_HEADERS },
    );
  }

  return Response.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
