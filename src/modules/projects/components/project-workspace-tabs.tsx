"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { TabNav, type TabNavItem } from "@/shared/components/ui/tabs";
import { APP_ROUTES } from "@/shared/constants/constants";

export interface ProjectWorkspaceTabsProps {
  projectId: string;
}

function ProjectWorkspaceTabsInner({
  projectId,
  activeTabParam,
}: ProjectWorkspaceTabsProps & { activeTabParam: string | null }) {
  const pathname = usePathname();
  const basePath = `${APP_ROUTES.projects}/${projectId}`;
  const isBaseRoute = pathname === basePath;

  const isUploadOrCases =
    pathname.startsWith(`${basePath}/upload`) ||
    pathname.startsWith(`${basePath}/cases`);
  const isRunsRoute = pathname.startsWith(`${basePath}/runs`);
  const isReviewsRoute = pathname.startsWith(`${basePath}/reviews`);

  const activeKey = isUploadOrCases
    ? "upload"
    : isRunsRoute
      ? "runs"
      : isReviewsRoute
        ? "reviews"
        : isBaseRoute && activeTabParam === "runs"
          ? "runs"
          : isBaseRoute && activeTabParam === "reviews"
            ? "reviews"
            : isBaseRoute && activeTabParam === "access"
              ? "access"
              : "overview";

  const items: TabNavItem[] = [
    {
      href: basePath,
      label: "Overview",
      active: isBaseRoute && activeKey === "overview",
    },
    {
      href: `${basePath}/upload`,
      label: "Workbook & Test Cases",
      active: activeKey === "upload",
    },
    {
      href: `${basePath}?tab=runs`,
      label: "Runs & History",
      active: activeKey === "runs",
    },
    {
      href: `${basePath}?tab=reviews`,
      label: "Reviews",
      active: activeKey === "reviews",
    },
    {
      href: `${basePath}?tab=access`,
      label: "Members & Access",
      active: activeKey === "access",
    },
    {
      href: `${basePath}/environments`,
      label: "Environments",
      active: pathname === `${basePath}/environments`,
    },
  ];

  return (
    <TabNav
      items={items}
      aria-label="Project sections"
      className="print:hidden"
    />
  );
}

function ProjectWorkspaceTabsWithParams(props: ProjectWorkspaceTabsProps) {
  const searchParams = useSearchParams();
  return (
    <ProjectWorkspaceTabsInner
      {...props}
      activeTabParam={searchParams.get("tab")}
    />
  );
}

export function ProjectWorkspaceTabs(props: ProjectWorkspaceTabsProps) {
  return (
    <React.Suspense
      fallback={<ProjectWorkspaceTabsInner {...props} activeTabParam={null} />}
    >
      <ProjectWorkspaceTabsWithParams {...props} />
    </React.Suspense>
  );
}
