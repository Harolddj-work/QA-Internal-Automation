import { redirect } from "next/navigation";
import { APP_ROUTES } from "@/shared/constants/constants";

export default function HistoryPage() {
  redirect(APP_ROUTES.projects);
}
