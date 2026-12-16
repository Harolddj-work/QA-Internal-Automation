import { TabNav, type TabNavItem } from "@/shared/components/ui/tabs";
import { APP_ROUTES } from "@/shared/constants/constants";

export type AdminTab =
  | "overview"
  | "users"
  | "invitations"
  | "templates"
  | "ai-usage"
  | "audit-logs";

export function readAdminTab(value: string | string[] | undefined): AdminTab {
  if (
    value === "users" ||
    value === "invitations" ||
    value === "templates" ||
    value === "ai-usage" ||
    value === "audit-logs"
  ) {
    return value;
  }
  return "overview";
}

export function AdminWorkspaceTabs({ activeTab }: { activeTab: AdminTab }) {
  const items: TabNavItem[] = [
    {
      label: "Overview",
      href: APP_ROUTES.admin,
      active: activeTab === "overview",
    },
    {
      label: "Users",
      href: `${APP_ROUTES.admin}?tab=users`,
      active: activeTab === "users",
    },
    {
      label: "Invitations",
      href: `${APP_ROUTES.admin}?tab=invitations`,
      active: activeTab === "invitations",
    },
    {
      label: "Manage templates",
      href: `${APP_ROUTES.admin}?tab=templates`,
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
      active: activeTab === "audit-logs",
    },
  ];

  return (
    <TabNav
      items={items}
      aria-label="Administration sections"
      className="print:hidden"
    />
  );
}
