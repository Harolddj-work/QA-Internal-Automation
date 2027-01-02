import type { AdminAuditLogItem } from "@qa/backend/contracts/api/admin";
import type { AdminManagedUser } from "@qa/backend/contracts/api/admin";

export type { AdminAuditLogItem, AdminManagedUser };

async function readErrorMessage(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: unknown };
    if (typeof payload.error === "string" && payload.error.trim().length > 0) {
      return payload.error;
    }
  } catch {
    // Ignore non-JSON error payloads
  }
  return `${fallback} (HTTP ${response.status})`;
}

export async function fetchAdminUsers(): Promise<AdminManagedUser[]> {
  const response = await fetch("/api/admin/users", {
    method: "GET",
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(
      await readErrorMessage(response, "Unable to load employee directory"),
    );
  }
  const payload = (await response.json()) as { users?: AdminManagedUser[] };
  return Array.isArray(payload.users) ? payload.users : [];
}

export async function inviteEmployee(input: {
  email: string;
  displayName?: string;
}): Promise<{ message: string; temporaryPassword: string; emailSent: boolean }> {
  const response = await fetch("/api/admin/users/invite", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: input.email.trim(),
      ...(input.displayName?.trim()
        ? { displayName: input.displayName.trim() }
        : {}),
    }),
  });
  if (!response.ok) {
    throw new Error(
      await readErrorMessage(response, "Unable to send invitation"),
    );
  }
  const payload = (await response.json()) as { message?: string; temporaryPassword: string; emailSent: boolean };
  return {
    message: payload.message || "Employee invitation sent.",
    temporaryPassword: payload.temporaryPassword,
    emailSent: payload.emailSent,
  };
}

export async function updateEmployeeAccount(
  userId: string,
  patch: {
    role?: "user" | "admin";
    is_active?: boolean;
    display_name?: string | null;
  },
): Promise<AdminManagedUser> {
  const response = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) {
    throw new Error(
      await readErrorMessage(response, "Unable to update employee account"),
    );
  }
  const payload = (await response.json()) as { user: AdminManagedUser };
  return payload.user;
}

export async function resendEmployeeInvite(
  userId: string,
): Promise<{ message: string }> {
  const response = await fetch(
    `/api/admin/users/${encodeURIComponent(userId)}/resend-invite`,
    {
      method: "POST",
    },
  );
  if (!response.ok) {
    throw new Error(
      await readErrorMessage(response, "Unable to resend invitation"),
    );
  }
  const payload = (await response.json()) as { message?: string };
  return {
    message: payload.message || "Invitation re-sent.",
  };
}

export async function fetchAdminAuditLogs(): Promise<AdminAuditLogItem[]> {
  const response = await fetch("/api/admin/audit-logs", {
    method: "GET",
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(
      await readErrorMessage(response, "Unable to load audit logs"),
    );
  }
  const payload = (await response.json()) as { logs?: AdminAuditLogItem[] };
  return Array.isArray(payload.logs) ? payload.logs : [];
}
