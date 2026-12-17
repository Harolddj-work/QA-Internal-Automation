"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MailPlus,
  RefreshCw,
  Send,
  ShieldCheck,
} from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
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
import { EmptyState } from "@/shared/components/ui/empty-state";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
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
import { getPaginationBounds, paginateItems } from "@/shared/utils/pagination";
import {
  fetchAdminUsers,
  inviteEmployee,
  resendEmployeeInvite,
  type AdminManagedUser,
} from "@/modules/administration/services/admin-users-service";

export function AdminInvitationsTab() {
  const [users, setUsers] = React.useState<AdminManagedUser[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  const [email, setEmail] = React.useState("");
  const [displayName, setDisplayName] = React.useState("");
  const [isInviting, setIsInviting] = React.useState(false);
  const [inviteFeedback, setInviteFeedback] = React.useState<{
    kind: "success" | "warning" | "error";
    message: string;
  } | null>(null);
  const [temporaryPassword, setTemporaryPassword] = React.useState<
    string | null
  >(null);

  const [resendingId, setResendingId] = React.useState<string | null>(null);
  const [resendFeedback, setResendFeedback] = React.useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);

  const inviteLockRef = React.useRef(false);

  const loadPending = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setUsers(await fetchAdminUsers());
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Unable to load invitations.",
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
        setLoadError(null);
        setLoading(false);
      },
      (err) => {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : "Unable to load invitations.",
        );
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const pendingAccounts = React.useMemo(
    () =>
      users.filter(
        (u) => !u.email_confirmed || u.must_change_password,
      ),
    [users],
  );

  const bounds = getPaginationBounds(page, pageSize, pendingAccounts.length);
  const visiblePendingAccounts = paginateItems(
    pendingAccounts,
    bounds.currentPage,
    pageSize,
  );

  const handleInviteSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    if (inviteLockRef.current || isInviting) return;

    const normalized = email.trim().toLowerCase();
    if (!normalized || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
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
        email: normalized,
        displayName: displayName.trim() || undefined,
      });
      setEmail("");
      setDisplayName("");
      setInviteFeedback({
        kind: result.emailSent ? "success" : "warning",
        message: result.message,
      });
      setTemporaryPassword(result.temporaryPassword);
      await loadPending();
    } catch (err) {
      setInviteFeedback({
        kind: "error",
        message:
          err instanceof Error
            ? err.message
            : "Unable to send employee invitation.",
      });
    } finally {
      inviteLockRef.current = false;
      setIsInviting(false);
    }
  };

  const handleResend = async (employee: AdminManagedUser) => {
    if (resendingId) return;
    setResendingId(employee.id);
    setResendFeedback(null);
    try {
      const result = await resendEmployeeInvite(employee.id);
      setResendFeedback({ kind: "success", message: result.message });
      await loadPending();
    } catch (err) {
      setResendFeedback({
        kind: "error",
        message:
          err instanceof Error ? err.message : "Unable to resend invitation.",
      });
    } finally {
      setResendingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <Alert variant="emerald">
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        <AlertTitle>Controlled Employee Onboarding</AlertTitle>
        <AlertDescription>
          Invitations are issued exclusively by verified administrators via
          Supabase Auth. Public self-signup remains disabled, and new invitees
          always start with the standard <code>user</code> role.
        </AlertDescription>
      </Alert>

      {/* Invite Form */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <MailPlus
              className="h-4 w-4 text-[var(--primary)]"
              aria-hidden="true"
            />
            Invite User
          </CardTitle>
          <CardDescription>
            Send a setup invitation to a colleague&apos;s company email address.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {inviteFeedback ? (
            <Alert
              variant={
                inviteFeedback.kind === "success"
                  ? "emerald"
                  : inviteFeedback.kind === "warning"
                    ? "warning"
                    : "destructive"
              }
              role={inviteFeedback.kind === "error" ? "alert" : "status"}
            >
              {inviteFeedback.kind === "success" ? (
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              )}
              <AlertTitle>
                {inviteFeedback.kind === "success"
                  ? "Invitation Sent"
                  : inviteFeedback.kind === "warning"
                    ? "Account Created"
                    : "Invitation Error"}
              </AlertTitle>
              <AlertDescription>{inviteFeedback.message}</AlertDescription>
            </Alert>
          ) : null}

          {temporaryPassword ? (
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3.5">
              <Label htmlFor="employee-temporary-password">
                Temporary password
              </Label>
              <Input
                id="employee-temporary-password"
                value={temporaryPassword}
                readOnly
                autoComplete="off"
                className="font-mono"
                onFocus={(event) => event.currentTarget.select()}
              />
              <p className="text-xs text-[var(--text-secondary)]">
                Share this password privately. The employee must replace it on
                first sign-in.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setTemporaryPassword(null)}
              >
                Hide
              </Button>
            </div>
          ) : null}

          <form
            onSubmit={handleInviteSubmit}
            noValidate
            className="grid gap-3 sm:grid-cols-[1fr_240px_auto] sm:items-end"
          >
            <div className="space-y-1.5">
              <Label htmlFor="admin-invite-email">Company Email</Label>
              <Input
                id="admin-invite-email"
                type="email"
                spellCheck={false}
                placeholder="employee@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isInviting}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="admin-invite-name">
                Display Name{" "}
                <span className="text-[var(--text-muted)]">(optional)</span>
              </Label>
              <Input
                id="admin-invite-name"
                type="text"
                placeholder="Full name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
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
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                  Sending…
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  Invite
                </>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Pending Invitations & Password Setup Table */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              Pending Setup &amp; Invitations
              {!loading ? (
                <Badge variant="muted" className="tabular-nums">
                  {pendingAccounts.length}
                </Badge>
              ) : null}
            </CardTitle>
            <CardDescription>
              Accounts whose email confirmation or initial password setup is
              still pending.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void loadPending()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {resendFeedback ? (
            <Alert
              variant={
                resendFeedback.kind === "success" ? "emerald" : "destructive"
              }
              role={resendFeedback.kind === "success" ? "status" : "alert"}
            >
              <AlertDescription>{resendFeedback.message}</AlertDescription>
            </Alert>
          ) : null}

          {loading ? (
            <Skeleton className="h-24 w-full rounded-lg" />
          ) : loadError ? (
            <Alert variant="destructive">
              <AlertDescription>{loadError}</AlertDescription>
            </Alert>
          ) : pendingAccounts.length === 0 ? (
            <EmptyState
              icon={<MailPlus className="h-5 w-5" aria-hidden="true" />}
              title="No pending invitations"
              description="All active accounts have completed email confirmation and initial password setup."
            />
          ) : (
            <TableContainer>
              <Table aria-label="Pending invitations">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Employee</TableHead>
                    <TableHead>Onboarding Status</TableHead>
                    <TableHead>Account</TableHead>
                    <TableHead>Account Created (UTC)</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visiblePendingAccounts.map((employee) => (
                    <TableRow key={employee.id}>
                      <TableCell>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-[var(--text-primary)]">
                            {employee.display_name?.trim() || employee.email}
                          </p>
                          {employee.display_name?.trim() ? (
                            <p className="truncate text-xs text-[var(--text-muted)]">
                              {employee.email}
                            </p>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge variant="gold">
                          {!employee.email_confirmed
                            ? "Pending invitation acceptance"
                            : "Pending password setup"}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge
                          variant={employee.is_active ? "emerald" : "muted"}
                        >
                          {employee.is_active ? "Active" : "Inactive"}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs tabular-nums text-[var(--text-secondary)]">
                        {historyTimestamp(employee.created_at)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        {employee.is_active ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={resendingId === employee.id}
                            onClick={() => void handleResend(employee)}
                            title="Resend invitation email"
                          >
                            {resendingId === employee.id ? (
                              <Loader2
                                className="h-3.5 w-3.5 animate-spin"
                                aria-hidden="true"
                              />
                            ) : (
                              <Send
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                            )}
                            Resend
                          </Button>
                        ) : (
                          <span className="text-xs text-[var(--text-muted)]">
                            Inactive
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {pendingAccounts.length > 10 || pageSize !== 10 ? (
            <Pagination
              currentPage={bounds.currentPage}
              totalItems={pendingAccounts.length}
              pageSize={pageSize}
              pageSizeOptions={[10, 25, 50]}
              itemLabel="pending invitations"
              ariaLabel="Pending invitations pagination"
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
            />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
