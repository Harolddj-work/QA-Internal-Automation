import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/shared/components/layout/page-container";
import { ChangePasswordForm } from "@/modules/auth/components/change-password-form";
import { AppearanceSettings } from "@/modules/auth/components/appearance-settings";
import { ChangeUsernameForm } from "@/modules/auth/components/change-username-form";
import { requireUser } from "@/infrastructure/supabase/require-user";
import { createSupabaseServerClient } from "@/infrastructure/supabase/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { qaRoles, qaRoleLabels } from "@/modules/reviews/services/qa-workflow";

export const metadata: Metadata = {
  title: "Settings",
};

export default async function SettingsPage() {
  const { profile } = await requireUser();
  const supabase = await createSupabaseServerClient();
  const { data: qaRole } = await supabase.rpc("qa_role");
  const displayedRole = qaRoles.find(role => role === qaRole);

  return (
    <PageContainer width="narrow" className="space-y-6">
      <PageHeader
        title="Settings"
        description="Manage your account details, display theme, and password."
      />
      <Card>
        <CardHeader><CardTitle>Account Details</CardTitle></CardHeader>
        <CardContent><dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div><dt className="text-[var(--text-secondary)]">Email</dt><dd className="mt-1 break-all font-medium">{profile.email}</dd></div>
          <div><dt className="text-[var(--text-secondary)]">QA role</dt><dd className="mt-1 font-medium">{displayedRole ? qaRoleLabels[displayedRole] : "Unavailable"}</dd></div>
          {profile.role === "admin" && <div><dt className="text-[var(--text-secondary)]">System role</dt><dd className="mt-1 font-medium">Admin</dd></div>}
        </dl><div className="mt-6 border-t border-[var(--border-subtle)] pt-5"><ChangeUsernameForm key={profile.id} userId={profile.id} displayName={profile.display_name} /></div></CardContent>
      </Card>
      <AppearanceSettings />
      <section id="change-password" tabIndex={-1} aria-label="Change password" className="scroll-mt-24">
        <ChangePasswordForm />
      </section>
    </PageContainer>
  );
}
