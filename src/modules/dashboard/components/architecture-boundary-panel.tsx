import { Info, Workflow } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";

const WORKFLOW_STEPS: readonly {
  step: number;
  title: string;
  description: string;
  availability?: string;
}[] = [
  {
    step: 1,
    title: "Upload your test cases",
    description:
      "Import a CSV or Excel workbook, confirm column mappings when needed, and review test-case readiness.",
    availability: "Available",
  },
  {
    step: 2,
    title: "Prepare browser execution",
    description:
      "Configure the target website and supported Playwright browser actions once execution is enabled.",
    availability: "Coming Soon",
  },
  {
    step: 3,
    title: "Review the results",
    description:
      "Inspect run summaries, test outcomes, and individual observations after automation runs complete.",
    availability: "Demo Preview",
  },
] as const;

export function ArchitectureBoundaryPanel() {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Workflow
              className="h-4 w-4 text-[var(--primary)]"
              aria-hidden="true"
            />
            How It Works
          </CardTitle>
          <Badge variant="emerald">3-Step QA Workflow</Badge>
        </div>
        <CardDescription>
          Prepare workbook test cases locally today, with automated browser
          execution and reporting following in upcoming releases.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <ol className="grid gap-4 md:grid-cols-3">
          {WORKFLOW_STEPS.map((item) => (
            <li
              key={item.step}
              className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/45 p-4"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[var(--nav-active-border)] bg-[var(--nav-active-bg)] text-xs font-semibold text-[var(--nav-active-fg)]">
                    {item.step}
                  </span>
                  {item.availability ? (
                    <Badge variant="muted" className="text-[11px]">
                      {item.availability}
                    </Badge>
                  ) : null}
                </div>
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  {item.title}
                </p>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  {item.description}
                </p>
              </div>
            </li>
          ))}
        </ol>

        <div className="flex items-start gap-2 rounded-lg border border-[var(--alert-emerald-border)] bg-[var(--alert-emerald-bg)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
          <Info
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--alert-emerald-icon)]"
            aria-hidden="true"
          />
          <span>
            Automated tests interact with the configured Zendesk web application
            through browser UI workflows rather than a Zendesk API integration.
            Live browser execution is not yet active.
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
