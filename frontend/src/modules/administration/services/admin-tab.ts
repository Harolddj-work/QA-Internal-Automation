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
