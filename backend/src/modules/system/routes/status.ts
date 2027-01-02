import { BACKEND_ROOT } from "@/platform/paths";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { getPublicAppConfig, getSupabasePublicConfig } from "@/config/env";
import { requireApiAdminUser } from "@/infrastructure/supabase/require-api-user";

export const runtime = "nodejs";

export interface SystemStatusResponse {
  checkedAt: string;
  workbenchStatus: "ready" | "attention";
  executionMode: "simulated" | "playwright-worker";
  worker: {
    playwrightPackageAvailable: boolean;
    chromiumInstalled: boolean;
    allowRepeatAuthorized: boolean;
    allowedOrigins: string[];
    headless: boolean;
    actionTimeoutMs: number;
    assertionTimeoutMs: number;
  };
  conversion: {
    aiMode: "assisted" | "disabled";
    browserMode: "strict" | "legacy";
    aiCredentialsConfigured: boolean;
  };
  integrations: {
    authConfigured: boolean;
    historyBackendConfigured: boolean;
    adminAuthorizationEnforced: boolean;
  };
  diagnostics: Array<{
    severity: "warning" | "info";
    message: string;
  }>;
}

const ALLOWED_NON_SECRET_WORKER_KEYS = new Set([
  "CONVERSION_AI_MODE",
  "CONVERSION_BROWSER_MODE",
  "QA_ALLOWED_ORIGINS",
  "QA_ALLOW_REPEAT",
  "QA_HEADLESS",
  "QA_ACTION_TIMEOUT_MS",
  "QA_ASSERTION_TIMEOUT_MS",
]);

async function readWorkerConfigMap(): Promise<Record<string, string>> {
  const merged: Record<string, string> = {};
  const workerEnvPath = path.join(BACKEND_ROOT, ".env");
  try {
    const content = await readFile(workerEnvPath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (ALLOWED_NON_SECRET_WORKER_KEYS.has(key)) {
        merged[key] = value;
      } else if (key === "OPENAI_API_KEY" && value.length > 0) {
        merged.__HAS_OPENAI_API_KEY = "1";
      } else if (key === "OPENAI_MODEL" && value.length > 0) {
        merged.__HAS_OPENAI_MODEL = "1";
      }
    }
  } catch {
    // No apps/worker/.env present; rely on runtime process.env
  }

  for (const key of ALLOWED_NON_SECRET_WORKER_KEYS) {
    const envVal = process.env[key];
    if (typeof envVal === "string" && envVal.length > 0) {
      merged[key] = envVal;
    }
  }
  if (process.env.OPENAI_API_KEY) {
    merged.__HAS_OPENAI_API_KEY = "1";
  }
  if (process.env.OPENAI_MODEL) {
    merged.__HAS_OPENAI_MODEL = "1";
  }
  return merged;
}

function parseSafeOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  const origins = new Set<string>();
  for (const candidate of raw.split(",")) {
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    try {
      const u = new URL(trimmed);
      if (
        (u.protocol === "http:" || u.protocol === "https:") &&
        !u.username &&
        !u.password &&
        u.pathname === "/" &&
        !u.search &&
        !u.hash
      ) {
        origins.add(u.origin);
      }
    } catch {
      // Ignore malformed origins in diagnostics display
    }
  }
  return [...origins];
}

function parseBoundedTimeout(raw: string | undefined, fallback: number): number {
  const num = Number(raw ?? fallback);
  if (!Number.isInteger(num) || num < 100 || num > 120000) {
    return fallback;
  }
  return num;
}

function checkPlaywrightStatus(): {
  playwrightPackageAvailable: boolean;
  chromiumInstalled: boolean;
} {
  try {
    const workerPackageJson = path.join(
      process.cwd(),
      "apps",
      "worker",
      "package.json",
    );
    const req = createRequire(workerPackageJson);
    const pw = req("playwright") as {
      chromium?: { executablePath?: () => string };
    };
    const execPath = pw.chromium?.executablePath?.();
    return {
      playwrightPackageAvailable: true,
      chromiumInstalled: Boolean(execPath && existsSync(execPath)),
    };
  } catch {
    return {
      playwrightPackageAvailable: false,
      chromiumInstalled: false,
    };
  }
}

function isSupabaseConfigured(): boolean {
  try {
    getSupabasePublicConfig();
    return true;
  } catch {
    return false;
  }
}

export async function GET(): Promise<Response> {
  const auth = await requireApiAdminUser();
  if (!auth.ok) {
    return auth.response;
  }

  const { executionMode } = getPublicAppConfig();
  const authConfigured = isSupabaseConfigured();
  const cfg = await readWorkerConfigMap();
  const { playwrightPackageAvailable, chromiumInstalled } =
    checkPlaywrightStatus();

  const allowedOrigins = parseSafeOrigins(cfg.QA_ALLOWED_ORIGINS);
  const allowRepeatAuthorized = cfg.QA_ALLOW_REPEAT === "1";
  const aiMode =
    (cfg.CONVERSION_AI_MODE ?? "assisted").trim().toLowerCase() === "disabled"
      ? "disabled"
      : "assisted";
  const browserMode =
    (cfg.CONVERSION_BROWSER_MODE ?? "legacy").trim().toLowerCase() === "strict"
      ? "strict"
      : "legacy";
  const aiCredentialsConfigured = Boolean(
    cfg.__HAS_OPENAI_API_KEY && cfg.__HAS_OPENAI_MODEL,
  );

  const diagnostics: SystemStatusResponse["diagnostics"] = [];
  if (!playwrightPackageAvailable) {
    diagnostics.push({
      severity: "warning",
      message:
        "Playwright package is unavailable in the worker runtime. Browser tests cannot execute in this environment.",
    });
  } else if (!chromiumInstalled) {
    diagnostics.push({
      severity: "warning",
      message:
        "Chromium browser binary is not installed in the worker environment. Run Playwright Chromium install to enable browser execution.",
    });
  }
  if (!allowRepeatAuthorized) {
    diagnostics.push({
      severity: "warning",
      message:
        "The retry authorization guard (QA_ALLOW_REPEAT=1) is not enabled in the worker environment.",
    });
  }
  if (allowedOrigins.length === 0) {
    diagnostics.push({
      severity: "warning",
      message:
        "No approved target origins are configured (QA_ALLOWED_ORIGINS). Browser tests will be blocked until at least one HTTP(S) origin is allowlisted.",
    });
  }
  if (aiMode === "assisted" && !aiCredentialsConfigured) {
    diagnostics.push({
      severity: "info",
      message:
        "AI fallback is set to assisted mode without AI credentials configured. Deterministic test-step mapping still runs; ambiguous steps will require clarification.",
    });
  }

  const workbenchStatus: SystemStatusResponse["workbenchStatus"] =
    playwrightPackageAvailable &&
    chromiumInstalled &&
    allowRepeatAuthorized &&
    allowedOrigins.length > 0
      ? "ready"
      : "attention";

  const payload: SystemStatusResponse = {
    checkedAt: new Date().toISOString(),
    workbenchStatus,
    executionMode,
    worker: {
      playwrightPackageAvailable,
      chromiumInstalled,
      allowRepeatAuthorized,
      allowedOrigins,
      headless: cfg.QA_HEADLESS !== "false",
      actionTimeoutMs: parseBoundedTimeout(cfg.QA_ACTION_TIMEOUT_MS, 15000),
      assertionTimeoutMs: parseBoundedTimeout(cfg.QA_ASSERTION_TIMEOUT_MS, 5000),
    },
    conversion: {
      aiMode,
      browserMode,
      aiCredentialsConfigured,
    },
    integrations: {
      authConfigured,
      historyBackendConfigured: false,
      adminAuthorizationEnforced: true,
    },
    diagnostics,
  };

  return Response.json(payload, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
