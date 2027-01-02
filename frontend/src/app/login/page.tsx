import * as React from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Card, CardContent } from "@/shared/components/ui/card";
import { LoadingStatus } from "@/shared/components/ui/loading-status";
import { Skeleton } from "@/shared/components/ui/skeleton";
import { LoginForm } from "@/modules/auth/components/login-form";
import { APP_ROUTES } from "@/shared/constants/constants";
import { getVerifiedUserContext } from "@/infrastructure/supabase/require-user";

export const metadata: Metadata = {
  title: "Login",
};

function LoginFormFallback() {
  return (
    <Card className="w-full max-w-[420px] border-[var(--border-subtle)] bg-[var(--surface-elevated)]/92 shadow-lg backdrop-blur-sm">
      <CardContent className="space-y-4 p-6">
        <LoadingStatus label="Loading sign-in…" />
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-60" />
        <Skeleton className="h-11 w-full rounded-lg" />
        <Skeleton className="h-11 w-full rounded-lg" />
        <Skeleton className="h-11 w-full rounded-lg" />
      </CardContent>
    </Card>
  );
}

export default async function LoginPage() {
  const authContext = await getVerifiedUserContext();

  if (authContext.status === "authenticated") {
    redirect(APP_ROUTES.dashboard);
  }

  return (
    <React.Suspense fallback={<LoginFormFallback />}>
      <LoginForm />
    </React.Suspense>
  );
}
