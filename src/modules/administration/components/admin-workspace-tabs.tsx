"use client";

import { useSearchParams } from "next/navigation";
import { readAdminTab } from "../services/admin-tab";
import { AdminAuditLogsTab } from "@/modules/administration/components/admin-audit-logs-tab";
import { AdminInvitationsTab } from "@/modules/administration/components/admin-invitations-tab";
import { AdminUsersTab } from "@/modules/administration/components/admin-users-tab";
import { TeamCaseTemplates } from "@/modules/test-cases/components/qa-case-templates";
import { QaTemplateActivity } from "@/modules/test-cases/components/qa-template-activity";
import { TabNav, type TabNavItem } from "@/shared/components/ui/tabs";
import { APP_ROUTES } from "@/shared/constants/constants";

export function AdminWorkspaceTabs({ children }: { children: React.ReactNode }) {
  const params = useSearchParams();
  const activeTab = readAdminTab(params.get("tab") ?? undefined);
  const showTemplateActivity = params.get("view") === "templates";
  const items: TabNavItem[] = [
    {
      label: "Overview",
      href: APP_ROUTES.admin,
      active: activeTab === "overview",
    },
    {
      label: "Users",
      href: `${APP_ROUTES.admin}?tab=users`,
      local: true,
      active: activeTab === "users",
    },
    {
      label: "Invitations",
      href: `${APP_ROUTES.admin}?tab=invitations`,
      local: true,
      active: activeTab === "invitations",
    },
    {
      label: "Manage templates",
      href: `${APP_ROUTES.admin}?tab=templates`,
      local: true,
      active: activeTab === "templates",
    },
    {
      label: "AI Usage",
      href: `${APP_ROUTES.admin}?tab=ai-usage`,
      active: activeTab === "ai-usage",
    },
    {
      label: "Audit Logs",
      href: `${APP_ROUTES.admin}?tab=audit-logs`,
      local: true,
      active: activeTab === "audit-logs",
    },
  ];

  return (
    <>
      <TabNav
        items={items}
        aria-label="Administration sections"
        className="print:hidden"
      />
      {activeTab === "users" && <AdminUsersTab />}
      {activeTab === "invitations" && <AdminInvitationsTab />}
      {activeTab === "templates" && <TeamCaseTemplates />}
      {activeTab === "overview" || activeTab === "ai-usage" ? children : null}
      {activeTab === "audit-logs" && (
        <>
          <TabNav local aria-label="Audit log views" items={[
            { label: "All events", href: "/admin?tab=audit-logs", active: !showTemplateActivity },
            { label: "Template Activity", href: "/admin?tab=audit-logs&view=templates", active: showTemplateActivity },
          ]} />
          {showTemplateActivity ? <QaTemplateActivity /> : <AdminAuditLogsTab />}
        </>
      )}
    </>
  );
}
