import { redirect } from "next/navigation";
import { APP_ROUTES } from "@/lib/constants";

export default function UploadPage() {
  redirect(APP_ROUTES.projects);
}
