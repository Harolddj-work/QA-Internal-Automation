"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { WorkbenchNavigation } from "@/shared/components/layout/workbench-navigation";
import { Badge } from "@/shared/components/ui/badge";
import { IconButton } from "@/shared/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip";
import { APP_ROUTES } from "@/shared/constants/constants";
import { getPublicAppConfig } from "@/config/env";
import { cn } from "@/shared/utils/utils";
import { qaRoleLabels, type QaRole } from "@/modules/reviews/services/qa-workflow";
import type { UserRole } from "@/shared/types";

export interface WorkbenchUserContext {
  displayName: string | null;
  email: string;
  systemRole: UserRole;
}

export interface WorkbenchSidebarProps {
  user?: WorkbenchUserContext | null;
  qaRole?: QaRole | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

function getUserInitials(user: WorkbenchUserContext | null | undefined): string {
  const source = user?.displayName?.trim() || user?.email?.trim() || "";
  if (!source) return "QA";
  const parts = source.split(/[\s.@_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function WorkbenchSidebar({
  user = null,
  qaRole = null,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: WorkbenchSidebarProps) {
  const { appName } = getPublicAppConfig();
  const initials = getUserInitials(user);
  const displayLabel = user?.displayName || user?.email || "Signed in";
  const secondaryLabel = user?.displayName ? user.email : null;
  const systemRoleLabel = user?.systemRole === "admin" ? "Admin" : "User";
  const qaRoleLabel = qaRole ? qaRoleLabels[qaRole] : null;

  React.useEffect(() => {
    if (!mobileOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseMobile();
      }
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [mobileOpen, onCloseMobile]);

  const collapseButton = (
    <IconButton
      size="icon-sm"
      variant="ghost"
      aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      aria-expanded={!collapsed}
      onClick={onToggleCollapse}
      className="shrink-0 rounded-xl text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]"
    >
      {collapsed ? (
        <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
      ) : (
        <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
      )}
    </IconButton>
  );

  return (
    <>
      {/* Desktop Floating Rounded Collapsible Sidebar */}
      <aside
        aria-label="Primary sidebar"
        className={cn(
          "sticky top-3 hidden h-[calc(100vh-1.5rem)] shrink-0 flex-col rounded-2xl border border-[var(--sidebar-border)] bg-[var(--surface-sidebar)] shadow-[var(--shell-panel-shadow)] transition-[width] duration-200 ease-out lg:flex print:hidden",
          collapsed ? "w-[68px]" : "w-60",
        )}
      >
        {/* Brand Header */}
        <div
          className={cn(
            "flex h-16 shrink-0 items-center border-b border-[var(--sidebar-border)]",
            collapsed ? "justify-center px-2" : "justify-between gap-2 px-4",
          )}
        >
          <Link
            href={APP_ROUTES.dashboard}
            aria-label={collapsed ? appName : undefined}
            className={cn(
              "flex min-w-0 items-center gap-2.5 rounded-xl text-sm font-semibold tracking-tight text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
              collapsed && "justify-center",
            )}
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
            {!collapsed ? <span className="truncate">{appName}</span> : null}
          </Link>

          {!collapsed ? collapseButton : null}
        </div>

        {/* Navigation Links */}
        <div
          className={cn(
            "qa-scrollbar flex-1 overflow-y-auto py-4",
            collapsed ? "px-2" : "px-3",
          )}
        >
          <WorkbenchNavigation
            orientation="vertical"
            collapsed={collapsed}
            systemRole={user?.systemRole ?? null}
            qaRole={qaRole}
          />
        </div>

        {/* Clean Collapse Control Footer (Expanded shows subtle collapse bar; Collapsed shows icon with tooltip) */}
        <div
          className={cn(
            "shrink-0 border-t border-[var(--sidebar-border)] p-2.5",
            collapsed && "flex justify-center px-2",
          )}
        >
          {collapsed ? (
            <Tooltip>
              <TooltipTrigger asChild>{collapseButton}</TooltipTrigger>
              <TooltipContent side="right" sideOffset={10}>
                Expand sidebar
              </TooltipContent>
            </Tooltip>
          ) : (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-xs font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]"
            >
              <span>Collapse sidebar</span>
              <PanelLeftClose className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>
          )}
        </div>
      </aside>

      {/* Mobile & Tablet Slide-Over Drawer */}
      {mobileOpen ? (
        <div
          id="workbench-mobile-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Workbench navigation"
          className="fixed inset-0 z-50 flex lg:hidden print:hidden"
        >
          {/* Backdrop */}
          <div
            aria-hidden="true"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-[var(--bg-deep)]/70 backdrop-blur-sm"
          />

          {/* Drawer Panel */}
          <div className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col rounded-r-2xl border-r border-[var(--sidebar-border)] bg-[var(--surface-sidebar)] shadow-2xl">
            <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-[var(--sidebar-border)] px-4">
              <Link
                href={APP_ROUTES.dashboard}
                onClick={onCloseMobile}
                className="flex min-w-0 items-center gap-2.5 rounded-xl text-sm font-semibold tracking-tight text-[var(--text-primary)]"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#022631]">
                  <Image
                    src="/images/cnx-hd-logo.png"
                    alt="Concentrix logo"
                    width={32}
                    height={32}
                    className="h-8 w-8 object-contain"
                  />
                </span>
                <span className="truncate">{appName}</span>
              </Link>

              <IconButton
                size="icon-sm"
                variant="ghost"
                aria-label="Close navigation menu"
                onClick={onCloseMobile}
                className="rounded-xl"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            </div>

            <div className="qa-scrollbar flex-1 overflow-y-auto px-3 py-4">
              <WorkbenchNavigation
                orientation="vertical"
                collapsed={false}
                onNavigate={onCloseMobile}
                systemRole={user?.systemRole ?? null}
                qaRole={qaRole}
              />
            </div>

            {user ? (
              <div className="shrink-0 space-y-2.5 border-t border-[var(--sidebar-border)] p-4">
                <div className="flex items-center gap-2.5">
                  <div
                    aria-hidden="true"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-xs font-semibold text-[var(--text-primary)]"
                  >
                    {initials}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {displayLabel}
                    </p>
                    {secondaryLabel ? (
                      <p className="truncate text-[11px] text-[var(--text-muted)]">
                        {secondaryLabel}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant={user.systemRole === "admin" ? "emerald" : "muted"}
                    className="text-[11px]"
                  >
                    System: {systemRoleLabel}
                  </Badge>
                  {qaRoleLabel ? (
                    <Badge variant="default" className="text-[11px]">
                      {qaRoleLabel}
                    </Badge>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
