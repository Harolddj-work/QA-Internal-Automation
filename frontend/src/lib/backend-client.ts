import "server-only";

import { cookies } from "next/headers";

function getBackendOrigin(): string {
  return (process.env.BACKEND_URL?.trim() || "http://localhost:4000").replace(/\/+$/, "");
}

/**
 * Fetches JSON from the Hono backend during Next.js Server Component rendering,
 * forwarding the caller's session cookies so RLS and auth work identically.
 */
export async function fetchBackendJson<T>(
  apiPath: string,
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const cookieStore = await cookies();
  const cookieHeader = cookieStore
    .getAll()
    .map(({ name, value }) => `${name}=${value}`)
    .join("; ");

  try {
    const response = await fetch(`${getBackendOrigin()}${apiPath}`, {
      method: "GET",
      headers: cookieHeader ? { cookie: cookieHeader } : undefined,
      cache: "no-store",
    });
    const body = (await response.json().catch(() => null)) as
      | (T & { error?: string })
      | null;
    if (!response.ok || !body) {
      return {
        ok: false,
        status: response.status,
        error:
          body && typeof body.error === "string"
            ? body.error
            : `Backend request failed (${response.status}).`,
      };
    }
    return { ok: true, data: body };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      error: err instanceof Error ? err.message : "Backend service unavailable.",
    };
  }
}
