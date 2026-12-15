import path from "node:path";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ApiAuthUser {
  id: string;
  email?: string;
}

export interface ApiAuthProfile {
  id: string;
  email: string;
  display_name: string | null;
  role: "user" | "admin";
  is_active: boolean;
}

export interface ApiAuthDeps {
  getUser: () => Promise<{
    user: ApiAuthUser | null;
    error: { message?: string; status?: number } | null;
  }>;
  getProfile: (userId: string) => Promise<{
    profile: {
      id: string;
      email: unknown;
      display_name: unknown;
      role: unknown;
      is_active: unknown;
      must_change_password?: unknown;
    } | null;
    error: { message?: string } | null;
  }>;
}

export type ApiAuthorizeResult =
  | {
      ok: true;
      user: ApiAuthUser;
      profile: ApiAuthProfile;
    }
  | {
      ok: false;
      status: 401 | 403 | 500;
      error: string;
    };

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function isMissingSessionError(error: { message?: string; status?: number }): boolean {
  const message = (error.message ?? "").toLowerCase();
  return (
    message.includes("auth session missing") ||
    message.includes("session_not_found") ||
    message.includes("invalid jwt") ||
    message.includes("jwt expired") ||
    error.status === 400 ||
    error.status === 401 ||
    error.status === 403
  );
}

/**
 * Pure server-side API authorization core: validates caller identity, active
 * database profile (`is_active === true`), and optional `admin` role without
 * trusting any client-supplied claims.
 */
export async function authorizeApiCaller(
  deps: ApiAuthDeps,
  options?: { requireAdmin?: boolean },
): Promise<ApiAuthorizeResult> {
  let userResult: Awaited<ReturnType<ApiAuthDeps["getUser"]>>;
  try {
    userResult = await deps.getUser();
  } catch {
    return {
      ok: false,
      status: 500,
      error: "Unable to verify authentication.",
    };
  }

  if (userResult.error) {
    if (isMissingSessionError(userResult.error)) {
      return {
        ok: false,
        status: 401,
        error: "Authentication required.",
      };
    }
    return {
      ok: false,
      status: 500,
      error: "Unable to verify authentication.",
    };
  }

  if (!userResult.user) {
    return {
      ok: false,
      status: 401,
      error: "Authentication required.",
    };
  }

  let profileResult: Awaited<ReturnType<ApiAuthDeps["getProfile"]>>;
  try {
    profileResult = await deps.getProfile(userResult.user.id);
  } catch {
    return {
      ok: false,
      status: 500,
      error: "Unable to verify user profile.",
    };
  }

  if (profileResult.error) {
    return {
      ok: false,
      status: 500,
      error: "Unable to verify user profile.",
    };
  }

  if (!profileResult.profile) {
    return {
      ok: false,
      status: 403,
      error: "Workspace profile not found.",
    };
  }

  const raw = profileResult.profile;
  const email =
    typeof raw.email === "string" && raw.email.trim().length > 0
      ? raw.email.trim()
      : userResult.user.email?.trim() ?? "";
  const displayName =
    typeof raw.display_name === "string" && raw.display_name.trim().length > 0
      ? raw.display_name.trim()
      : null;
  const role: "user" | "admin" = raw.role === "admin" ? "admin" : "user";
  const isActive = Boolean(raw.is_active);

  if (!isActive) {
    return {
      ok: false,
      status: 403,
      error: "Account is inactive.",
    };
  }

  if (raw.must_change_password === true) {
    return { ok: false, status: 403, error: "Change your temporary password before continuing." };
  }

  if (options?.requireAdmin && role !== "admin") {
    return {
      ok: false,
      status: 403,
      error: "Administrator access required.",
    };
  }

  return {
    ok: true,
    user: userResult.user,
    profile: {
      id: raw.id,
      email,
      display_name: displayName,
      role,
      is_active: true,
    },
  };
}

export async function verifyWorkbookOwnership(
  getWorkbook: (workbookId: string) => Promise<{
    workbook: { id: string; user_id: string } | null;
    error: { message?: string } | null;
  }>,
  input: { workbookId: string; userId: string },
): Promise<
  | { ok: true; workbook: { id: string; user_id: string } }
  | { ok: false; status: 400 | 403 | 404 | 500; error: string }
> {
  if (!isValidUuid(input.workbookId)) {
    return { ok: false, status: 400, error: "Invalid workbook identifier." };
  }

  let result: Awaited<ReturnType<typeof getWorkbook>>;
  try {
    result = await getWorkbook(input.workbookId);
  } catch {
    return { ok: false, status: 500, error: "Unable to verify workbook ownership." };
  }

  if (result.error) {
    return { ok: false, status: 500, error: "Unable to verify workbook ownership." };
  }

  if (!result.workbook || result.workbook.user_id !== input.userId) {
    return { ok: false, status: 404, error: "Workbook not found." };
  }

  return { ok: true, workbook: result.workbook };
}

export async function verifyRunOwnership(
  deps: {
    getRun: (runId: string) => Promise<{
      run: { id: string; user_id: string; workbook_id: string | null } | null;
      error: { message?: string } | null;
    }>;
    getWorkbook: (workbookId: string) => Promise<{
      workbook: { id: string; user_id: string } | null;
      error: { message?: string } | null;
    }>;
  },
  input: { runId: string; userId: string },
): Promise<
  | { ok: true; run: { id: string; user_id: string; workbook_id: string | null } }
  | { ok: false; status: 404 | 500; error: string }
> {
  if (!isValidUuid(input.runId)) {
    return { ok: false, status: 404, error: "Workbook not found." };
  }

  let runResult: Awaited<ReturnType<typeof deps.getRun>>;
  try {
    runResult = await deps.getRun(input.runId);
  } catch {
    return { ok: false, status: 500, error: "Unable to verify run ownership." };
  }

  if (runResult.error) {
    return { ok: false, status: 500, error: "Unable to verify run ownership." };
  }

  if (!runResult.run || runResult.run.user_id !== input.userId) {
    return { ok: false, status: 404, error: "Workbook not found." };
  }

  if (runResult.run.workbook_id) {
    const workbookCheck = await verifyWorkbookOwnership(deps.getWorkbook, {
      workbookId: runResult.run.workbook_id,
      userId: input.userId,
    });
    if (!workbookCheck.ok) {
      return workbookCheck.status === 500
        ? { ok: false, status: 500, error: "Unable to verify workbook ownership." }
        : { ok: false, status: 404, error: "Workbook not found." };
    }
  }

  return { ok: true, run: runResult.run };
}

/**
 * Builds an isolated per-user, per-run artifact directory inside `apps/worker/artifacts/`
 * so separate users never overwrite or read each other's files.
 */
export function buildUserScopedArtifactBase(
  workerDirectory: string,
  category: "conversions" | "workflow",
  userId: string,
  runId: string,
): string {
  if (!isValidUuid(userId) || !isValidUuid(runId)) {
    throw new Error("User and run identifiers must be valid UUIDs.");
  }
  return path.join(workerDirectory, "artifacts", category, `user-${userId}`, runId);
}
