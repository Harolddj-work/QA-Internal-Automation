import type { Metadata } from "next";
import { SetPasswordForm } from "@/features/auth/set-password-form";
import { requireUser } from "@/lib/supabase/require-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Set Password",
};

export default async function SetPasswordPage() {
  const authContext = await requireUser();

  return (
    <SetPasswordForm
      accountEmail={authContext.profile.email}
      displayName={authContext.profile.display_name}
      assignedRole={authContext.profile.role}
    />
  );
}
