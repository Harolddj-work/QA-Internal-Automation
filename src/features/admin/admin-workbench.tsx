"use client";

import * as React from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  History,
  Info,
  Loader2,
  MailPlus,
  RefreshCw,
  Send,
  ShieldCheck,
  UserCheck,
  UserMinus,
  Users,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthSession } from "@/features/auth/auth-context";
import {
  fetchAdminAuditLogs,
  fetchAdminUsers,
  inviteEmployee,
  resendEmployeeInvite,
  updateEmployeeAccount,
  type AdminAuditLogItem,
  type AdminManagedUser,
} from "@/services/admin/admin-users-service";
import {
  fetchSystemStatus,
  type SystemStatus,
} from "@/services/system/system-status-service";
import { qaRequest, qaRoleLabels, qaRoles, type QaRole } from "@/services/projects/qa-workflow";

type PendingConfirmAction =
  | {
      kind: "role";
      user: AdminManagedUser;
      nextRole: "user" | "admin";
    }
  | {
      kind: "activation";
      user: AdminManagedUser;
      nextActive: boolean;
    };

function formatShortDate(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatActionLabel(action: string): string {
  return action.replace(/[._]/g, " ");
}

export function AdminWorkbench() {
  const { user: currentUser } = useAuthSession().session;

  const [status, setStatus] = React.useState<SystemStatus | null>(null);
  const [statusLoading, setStatusLoading] = React.useState(true);
  const [statusError, setStatusError] = React.useState<string | null>(null);

  const [users, setUsers] = React.useState<AdminManagedUser[]>([]);
  const [usersLoading, setUsersLoading] = React.useState(true);
  const [usersError, setUsersError] = React.useState<string | null>(null);

  const [auditLogs, setAuditLogs] = React.useState<AdminAuditLogItem[]>([]);
  const [logsLoading, setLogsLoading] = React.useState(true);
  const [logsError, setLogsError] = React.useState<string | null>(null);

  const [inviteEmail, setInviteEmail] = React.useState("");
  const [inviteDisplayName, setInviteDisplayName] = React.useState("");
  const [isInviting, setIsInviting] = React.useState(false);
  const [inviteFeedback, setInviteFeedback] = React.useState<{
    kind: "success" | "warning" | "error";
    message: string;
  } | null>(null);
  const [temporaryPassword, setTemporaryPassword] = React.useState<string | null>(null);

  const [managementFeedback, setManagementFeedback] = React.useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);
  const [resendingUserId, setResendingUserId] = React.useState<string | null>(null);
  const [pendingAction, setPendingAction] =
    React.useState<PendingConfirmAction | null>(null);
  const [isMutatingUser, setIsMutatingUser] = React.useState(false);

  const inviteLockRef = React.useRef(false);

  const refreshAdminData = React.useCallback(async () => {
    setUsersLoading(true);
    setLogsLoading(true);
    setUsersError(null);
    setLogsError(null);

    const [usersResult, logsResult] = await Promise.allSettled([
      fetchAdminUsers(),
      fetchAdminAuditLogs(),
    ]);

    if (usersResult.status === "fulfilled") {
      setUsers(usersResult.value);
    } else {
      setUsersError(
        usersResult.reason instanceof Error
          ? usersResult.reason.message
          : "Unable to load employee directory.",
      );
    }
    setUsersLoading(false);

    if (logsResult.status === "fulfilled") {
      setAuditLogs(logsResult.value);
    } else {
      setLogsError(
        logsResult.reason instanceof Error
          ? logsResult.reason.message
          : "Unable to load audit logs.",
      );
    }
    setLogsLoading(false);
  }, []);

  const refreshSystemStatus = React.useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      setStatus(await fetchSystemStatus());
    } catch (err) {
      setStatusError(
        err instanceof Error
          ? err.message
          : "Unable to load system diagnostics.",
      );
    } finally {
      setStatusLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;

    void Promise.allSettled([
      fetchAdminUsers(),
      fetchAdminAuditLogs(),
      fetchSystemStatus(),
    ]).then(([usersResult, logsResult, statusResult]) => {
      if (!active) return;

      if (usersResult.status === "fulfilled") {
        setUsers(usersResult.value);
        setUsersError(null);
      } else {
        setUsersError(
          usersResult.reason instanceof Error
            ? usersResult.reason.message
            : "Unable to load employee directory.",
        );
      }
      setUsersLoading(false);

      if (logsResult.status === "fulfilled") {
        setAuditLogs(logsResult.value);
        setLogsError(null);
      } else {
        setLogsError(
          logsResult.reason instanceof Error
            ? logsResult.reason.message
            : "Unable to load audit logs.",
        );
      }
      setLogsLoading(false);

      if (statusResult.status === "fulfilled") {
        setStatus(statusResult.value);
        setStatusError(null);
      } else {
        setStatusError(
          statusResult.reason instanceof Error
            ? statusResult.reason.message
            : "Unable to load system diagnostics.",
        );
      }
      setStatusLoading(false);
    });

    return () => {
      active = false;
    };
  }, []);

  const handleInviteSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inviteLockRef.current || isInviting) {
      return;
    }

    const email = inviteEmail.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setInviteFeedback({
        kind: "error",
        message: "Enter a valid company email address.",
      });
      return;
    }

    inviteLockRef.current = true;
    setIsInviting(true);
    setInviteFeedback(null);
    setTemporaryPassword(null);

    try {
      const result = await inviteEmployee({
        email,
        displayName: inviteDisplayName.trim() || undefined,
      });
      setInviteEmail("");
      setInviteDisplayName("");
      setInviteFeedback({ kind: result.emailSent ? "success" : "warning", message: result.message });
      setTemporaryPassword(result.temporaryPassword);
      await refreshAdminData();
    } catch (error) {
      setInviteFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to send employee invitation.",
      });
    } finally {
      inviteLockRef.current = false;
      setIsInviting(false);
    }
  };

  const handleResendInvite = async (user: AdminManagedUser) => {
    if (resendingUserId) return;
    setResendingUserId(user.id);
    setManagementFeedback(null);

    try {
      const result = await resendEmployeeInvite(user.id);
      setManagementFeedback({ kind: "success", message: result.message });
      await refreshAdminData();
    } catch (error) {
      setManagementFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to resend invitation.",
      });
    } finally {
      setResendingUserId(null);
    }
  };

  const handleConfirmMutation = async () => {
    if (!pendingAction || isMutatingUser) return;
    setIsMutatingUser(true);
    setManagementFeedback(null);

    try {
      if (pendingAction.kind === "role") {
        await updateEmployeeAccount(pendingAction.user.id, {
          role: pendingAction.nextRole,
        });
        setManagementFeedback({
          kind: "success",
          message: `Updated ${pendingAction.user.email} role to ${pendingAction.nextRole}.`,
        });
      } else {
        await updateEmployeeAccount(pendingAction.user.id, {
          is_active: pendingAction.nextActive,
        });
        setManagementFeedback({
          kind: "success",
          message: pendingAction.nextActive
            ? `Activated account for ${pendingAction.user.email}.`
            : `Deactivated account for ${pendingAction.user.email}.`,
        });
      }

      setPendingAction(null);
      await refreshAdminData();
    } catch (error) {
      setManagementFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to update employee account.",
      });
      setPendingAction(null);
    } finally {
      setIsMutatingUser(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Authorization Status Banner */}
      <Alert variant="emerald">
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        <AlertTitle>Administrator Role-Based Access Active</AlertTitle>
        <AlertDescription>
          Employee accounts are managed strictly via server-side Supabase Auth
          invitations and verified administrator permissions. Public self-signup
          should remain disabled in Supabase Auth settings.
        </AlertDescription>
      </Alert>

      {/* 1. Invite Employee */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <MailPlus className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
            Invite Employee
          </CardTitle>
          <CardDescription>
            Send a Supabase Auth invitation to a colleague&apos;s company email.
            New invitees always receive the standard <code>user</code> role.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {inviteFeedback ? (
            <Alert
              variant={
                inviteFeedback.kind === "success" ? "emerald" : inviteFeedback.kind === "warning" ? "warning" : "destructive"
              }
            >
              {inviteFeedback.kind === "success" ? (
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              )}
              <AlertTitle>
                {inviteFeedback.kind === "success"
                  ? "Invitation Sent"
                  : inviteFeedback.kind === "warning" ? "Account Created"
                  : "Invitation Error"}
              </AlertTitle>
              <AlertDescription>{inviteFeedback.message}</AlertDescription>
            </Alert>
          ) : null}

          {temporaryPassword ? (
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
              <Label htmlFor="employee-temporary-password">Temporary password</Label>
              <Input id="employee-temporary-password" value={temporaryPassword} readOnly
                autoComplete="off" className="font-mono" onFocus={(event) => event.currentTarget.select()} />
              <p className="text-xs text-[var(--text-secondary)]">
                Share this password privately. The employee must replace it at first sign-in.
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => setTemporaryPassword(null)}>Hide Password</Button>
            </div>
          ) : null}

          <form
            onSubmit={handleInviteSubmit}
            noValidate
            className="grid gap-3 sm:grid-cols-[1fr_220px_auto] sm:items-end"
          >
            <div className="space-y-1.5">
              <Label htmlFor="invite-email-input">Company Email</Label>
              <Input
                id="invite-email-input"
                type="email"
                placeholder="employee@company.com"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                disabled={isInviting}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="invite-name-input">
                Display Name <span className="text-[var(--text-muted)]">(optional)</span>
              </Label>
              <Input
                id="invite-name-input"
                type="text"
                placeholder="Full name"
                value={inviteDisplayName}
                onChange={(e) => setInviteDisplayName(e.target.value)}
                disabled={isInviting}
                maxLength={120}
              />
            </div>

            <Button
              type="submit"
              disabled={isInviting}
              aria-busy={isInviting}
              className="sm:w-auto"
            >
              {isInviting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Sending...
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  Send Invitation
                </>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* 2. Employee Directory & Access Management */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Users className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
              Employee Accounts
              {!usersLoading ? (
                <Badge variant="muted">{users.length}</Badge>
              ) : null}
            </CardTitle>
            <CardDescription>
              Review roles, confirmation state, and account status across your
              workspace.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={usersLoading}
            onClick={() => void refreshAdminData()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${usersLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh Users
          </Button>
        </CardHeader>

        <CardContent className="space-y-4">
          {managementFeedback ? (
            <Alert
              variant={
                managementFeedback.kind === "success"
                  ? "emerald"
                  : "destructive"
              }
            >
              {managementFeedback.kind === "success" ? (
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              )}
              <AlertTitle>
                {managementFeedback.kind === "success"
                  ? "Account Updated"
                  : "Update Failed"}
              </AlertTitle>
              <AlertDescription>{managementFeedback.message}</AlertDescription>
            </Alert>
          ) : null}

          {usersLoading && users.length === 0 ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
            </div>
          ) : usersError ? (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertTitle>Failed to Load Employees</AlertTitle>
              <AlertDescription>{usersError}</AlertDescription>
            </Alert>
          ) : users.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border-subtle)] px-6 py-8 text-center text-sm text-[var(--text-secondary)]">
              No employee profiles found yet. Send an invitation above to add
              your first colleague.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
              <table className="w-full border-collapse text-left text-[13px] font-normal">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/70 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    <th scope="col" className="px-3 py-2.5">
                      Employee
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Company Email
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Role
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Status
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Created
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]/70">
                  {users.map((employee) => {
                    const isSelf = currentUser?.id === employee.id;
                    const nextRole: "user" | "admin" =
                      employee.role === "admin" ? "user" : "admin";

                    return (
                      <tr key={employee.id} className="align-middle">
                        <td className="px-3 py-2.5 font-medium text-[var(--text-primary)]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{employee.display_name?.trim() || "Name not set"}</span>
                            {isSelf ? (
                              <Badge variant="muted">You</Badge>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-[var(--text-secondary)]">
                          {employee.email}
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge
                            variant={
                              employee.role === "admin" ? "emerald" : "muted"
                            }
                          >
                            {employee.role === "admin" ? "Admin" : "User"}
                          </Badge>
                          <QaRoleControl user={employee} />
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant={
                                employee.is_active ? "emerald" : "muted"
                              }
                            >
                              {employee.is_active ? "Active" : "Inactive"}
                            </Badge>
                            {(!employee.email_confirmed || employee.must_change_password) ? (
                              <Badge variant="gold">{employee.must_change_password ? "Password setup required" : "Invite pending"}</Badge>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-[var(--text-secondary)]">
                          {formatShortDate(employee.created_at)}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {(!employee.email_confirmed || employee.must_change_password) && employee.is_active ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={resendingUserId === employee.id}
                                onClick={() => void handleResendInvite(employee)}
                              >
                                {resendingUserId === employee.id ? (
                                  <Loader2
                                    className="h-3.5 w-3.5 animate-spin"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                Resend Invite
                              </Button>
                            ) : null}

                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isSelf && employee.role === "admin"}
                              title={
                                isSelf && employee.role === "admin"
                                  ? "You cannot remove your own admin role"
                                  : undefined
                              }
                              onClick={() =>
                                setPendingAction({
                                  kind: "role",
                                  user: employee,
                                  nextRole,
                                })
                              }
                            >
                              {nextRole === "admin"
                                ? "Make Admin"
                                : "Set as User"}
                            </Button>

                            <Button
                              type="button"
                              variant={
                                employee.is_active ? "outline" : "secondary"
                              }
                              size="sm"
                              disabled={isSelf && employee.is_active}
                              title={
                                isSelf && employee.is_active
                                  ? "You cannot deactivate your own account"
                                  : undefined
                              }
                              onClick={() =>
                                setPendingAction({
                                  kind: "activation",
                                  user: employee,
                                  nextActive: !employee.is_active,
                                })
                              }
                            >
                              {employee.is_active ? (
                                <>
                                  <UserMinus
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  Deactivate
                                </>
                              ) : (
                                <>
                                  <UserCheck
                                    className="h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  Activate
                                </>
                              )}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Recent Audit Trail */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <History className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
            Recent Audit Logs
          </CardTitle>
          <CardDescription>
            Server-recorded administrative and bootstrap events (read-only).
          </CardDescription>
        </CardHeader>
        <CardContent>
          {logsLoading && auditLogs.length === 0 ? (
            <Skeleton className="h-24 w-full rounded-lg" />
          ) : logsError ? (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertTitle>Audit Log Error</AlertTitle>
              <AlertDescription>{logsError}</AlertDescription>
            </Alert>
          ) : auditLogs.length === 0 ? (
            <p className="text-sm text-[var(--text-secondary)]">
              No administrative audit events recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)]">
              <table className="w-full border-collapse text-left text-[13px] font-normal">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)]/70 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    <th scope="col" className="px-3 py-2">
                      Action
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Actor
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Target
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Recorded
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]/70">
                  {auditLogs.slice(0, 10).map((entry) => (
                    <tr key={entry.id}>
                      <td className="px-3 py-2 font-medium capitalize text-[var(--text-primary)]">
                        {formatActionLabel(entry.action)}
                      </td>
                      <td className="px-3 py-2 text-[var(--text-secondary)]">
                        {entry.actor_email || entry.actor_id || "System"}
                      </td>
                      <td className="px-3 py-2 text-[var(--text-secondary)]">
                        {typeof entry.metadata.email === "string"
                          ? entry.metadata.email
                          : entry.target_id || "—"}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-[var(--text-secondary)]">
                        {new Date(entry.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4. System Overview & Worker Diagnostics */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Activity className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
              System Overview
            </CardTitle>
            <CardDescription>
              Live non-secret health check from the workbench server and
              Playwright worker environment.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={statusLoading}
            onClick={() => void refreshSystemStatus()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${statusLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Check System Connection
          </Button>
        </CardHeader>

        <CardContent>
          {statusLoading && !status ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-20 w-full rounded-lg" />
              ))}
            </div>
          ) : statusError ? (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertTitle>System Check Failed</AlertTitle>
              <AlertDescription>{statusError}</AlertDescription>
            </Alert>
          ) : status ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <OverviewMetric
                  label="System Connection"
                  value={
                    status.workbenchStatus === "ready"
                      ? "Connected & Ready"
                      : "Needs Attention"
                  }
                  ok={status.workbenchStatus === "ready"}
                />
                <OverviewMetric
                  label="Playwright Worker"
                  value={
                    status.worker.playwrightPackageAvailable
                      ? "Available"
                      : "Unavailable"
                  }
                  ok={status.worker.playwrightPackageAvailable}
                />
                <OverviewMetric
                  label="Chromium Browser"
                  value={
                    status.worker.chromiumInstalled
                      ? "Installed"
                      : "Missing Binary"
                  }
                  ok={status.worker.chromiumInstalled}
                />
                <OverviewMetric
                  label="Auth & Admin RBAC"
                  value={
                    status.integrations.authConfigured &&
                    status.integrations.adminAuthorizationEnforced
                      ? "Enforced"
                      : "Pending"
                  }
                  ok={
                    status.integrations.authConfigured &&
                    status.integrations.adminAuthorizationEnforced
                  }
                />
              </div>

              {status.diagnostics.length === 0 ? (
                <div className="flex items-center gap-2 rounded-lg border border-[var(--status-pass-border)] bg-[var(--status-pass-bg)] px-3 py-2.5 text-xs text-[var(--status-pass-fg)]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    All checked worker and execution prerequisites are ready.
                  </span>
                </div>
              ) : (
                <ul className="space-y-2">
                  {status.diagnostics.map((item, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/40 px-3 py-2.5 text-xs text-[var(--text-secondary)]"
                    >
                      {item.severity === "warning" ? (
                        <AlertTriangle
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-flaky-fg)]"
                          aria-hidden="true"
                        />
                      ) : (
                        <Info
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--primary)]"
                          aria-hidden="true"
                        />
                      )}
                      <span>{item.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Confirmation Dialog for Role & Activation Changes */}
      <Dialog
        open={Boolean(pendingAction)}
        onOpenChange={(open) => {
          if (!open && !isMutatingUser) {
            setPendingAction(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pendingAction?.kind === "role"
                ? pendingAction.nextRole === "admin"
                  ? "Promote Employee to Administrator"
                  : "Change Administrator to Standard User"
                : pendingAction?.nextActive
                  ? "Activate Employee Account"
                  : "Deactivate Employee Account"}
            </DialogTitle>
            <DialogDescription>
              {pendingAction?.kind === "role"
                ? pendingAction.nextRole === "admin"
                  ? `Grant administrator access to ${pendingAction.user.email}. Admins can invite colleagues, change roles, and inspect system diagnostics.`
                  : `Remove administrator privileges from ${pendingAction.user.email}. They will retain standard user access.`
                : pendingAction?.nextActive
                  ? `Restore workbench access for ${pendingAction.user.email}.`
                  : `Deactivate ${pendingAction?.user.email}. Their access to all Workbench pages and APIs will be blocked immediately.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={isMutatingUser}
              onClick={() => setPendingAction(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant={
                pendingAction?.kind === "activation" && !pendingAction.nextActive
                  ? "destructive"
                  : "default"
              }
              disabled={isMutatingUser}
              aria-busy={isMutatingUser}
              onClick={() => void handleConfirmMutation()}
            >
              {isMutatingUser ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Applying...
                </>
              ) : (
                "Confirm"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function QaRoleControl({ user }: { user: AdminManagedUser }) {
  const [role, setRole] = React.useState(user.qa_role ?? "qa");
  const [saved, setSaved] = React.useState(role);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  return <div className="mt-2 flex flex-wrap gap-1">
    <select aria-label={`QA role for ${user.email}`} className="rounded border bg-background p-1 text-xs" value={role} disabled={busy}
      onChange={event => setRole(event.target.value as QaRole)}>
      {qaRoles.map(option => <option key={option} value={option}>{qaRoleLabels[option]}</option>)}
    </select>
    {role !== saved && <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
      setBusy(true);
      setError("");
      try {
        await qaRequest(`/api/admin/users/${user.id}/qa-role`, { role });
        setSaved(role);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Unable to save the QA role.");
      } finally { setBusy(false); }
    }}>Save Role</Button>}
    {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
  </div>;
}

function OverviewMetric({
  label,
  value,
  ok,
}: {
  label: string;
  value: string;
  ok: boolean;
}) {
  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/35 p-3.5">
      <p className="text-xs font-medium text-[var(--text-muted)]">{label}</p>
      <p
        className={`mt-1 text-sm font-semibold ${
          ok ? "text-[var(--text-primary)]" : "text-[var(--status-flaky-fg)]"
        }`}
      >
        {value}
      </p>
    </div>
  );
}
