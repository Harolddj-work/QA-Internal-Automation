import Link from "next/link";
import { Badge } from "@/shared/components/ui/badge";
import type { CaseRunCertification } from "@/modules/test-cases/services/qa-case-certification";

export function QaCaseCertificationLink({ projectId, certification }: {
  projectId: string;
  certification: CaseRunCertification;
}) {
  const { version, runId, acceptedWithException } = certification;
  return (
    <Link href={`/projects/${projectId}/runs/${runId}`} title={`Open run ${runId}`} className="rounded-full hover:underline">
      <Badge variant={acceptedWithException ? "gold" : "emerald"}>
        {acceptedWithException ? "Accepted with exception" : "Certified"} in run {runId.slice(0, 8)} · v{version}
      </Badge>
    </Link>
  );
}
