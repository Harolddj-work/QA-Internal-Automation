import { redirect } from "next/navigation";
import { APP_ROUTES } from "@/lib/constants";
import { getVerifiedUserContext } from "@/lib/supabase/require-user";

export default async function RootPage() {
  const authContext = await getVerifiedUserContext();

  if (authContext.status === "authenticated") {
    redirect(APP_ROUTES.dashboard);
  }

  if (authContext.status === "inactive") {
    redirect(`${APP_ROUTES.login}?reason=account-disabled`);
  }

  if (authContext.status === "profile-missing") {
    redirect(`${APP_ROUTES.login}?reason=profile-missing`);
  }

  if (authContext.status === "error") {
    redirect(`${APP_ROUTES.login}?reason=profile-error`);
  }

  redirect(APP_ROUTES.login);
}
