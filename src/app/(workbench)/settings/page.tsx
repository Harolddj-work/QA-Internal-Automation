import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { ChangePasswordForm } from "@/features/auth/change-password-form";
import { AppearanceSettings } from "@/features/settings/appearance-settings";
import { ChangeUsernameForm } from "@/features/settings/change-username-form";
import { requireUser } from "@/lib/supabase/require-user";

export const metadata: Metadata = {
  title: "Settings",
};

export default async function SettingsPage() {
  const { profile } = await requireUser();

  return (
    <PageContainer className="space-y-8">
      <PageHeader title="Settings" />
      <AppearanceSettings />
      <section id="change-password" tabIndex={-1} aria-label="Change password" className="scroll-mt-24">
        <ChangePasswordForm />
      </section>
      <ChangeUsernameForm key={profile.id} userId={profile.id} displayName={profile.display_name} />
    </PageContainer>
  );
}
