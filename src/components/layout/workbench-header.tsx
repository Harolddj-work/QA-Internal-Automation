"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ChevronDown, KeyRound, Loader2, LogOut, Menu, Settings, X } from "lucide-react";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { WorkbenchNavigation } from "@/components/layout/workbench-navigation";
import { Button, IconButton } from "@/components/ui/button";
import { useAuthSession } from "@/features/auth/auth-context";
import { APP_ROUTES } from "@/lib/constants";
import { getPublicAppConfig } from "@/lib/env";
import type { QaRole } from "@/services/projects/qa-workflow";

/**
 * Shared workbench header with Concentrix brand mark, primary navigation
 * navigation, theme control, and account actions.
 */
export function WorkbenchHeader({ qaRole = null }: { qaRole?: QaRole | null }) {
  const router = useRouter();
  const { appName } = getPublicAppConfig();
  const { session, signOut } = useAuthSession();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = React.useState(false);
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const [signOutError, setSignOutError] = React.useState<string | null>(null);
  const accountMenuRef = React.useRef<HTMLDivElement>(null);
  const accountButtonRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!accountMenuOpen) return;

    const closeOnOutsideInteraction = (event: Event) => {
      if (event.target instanceof Node && !accountMenuRef.current?.contains(event.target)) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideInteraction);
    document.addEventListener("focusin", closeOnOutsideInteraction);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideInteraction);
      document.removeEventListener("focusin", closeOnOutsideInteraction);
    };
  }, [accountMenuOpen]);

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
        setAccountMenuOpen(false);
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

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[var(--header-bg)] backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1400px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link
          href={APP_ROUTES.dashboard}
          onClick={() => {
            setAccountMenuOpen(false);
            setMobileMenuOpen(false);
          }}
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
            <WorkbenchNavigation orientation="horizontal" qaRole={qaRole} />
          </div>

          <ThemeToggle />

          {session.status === "authenticated" ? (
            <div
              ref={accountMenuRef}
              className="relative"
              onKeyDown={(event) => {
                if (event.key === "Escape" && accountMenuOpen) {
                  setAccountMenuOpen(false);
                  accountButtonRef.current?.focus();
                }
              }}
            >
              <Button
                ref={accountButtonRef}
                variant="outline"
                size="sm"
                className="gap-1.5 px-2 sm:px-3"
                aria-expanded={accountMenuOpen}
                aria-controls="workbench-account-actions"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setAccountMenuOpen((open) => !open);
                }}
              >
                <span className="max-w-24 truncate sm:max-w-40">
                  {session.user.displayName || session.user.identifier}
                </span>
                <ChevronDown className="size-3.5" aria-hidden="true" />
              </Button>

              <div
                id="workbench-account-actions"
                role="group"
                aria-label="Account actions"
                hidden={!accountMenuOpen}
                className="absolute right-0 top-full z-10 mt-2 w-48 space-y-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1.5 shadow-lg"
              >
                <Button variant="ghost" size="sm" className="w-full justify-start" asChild>
                  <Link href={APP_ROUTES.settings} onClick={() => setAccountMenuOpen(false)}>
                    <Settings aria-hidden="true" />
                    Settings
                  </Link>
                </Button>
                <Button variant="ghost" size="sm" className="w-full justify-start" asChild>
                  <Link href={`${APP_ROUTES.settings}#change-password`} onClick={() => setAccountMenuOpen(false)}>
                    <KeyRound aria-hidden="true" />
                    Change Password
                  </Link>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start"
                  disabled={isSigningOut}
                  aria-busy={isSigningOut}
                  onClick={handleSignOut}
                >
                  {isSigningOut ? <Loader2 className="animate-spin" aria-hidden="true" /> : <LogOut aria-hidden="true" />}
                  {isSigningOut ? "Logging out..." : "Logout"}
                </Button>
              </div>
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
            onClick={() => {
              setAccountMenuOpen(false);
              setMobileMenuOpen((prev) => !prev);
            }}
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
          <div className="mx-auto max-w-[1400px]">
            <WorkbenchNavigation
              qaRole={qaRole}
              orientation="vertical"
              onNavigate={() => setMobileMenuOpen(false)}
            />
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
