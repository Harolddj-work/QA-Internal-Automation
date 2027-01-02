import "server-only";
import { cache } from "react";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";

// Share reads between layouts and pages only within this server render.
export const readQaRole = cache(async () => {
  const db = await createSupabaseServerClient();
  return db.rpc("qa_role");
});

export const readWorkspaceProject = cache(async (projectId: string) => {
  const db = await createSupabaseServerClient();
  return db.from("projects")
    .select("name, description, user_id, created_at")
    .eq("id", projectId)
    .maybeSingle();
});
