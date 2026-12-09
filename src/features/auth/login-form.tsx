"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuthSession } from "@/features/auth/auth-context";
import { APP_ROUTES } from "@/lib/constants";
import { validateSignInCredentials } from "@/services/auth/auth-validation";
import {
  getSupabaseBrowserClientSafe,
  mapSupabaseAuthError,
  resolveUserProfile,
} from "@/services/auth/supabase-auth";
import type { AuthErrorCode } from "@/types";

type SubmissionFeedback =
  | {
      kind: "error" | "warning";
      code: AuthErrorCode;
      title: string;
      message: string;
    }
  | {
      kind: "success";
      title: string;
      message: string;
    };

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    session,
    isConfigured,
    setAuthenticatedUser,
    setInactiveAccount,
  } = useAuthSession();

  const identifierInputId = React.useId();
  const identifierErrorId = React.useId();
  const passwordInputId = React.useId();
  const passwordErrorId = React.useId();

  const [identifier, setIdentifier] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<{
    identifier?: string;
    password?: string;
  }>({});
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [feedback, setFeedback] = React.useState<SubmissionFeedback | null>(null);

  const submittingLockRef = React.useRef(false);

  const reasonParam = searchParams.get("reason");
  const sessionExpiredFromQuery = reasonParam === "session-expired";
  const inactiveFromQuery =
    reasonParam === "account-disabled" || reasonParam === "account-inactive";
  const profileErrorFromQuery =
    reasonParam === "profile-missing" || reasonParam === "profile-error";
  const inviteExpiredFromQuery = reasonParam === "invite-expired";
  const inviteInvalidFromQuery =
    reasonParam === "invite-invalid" ||
    reasonParam === "invite-missing" ||
    reasonParam === "invite-unsupported";

  const showSessionExpiredNotice =
    !feedback &&
    (sessionExpiredFromQuery ||
      (session.status === "unauthenticated" &&
        session.reason === "session-expired"));

  const showInactiveNotice =
    !feedback && (inactiveFromQuery || session.status === "inactive");

  const showContextErrorNotice =
    !feedback && (profileErrorFromQuery || session.status === "error");

  const handleIdentifierChange = (value: string) => {
    setIdentifier(value);
    if (fieldErrors.identifier) {
      setFieldErrors((prev) => ({ ...prev, identifier: undefined }));
    }
    if (feedback?.kind !== "success") {
      setFeedback(null);
    }
  };

  const handlePasswordChange = (value: string) => {
    setPassword(value);
    if (fieldErrors.password) {
      setFieldErrors((prev) => ({ ...prev, password: undefined }));
    }
    if (feedback?.kind !== "success") {
      setFeedback(null);
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingLockRef.current || isSubmitting) {
      return;
    }

    const validation = validateSignInCredentials(
      { identifier, password },
      "email",
    );

    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setFeedback(null);
      return;
    }

    setFieldErrors({});
    setFeedback(null);
    submittingLockRef.current = true;
    setIsSubmitting(true);

    try {
      const clientResult = getSupabaseBrowserClientSafe();
      if (!clientResult.ok) {
        setFeedback({
          kind: "warning",
          code: clientResult.code,
          title: "Authentication Configuration Missing",
          message: clientResult.message,
        });
        return;
      }

      const supabase = clientResult.client;
      const { data, error } = await supabase.auth.signInWithPassword({
        email: validation.trimmedIdentifier,
        password,
      });

      if (error) {
        const mapped = mapSupabaseAuthError(error);
        setFeedback({
          kind: mapped.code === "SERVICE_UNAVAILABLE" ? "warning" : "error",
          code: mapped.code,
          title:
            mapped.code === "INVALID_CREDENTIALS"
              ? "Sign-In Failed"
              : mapped.code === "NETWORK_ERROR"
                ? "Connection Error"
                : mapped.code === "SERVICE_UNAVAILABLE"
                  ? "Authentication Service Unavailable"
                  : "Unexpected Error",
          message: mapped.message,
        });
        return;
      }

      if (!data.user) {
        setFeedback({
          kind: "error",
          code: "UNEXPECTED_ERROR",
          title: "Unexpected Error",
          message: "Sign-in did not return an authenticated user.",
        });
        return;
      }

      const resolved = await resolveUserProfile(supabase, data.user);

      if (resolved.status === "inactive") {
        setPassword("");
        setInactiveAccount(resolved.message);
        setFeedback({
          kind: "warning",
          code: "ACCOUNT_INACTIVE",
          title: "Account Inactive",
          message: resolved.message,
        });
        return;
      }

      if (resolved.status === "error") {
        await supabase.auth.signOut().catch(() => undefined);
        setFeedback({
          kind: "error",
          code: resolved.code,
          title:
            resolved.code === "NETWORK_ERROR"
              ? "Connection Error"
              : "Profile Unavailable",
          message: resolved.message,
        });
        return;
      }

      setPassword("");
      setAuthenticatedUser(resolved.user, resolved.profile);
      setFeedback({
        kind: "success",
        title: "Signed in",
        message: `Authenticated as ${resolved.user.displayName || resolved.user.identifier}. Redirecting to dashboard...`,
      });
      router.push(APP_ROUTES.dashboard);
      router.refresh();
    } catch (error) {
      const mapped = mapSupabaseAuthError(error);
      setFeedback({
        kind: mapped.code === "NOT_CONFIGURED" ? "warning" : "error",
        code: mapped.code,
        title:
          mapped.code === "NOT_CONFIGURED"
            ? "Authentication Configuration Missing"
            : mapped.code === "NETWORK_ERROR"
              ? "Connection Error"
              : "Unexpected Error",
        message: mapped.message,
      });
    } finally {
      submittingLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <Card className="w-full max-w-md border-[var(--border-subtle)] bg-[var(--surface-elevated)]/95 backdrop-blur-md">
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[#022631]">
              <Image
                src="/images/cnx-hd-logo.png"
                alt="Concentrix logo"
                width={36}
                height={36}
                className="h-9 w-9 object-contain"
                priority
              />
            </span>
            <span className="text-xs font-semibold tracking-tight text-[var(--text-secondary)]">
              QA Automation Workbench
            </span>
          </div>

          <Badge variant={isConfigured ? "emerald" : "gold"}>
            {isConfigured ? "Auth Connected" : "Auth Not Connected"}
          </Badge>
        </div>

        <div className="space-y-1 pt-1">
          <CardTitle className="text-2xl font-bold tracking-tight">
            Welcome back
          </CardTitle>
          <CardDescription>
            Sign in to access your automation workspace.
          </CardDescription>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {!isConfigured ? (
          <Alert variant="warning">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>Authentication Not Configured</AlertTitle>
            <AlertDescription>
              Supabase public authentication variables are missing. Check your
              environment configuration before signing in.
            </AlertDescription>
          </Alert>
        ) : null}

        {showSessionExpiredNotice ? (
          <Alert variant="warning">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>Session Expired</AlertTitle>
            <AlertDescription>
              Your previous session has expired. Please sign in again to
              continue.
            </AlertDescription>
          </Alert>
        ) : null}

        {showInactiveNotice ? (
          <Alert variant="warning">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>Account Inactive</AlertTitle>
            <AlertDescription>
              {session.status === "inactive"
                ? session.message
                : "Your account is inactive and cannot access the workbench. Contact an administrator."}
            </AlertDescription>
          </Alert>
        ) : null}

        {inviteExpiredFromQuery && !feedback ? (
          <Alert variant="warning">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>Invitation Link Expired</AlertTitle>
            <AlertDescription>
              Your invitation link has expired. Ask an administrator to send you a
              new invitation from the Admin panel.
            </AlertDescription>
          </Alert>
        ) : null}

        {inviteInvalidFromQuery && !feedback ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>Invalid Invitation Link</AlertTitle>
            <AlertDescription>
              {reasonParam === "invite-missing"
                ? "This invitation link is incomplete. Open the full link from your email or request a new invitation from an administrator."
                : reasonParam === "invite-unsupported"
                  ? "This confirmation link type is not supported here. Contact an administrator if you need assistance."
                  : "This invitation link is invalid or has already been used. If you already set your password, sign in below; otherwise ask an administrator for a new invitation."}
            </AlertDescription>
          </Alert>
        ) : null}

        {showContextErrorNotice ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>Profile Verification Failed</AlertTitle>
            <AlertDescription>
              {session.status === "error"
                ? session.message
                : reasonParam === "profile-missing"
                  ? "Your workspace profile could not be found. Contact an administrator to complete account setup."
                  : "Unable to verify your workspace profile. Please sign in again or contact an administrator."}
            </AlertDescription>
          </Alert>
        ) : null}

        <div aria-live="polite" aria-atomic="true">
          {feedback ? (
            <Alert
              variant={
                feedback.kind === "success"
                  ? "emerald"
                  : feedback.kind === "warning"
                    ? "warning"
                    : "destructive"
              }
            >
              {feedback.kind === "success" ? (
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              ) : feedback.kind === "warning" ? (
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
              )}
              <AlertTitle>{feedback.title}</AlertTitle>
              <AlertDescription>{feedback.message}</AlertDescription>
            </Alert>
          ) : null}
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={identifierInputId}>Email address</Label>
            <Input
              id={identifierInputId}
              name="identifier"
              type="email"
              autoComplete="email"
              placeholder="name@company.com"
              value={identifier}
              onChange={(e) => handleIdentifierChange(e.target.value)}
              disabled={isSubmitting}
              aria-invalid={Boolean(fieldErrors.identifier)}
              aria-describedby={
                fieldErrors.identifier ? identifierErrorId : undefined
              }
              required
            />
            {fieldErrors.identifier ? (
              <p
                id={identifierErrorId}
                role="alert"
                className="text-xs font-medium text-[var(--status-fail-fg)]"
              >
                {fieldErrors.identifier}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={passwordInputId}>Password</Label>
            <div className="relative">
              <Input
                id={passwordInputId}
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => handlePasswordChange(e.target.value)}
                disabled={isSubmitting}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={
                  fieldErrors.password ? passwordErrorId : undefined
                }
                className="pr-10"
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                disabled={isSubmitting}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-50"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {fieldErrors.password ? (
              <p
                id={passwordErrorId}
                role="alert"
                className="text-xs font-medium text-[var(--status-fail-fg)]"
              >
                {fieldErrors.password}
              </p>
            ) : null}
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={isSubmitting}
            aria-busy={isSubmitting}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Signing in...
              </>
            ) : (
              <>
                <LogIn className="h-4 w-4" aria-hidden="true" />
                Sign In
              </>
            )}
          </Button>
        </form>
      </CardContent>

      <CardFooter className="flex-col gap-3">
        <Button type="button" variant="outline" className="w-full" asChild>
          <Link href={APP_ROUTES.dashboard}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Return to Workbench
          </Link>
        </Button>

        {!isConfigured ? (
          <p className="text-center text-xs text-[var(--text-muted)]">
            Authentication service not configured. Check your Supabase public
            environment variables.
          </p>
        ) : null}
      </CardFooter>
    </Card>
  );
}
