import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SetPasswordForm } from "@/modules/auth/components/set-password-form";
import { APP_ROUTES } from "@/shared/constants/constants";
import { hasPasswordSetupSession } from "@/infrastructure/supabase/password-setup-session";
import { requireUser } from "@/infrastructure/supabase/require-user";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Set Password",
};

export default async function SetPasswordPage() {
  const authContext = await requireUser({ allowPasswordSetup: true });
  if (!authContext.mustChangePassword && !(await hasPasswordSetupSession())) {
    redirect(APP_ROUTES.settings);
  }

  return (
    <SetPasswordForm
      accountEmail={authContext.profile.email}
      displayName={authContext.profile.display_name}
      assignedRole={authContext.profile.role}
      requiresChange={authContext.mustChangePassword}
    />
  );
}
