"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Search,
  Send,
  Shield,
  UserCheck,
  UserMinus,
  Users,
} from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { ActionMenu, type ActionMenuItem } from "@/shared/components/ui/action-menu";
import { Alert, AlertDescription, AlertTitle } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { EmptyState } from "@/shared/components/ui/empty-state";
import { Input } from "@/shared/components/ui/input";
import { Pagination } from "@/shared/components/ui/pagination";
import { Skeleton } from "@/shared/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
import { useAuthSession } from "@/modules/auth/components/auth-context";
import { getPaginationBounds, paginateItems } from "@/shared/utils/pagination";
import {
  fetchAdminUsers,
  resendEmployeeInvite,
  updateEmployeeAccount,
  type AdminManagedUser,
} from "@/modules/administration/services/admin-users-service";
import {
  qaRequest,
  qaRoleLabels,
  qaRoles,
  type QaRole,
} from "@/modules/reviews/services/qa-workflow";

type PendingConfirmAction =
  | { kind: "role"; user: AdminManagedUser; nextRole: "user" | "admin" }
  | { kind: "activation"; user: AdminManagedUser; nextActive: boolean };

type SortOrder = "newest" | "oldest" | "name_asc" | "email_asc";

function getInitials(displayName: string | null, email: string): string {
  const clean = displayName?.trim();
  if (clean) {
    const parts = clean.split(/\s+/).filter(Boolean);
    const first = parts[0]?.[0];
    const last = parts[parts.length - 1]?.[0];
    if (parts.length >= 2 && first && last) {
      return `${first}${last}`.toUpperCase();
    }
    return clean.slice(0, 2).toUpperCase();
  }
  return (email.trim()[0] ?? "?").toUpperCase();
}

export function AdminUsersTab() {
  const { user: currentUser } = useAuthSession().session;

  const [users, setUsers] = React.useState<AdminManagedUser[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  const [query, setQuery] = React.useState("");
  const [systemRoleFilter, setSystemRoleFilter] = React.useState<
    "all" | "admin" | "user"
  >("all");
  const [qaRoleFilter, setQaRoleFilter] = React.useState<"all" | QaRole>("all");
  const [statusFilter, setStatusFilter] = React.useState<
    "all" | "active" | "inactive" | "pending"
  >("all");
  const [sort, setSort] = React.useState<SortOrder>("newest");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);

  const [pendingAction, setPendingAction] =
    React.useState<PendingConfirmAction | null>(null);
  const [isMutating, setIsMutating] = React.useState(false);
  const [resendingUserId, setResendingUserId] = React.useState<string | null>(
    null,
  );

  const loadUsers = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setUsers(await fetchAdminUsers());
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load employee directory.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    void fetchAdminUsers().then(
      (data) => {
        if (!active) return;
        setUsers(data);
        setError(null);
        setLoading(false);
      },
      (err) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load employee directory.",
        );
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const filtered = React.useMemo(() => {
    const term = query.trim().toLowerCase();
    const list = users.filter((u) => {
      if (systemRoleFilter !== "all" && u.role !== systemRoleFilter) {
        return false;
      }
      if (qaRoleFilter !== "all" && (u.qa_role ?? "qa") !== qaRoleFilter) {
        return false;
      }
      if (statusFilter === "active" && !u.is_active) return false;
      if (statusFilter === "inactive" && u.is_active) return false;
      if (
        statusFilter === "pending" &&
        !(u.is_active && (!u.email_confirmed || u.must_change_password))
      ) {
        return false;
      }
      if (term) {
        const matchName = u.display_name?.toLowerCase().includes(term);
        const matchEmail = u.email.toLowerCase().includes(term);
        if (!matchName && !matchEmail) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sort) {
        case "oldest":
          return (
            new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
          );
        case "name_asc":
          return (a.display_name || a.email).localeCompare(
            b.display_name || b.email,
            undefined,
            { sensitivity: "base" },
          );
        case "email_asc":
          return a.email.localeCompare(b.email, undefined, {
            sensitivity: "base",
          });
        case "newest":
        default:
          return (
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
          );
      }
    });
  }, [users, query, systemRoleFilter, qaRoleFilter, statusFilter, sort]);

  const bounds = getPaginationBounds(page, pageSize, filtered.length);
  const visibleUsers = paginateItems(filtered, bounds.currentPage, pageSize);

  const handleResendInvite = async (employee: AdminManagedUser) => {
    if (resendingUserId) return;
    setResendingUserId(employee.id);
    setFeedback(null);
    try {
      const result = await resendEmployeeInvite(employee.id);
      setFeedback({ kind: "success", message: result.message });
      await loadUsers();
    } catch (err) {
      setFeedback({
        kind: "error",
        message:
          err instanceof Error ? err.message : "Unable to resend invitation.",
      });
    } finally {
      setResendingUserId(null);
    }
  };

  const handleConfirmMutation = async () => {
    if (!pendingAction || isMutating) return;
    setIsMutating(true);
    setFeedback(null);
    try {
      if (pendingAction.kind === "role") {
        await updateEmployeeAccount(pendingAction.user.id, {
          role: pendingAction.nextRole,
        });
        setFeedback({
          kind: "success",
          message: `Updated ${pendingAction.user.email} system role to ${pendingAction.nextRole}.`,
        });
      } else {
        await updateEmployeeAccount(pendingAction.user.id, {
          is_active: pendingAction.nextActive,
        });
        setFeedback({
          kind: "success",
          message: pendingAction.nextActive
            ? `Activated account for ${pendingAction.user.email}.`
            : `Deactivated account for ${pendingAction.user.email}.`,
        });
      }
      setPendingAction(null);
      await loadUsers();
    } catch (err) {
      setFeedback({
        kind: "error",
        message:
          err instanceof Error
            ? err.message
            : "Unable to update employee account.",
      });
      setPendingAction(null);
    } finally {
      setIsMutating(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Users
                className="h-4 w-4 text-[var(--primary)]"
                aria-hidden="true"
              />
              Employee Directory
              {!loading ? (
                <Badge variant="muted" className="tabular-nums">
                  {filtered.length} of {users.length}
                </Badge>
              ) : null}
            </CardTitle>
            <CardDescription>
              Manage system roles, QA workflow roles, and account activation.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadUsers()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
        </CardHeader>

        <CardContent className="space-y-4">
          {feedback ? (
            <Alert
              variant={feedback.kind === "success" ? "emerald" : "destructive"}
              role={feedback.kind === "success" ? "status" : "alert"}
            >
              {feedback.kind === "success" ? (
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              )}
              <AlertTitle>
                {feedback.kind === "success"
                  ? "Account Updated"
                  : "Update Failed"}
              </AlertTitle>
              <AlertDescription>{feedback.message}</AlertDescription>
            </Alert>
          ) : null}

          {/* Search & Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
              <Search
                className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <Input
                type="search"
                className="h-9 pl-9"
                aria-label="Search employees"
                placeholder="Search by name or email"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <select
              aria-label="Filter by system role"
              value={systemRoleFilter}
              onChange={(e) => {
                setSystemRoleFilter(
                  e.target.value as "all" | "admin" | "user",
                );
                setPage(1);
              }}
              className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="all">All system roles</option>
              <option value="admin">Admin</option>
              <option value="user">User</option>
            </select>

            <select
              aria-label="Filter by QA role"
              value={qaRoleFilter}
              onChange={(e) => {
                setQaRoleFilter(e.target.value as "all" | QaRole);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="all">All QA roles</option>
              {qaRoles.map((r) => (
                <option key={r} value={r}>
                  {qaRoleLabels[r]}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by account status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(
                  e.target.value as "all" | "active" | "inactive" | "pending",
                );
                setPage(1);
              }}
              className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="pending">Pending setup</option>
            </select>

            <select
              aria-label="Sort employees"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as SortOrder);
                setPage(1);
              }}
              className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2.5 text-xs text-[var(--text-primary)]"
            >
              <option value="newest">Newest created</option>
              <option value="oldest">Oldest created</option>
              <option value="name_asc">Name (A–Z)</option>
              <option value="email_asc">Email (A–Z)</option>
            </select>
          </div>

          {loading && users.length === 0 ? (
            <div className="space-y-2">
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
              <Skeleton className="h-12 w-full rounded-lg" />
            </div>
          ) : error ? (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertTitle>Failed to Load Employees</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : visibleUsers.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" aria-hidden="true" />}
              title={
                users.length === 0
                  ? "No employees yet"
                  : "No matching employees"
              }
              description={
                users.length === 0
                  ? "Send an invitation from the Invitations tab to add colleagues."
                  : "Try adjusting your search or filter criteria."
              }
              action={
                users.length > 0 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setQuery("");
                      setSystemRoleFilter("all");
                      setQaRoleFilter("all");
                      setStatusFilter("all");
                      setPage(1);
                    }}
                  >
                    Reset
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <>
              <TableContainer>
                <Table aria-label="Employee accounts">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Employee</TableHead>
                      <TableHead>System Role</TableHead>
                      <TableHead>QA Role</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Created (UTC)</TableHead>
                      <TableHead className="w-[72px] text-right">
                        Actions
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleUsers.map((employee) => {
                      const isSelf = currentUser?.id === employee.id;
                      const nextRole: "user" | "admin" =
                        employee.role === "admin" ? "user" : "admin";
                      const canResend =
                        employee.is_active &&
                        (!employee.email_confirmed ||
                          employee.must_change_password);
                      const displayName = employee.display_name?.trim() || null;

                      const menuItems: ActionMenuItem[] = [
                        ...(canResend
                          ? [
                              {
                                id: "resend",
                                label:
                                  resendingUserId === employee.id
                                    ? "Sending…"
                                    : "Resend Invite",
                                icon: <Send className="h-3.5 w-3.5" />,
                                disabled: resendingUserId === employee.id,
                                onSelect: () =>
                                  void handleResendInvite(employee),
                              },
                            ]
                          : []),
                        {
                          id: "role",
                          label:
                            nextRole === "admin"
                              ? "Make Admin"
                              : "Set as User",
                          icon: <Shield className="h-3.5 w-3.5" />,
                          disabled: isSelf && employee.role === "admin",
                          onSelect: () =>
                            setPendingAction({
                              kind: "role",
                              user: employee,
                              nextRole,
                            }),
                        },
                        {
                          id: "activation",
                          label: employee.is_active ? "Deactivate" : "Activate",
                          icon: employee.is_active ? (
                            <UserMinus className="h-3.5 w-3.5" />
                          ) : (
                            <UserCheck className="h-3.5 w-3.5" />
                          ),
                          destructive: employee.is_active,
                          disabled: isSelf && employee.is_active,
                          onSelect: () =>
                            setPendingAction({
                              kind: "activation",
                              user: employee,
                              nextActive: !employee.is_active,
                            }),
                        },
                      ];

                      return (
                        <TableRow key={employee.id}>
                          <TableCell>
                            <div className="flex min-w-0 items-center gap-3">
                              <span
                                aria-hidden="true"
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-xs font-semibold text-[var(--text-primary)]"
                              >
                                {getInitials(displayName, employee.email)}
                              </span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="truncate font-medium text-[var(--text-primary)]">
                                    {displayName ?? employee.email}
                                  </p>
                                  {isSelf ? (
                                    <Badge
                                      variant="muted"
                                      className="text-[10px]"
                                    >
                                      You
                                    </Badge>
                                  ) : null}
                                </div>
                                {displayName ? (
                                  <p className="truncate text-xs text-[var(--text-muted)]">
                                    {employee.email}
                                  </p>
                                ) : null}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <Badge
                              variant={
                                employee.role === "admin"
                                  ? "emerald"
                                  : "muted"
                              }
                            >
                              {employee.role === "admin" ? "Admin" : "User"}
                            </Badge>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <QaRoleInlineControl
                              key={`${employee.id}:${employee.qa_role ?? "qa"}`}
                              user={employee}
                              onSaved={(nextQaRole) => {
                                setUsers((prev) =>
                                  prev.map((u) =>
                                    u.id === employee.id
                                      ? { ...u, qa_role: nextQaRole }
                                      : u,
                                  ),
                                );
                                setFeedback({
                                  kind: "success",
                                  message: `Updated ${employee.email} QA role to ${qaRoleLabels[nextQaRole]}.`,
                                });
                              }}
                            />
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge
                                variant={
                                  employee.is_active ? "emerald" : "muted"
                                }
                              >
                                {employee.is_active ? "Active" : "Inactive"}
                              </Badge>
                              {!employee.email_confirmed ||
                              employee.must_change_password ? (
                                <Badge variant="gold" className="text-[11px]">
                                  {employee.must_change_password
                                    ? "Password setup"
                                    : "Invite pending"}
                                </Badge>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs tabular-nums text-[var(--text-secondary)]">
                            {historyTimestamp(employee.created_at)}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-right">
                            <ActionMenu
                              triggerLabel={`Actions for ${displayName ?? employee.email}`}
                              items={menuItems}
                            />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>

              {filtered.length > 10 || pageSize !== 10 ? (
                <Pagination
                  currentPage={bounds.currentPage}
                  totalItems={filtered.length}
                  pageSize={pageSize}
                  itemLabel="employees"
                  ariaLabel="Employee directory pagination"
                  onPageChange={setPage}
                  onPageSizeChange={(nextSize) => {
                    setPageSize(nextSize);
                    setPage(1);
                  }}
                />
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      {/* Confirmation Dialog */}
      <Dialog
        open={Boolean(pendingAction)}
        onOpenChange={(open) => {
          if (!open && !isMutating) setPendingAction(null);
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
              disabled={isMutating}
              onClick={() => setPendingAction(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant={
                pendingAction?.kind === "activation" &&
                !pendingAction.nextActive
                  ? "destructive"
                  : "default"
              }
              disabled={isMutating}
              aria-busy={isMutating}
              onClick={() => void handleConfirmMutation()}
            >
              {isMutating ? (
                <>
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                  Applying…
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

function QaRoleInlineControl({
  user,
  onSaved,
}: {
  user: AdminManagedUser;
  onSaved: (nextRole: QaRole) => void;
}) {
  const initialRole: QaRole = user.qa_role ?? "qa";
  const [role, setRole] = React.useState<QaRole>(initialRole);
  const [saved, setSaved] = React.useState<QaRole>(initialRole);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        <select
          aria-label={`QA role for ${user.email}`}
          className="h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-2 text-xs text-[var(--text-primary)]"
          value={role}
          disabled={busy}
          onChange={(event) => {
            setRole(event.target.value as QaRole);
            setError("");
          }}
        >
          {qaRoles.map((option) => (
            <option key={option} value={option}>
              {qaRoleLabels[option]}
            </option>
          ))}
        </select>
        {role !== saved ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 px-2.5 text-xs"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await qaRequest(`/api/admin/users/${user.id}/qa-role`, {
                  role,
                });
                setSaved(role);
                onSaved(role);
              } catch (cause) {
                setError(
                  cause instanceof Error
                    ? cause.message
                    : "Unable to save the QA role.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Saving…" : "Save"}
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-[11px] text-rose-500">
          {error}
        </p>
      ) : null}
    </div>
  );
}
