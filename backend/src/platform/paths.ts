import path from "node:path";
import { fileURLToPath } from "node:url";

/** Absolute path to the `backend/` workspace directory regardless of process.cwd(). */
export const BACKEND_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

/** Absolute path to the monorepo root directory. */
export const REPO_ROOT = path.resolve(BACKEND_ROOT, "..");
