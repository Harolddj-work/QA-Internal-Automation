"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertCircle,
  Bell,
  ChevronDown,
  KeyRound,
  Loader2,
  LogOut,
  Menu,
  Settings,
} from "lucide-react";
import { ThemeToggle } from "@/shared/components/layout/theme-toggle";
import type { WorkbenchUserContext } from "@/shared/components/layout/workbench-sidebar";
import { Button, IconButton } from "@/shared/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip";
import { useAuthSession } from "@/modules/auth/components/auth-context";
import { APP_ROUTES } from "@/shared/constants/constants";
import { getPublicAppConfig } from "@/config/env";
import type { QaRole } from "@/modules/reviews/services/qa-workflow";

export interface WorkbenchHeaderProps {
  user?: WorkbenchUserContext | null;
  qaRole?: QaRole | null;
  mobileMenuOpen?: boolean;
  onOpenMobileMenu?: () => void;
}

function getRouteContextLabel(pathname: string, qaRole: QaRole | null): string {
  if (pathname === APP_ROUTES.dashboard) return "Dashboard";
  if (pathname === APP_ROUTES.projects) return "Projects";
  if (pathname === `${APP_ROUTES.projects}/new`) return "Create Project";
  if (pathname.startsWith(`${APP_ROUTES.projects}/`)) {
    if (pathname.includes("/upload") || pathname.includes("/cases")) {
      return "Workbook";
    }
    if (pathname.includes("/environments")) return "Environments";
    if (pathname.includes("/runs/")) return "Runs";
    if (pathname.includes("/reviews/")) return "Reviews";
    return "Project Details";
  }
  if (pathname === "/reviews" || pathname.startsWith("/reviews/")) {
    return qaRole === "qa_manager" ? "QA Manager Queue" : "Review Queue";
  }
  if (
    pathname === APP_ROUTES.certified ||
    pathname.startsWith(`${APP_ROUTES.certified}/`)
  ) {
    return "Certified Projects";
  }
  if (pathname === APP_ROUTES.admin || pathname.startsWith(`${APP_ROUTES.admin}/`)) {
    return "Administration";
  }
  if (pathname === APP_ROUTES.myTemplates) return "My Templates";
  if (pathname === APP_ROUTES.settings) return "Settings";
  if (pathname === APP_ROUTES.upload) return "Upload Workbook";
  if (pathname.startsWith(APP_ROUTES.history)) return "Run Details";
  return "Workspace";
}

function getInitials(displayName: string | null | undefined, email: string): string {
  const source = displayName?.trim() || email.trim();
  if (!source) return "QA";
  const parts = source.split(/[\s.@_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

/**
 * Simplified floating top utility header paired with the collapsible left sidebar.
 * Right utility group contains only:
 * 1. Notification bell icon (presentational/disabled — no mock data)
 * 2. Retained Dark/Light ThemeToggle
 * 3. Circular user profile avatar + dropdown indicator (opening Account menu with
 *    display name, distinct System & QA role info, Settings, Change Password, Logout).
 */
export function WorkbenchHeader({
  user = null,
  qaRole = null,
  mobileMenuOpen = false,
  onOpenMobileMenu,
}: WorkbenchHeaderProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { appName } = getPublicAppConfig();
  const { session, signOut } = useAuthSession();
  const [accountMenuOpen, setAccountMenuOpen] = React.useState(false);
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const [signOutError, setSignOutError] = React.useState<string | null>(null);
  const accountMenuRef = React.useRef<HTMLDivElement>(null);
  const accountButtonRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!accountMenuOpen) return;

    const closeOnOutsideInteraction = (event: Event) => {
      if (
        event.target instanceof Node &&
        !accountMenuRef.current?.contains(event.target)
      ) {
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
        router.push(APP_ROUTES.login);
        router.refresh();
        return;
      }
      setSignOutError(result.message);
    } finally {
      setIsSigningOut(false);
    }
  };

  // Prefer server-verified user info so the profile avatar renders immediately
  // on SSR/hydration with zero flash.
  const hasAuthenticatedUser =
    user !== null || session.status === "authenticated";
  const displayName =
    user?.displayName ??
    (session.status === "authenticated" ? session.user.displayName : null);
  const email =
    user?.email ??
    (session.status === "authenticated" ? session.user.identifier : "");
  const accountPrimaryLabel = displayName || email || "Account";
  const initials = getInitials(displayName, email);
  const routeContext = getRouteContextLabel(pathname, qaRole);

  return (
    <header className="relative z-40 shrink-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-header-panel)] shadow-[var(--shell-panel-shadow)] print:hidden">
      <div className="flex h-12 items-center justify-between gap-3 px-3 sm:px-4">
        {/* Left: Mobile drawer trigger + brand (mobile/tablet) OR page context (desktop) */}
        <div className="flex min-w-0 items-center gap-2.5">
          {onOpenMobileMenu ? (
            <IconButton
              size="icon-sm"
              variant="outline"
              className="shrink-0 rounded-xl lg:hidden"
              aria-expanded={mobileMenuOpen}
              aria-controls="workbench-mobile-drawer"
              aria-label="Open navigation menu"
              onClick={() => {
                setAccountMenuOpen(false);
                onOpenMobileMenu();
              }}
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          ) : null}

          <Link
            href={APP_ROUTES.dashboard}
            onClick={() => setAccountMenuOpen(false)}
            className="flex min-w-0 items-center gap-2 rounded-xl text-sm font-semibold tracking-tight text-[var(--text-primary)] lg:hidden"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#022631]">
              <Image
                src="/images/cnx-hd-logo.png"
                alt="Concentrix logo"
                width={32}
                height={32}
                className="h-8 w-8 object-contain"
                priority
              />
            </span>
            <span className="hidden truncate sm:inline">{appName}</span>
          </Link>

          <div className="hidden min-w-0 items-center lg:flex">
            <span className="truncate text-base font-semibold tracking-tight text-[var(--text-primary)]">
              {routeContext}
            </span>
          </div>
        </div>

        {/* Right: Notification Bell (presentational) + Retained ThemeToggle + Circular Profile Avatar */}
        <div className="flex shrink-0 items-center gap-2.5 sm:gap-3">
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <IconButton
                  size="icon-sm"
                  variant="ghost"
                  disabled
                  aria-label="Notifications (not enabled yet)"
                  className="h-9 w-9 rounded-full text-[var(--text-secondary)] disabled:opacity-60"
                >
                  <Bell className="h-4 w-4" aria-hidden="true" />
                </IconButton>
              </span>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              Notifications are not enabled yet
            </TooltipContent>
          </Tooltip>

          <ThemeToggle />

          {hasAuthenticatedUser ? (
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
              <button
                ref={accountButtonRef}
                type="button"
                aria-label={`Account menu (${accountPrimaryLabel})`}
                aria-expanded={accountMenuOpen}
                aria-controls="workbench-account-actions"
                onClick={() => setAccountMenuOpen((open) => !open)}
                className="group inline-flex cursor-pointer items-center gap-1.5 rounded-full p-0.5 pr-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
              >
                <span
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-xs font-semibold text-[var(--text-primary)] transition-colors group-hover:border-[var(--primary)]/50"
                >
                  {initials}
                </span>
                <ChevronDown
                  className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-colors group-hover:text-[var(--text-primary)]"
                  aria-hidden="true"
                />
              </button>

              <div
                id="workbench-account-actions"
                role="group"
                aria-label="Account actions"
                hidden={!accountMenuOpen}
                className="absolute right-0 top-full z-50 mt-2.5 w-60 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-2 shadow-xl"
              >
                {/* Simplified User Identity inside Dropdown (Avatar + Display Name + Email) */}
                <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-2 pb-2.5 pt-1">
                  <span
                    aria-hidden="true"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-xs font-semibold text-[var(--text-primary)]"
                  >
                    {initials}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {accountPrimaryLabel}
                    </p>
                    {displayName && email ? (
                      <p className="truncate text-[11px] text-[var(--text-muted)]">
                        {email}
                      </p>
                    ) : null}
                  </div>
                </div>

                {/* Verified Account Actions */}
                <div className="mt-1.5 space-y-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full justify-start"
                    asChild
                  >
                    <Link
                      href={APP_ROUTES.settings}
                      onClick={() => setAccountMenuOpen(false)}
                    >
                      <Settings aria-hidden="true" />
                      Settings
                    </Link>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full justify-start"
                    asChild
                  >
                    <Link
                      href={`${APP_ROUTES.settings}#change-password`}
                      onClick={() => setAccountMenuOpen(false)}
                    >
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
                    {isSigningOut ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <LogOut aria-hidden="true" />
                    )}
                    {isSigningOut ? "Logging out..." : "Logout"}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {signOutError ? (
        <div
          role="alert"
          className="rounded-b-2xl border-t border-[var(--status-fail-border)] bg-[var(--status-fail-bg)] px-4 py-2 text-xs text-[var(--status-fail-fg)] sm:px-6"
        >
          <div className="flex items-center justify-between gap-3">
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
