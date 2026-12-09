"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2, LogOut, Menu, X } from "lucide-react";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { WorkbenchNavigation } from "@/components/layout/workbench-navigation";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import { useAuthSession } from "@/features/auth/auth-context";
import { APP_ROUTES } from "@/lib/constants";
import { getPublicAppConfig } from "@/lib/env";

/**
 * Shared workbench header with Concentrix brand mark, primary navigation
 * (Dashboard, Upload, History, Login), adjacent ThemeToggle, optional
 * backend-authenticated session controls, and responsive mobile drawer.
 */
export function WorkbenchHeader() {
  const router = useRouter();
  const { appName } = getPublicAppConfig();
  const { session, signOut } = useAuthSession();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const [signOutError, setSignOutError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!mobileMenuOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileMenuOpen]);

  const handleSignOut = async () => {
    if (isSigningOut) {
      return;
    }
    setSignOutError(null);
    setIsSigningOut(true);
    try {
      const result = await signOut();
      if (result.ok) {
        setMobileMenuOpen(false);
        router.push(APP_ROUTES.login);
        router.refresh();
        return;
      }
      setSignOutError(result.message);
    } finally {
      setIsSigningOut(false);
    }
  };

  const renderSessionControls = (badgeClassName: string) => {
    if (session.status !== "authenticated") {
      return null;
    }
    return (
      <>
        <Badge variant="emerald" className={badgeClassName}>
          {session.user.displayName || session.user.identifier}
        </Badge>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isSigningOut}
          aria-busy={isSigningOut}
          onClick={handleSignOut}
        >
          {isSigningOut ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {isSigningOut ? "Signing out..." : "Sign Out"}
        </Button>
      </>
    );
  };

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[var(--header-bg)] backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link
          href={APP_ROUTES.dashboard}
          onClick={() => setMobileMenuOpen(false)}
          className="flex min-w-0 items-center gap-2.5 rounded-lg text-sm font-semibold tracking-tight text-[var(--text-primary)]"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[#022631]">
            <Image
              src="/images/cnx-hd-logo.png"
              alt="Concentrix logo"
              width={32}
              height={32}
              className="h-8 w-8 object-contain"
              priority
            />
          </span>
          <span className="truncate">{appName}</span>
        </Link>

        <div className="flex shrink-0 items-center gap-2">
          <div className="hidden lg:flex lg:items-center">
            <WorkbenchNavigation orientation="horizontal" />
          </div>

          <ThemeToggle />

          {session.status === "authenticated" ? (
            <div className="hidden items-center gap-2 lg:flex">
              {renderSessionControls("max-w-[160px] truncate")}
            </div>
          ) : null}

          <IconButton
            size="icon-sm"
            variant="outline"
            className="lg:hidden"
            aria-expanded={mobileMenuOpen}
            aria-controls="workbench-mobile-nav"
            aria-label={
              mobileMenuOpen
                ? "Close navigation menu"
                : "Open navigation menu"
            }
            onClick={() => setMobileMenuOpen((prev) => !prev)}
          >
            {mobileMenuOpen ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Menu className="h-4 w-4" aria-hidden="true" />
            )}
          </IconButton>
        </div>
      </div>

      {mobileMenuOpen ? (
        <div
          id="workbench-mobile-nav"
          className="border-t border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-4 py-4 sm:px-6 lg:hidden"
        >
          <div className="mx-auto max-w-[1400px] space-y-4">
            <WorkbenchNavigation
              orientation="vertical"
              onNavigate={() => setMobileMenuOpen(false)}
            />
            {session.status === "authenticated" ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)]/70 pt-3">
                {renderSessionControls("max-w-[200px] truncate")}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {signOutError ? (
        <div
          role="alert"
          className="border-t border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] px-4 py-2 text-xs text-[var(--status-fail-fg)] sm:px-6 lg:px-8"
        >
          <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {signOutError}
            </span>
            <button
              type="button"
              onClick={() => setSignOutError(null)}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium hover:underline"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}
    </header>
  );
}
