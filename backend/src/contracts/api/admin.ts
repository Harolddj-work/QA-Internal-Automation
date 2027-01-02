import type { QaRole } from "../qa/contracts.ts";

export interface AdminAuditLogItem {
  id: string;
  actor_id: string | null;
  actor_email: string | null;
  actor_name: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  target_label: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AdminManagedUser {
  id: string;
  email: string;
  display_name: string | null;
  role: "user" | "admin";
  qa_role?: QaRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  email_confirmed: boolean;
  must_change_password?: boolean;
  invited_at: string | null;
  last_sign_in_at: string | null;
}
