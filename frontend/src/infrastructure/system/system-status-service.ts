import type { SystemStatusResponse } from "@qa/backend/contracts/api/system";

export type SystemStatus = SystemStatusResponse;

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
