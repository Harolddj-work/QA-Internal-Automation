import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { ChangePasswordForm } from "@/features/auth/change-password-form";
import { AppearanceSettings } from "@/features/settings/appearance-settings";
import { ChangeUsernameForm } from "@/features/settings/change-username-form";
import { requireUser } from "@/lib/supabase/require-user";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { qaRoles, qaRoleLabels } from "@/services/projects/qa-workflow";

export const metadata: Metadata = {
  title: "Settings",
};

export default async function SettingsPage() {
  const { profile } = await requireUser();
  const supabase = await createSupabaseServerClient();
  const { data: qaRole } = await supabase.rpc("qa_role");
  const displayedRole = qaRoles.find(role => role === qaRole);

  return (
    <PageContainer className="space-y-8">
      <PageHeader title="Settings" />
      <Card>
        <CardHeader><CardTitle>Account Details</CardTitle></CardHeader>
        <CardContent><dl className="grid gap-4 text-sm sm:grid-cols-2">
          <div><dt className="text-muted-foreground">Email</dt><dd className="mt-1 break-all font-medium">{profile.email}</dd></div>
          <div><dt className="text-muted-foreground">QA role</dt><dd className="mt-1 font-medium">{displayedRole ? qaRoleLabels[displayedRole] : "Unavailable"}</dd></div>
          {profile.role === "admin" && <div><dt className="text-muted-foreground">System role</dt><dd className="mt-1 font-medium">Admin</dd></div>}
        </dl><div className="mt-6 border-t pt-5"><ChangeUsernameForm key={profile.id} userId={profile.id} displayName={profile.display_name} /></div></CardContent>
      </Card>
      <AppearanceSettings />
      <section id="change-password" tabIndex={-1} aria-label="Change password" className="scroll-mt-24">
        <ChangePasswordForm />
      </section>
    </PageContainer>
  );
}
