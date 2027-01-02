"use client";

import * as React from "react";
import { NavigationLink } from "@/shared/components/layout/navigation-link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Award,
  ChevronRight,
  ClipboardCheck,
  FileStack,
  FolderGit2,
  FolderOpen,
  KeyRound,
  LayoutDashboard,
  LogIn,
  ShieldCheck,
  User,
} from "lucide-react";
import { NavigationPending } from "@/shared/components/layout/navigation-pending";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip";
import { useAuthSession } from "@/modules/auth/components/auth-context";
import { APP_ROUTES } from "@/shared/constants/constants";
import { selectVisibleWorkbenchNavItems } from "@/infrastructure/supabase/route-access-core";
import { cn } from "@/shared/utils/utils";
import type { QaRole } from "@/modules/reviews/services/qa-workflow";
import type { UserRole } from "@/shared/types";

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
    href: APP_ROUTES.oauthLibrary,
    label: "OAuth Library",
    icon: KeyRound,
    matchPrefix: true,
  },
  {
    href: APP_ROUTES.myTemplates,
    label: "My Templates",
    icon: FileStack,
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

const PROJECTS_SUBMENU_ITEMS = [
  {
    scope: "created" as const,
    href: `${APP_ROUTES.projects}?scope=created&tab=active`,
    label: "Personal",
    icon: User,
  },
  {
    scope: "shared" as const,
    href: `${APP_ROUTES.projects}?scope=shared&tab=active`,
    label: "Shared with Me",
    icon: FolderGit2,
  },
] as const;

const PROJECTS_EXPANDED_KEY = "paw-projects-nav-expanded";
const PROJECTS_EXPANDED_EVENT = "paw-projects-nav-expanded-change";

function readProjectsExpanded(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return window.localStorage.getItem(PROJECTS_EXPANDED_KEY) === "true";
  } catch {
    return false;
  }
}

function subscribeProjectsExpanded(callback: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === PROJECTS_EXPANDED_KEY) {
      callback();
    }
  };
  window.addEventListener(PROJECTS_EXPANDED_EVENT, callback);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(PROJECTS_EXPANDED_EVENT, callback);
    window.removeEventListener("storage", handleStorage);
  };
}

function writeProjectsExpanded(next: boolean): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(PROJECTS_EXPANDED_KEY, String(next));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
  window.dispatchEvent(new Event(PROJECTS_EXPANDED_EVENT));
}

export interface WorkbenchNavigationProps {
  orientation?: "horizontal" | "vertical";
  collapsed?: boolean;
  onNavigate?: () => void;
  className?: string;
  systemRole?: UserRole | null;
  qaRole?: QaRole | null;
}

interface NavSection {
  id: string;
  label: string;
  items: NavItem[];
}

function WorkbenchNavigationInner({
  orientation = "vertical",
  collapsed = false,
  onNavigate,
  className,
  systemRole,
  qaRole = null,
  currentScope,
}: WorkbenchNavigationProps & { currentScope: string | null }) {
  const pathname = usePathname();
  const { session } = useAuthSession();
  const isVertical = orientation === "vertical";

  const storedProjectsExpanded = React.useSyncExternalStore(
    subscribeProjectsExpanded,
    readProjectsExpanded,
    () => false,
  );

  const isOnProjectsRoot = pathname === APP_ROUTES.projects;
  const isPersonalActive = isOnProjectsRoot && currentScope === "created";
  const isSharedActive = isOnProjectsRoot && currentScope === "shared";
  const isSubmenuActive = isPersonalActive || isSharedActive;

  // Automatically expand Projects when landing on Personal or Shared with Me,
  // while still letting the user explicitly toggle the submenu open or closed.
  const activeSubmenuKey = isSubmenuActive ? currentScope : null;
  const [collapsedScopeKey, setCollapsedScopeKey] = React.useState<string | null>(
    null,
  );

  const isProjectsExpanded = activeSubmenuKey
    ? collapsedScopeKey !== activeSubmenuKey
    : storedProjectsExpanded;

  const handleToggleProjects = React.useCallback(() => {
    if (activeSubmenuKey) {
      const nextCollapsed = collapsedScopeKey !== activeSubmenuKey;
      setCollapsedScopeKey(nextCollapsed ? activeSubmenuKey : null);
      writeProjectsExpanded(!nextCollapsed);
      return;
    }
    writeProjectsExpanded(!storedProjectsExpanded);
  }, [activeSubmenuKey, collapsedScopeKey, storedProjectsExpanded]);

  const handleOtherTabClick = React.useCallback(() => {
    setCollapsedScopeKey(null);
    writeProjectsExpanded(false);
    onNavigate?.();
  }, [onNavigate]);

  // Prefer server-verified systemRole when provided by (workbench)/layout.tsx
  // to prevent client hydration flashes.
  const effectiveSession =
    systemRole !== undefined && systemRole !== null
      ? { status: "authenticated", role: systemRole }
      : {
          status: session.status,
          role: session.status === "authenticated" ? session.user.role : null,
        };

  const visibleBaseAndAdmin = selectVisibleWorkbenchNavItems(
    WORKBENCH_NAV_ITEMS,
    ADMIN_NAV_ITEM,
    effectiveSession,
  );

  const mainItems = visibleBaseAndAdmin.filter(
    (item) => item.href !== APP_ROUTES.admin,
  );
  const adminItems = visibleBaseAndAdmin.filter(
    (item) => item.href === APP_ROUTES.admin,
  );
  const reviewItems: NavItem[] =
    qaRole === "qa_senior" || qaRole === "qa_manager"
      ? [
          {
            href: "/reviews",
            label:
              qaRole === "qa_manager" ? "QA Manager Queue" : "Review Queue",
            icon: ClipboardCheck,
            matchPrefix: true,
          },
          ...(qaRole === "qa_manager"
            ? [
                {
                  href: APP_ROUTES.certified,
                  label: "Certified Projects",
                  icon: Award,
                  matchPrefix: true,
                },
              ]
            : []),
        ]
      : [];

  const sections: NavSection[] = [
    { id: "main", label: "MAIN", items: mainItems },
    ...(reviewItems.length > 0
      ? [{ id: "reviews", label: "REVIEWS", items: reviewItems }]
      : []),
    ...(adminItems.length > 0
      ? [{ id: "administration", label: "ADMINISTRATION", items: adminItems }]
      : []),
  ];

  const renderStandardItem = (item: NavItem) => {
    const isActive = item.matchPrefix
      ? pathname === item.href || pathname.startsWith(`${item.href}/`)
      : pathname === item.href;
    const Icon = item.icon;

    const linkElement = (
      <NavigationLink
        key={item.href}
        href={item.href}
        onClick={handleOtherTabClick}
        aria-current={isActive ? "page" : undefined}
        aria-label={collapsed && isVertical ? item.label : undefined}
        className={cn(
          "group relative inline-flex items-center whitespace-nowrap rounded-xl border text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
          isVertical
            ? collapsed
              ? "h-10 w-10 justify-center px-0"
              : "w-full gap-3 px-3 py-2.5"
            : "gap-1.5 px-2.5 py-1.5 text-[13px]",
          isActive
            ? "border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] font-semibold text-[var(--nav-active-fg)]"
            : "border-transparent font-medium text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]",
        )}
      >
        {isVertical && isActive && !collapsed ? (
          <span
            aria-hidden="true"
            className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-[var(--primary)]"
          />
        ) : null}
        <Icon
          className={cn(
            "h-4 w-4 shrink-0 transition-colors",
            isActive
              ? "text-[var(--nav-active-fg)]"
              : "text-[var(--text-muted)] group-hover:text-[var(--text-primary)]",
          )}
          aria-hidden="true"
        />
        {!(isVertical && collapsed) ? <span className="truncate">{item.label}</span> : null}
        <NavigationPending />
      </NavigationLink>
    );

    if (isVertical && collapsed) {
      return (
        <Tooltip key={item.href}>
          <TooltipTrigger asChild>{linkElement}</TooltipTrigger>
          <TooltipContent side="right" sideOffset={10}>
            {item.label}
          </TooltipContent>
        </Tooltip>
      );
    }

    return linkElement;
  };

  const renderExpandableProjects = (item: NavItem) => {
    const isParentActive = pathname.startsWith(`${APP_ROUTES.projects}/`);
    const Icon = item.icon;
    const submenuId = "sidebar-projects-submenu";

    // Collapsed 68px icon-only rail: Projects button toggles submenu icons (never navigates to a combined view)
    if (collapsed && isVertical) {
      return (
        <div
          key={item.href}
          className="flex flex-col items-center gap-1"
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={handleToggleProjects}
                aria-expanded={isProjectsExpanded}
                aria-controls={submenuId}
                aria-label={
                  isProjectsExpanded
                    ? "Collapse Projects submenu"
                    : "Expand Projects submenu"
                }
                className={cn(
                  "group relative inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                  isParentActive || isSubmenuActive
                    ? "border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] font-semibold text-[var(--nav-active-fg)]"
                    : "border-transparent font-medium text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={10}>
              Projects
            </TooltipContent>
          </Tooltip>

          {isProjectsExpanded ? (
            <div id={submenuId} className="flex flex-col items-center gap-1">
              {PROJECTS_SUBMENU_ITEMS.map((sub) => {
                const isSubActive =
                  sub.scope === "created" ? isPersonalActive : isSharedActive;
                const SubIcon = sub.icon;
                return (
                  <Tooltip key={sub.scope}>
                    <TooltipTrigger asChild>
                      <NavigationLink
                        href={sub.href}
                        onClick={() => {
                          setCollapsedScopeKey(null);
                          writeProjectsExpanded(true);
                          onNavigate?.();
                        }}
                        aria-current={isSubActive ? "page" : undefined}
                        aria-label={`Projects — ${sub.label}`}
                        className={cn(
                          "inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                          isSubActive
                            ? "border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] text-[var(--nav-active-fg)]"
                            : "border-transparent text-[var(--text-muted)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]",
                        )}
                      >
                        <SubIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <NavigationPending />
                      </NavigationLink>
                    </TooltipTrigger>
                    <TooltipContent side="right" sideOffset={10}>
                      {sub.label}
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          ) : null}
        </div>
      );
    }

    // Expanded sidebar / mobile drawer: Projects functions exclusively as an expand/collapse submenu toggle
    return (
      <div key={item.href} className="flex flex-col gap-1">
        <button
          type="button"
          onClick={handleToggleProjects}
          aria-expanded={isProjectsExpanded}
          aria-controls={submenuId}
          className={cn(
            "group relative flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
            isParentActive
              ? "border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] font-semibold text-[var(--nav-active-fg)]"
              : "border-transparent font-medium text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]",
          )}
        >
          {isParentActive ? (
            <span
              aria-hidden="true"
              className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-[var(--primary)]"
            />
          ) : null}

          <span className="flex min-w-0 items-center gap-3">
            <Icon
              className={cn(
                "h-4 w-4 shrink-0 transition-colors",
                isParentActive || isSubmenuActive
                  ? "text-[var(--nav-active-fg)]"
                  : "text-[var(--text-muted)] group-hover:text-[var(--text-primary)]",
              )}
              aria-hidden="true"
            />
            <span className="truncate">{item.label}</span>
          </span>

          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform duration-200 ease-out group-hover:text-[var(--text-primary)]",
              isProjectsExpanded && "rotate-90",
            )}
            aria-hidden="true"
          />
        </button>

        <div
          id={submenuId}
          role="group"
          aria-label="Projects views"
          aria-hidden={!isProjectsExpanded}
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-200 ease-out",
            isProjectsExpanded
              ? "grid-rows-[1fr] opacity-100"
              : "pointer-events-none grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="overflow-hidden">
            <div className="ml-4 flex flex-col gap-1 border-l border-[var(--sidebar-border)] pl-2.5 pt-1">
              {PROJECTS_SUBMENU_ITEMS.map((sub) => {
                const isSubActive =
                  sub.scope === "created" ? isPersonalActive : isSharedActive;
                const SubIcon = sub.icon;

                return (
                  <NavigationLink
                    key={sub.scope}
                    href={sub.href}
                    tabIndex={isProjectsExpanded ? undefined : -1}
                    onClick={() => {
                      setCollapsedScopeKey(null);
                      writeProjectsExpanded(true);
                      onNavigate?.();
                    }}
                    aria-current={isSubActive ? "page" : undefined}
                    className={cn(
                      "group relative inline-flex w-full items-center gap-2.5 whitespace-nowrap rounded-lg border px-2.5 py-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                      isSubActive
                        ? "border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] font-semibold text-[var(--nav-active-fg)]"
                        : "border-transparent font-medium text-[var(--text-secondary)] hover:bg-[var(--sidebar-item-hover)] hover:text-[var(--text-primary)]",
                    )}
                  >
                    <SubIcon
                      className={cn(
                        "h-3.5 w-3.5 shrink-0 transition-colors",
                        isSubActive
                          ? "text-[var(--nav-active-fg)]"
                          : "text-[var(--text-muted)] group-hover:text-[var(--text-primary)]",
                      )}
                      aria-hidden="true"
                    />
                    <span className="truncate">{sub.label}</span>
                    <NavigationPending />
                  </NavigationLink>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  };

  if (!isVertical) {
    return (
      <nav
        aria-label="Workbench navigation"
        className={cn("flex items-center gap-1", className)}
      >
        {sections
          .flatMap((section) => section.items)
          .map(renderStandardItem)}
      </nav>
    );
  }

  return (
    <nav
      aria-label="Workbench navigation"
      className={cn("flex flex-col gap-4", className)}
    >
      {sections.map((section, index) => (
        <div
          key={section.id}
          className={cn(
            "flex flex-col gap-1.5",
            index > 0 && "border-t border-[var(--sidebar-border)] pt-4",
            collapsed && "items-center",
          )}
        >
          {!collapsed ? (
            <p className="px-3 pb-0.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--sidebar-section-fg)]">
              {section.label}
            </p>
          ) : null}
          {section.items.map((item) =>
            item.href === APP_ROUTES.projects
              ? renderExpandableProjects(item)
              : renderStandardItem(item),
          )}
        </div>
      ))}
    </nav>
  );
}

function WorkbenchNavigationWithParams(props: WorkbenchNavigationProps) {
  const searchParams = useSearchParams();
  const currentScope = searchParams.get("scope");
  return <WorkbenchNavigationInner {...props} currentScope={currentScope} />;
}

export function WorkbenchNavigation(props: WorkbenchNavigationProps) {
  return (
    <React.Suspense
      fallback={<WorkbenchNavigationInner {...props} currentScope={null} />}
    >
      <WorkbenchNavigationWithParams {...props} />
    </React.Suspense>
  );
}
