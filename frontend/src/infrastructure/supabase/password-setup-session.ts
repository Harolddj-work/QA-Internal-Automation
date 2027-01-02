import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { getSupabaseServerConfig } from "@/config/env";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";

export const PASSWORD_SETUP_COOKIE = "qa-password-setup";
const SETUP_WINDOW_SECONDS = 900;

function signature(sessionId: string, expires: number) {
  return createHmac("sha256", getSupabaseServerConfig().secretKey)
    .update(`${sessionId}:${expires}`).digest("hex");
}

export function makePasswordSetupCookie(accessToken: string) {
  // The access token here came directly from Supabase after OTP verification.
  const payload = accessToken.split(".")[1];
  if (!payload) return null;
  const { session_id: sessionId } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (typeof sessionId !== "string") return null;
  const expires = Math.floor(Date.now() / 1000) + SETUP_WINDOW_SECONDS;
  return { value: `${expires}.${signature(sessionId, expires)}`, maxAge: SETUP_WINDOW_SECONDS };
}

export async function hasPasswordSetupSession() {
  const cookie = (await cookies()).get(PASSWORD_SETUP_COOKIE)?.value;
  if (!cookie) return false;
  const [rawExpires, hash] = cookie.split(".");
  const expires = Number(rawExpires);
  if (!Number.isSafeInteger(expires) || expires <= Date.now() / 1000 || !hash || !/^[a-f0-9]{64}$/.test(hash)) {
    return false;
  }
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  const sessionId = data?.claims.session_id;
  return typeof sessionId === "string" && timingSafeEqual(
    Buffer.from(hash, "hex"), Buffer.from(signature(sessionId, expires), "hex"),
  );
}
