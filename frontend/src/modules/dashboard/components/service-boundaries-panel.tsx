import { CheckCircle2, Clock, Sparkles } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";

const AVAILABLE_NOW: readonly string[] = [
  "Upload CSV, XLSX, or XLS test workbooks locally in the browser.",
  "Detect header rows, map columns, and inspect validation readiness.",
  "Search, filter, sort, and explore Execution History with optional simulated demo runs.",
  "Preview the workspace Sign-In interface ready for backend authentication.",
] as const;

const PLANNED_NEXT: readonly string[] = [
  "Automated Playwright browser execution against the configured target website.",
  "Configurable target-site browser authentication and session handling.",
  "Exporting completed run observations back into an Excel results workbook.",
] as const;

export function ServiceBoundariesPanel() {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles
              className="h-4 w-4 text-[var(--primary)]"
              aria-hidden="true"
            />
            Feature Availability
          </CardTitle>
          <Badge variant="emerald">Workspace Scope</Badge>
        </div>
        <CardDescription>
          Summary of capabilities you can use right now and upcoming automation
          features.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Available Now
          </p>
          <ul className="space-y-2">
            {AVAILABLE_NOW.map((item) => (
              <li
                key={item}
                className="flex items-start gap-2 text-xs leading-relaxed text-[var(--text-secondary)]"
              >
                <CheckCircle2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-pass-fg)]"
                  aria-hidden="true"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-2 border-t border-[var(--border-subtle)]/70 pt-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Planned Next
          </p>
          <ul className="space-y-2">
            {PLANNED_NEXT.map((item) => (
              <li
                key={item}
                className="flex items-start gap-2 text-xs leading-relaxed text-[var(--text-secondary)]"
              >
                <Clock
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                  aria-hidden="true"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
