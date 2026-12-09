import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { WorkbookUploadWorkbench } from "@/features/upload/workbook-upload-workbench";
import { APP_ROUTES } from "@/lib/constants";
import { requireUser } from "@/lib/supabase/require-user";

export const metadata: Metadata = {
  title: "Upload Workbook",
};

export default async function UploadPage() {
  await requireUser();

  return (
    <PageContainer className="space-y-8">
      <PageHeader
        title="Upload Test Cases"
        description="Import your Excel or CSV workbook, review readiness and validation details, and prepare eligible cases for browser testing."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link href={APP_ROUTES.dashboard}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Dashboard
            </Link>
          </Button>
        }
      />

      <WorkbookUploadWorkbench />
    </PageContainer>
  );
}
