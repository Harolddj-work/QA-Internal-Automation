import { AsyncLocalStorage } from "node:async_hooks";
import { parseCookieHeader, serializeCookieHeader, type CookieOptions } from "@supabase/ssr";
import type { MiddlewareHandler } from "hono";

export interface RequestCookieStore {
  requestCookies: Array<{ name: string; value: string }>;
  setCookieHeaders: string[];
}

const cookieStoreStorage = new AsyncLocalStorage<RequestCookieStore>();

export function getRequestCookies(): Array<{ name: string; value: string }> {
  return cookieStoreStorage.getStore()?.requestCookies ?? [];
}

export function appendResponseCookies(
  cookiesToSet: Array<{ name: string; value: string; options?: CookieOptions }>,
): void {
  const store = cookieStoreStorage.getStore();
  if (!store) return;
  for (const { name, value, options } of cookiesToSet) {
    store.setCookieHeaders.push(serializeCookieHeader(name, value, options ?? {}));
  }
}

export const supabaseCookieMiddleware: MiddlewareHandler = async (c, next) => {
  const rawCookieHeader = c.req.raw.headers.get("cookie") ?? "";
  const parsed = parseCookieHeader(rawCookieHeader).map(({ name, value }) => ({
    name,
    value: value ?? "",
  }));
  const store: RequestCookieStore = {
    requestCookies: parsed,
    setCookieHeaders: [],
  };

  await cookieStoreStorage.run(store, async () => {
    await next();
  });

  if (store.setCookieHeaders.length > 0 && c.res) {
    // Clone headers if the downstream Response was immutable (e.g. Response.redirect)
    try {
      for (const headerValue of store.setCookieHeaders) {
        c.res.headers.append("Set-Cookie", headerValue);
      }
    } catch {
      const mutable = new Response(c.res.body, {
        status: c.res.status,
        statusText: c.res.statusText,
        headers: new Headers(c.res.headers),
      });
      for (const headerValue of store.setCookieHeaders) {
        mutable.headers.append("Set-Cookie", headerValue);
      }
      c.res = mutable;
    }
  }
};
