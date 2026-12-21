import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

const headers = { "Cache-Control": "private, no-store" };

export async function cancelExecutionRun(
  supabase: SupabaseClient,
  target: { target: string } | { interaction: string },
): Promise<Response> {
  const { data, error } = await supabase.rpc("qa_cancel_run", target);
  const fail = (message: string, status: number) => Response.json({ error: message }, { status, headers });
  if (error?.code === "PGRST202" || error?.code === "42883") {
    return fail("Apply the Supabase run cancellation migration before cancelling runs.", 503);
  }
  if (error) return fail("Unable to cancel this run.", 500);
  if (data === "NOT_FOUND") {
    return fail("interaction" in target ? "The run is not ready to cancel yet. Try again in a moment." : "Run not found.", 404);
  }
  if (data !== "CANCELLED") return fail("This run has already finished.", 409);
  return Response.json({ status: "CANCELLED" }, { headers });
}

export async function isExecutionRunCancelled(supabase: SupabaseClient, runId: string): Promise<boolean> {
  const { data } = await supabase.from("execution_runs").select("status").eq("id", runId).maybeSingle();
  return data?.status === "CANCELLED";
}

export function watchRunCancellation(supabase: SupabaseClient, runId: string) {
  const controller = new AbortController();
  let pending: Promise<void> | undefined;
  let stopped = false;
  const check = () => {
    pending ??= isExecutionRunCancelled(supabase, runId)
      .then(cancelled => {
        if (cancelled && !stopped) controller.abort(new Error("Run cancelled."));
      })
      .catch(() => undefined)
      .finally(() => { pending = undefined; });
    return pending;
  };
  const timer = setInterval(() => { void check(); }, 1500);
  return {
    signal: controller.signal,
    check,
    stop: () => {
      stopped = true;
      clearInterval(timer);
    },
  };
}
