"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { WorkflowScreenshotGallery } from "@/features/upload/workflow-screenshot-gallery";
import { workflowScreenshotPreviews } from "@/services/upload/automation-service";
import { formatCredentialsForDisplay } from "@/services/projects/qa-credentials";
import { failureCategories, outcomeLabels, outcomeStatuses, qaRequest, type QaResultCase, type QaRun } from "@/services/projects/qa-workflow";

export function QaRunDetails({ projectId, runId, canRun, canClassify }: { projectId: string; runId: string; canRun: boolean; canClassify: boolean }) {
  const router = useRouter();
  const url = `/api/qa/runs/${runId}`;
  const [run, setRun] = useState<QaRun | null>(null);
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [answered, setAnswered] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const value = await qaRequest<QaRun>(url);
        if (disposed) return;
        setRun(value);
        setPollError("");
        if (value.status !== "COMPLETED" && value.status !== "FAILED") timer = setTimeout(poll, 1500);
      } catch (cause) {
        if (disposed) return;
        setPollError(cause instanceof Error ? cause.message : "Unable to load the run.");
        timer = setTimeout(poll, 3500);
      }
    }
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [url]);

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to complete the action."); }
    finally { setBusy(false); }
  }

  if (!run) return <p role="status">{pollError || "Loading test run…"}</p>;
  const active = run.status === "QUEUED" || run.status === "RUNNING";
  const blocked = run.result?.cases.filter(item => item.status === "BLOCKED") ?? [];
  const challenge = run.challenge;
  const snapshots = new Map(run.selection.map(item => [item.caseId, item.content]));

  function respond(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!challenge) return;
    void act(async () => {
      await qaRequest(url, { action: "2fa", challengeId: challenge.challengeId, code });
      setAnswered(challenge.challengeId);
      setCode("");
    });
  }

  return <div className="space-y-6">
    {error && <p role="alert" className="text-red-500">{error}</p>}
    {pollError && <p role="status" className="text-sm text-muted-foreground">{pollError}</p>}
    <Card><CardHeader><CardTitle>{challenge ? "Waiting for 2FA" : run.status === "QUEUED" ? "Queued" : run.status === "RUNNING" ? "Running" : run.status === "COMPLETED" ? "Completed" : "Run failed"}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {run.parentRunId && <Link className="underline" href={`/projects/${projectId}/runs/${run.parentRunId}`}>Previous run</Link>}
        {active && <>
          <p role="status">{run.progress?.phaseLabel ?? "Waiting for a background worker"}</p>
          <progress className="w-full" max={100} value={run.progress?.percent ?? 0} aria-label="Run progress" />
          <p className="text-sm text-muted-foreground">{run.status === "QUEUED" ? "A queue worker connected to this Supabase project must pick up the run. If it stays queued, check that the worker is running." : "You can close this page and return from Project Activity."}</p>
        </>}
        {run.error && <p role="alert">{run.error}</p>}
        {challenge && (challenge.challengeId === answered ? <p role="status">Code submitted. Waiting for the worker.</p> : <form onSubmit={respond} className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">Verification code for {challenge.testCaseId}<Input type="password" autoComplete="one-time-code" value={code} required maxLength={64} onChange={event => setCode(event.target.value)} /></label>
          <Button type="submit" disabled={busy}>Submit Code</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void act(async () => {
            await qaRequest(url, { action: "2fa", challengeId: challenge.challengeId, cancel: true });
            setAnswered(challenge.challengeId);
            setCode("");
          })}>Cancel Challenge</Button>
          <p className="basis-full text-sm">Expires at {new Date(challenge.expiresAt).toLocaleTimeString()}.</p>
        </form>)}
        {run.result && <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><a href={`/api/automation/${runId}/workbook`}>Download Excel Results</a></Button>
          {canRun && run.result.counts.FAIL > 0 && <Button disabled={busy} onClick={() => void act(async () => {
            const { data } = await qaRequest<{ data: string }>(`/api/projects/${projectId}/qa`, { action: "run", previous: runId });
            router.push(`/projects/${projectId}/runs/${data}`);
          })}>Rerun Failed ({run.result.counts.FAIL})</Button>}
          {blocked.length > 0 && canRun && <Button asChild variant="outline"><Link href={`/projects/${projectId}/cases`}>Review Cases That Need Clarification</Link></Button>}
        </div>}
      </CardContent>
    </Card>
    {run.result && <>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {outcomeStatuses.map(status => <div className="rounded-md border p-3" key={status}><dt className="text-sm">{outcomeLabels[status]}</dt><dd className="text-xl font-semibold">{run.result?.counts[status] ?? 0}</dd></div>)}
      </dl>
      <div className="space-y-3">{run.result.cases.map(item => <ResultCase key={item.caseId} item={item} runId={runId}
        editUrl={canRun && item.status === "BLOCKED" ? `/projects/${projectId}/cases?edit=${item.caseId}` : undefined}
        input={snapshots.get(item.caseId)?.testData ?? ""} expected={snapshots.get(item.caseId)?.expected ?? ""}
        category={run.classifications[item.caseId]} onClassify={canClassify ? category => void act(async () => {
          await qaRequest(url, { action: "classify", caseId: item.caseId, category });
          setRun(current => current && ({ ...current, classifications: { ...current.classifications, [item.caseId]: category } }));
        }) : undefined} />)}</div>
    </>}
    {run.suite.some(item => item.runId !== runId) && <Card><CardHeader><CardTitle>Latest Suite Results</CardTitle></CardHeader><CardContent className="space-y-3">
      <p className="text-sm">{outcomeStatuses.map(status => `${run.suite.filter(item => item.status === status).length} ${outcomeLabels[status].toLowerCase()}`).join(" · ")}</p>
      <ul className="divide-y text-sm">{run.suite.map(item => <li key={item.caseId} className="flex flex-wrap justify-between gap-2 py-2">
        <span>{item.key} · {item.title} · v{item.version}</span>
        <Link className="underline" href={`/projects/${projectId}/runs/${item.runId}`}>{outcomeLabels[item.status]} · View evidence</Link>
      </li>)}</ul>
    </CardContent></Card>}
    {canRun && run.status === "COMPLETED" && <Button variant="outline" asChild><Link href={`/projects/${projectId}#project-review`}>Open Project Review</Link></Button>}
  </div>;
}

function ResultCase({ item, runId, input, expected, category, editUrl, onClassify }: { item: QaResultCase; runId: string; input: string; expected: string; category?: string | undefined; editUrl?: string | undefined; onClassify?: ((value: string) => void) | undefined }) {
  const screenshots = workflowScreenshotPreviews(runId, item.screenshots);
  return <details className="rounded-lg border p-4">
    <summary className="cursor-pointer font-medium">{item.key} · {item.title} · v{item.version} · {outcomeLabels[item.status]}</summary>
    <div className="mt-3 space-y-3 text-sm">
      <dl className="grid gap-3 md:grid-cols-3">
        <div><dt className="font-medium">Test input</dt><dd className="whitespace-pre-wrap break-words">{input ? formatCredentialsForDisplay(input) : "No test data supplied."}</dd></div>
        <div><dt className="font-medium">Expected result</dt><dd className="whitespace-pre-wrap break-words">{formatCredentialsForDisplay(expected)}</dd></div>
        <div><dt className="font-medium">Actual result</dt><dd className="whitespace-pre-wrap break-words">{formatCredentialsForDisplay(item.actualResult)}</dd></div>
      </dl>
      {item.remarks && <p>{formatCredentialsForDisplay(item.remarks)}</p>}
      {editUrl && <Link href={editUrl} className="underline">Edit Case Instructions</Link>}
      {item.status !== "PASS" && item.status !== "SKIPPED" && (onClassify ? <label className="block">Failure classification <select className="rounded border bg-background p-2" value={category ?? ""} onChange={event => onClassify(event.target.value)}>
        <option value="" disabled>Select category</option>{failureCategories.map(option => <option key={option}>{option}</option>)}
      </select></label> : category && <p>Failure classification · {category}</p>)}
      {item.attempts.map(attempt => <section className="rounded border p-3" key={attempt.attempt}>
        <h3 className="font-semibold">Attempt {attempt.attempt} · {attempt.status}</h3>
        <ul className="mt-2 list-inside list-disc space-y-1">
          {attempt.actions.map(action => <li key={`action-${action.index}`}>{action.detail}</li>)}
          {attempt.assertions.map(assertion => <li key={`assertion-${assertion.index}`}>{assertion.detail}
            {assertion.validation && <dl className="ml-5 space-y-1 text-muted-foreground"><div>Method · {assertion.validation.method}</div><div>Expected · {assertion.validation.expected}</div><div>Observed · {assertion.validation.observed || "No observation"}</div></dl>}
          </li>)}
          {attempt.errors.map((entry, index) => <li key={`error-${index}`}>{entry}</li>)}
        </ul>
        {screenshots.some(shot => shot.attempt === attempt.attempt) && <div className="mt-3">
          <WorkflowScreenshotGallery screenshots={screenshots.filter(shot => shot.attempt === attempt.attempt)} />
        </div>}
        {attempt.screenshotIssue && <p className="mt-2">{attempt.screenshotIssue}</p>}
      </section>)}
      {!item.attempts.length && <p>No browser attempt was made. See the reason above.</p>}
    </div>
  </details>;
}
