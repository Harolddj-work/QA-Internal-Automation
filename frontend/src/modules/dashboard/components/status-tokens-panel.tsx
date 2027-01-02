import { Layers } from "lucide-react";
import { Badge, StatusBadge } from "@/shared/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";

export function StatusTokensPanel() {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Layers
              className="h-4 w-4 text-[var(--primary)]"
              aria-hidden="true"
            />
            Test Status Guide
          </CardTitle>
          <Badge variant="muted">Status Reference</Badge>
        </div>
        <CardDescription>
          Reference for the test-case outcomes and run states used across
          Execution History and future test reports.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2.5">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Test Outcomes
          </p>
          <div className="flex flex-wrap gap-2">
            <StatusBadge status="PASS" />
            <StatusBadge status="FAIL" />
            <StatusBadge status="FLAKY" />
            <StatusBadge status="CANNOT_RUN" />
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Individual tests report Pass, Fail, Flaky (varied across retries),
            or Cannot Run when blocked by missing preconditions.
          </p>
        </div>

        <div className="space-y-2.5">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Run States
          </p>
          <div className="flex flex-wrap gap-2">
            <StatusBadge status="QUEUED" />
            <StatusBadge status="RUNNING" />
            <StatusBadge status="COMPLETED" />
            <StatusBadge status="FAILED" />
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Run states reflect the overall execution lifecycle independently of
            whether every individual test passed.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
