import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ThemeToggle } from "@/shared/components/layout/theme-toggle";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { APP_ROUTES } from "@/shared/constants/constants";

export const metadata: Metadata = {
  title: "Confirm Invitation",
  // Keep the token out of Referer while preserving Origin on the form POST.
  referrer: "strict-origin",
};

export default async function ConfirmSetupPage({ searchParams }: {
  searchParams: Promise<{ token_hash?: string | string[] }>;
}) {
  const { token_hash: tokenHash } = await searchParams;
  if (typeof tokenHash !== "string" || !tokenHash || tokenHash.length > 512) {
    redirect(`${APP_ROUTES.login}?reason=invite-missing`);
  }

  return (
    <main className="workbench-login-bg relative flex min-h-screen items-center justify-center p-4 sm:p-6">
      <div className="fixed right-4 top-4 sm:right-6 sm:top-6"><ThemeToggle /></div>
      <Card className="w-full max-w-md border-[var(--border-subtle)] bg-[var(--surface-elevated)]/95 shadow-2xl backdrop-blur-md">
        <CardHeader>
          <CardTitle>Confirm your invitation</CardTitle>
          <CardDescription>Continue to choose a password for the QA Automation Workbench.</CardDescription>
        </CardHeader>
        <CardContent>
          <form method="post" action={APP_ROUTES.authConfirm}>
            <input name="token_hash" type="hidden" value={tokenHash} />
            <Button type="submit" className="w-full">Continue to Password Setup</Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
