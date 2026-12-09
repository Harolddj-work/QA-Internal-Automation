"use client";

import * as React from "react";
import Link from "next/link";
import {
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  LogOut,
  Moon,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  Sun,
} from "lucide-react";
import { useTheme } from "@/components/theme/theme-provider";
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuthSession } from "@/features/auth/auth-context";
import { APP_ROUTES } from "@/lib/constants";
import { MAX_WORKBOOK_FILE_BYTES } from "@/lib/import-constants";
import {
  fetchSystemStatus,
  loadWorkbenchPreferences,
  resetWorkbenchPreferences,
  saveWorkbenchPreferences,
  type SystemStatus,
} from "@/services/system/system-status-service";
import { formatFileSize } from "@/services/upload";

const NONE_ORIGIN = "__NONE__";

export function SettingsWorkbench() {
  const { theme, isHydrated: themeHydrated, setTheme } = useTheme();
  const { session, isConfigured: authConfigured, signOut } = useAuthSession();

  const [systemStatus, setSystemStatus] = React.useState<SystemStatus | null>(
    null,
  );
  const [statusLoading, setStatusLoading] = React.useState(true);
  const [statusError, setStatusError] = React.useState<string | null>(null);

  const [selectedOrigin, setSelectedOrigin] = React.useState<string>(NONE_ORIGIN);
  const [prefFeedback, setPrefFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [isSigningOut, setIsSigningOut] = React.useState(false);

  const loadStatus = React.useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      const next = await fetchSystemStatus();
      setSystemStatus(next);
    } catch (error) {
      setStatusError(
        error instanceof Error
          ? error.message
          : "Unable to check system connection.",
      );
    } finally {
      setStatusLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    fetchSystemStatus()
      .then((next) => {
        if (active) {
          setSystemStatus(next);
          setStatusError(null);
          const saved = loadWorkbenchPreferences();
          setSelectedOrigin(saved.defaultTargetOrigin || NONE_ORIGIN);
        }
      })
      .catch((error) => {
        if (active) {
          setStatusError(
            error instanceof Error
              ? error.message
              : "Unable to check system connection.",
          );
        }
      })
      .finally(() => {
        if (active) {
          setStatusLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSaveOriginPreference = () => {
    if (!systemStatus) return;
    setPrefFeedback(null);
    try {
      const next = saveWorkbenchPreferences(
        {
          defaultTargetOrigin:
            selectedOrigin === NONE_ORIGIN ? "" : selectedOrigin,
        },
        systemStatus.worker.allowedOrigins,
      );
      setSelectedOrigin(next.defaultTargetOrigin || NONE_ORIGIN);
      setPrefFeedback({
        type: "success",
        message: next.defaultTargetOrigin
          ? `Default target environment saved (${next.defaultTargetOrigin}).`
          : "Default target environment cleared.",
      });
    } catch (error) {
      setPrefFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not save target environment preference.",
      });
    }
  };

  const handleResetOriginPreference = () => {
    resetWorkbenchPreferences();
    setSelectedOrigin(NONE_ORIGIN);
    setPrefFeedback({
      type: "success",
      message: "Preferences reset to workspace defaults.",
    });
  };

  const handleSignOut = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await signOut();
    } finally {
      setIsSigningOut(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Appearance */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base font-semibold">Appearance</CardTitle>
          <CardDescription>
            Choose how the QA Automation Workbench is displayed in this browser.
            Your selection is saved automatically.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant={themeHydrated && theme === "dark" ? "default" : "outline"}
              size="sm"
              onClick={() => setTheme("dark")}
              aria-pressed={themeHydrated && theme === "dark"}
            >
              <Moon className="h-4 w-4" aria-hidden="true" />
              Dark Theme
            </Button>
            <Button
              type="button"
              variant={
                themeHydrated && theme === "light" ? "default" : "outline"
              }
              size="sm"
              onClick={() => setTheme("light")}
              aria-pressed={themeHydrated && theme === "light"}
            >
              <Sun className="h-4 w-4" aria-hidden="true" />
              Light Theme
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 2. Test Execution */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Server className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
              Test Execution
            </CardTitle>
            <CardDescription>
              Runtime execution settings are controlled by your server
              environment and shown read-only below.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={statusLoading}
            onClick={() => void loadStatus()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${statusLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Check System Connection
          </Button>
        </CardHeader>
        <CardContent className="space-y-5">
          {statusError ? (
            <Alert variant="destructive">
              <AlertTitle>Connection Check Failed</AlertTitle>
              <AlertDescription>{statusError}</AlertDescription>
            </Alert>
          ) : null}

          {systemStatus ? (
            <>
              <dl className="grid gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/30 p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1">
                  <dt className="text-xs font-medium text-[var(--text-muted)]">
                    Worker Status
                  </dt>
                  <dd>
                    <Badge
                      variant={
                        systemStatus.workbenchStatus === "ready"
                          ? "emerald"
                          : "gold"
                      }
                    >
                      {systemStatus.workbenchStatus === "ready"
                        ? "Ready to Run Tests"
                        : "Attention Required"}
                    </Badge>
                  </dd>
                </div>

                <div className="space-y-1">
                  <dt className="text-xs font-medium text-[var(--text-muted)]">
                    Playwright Chromium
                  </dt>
                  <dd className="text-sm font-medium text-[var(--text-primary)]">
                    {systemStatus.worker.chromiumInstalled
                      ? "Installed"
                      : "Not installed"}
                  </dd>
                </div>

                <div className="space-y-1">
                  <dt className="text-xs font-medium text-[var(--text-muted)]">
                    3-Attempt Execution Policy
                  </dt>
                  <dd className="text-sm font-medium text-[var(--text-primary)]">
                    {systemStatus.worker.allowRepeatAuthorized
                      ? "Authorized"
                      : "Not enabled"}
                  </dd>
                </div>

                <div className="space-y-1">
                  <dt className="text-xs font-medium text-[var(--text-muted)]">
                    Browser Mode
                  </dt>
                  <dd className="text-sm text-[var(--text-primary)]">
                    {systemStatus.worker.headless ? "Headless" : "Visible window"} ·{" "}
                    {systemStatus.conversion.browserMode === "strict"
                      ? "Strict step mapping"
                      : "Standard mapping"}
                  </dd>
                </div>

                <div className="space-y-1">
                  <dt className="text-xs font-medium text-[var(--text-muted)]">
                    Action / Assertion Timeouts
                  </dt>
                  <dd className="text-sm tabular-nums text-[var(--text-primary)]">
                    {systemStatus.worker.actionTimeoutMs} ms /{" "}
                    {systemStatus.worker.assertionTimeoutMs} ms
                  </dd>
                </div>

                <div className="space-y-1">
                  <dt className="text-xs font-medium text-[var(--text-muted)]">
                    Approved Target Origins
                  </dt>
                  <dd className="break-all text-xs text-[var(--text-secondary)]">
                    {systemStatus.worker.allowedOrigins.length > 0
                      ? systemStatus.worker.allowedOrigins.join(", ")
                      : "None configured"}
                  </dd>
                </div>
              </dl>

              <div className="space-y-3 border-t border-[var(--border-subtle)]/70 pt-4">
                <div className="space-y-1">
                  <Label
                    htmlFor="default-target-origin"
                    className="text-sm font-medium text-[var(--text-primary)]"
                  >
                    Default Target Origin Preference
                  </Label>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Select from origins already allowlisted by the server
                    environment. Server host security restrictions remain
                    enforced on every run.
                  </p>
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <Select
                    value={selectedOrigin}
                    onValueChange={setSelectedOrigin}
                    disabled={systemStatus.worker.allowedOrigins.length === 0}
                  >
                    <SelectTrigger
                      id="default-target-origin"
                      className="w-full sm:max-w-sm"
                    >
                      <SelectValue placeholder="No default selected" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE_ORIGIN}>
                        No default selected
                      </SelectItem>
                      {systemStatus.worker.allowedOrigins.map((origin) => (
                        <SelectItem key={origin} value={origin}>
                          {origin}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleSaveOriginPreference}
                      disabled={systemStatus.worker.allowedOrigins.length === 0}
                    >
                      <Save className="h-3.5 w-3.5" aria-hidden="true" />
                      Save Preference
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleResetOriginPreference}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Reset
                    </Button>
                  </div>
                </div>

                {prefFeedback ? (
                  <Alert
                    variant={
                      prefFeedback.type === "error" ? "destructive" : "emerald"
                    }
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <AlertDescription>{prefFeedback.message}</AlertDescription>
                  </Alert>
                ) : null}
              </div>
            </>
          ) : null}
        </CardContent>
      </Card>

      {/* 3. Test File Preferences */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <FileSpreadsheet
              className="h-4 w-4 text-[var(--primary)]"
              aria-hidden="true"
            />
            Test File Rules
          </CardTitle>
          <CardDescription>
            Workbook validation and upload rules enforced across the workbench.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 text-sm sm:grid-cols-3">
            <div className="space-y-1">
              <dt className="text-xs font-medium text-[var(--text-muted)]">
                Accepted Formats
              </dt>
              <dd className="text-[var(--text-primary)]">
                CSV, XLSX, XLS (automation requires .xlsx)
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="text-xs font-medium text-[var(--text-muted)]">
                Maximum File Size
              </dt>
              <dd className="tabular-nums text-[var(--text-primary)]">
                {formatFileSize(MAX_WORKBOOK_FILE_BYTES)}
              </dd>
            </div>
            <div className="space-y-1">
              <dt className="text-xs font-medium text-[var(--text-muted)]">
                Worksheet &amp; Column Handling
              </dt>
              <dd className="text-[var(--text-secondary)]">
                Automatically detects header rows and required columns; asks for
                confirmation only if required fields are ambiguous.
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      {/* 4. Security and Access */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <Lock className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
            Security and Access
          </CardTitle>
          <CardDescription>
            Workspace sign-in status and session controls.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1 text-sm">
            {!authConfigured ? (
              <>
                <p className="font-medium text-[var(--text-primary)]">
                  External Sign-In Not Configured
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  No backend authentication endpoint is connected to this
                  deployment. Target-site credentials and secrets remain stored
                  strictly on the server.
                </p>
              </>
            ) : session.status === "authenticated" ? (
              <>
                <p className="font-medium text-[var(--text-primary)]">
                  Signed in as{" "}
                  {session.user.displayName || session.user.identifier}
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Session managed via server-issued HttpOnly cookie.
                </p>
              </>
            ) : (
              <>
                <p className="font-medium text-[var(--text-primary)]">
                  Not signed in
                </p>
                <p className="text-xs text-[var(--text-secondary)]">
                  Sign in with your configured workspace credentials.
                </p>
              </>
            )}
          </div>

          {authConfigured ? (
            session.status === "authenticated" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSigningOut}
                onClick={() => void handleSignOut()}
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Sign Out
              </Button>
            ) : (
              <Button variant="secondary" size="sm" asChild>
                <Link href={APP_ROUTES.login}>Go to Login</Link>
              </Button>
            )
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
