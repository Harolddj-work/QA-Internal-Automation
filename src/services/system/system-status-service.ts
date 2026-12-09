import type { SystemStatusResponse } from "@/app/api/system/status/route";

export type SystemStatus = SystemStatusResponse;

const PREFERENCES_STORAGE_KEY = "paw-workbench-preferences-v1";

export interface WorkbenchPreferences {
  defaultTargetOrigin: string;
}

export const DEFAULT_WORKBENCH_PREFERENCES: WorkbenchPreferences = {
  defaultTargetOrigin: "",
};

export async function fetchSystemStatus(): Promise<SystemStatus> {
  const response = await fetch("/api/system/status", {
    method: "GET",
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Unable to check system connection (HTTP ${response.status}).`);
  }
  return (await response.json()) as SystemStatus;
}

export function loadWorkbenchPreferences(): WorkbenchPreferences {
  if (typeof window === "undefined") {
    return DEFAULT_WORKBENCH_PREFERENCES;
  }
  try {
    const raw = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return DEFAULT_WORKBENCH_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<WorkbenchPreferences>;
    return {
      defaultTargetOrigin:
        typeof parsed.defaultTargetOrigin === "string"
          ? parsed.defaultTargetOrigin
          : "",
    };
  } catch {
    return DEFAULT_WORKBENCH_PREFERENCES;
  }
}

export function saveWorkbenchPreferences(
  prefs: WorkbenchPreferences,
  allowedOrigins: readonly string[],
): WorkbenchPreferences {
  const normalized = prefs.defaultTargetOrigin.trim();
  if (normalized && !allowedOrigins.includes(normalized)) {
    throw new Error(
      "Selected default target URL must match an approved origin configured on the server.",
    );
  }
  const next: WorkbenchPreferences = { defaultTargetOrigin: normalized };
  if (typeof window !== "undefined") {
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(next));
  }
  return next;
}

export function resetWorkbenchPreferences(): WorkbenchPreferences {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  }
  return DEFAULT_WORKBENCH_PREFERENCES;
}
