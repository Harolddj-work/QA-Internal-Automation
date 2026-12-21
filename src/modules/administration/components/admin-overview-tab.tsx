"use client";

import * as React from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  History,
  Info,
  MailPlus,
  RefreshCw,
  Sparkles,
  Users,
} from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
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
import { Skeleton } from "@/shared/components/ui/skeleton";
import { APP_ROUTES } from "@/shared/constants/constants";
import {
  fetchAdminAuditLogs,
  fetchAdminUsers,
  type AdminAuditLogItem,
  type AdminManagedUser,
} from "@/modules/administration/services/admin-users-service";
import {
  fetchSystemStatus,
  type SystemStatus,
} from "@/infrastructure/system/system-status-service";

export interface AdminAiOverviewData {
  totalTokens: number;
  requests: number;
  estimatedCostUsd: number | null;
  unpricedRequests: number;
  byActivity: Array<{
    activity: string;
    requests: number;
    totalTokens: number;
  }>;
  topProjects: Array<{
    projectId: string;
    projectName: string;
    totalTokens: number;
    requests: number;
  }>;
  loadError: boolean;
}

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});

function formatActionLabel(action: string): string {
  return action.replace(/[._]/g, " ");
}

function BarRow({
  label,
  value,
  max,
  detail,
  accentClass = "bg-[var(--primary)]",
}: {
  label: string;
  value: number;
  max: number;
  detail: string;
  accentClass?: string;
}) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="truncate font-medium text-[var(--text-primary)]">
          {label}
        </span>
        <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
          {detail}
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-secondary)]">
        <div
          className={`h-full rounded-full transition-all ${accentClass}`}
          style={{ width: `${value > 0 ? pct : 0}%` }}
        />
      </div>
    </div>
  );
}

export function AdminOverviewTab({
  projectsCount,
  runsCount,
  aiOverview,
}: {
  projectsCount: number | null;
  runsCount: number | null;
  aiOverview: AdminAiOverviewData;
}) {
  const [users, setUsers] = React.useState<AdminManagedUser[]>([]);
  const [usersLoading, setUsersLoading] = React.useState(true);
  const [usersError, setUsersError] = React.useState<string | null>(null);

  const [logs, setLogs] = React.useState<AdminAuditLogItem[]>([]);
  const [logsLoading, setLogsLoading] = React.useState(true);

  const [status, setStatus] = React.useState<SystemStatus | null>(null);
  const [statusLoading, setStatusLoading] = React.useState(true);
  const [statusError, setStatusError] = React.useState<string | null>(null);

  const loadDiagnostics = React.useCallback(async () => {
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
    ]).then(([uRes, lRes, sRes]) => {
      if (!active) return;
      if (uRes.status === "fulfilled") {
        setUsers(uRes.value);
      } else {
        setUsersError(
          uRes.reason instanceof Error
            ? uRes.reason.message
            : "Unable to load users.",
        );
      }
      setUsersLoading(false);

      if (lRes.status === "fulfilled") {
        setLogs(lRes.value);
      }
      setLogsLoading(false);

      if (sRes.status === "fulfilled") {
        setStatus(sRes.value);
      } else {
        setStatusError(
          sRes.reason instanceof Error
            ? sRes.reason.message
            : "Unable to load system diagnostics.",
        );
      }
      setStatusLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const totalUsers = users.length;
  const activeUsers = users.filter((u) => u.is_active).length;
  const inactiveUsers = totalUsers - activeUsers;
  const pendingInvites = users.filter(
    (u) => u.is_active && (!u.email_confirmed || u.must_change_password),
  ).length;

  const qaCount = users.filter((u) => (u.qa_role ?? "qa") === "qa").length;
  const qaSeniorCount = users.filter((u) => u.qa_role === "qa_senior").length;
  const qaManagerCount = users.filter((u) => u.qa_role === "qa_manager").length;
  const maxRoleCount = Math.max(qaCount, qaSeniorCount, qaManagerCount, 1);

  const maxProjectTokens = Math.max(
    ...aiOverview.topProjects.map((p) => p.totalTokens),
    1,
  );
  const maxActivityTokens = Math.max(
    ...aiOverview.byActivity.map((a) => a.totalTokens),
    1,
  );

  const costLabel =
    aiOverview.estimatedCostUsd === null
      ? aiOverview.unpricedRequests > 0
        ? "Rate unavailable"
        : "—"
      : aiOverview.unpricedRequests > 0
        ? `${usd.format(aiOverview.estimatedCostUsd)} (partial)`
        : usd.format(aiOverview.estimatedCostUsd);

  return (
    <div className="space-y-4">
      {usersError ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>{usersError}</AlertDescription>
        </Alert>
      ) : null}

      {/* Unified High-Density KPI Strip */}
      <div className="grid grid-cols-2 divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] shadow-[var(--card-shadow)] lg:grid-cols-5 lg:divide-x lg:divide-y-0">
        <div className="px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Total Users
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
            {usersLoading ? "—" : totalUsers.toLocaleString()}
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {projectsCount !== null
              ? `${projectsCount.toLocaleString()} projects`
              : "Directory total"}
          </p>
        </div>

        <div className="border-l border-[var(--border-subtle)] px-4 py-3 lg:border-l-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Active Users
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--status-pass-fg)]">
            {usersLoading ? "—" : activeUsers.toLocaleString()}
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {inactiveUsers} inactive
          </p>
        </div>

        <div className="px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Pending Invites
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--gold-primary)]">
            {usersLoading ? "—" : pendingInvites.toLocaleString()}
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            Awaiting setup or email
          </p>
        </div>

        <div className="border-l border-[var(--border-subtle)] px-4 py-3 lg:border-l-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            OpenAI Tokens
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
            {aiOverview.loadError
              ? "Unavailable"
              : aiOverview.totalTokens.toLocaleString()}
          </p>
          <p className="mt-0.5 text-[11px] tabular-nums text-[var(--text-secondary)]">
            {aiOverview.requests.toLocaleString()} requests · {costLabel}
          </p>
        </div>

        <div className="col-span-2 px-4 py-3 lg:col-span-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Automation Runs
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
            {runsCount === null ? "Unavailable" : runsCount.toLocaleString()}
          </p>
          <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
            Total recorded runs
          </p>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" asChild>
          <Link href={`${APP_ROUTES.admin}?tab=invitations`}>
            <MailPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Invite
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link href={`${APP_ROUTES.admin}?tab=users`}>
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            Users
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link href={`${APP_ROUTES.admin}?tab=ai-usage`}>
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Usage
          </Link>
        </Button>
        <Button variant="outline" size="sm" asChild>
          <Link href={`${APP_ROUTES.admin}?tab=audit-logs`}>
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            Logs
          </Link>
        </Button>
      </div>

      {/* Distribution & Usage Charts */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="text-base font-semibold">
                User Distribution
              </CardTitle>
              <CardDescription>
                QA role breakdown and account activation state
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href={`${APP_ROUTES.admin}?tab=users`}>
                Directory
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {usersLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-full" />
              </div>
            ) : (
              <>
                <div className="space-y-3">
                  <BarRow
                    label="QA"
                    value={qaCount}
                    max={maxRoleCount}
                    detail={`${qaCount} ${qaCount === 1 ? "user" : "users"}`}
                  />
                  <BarRow
                    label="QA Senior"
                    value={qaSeniorCount}
                    max={maxRoleCount}
                    detail={`${qaSeniorCount} ${qaSeniorCount === 1 ? "user" : "users"}`}
                    accentClass="bg-[var(--status-pass-fg)]"
                  />
                  <BarRow
                    label="QA Manager"
                    value={qaManagerCount}
                    max={maxRoleCount}
                    detail={`${qaManagerCount} ${qaManagerCount === 1 ? "user" : "users"}`}
                    accentClass="bg-[var(--gold-primary)]"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3 text-xs">
                  <Badge variant="emerald">{activeUsers} Active</Badge>
                  <Badge variant="muted">{inactiveUsers} Inactive</Badge>
                  <Badge variant="gold">{pendingInvites} Pending Setup</Badge>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="text-base font-semibold">
                Token Consumption
              </CardTitle>
              <CardDescription>
                Breakdown by AI activity and highest-usage projects
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href={`${APP_ROUTES.admin}?tab=ai-usage`}>
                Details
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {aiOverview.loadError ? (
              <Alert variant="destructive">
                <AlertDescription>
                  Unable to load OpenAI usage breakdown.
                </AlertDescription>
              </Alert>
            ) : aiOverview.byActivity.length === 0 &&
              aiOverview.topProjects.length === 0 ? (
              <EmptyState
                icon={<Sparkles className="h-5 w-5" aria-hidden="true" />}
                title="No AI usage recorded"
                description="Token usage by activity and project will appear here once AI requests run."
              />
            ) : (
              <div className="space-y-4">
                {aiOverview.byActivity.length > 0 ? (
                  <div className="space-y-2.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      By Activity
                    </p>
                    {aiOverview.byActivity.map((row) => (
                      <BarRow
                        key={row.activity}
                        label={row.activity}
                        value={row.totalTokens}
                        max={maxActivityTokens}
                        detail={`${row.totalTokens.toLocaleString()} tokens`}
                      />
                    ))}
                  </div>
                ) : null}

                {aiOverview.topProjects.length > 0 ? (
                  <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      Top Projects
                    </p>
                    {aiOverview.topProjects.slice(0, 4).map((row) => (
                      <BarRow
                        key={row.projectId}
                        label={row.projectName}
                        value={row.totalTokens}
                        max={maxProjectTokens}
                        detail={`${row.totalTokens.toLocaleString()} tokens`}
                        accentClass="bg-[var(--status-pass-fg)]"
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent Admin Activity & System Health */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <History
                  className="h-4 w-4 text-[var(--primary)]"
                  aria-hidden="true"
                />
                Recent Administrative Activity
              </CardTitle>
              <CardDescription>Latest read-only audit events</CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href={`${APP_ROUTES.admin}?tab=audit-logs`}>
                All Logs
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            {logsLoading ? (
              <Skeleton className="h-24 w-full rounded-lg" />
            ) : logs.length === 0 ? (
              <p className="text-sm text-[var(--text-secondary)]">
                No administrative audit events recorded yet.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)] text-sm">
                {logs.slice(0, 5).map((entry) => (
                  <li
                    key={entry.id}
                    className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium capitalize text-[var(--text-primary)]">
                        {formatActionLabel(entry.action)}
                      </p>
                      <p className="truncate text-xs text-[var(--text-muted)]">
                        {entry.actor_email || entry.actor_id || "System"}
                        {typeof entry.metadata.email === "string"
                          ? ` → ${entry.metadata.email}`
                          : ""}
                      </p>
                    </div>
                    <time
                      dateTime={entry.created_at}
                      className="shrink-0 text-xs tabular-nums text-[var(--text-muted)]"
                    >
                      {historyTimestamp(entry.created_at)} UTC
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Activity
                  className="h-4 w-4 text-[var(--primary)]"
                  aria-hidden="true"
                />
                System Diagnostics
              </CardTitle>
              <CardDescription>
                Live non-secret workbench and worker health
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={statusLoading}
              onClick={() => void loadDiagnostics()}
              title="Re-check system connection"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${statusLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {statusLoading && !status ? (
              <Skeleton className="h-24 w-full rounded-lg" />
            ) : statusError ? (
              <Alert variant="destructive">
                <AlertDescription>{statusError}</AlertDescription>
              </Alert>
            ) : status ? (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  <HealthTile
                    label="Connection"
                    value={
                      status.workbenchStatus === "ready"
                        ? "Ready"
                        : "Needs Attention"
                    }
                    ok={status.workbenchStatus === "ready"}
                  />
                  <HealthTile
                    label="Playwright Worker"
                    value={
                      status.worker.playwrightPackageAvailable
                        ? "Available"
                        : "Unavailable"
                    }
                    ok={status.worker.playwrightPackageAvailable}
                  />
                  <HealthTile
                    label="Chromium Browser"
                    value={
                      status.worker.chromiumInstalled
                        ? "Installed"
                        : "Missing Binary"
                    }
                    ok={status.worker.chromiumInstalled}
                  />
                  <HealthTile
                    label="Auth & RBAC"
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
                  <p className="flex items-center gap-1.5 text-xs text-[var(--status-pass-fg)]">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    All checked prerequisites are ready.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {status.diagnostics.map((d, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 px-2.5 py-2 text-xs text-[var(--text-secondary)]"
                      >
                        {d.severity === "warning" ? (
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
                        <span>{d.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function HealthTile({
  label,
  value,
  ok,
}: {
  label: string;
  value: string;
  ok: boolean;
}) {
  return (
    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-3">
      <p className="text-[11px] text-[var(--text-muted)]">{label}</p>
      <p
        className={`mt-0.5 text-sm font-semibold ${
          ok ? "text-[var(--text-primary)]" : "text-[var(--status-flaky-fg)]"
        }`}
      >
        {value}
      </p>
    </div>
  );
}
