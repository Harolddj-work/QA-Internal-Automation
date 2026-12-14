import "server-only";

import { createHash } from "node:crypto";
import path from "node:path";
import { isValidUuid } from "@/infrastructure/supabase/api-auth-core";
import type { createSupabaseServerClient } from "@/infrastructure/supabase/server";

export function safeWorkbookName(name: string): string {
  const filename = path.basename(name.replace(/\\/g, "/"))
    .replace(/[<>:"|?*\x00-\x1f]/g, "_").trim().normalize("NFC");
  const stem = filename.replace(/\.xlsx$/i, "") || "workbook";
  if (Buffer.byteLength(stem) <= 180) return `${stem}.xlsx`;

  let prefix = "";
  for (const character of stem) {
    if (Buffer.byteLength(prefix + character) > 165) break;
    prefix += character;
  }
  const suffix = createHash("sha256").update(stem.toLowerCase()).digest("hex").slice(0, 12);
  return `${prefix}-${suffix}.xlsx`;
}

export async function requireWorkbookProject(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  projectId: FormDataEntryValue | null,
): Promise<{ id: string; error?: never } | { id?: never; error: Response }> {
  if (typeof projectId !== "string" || !isValidUuid(projectId)) {
    return { error: Response.json({ error: "Choose a project before uploading a workbook." }, { status: 400 }) };
  }
  const { data, error } = await supabase.from("projects").select("id").eq("id", projectId).maybeSingle();
  if (error) return { error: Response.json({ error: "Unable to verify project access." }, { status: 500 }) };
  if (!data) return { error: Response.json({ error: "Project not found." }, { status: 404 }) };
  return { id: data.id };
}
