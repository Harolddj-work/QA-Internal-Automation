"use client";

import * as React from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { useAuthSession } from "@/modules/auth/components/auth-context";
import { APP_ROUTES } from "@/shared/constants/constants";
import { executePasswordSetup } from "@/infrastructure/supabase/auth-flow-core";
import { PASSWORD_MIN_LENGTH } from "@/modules/auth/services/auth-validation";
import { getSupabaseBrowserClientSafe } from "@/modules/auth/services/supabase-auth";
import type { UserRole } from "@/shared/types";

export interface SetPasswordFormProps {
  accountEmail: string;
  displayName: string | null;
  assignedRole: UserRole;
  requiresChange: boolean;
}

type SetupFeedback =
  | { kind: "error" | "warning"; title: string; message: string }
  | { kind: "success"; title: string; message: string };

export function SetPasswordForm({
  accountEmail,
  displayName,
  assignedRole,
  requiresChange,
}: SetPasswordFormProps) {
  const router = useRouter();
  const { isConfigured, setAuthenticatedUser, setInactiveAccount, signOut } =
    useAuthSession();

  const passwordInputId = React.useId();
  const passwordErrorId = React.useId();
  const confirmPasswordInputId = React.useId();
  const confirmPasswordErrorId = React.useId();

  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<{
    password?: string;
    confirmPassword?: string;
  }>({});
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [feedback, setFeedback] = React.useState<SetupFeedback | null>(null);
  const submittingLockRef = React.useRef(false);

  const handlePasswordChange = (value: string) => {
    setPassword(value);
    if (fieldErrors.password) {
      setFieldErrors((prev) => ({ ...prev, password: undefined }));
    }
    if (feedback?.kind !== "success") {
      setFeedback(null);
    }
  };

  const handleConfirmPasswordChange = (value: string) => {
    setConfirmPassword(value);
    if (fieldErrors.confirmPassword) {
      setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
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

    setFieldErrors({});
    setFeedback(null);

    const clientResult = getSupabaseBrowserClientSafe();
    if (!clientResult.ok) {
      setFeedback({
        kind: "warning",
        title: "Authentication Not Configured",
        message: clientResult.message,
      });
      return;
    }

    const supabase = clientResult.client;
    submittingLockRef.current = true;
    setIsSubmitting(true);

    try {
      const outcome = await executePasswordSetup(
        {
          getCurrentUser: async () => {
            const { data, error } = await supabase.auth.getUser();
            return {
              user: data.user ? { id: data.user.id, email: data.user.email } : null,
              error,
            };
          },
          updateUserPassword: async (nextPassword) => {
            const { data, error } = await supabase.auth.updateUser({
              password: nextPassword,
            });
            return {
              user: data.user ? { id: data.user.id, email: data.user.email } : null,
              error,
            };
          },
          fetchProfile: async (userId) => {
            const { data, error } = await supabase
              .from("profiles")
              .select("id, email, display_name, role, is_active")
              .eq("id", userId)
              .maybeSingle();
            return { data, error };
          },
          signOut: () => supabase.auth.signOut(),
        },
        { password, confirmPassword },
      );

      if (!outcome.ok) {
        if (outcome.status === "validation-error") {
          setFieldErrors(outcome.fieldErrors ?? {});
          return;
        }

        if (outcome.status === "inactive") {
          setInactiveAccount(outcome.message);
          setFeedback({
            kind: "warning",
            title: "Account Inactive",
            message: outcome.message,
          });
          if (outcome.redirectTo) {
            router.replace(outcome.redirectTo);
            router.refresh();
          }
          return;
        }

        if (
          outcome.status === "unauthenticated" ||
          outcome.status === "profile-missing"
        ) {
          setFeedback({
            kind: "error",
            title:
              outcome.status === "profile-missing"
                ? "Profile Verification Failed"
                : "Session Expired",
            message: outcome.message,
          });
          if (outcome.redirectTo) {
            router.replace(outcome.redirectTo);
            router.refresh();
          }
          return;
        }

        setFeedback({
          kind: "error",
          title: "Could Not Save Password",
          message: outcome.message,
        });
        return;
      }

      const verifiedProfile = outcome.profile;
      setAuthenticatedUser(
        {
          id: verifiedProfile.id,
          identifier: verifiedProfile.email || verifiedProfile.id,
          displayName: verifiedProfile.display_name ?? undefined,
          email: verifiedProfile.email || undefined,
          role: verifiedProfile.role,
          isActive: true,
        },
        verifiedProfile,
      );

      setPassword("");
      setConfirmPassword("");
      setFeedback({
        kind: "success",
        title: "Password Set Successfully",
        message: "Your account is ready. Redirecting to the QA Automation Workbench...",
      });

      router.replace(outcome.redirectTo);
      router.refresh();
    } catch {
      setFeedback({
        kind: "error",
        title: "Unexpected Error",
        message: "Unable to complete password setup right now. Please try again.",
      });
    } finally {
      submittingLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <Card className="w-full max-w-md border-[var(--border-subtle)] bg-[var(--surface-elevated)]/95 shadow-2xl backdrop-blur-md">
      <CardHeader className="space-y-3 pb-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/85 shadow-sm">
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

          <Badge variant={assignedRole === "admin" ? "gold" : "emerald"}>
            {assignedRole === "admin" ? "Administrator" : "Employee"}
          </Badge>
        </div>

        <div className="space-y-1 pt-1">
          <CardTitle className="text-2xl font-bold tracking-tight">
            {requiresChange ? "Change your temporary password" : "Set your password"}
          </CardTitle>
          <CardDescription>
            Create a password for{" "}
            <span className="font-medium text-[var(--text-primary)]">
              {displayName ? `${displayName} (${accountEmail})` : accountEmail}
            </span>{" "}
            to finish activating your workspace access.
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
              environment configuration before continuing.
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
            <Label htmlFor={passwordInputId}>New password</Label>
            <div className="relative">
              <Input
                id={passwordInputId}
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder={`At least ${PASSWORD_MIN_LENGTH} characters`}
                value={password}
                onChange={(e) => handlePasswordChange(e.target.value)}
                disabled={isSubmitting || feedback?.kind === "success"}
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
                disabled={isSubmitting || feedback?.kind === "success"}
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

          <div className="space-y-1.5">
            <Label htmlFor={confirmPasswordInputId}>Confirm password</Label>
            <div className="relative">
              <Input
                id={confirmPasswordInputId}
                name="confirmPassword"
                type={showConfirmPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Re-enter your password"
                value={confirmPassword}
                onChange={(e) => handleConfirmPasswordChange(e.target.value)}
                disabled={isSubmitting || feedback?.kind === "success"}
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                aria-describedby={
                  fieldErrors.confirmPassword ? confirmPasswordErrorId : undefined
                }
                className="pr-10"
                required
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                disabled={isSubmitting || feedback?.kind === "success"}
                aria-label={
                  showConfirmPassword
                    ? "Hide confirm password"
                    : "Show confirm password"
                }
                aria-pressed={showConfirmPassword}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-50"
              >
                {showConfirmPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {fieldErrors.confirmPassword ? (
              <p
                id={confirmPasswordErrorId}
                role="alert"
                className="text-xs font-medium text-[var(--status-fail-fg)]"
              >
                {fieldErrors.confirmPassword}
              </p>
            ) : null}
          </div>

          <p className="text-xs text-[var(--text-muted)]">
            Use at least {PASSWORD_MIN_LENGTH} characters. Choose a strong password
            you do not reuse on other accounts.
          </p>

          <Button
            type="submit"
            className="w-full"
            disabled={isSubmitting || feedback?.kind === "success"}
            aria-busy={isSubmitting}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Saving password...
              </>
            ) : (
              <>
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                Save Password &amp; Continue
              </>
            )}
          </Button>
        </form>
      </CardContent>

      <CardFooter className="flex-col gap-3">
        <Button type="button" variant="outline" className="w-full" disabled={isSubmitting} onClick={async () => {
          const result = await signOut();
          if (!result.ok) {
            setFeedback({ kind: "error", title: "Could Not Sign Out", message: result.message });
            return;
          }
          router.replace(APP_ROUTES.login);
          router.refresh();
        }}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Sign Out
        </Button>
      </CardFooter>
    </Card>
  );
}
