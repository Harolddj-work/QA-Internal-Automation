import path from "node:path";
import { config as loadEnv } from "dotenv";
import { serve } from "@hono/node-server";
import { BACKEND_ROOT, REPO_ROOT } from "./platform/paths.ts";
import app from "./app.ts";

// Load environment files without overriding explicitly provided runtime env vars (e.g. Vercel/CI).
for (const envPath of [
  path.join(BACKEND_ROOT, ".env.local"),
  path.join(BACKEND_ROOT, ".env"),
  path.join(REPO_ROOT, ".env.local"),
  path.join(REPO_ROOT, ".env"),
]) {
  loadEnv({ path: envPath, quiet: true });
}

const port = Number(process.env.BACKEND_PORT ?? process.env.PORT ?? 4000);

serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(`[backend] Hono modular monolith listening on http://localhost:${info.port}`);
  },
);
