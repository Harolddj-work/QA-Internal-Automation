"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  FolderOpen,
  LayoutDashboard,
  LogIn,
  ShieldCheck,
  ClipboardCheck,
} from "lucide-react";
import { NavigationPending } from "@/components/layout/navigation-pending";
import { useAuthSession } from "@/features/auth/auth-context";
import { APP_ROUTES } from "@/lib/constants";
import { selectVisibleWorkbenchNavItems } from "@/lib/supabase/route-access-core";
import { cn } from "@/lib/utils";
import type { QaRole } from "@/services/projects/qa-workflow";

export interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  matchPrefix?: boolean;
}

export const WORKBENCH_NAV_ITEMS: readonly NavItem[] = [
  {
    href: APP_ROUTES.dashboard,
    label: "Dashboard",
    icon: LayoutDashboard,
    matchPrefix: false,
  },
  {
    href: APP_ROUTES.projects,
    label: "Projects",
    icon: FolderOpen,
    matchPrefix: true,
  },
  {
    href: APP_ROUTES.login,
    label: "Login",
    icon: LogIn,
    matchPrefix: false,
  },
] as const;

const ADMIN_NAV_ITEM: NavItem = {
  href: APP_ROUTES.admin,
  label: "Admin",
  icon: ShieldCheck,
  matchPrefix: true,
};

export interface WorkbenchNavigationProps {
  orientation?: "horizontal" | "vertical";
  onNavigate?: () => void;
  className?: string;
  qaRole?: QaRole | null;
}

export function WorkbenchNavigation({
  orientation = "horizontal",
  onNavigate,
  className,
  qaRole,
}: WorkbenchNavigationProps) {
  const pathname = usePathname();
  const { session } = useAuthSession();
  const isVertical = orientation === "vertical";
  const visibleItems = selectVisibleWorkbenchNavItems(
    WORKBENCH_NAV_ITEMS,
    ADMIN_NAV_ITEM,
    {
      status: session.status,
      role: session.status === "authenticated" ? session.user.role : null,
    },
  );

  return (
    <nav
      aria-label="Workbench navigation"
      className={cn(
        isVertical ? "flex flex-col gap-1" : "flex items-center gap-1",
        className,
      )}
    >
      {[...visibleItems, ...(qaRole === "qa_senior" || qaRole === "qa_manager" ? [{
        href: "/reviews", label: qaRole === "qa_manager" ? "QA Manager Queue" : "Review Queue", icon: ClipboardCheck,
      }] : [])].map((item: NavItem) => {
        const isActive = item.matchPrefix
          ? pathname === item.href || pathname.startsWith(`${item.href}/`)
          : pathname === item.href;
        const Icon = item.icon;

        return (
          <Link
            key={item.href}
            href={item.href}
            onNavigate={onNavigate}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border text-[13px] transition-colors",
              isVertical ? "w-full px-3 py-2.5 text-sm" : "px-2.5 py-1.5",
              isActive
                ? "border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] font-semibold text-[var(--nav-active-fg)]"
                : "border-transparent font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]",
            )}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{item.label}</span>
            <NavigationPending />
            {isActive ? (
              <span
                aria-hidden="true"
                className={cn(
                  "rounded-full bg-[var(--gold-primary)]",
                  isVertical
                    ? "ml-auto h-2 w-2"
                    : "h-1.5 w-1.5",
                )}
              />
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
