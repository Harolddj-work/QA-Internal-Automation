"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { outcomeLabels, outcomeStatuses, qaRequest, reviewStatusLabels, type QaReview } from "@/services/projects/qa-workflow";

export function QaReviewDetails({ review, canClaim, canReview, canCertify }: { review: QaReview; canClaim: boolean; canReview: boolean; canCertify: boolean }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [waivers, setWaivers] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const projectReview = review.root_run_id === null;
  const exceptional = review.snapshot.filter(row => row.status === "FLAKY" || row.status === "SKIPPED" || (projectReview && row.status === "NOT_RUN"));
  const notRun = exceptional.filter(row => row.status === "NOT_RUN").length;
  const hasBlockingCases = projectReview && review.snapshot.some(row => !["PASS", "FLAKY", "SKIPPED", "NOT_RUN"].includes(row.status));
  const handoffNoteTopics = [notRun > 0 && "unrun cases", exceptional.length > notRun && "flaky or skipped cases"].filter(Boolean).join(" and ");
  const certified = review.status === "certified" || review.status === "certified_with_exceptions";
  const displayedStatuses = projectReview ? [...outcomeStatuses, "NOT_RUN" as const] : outcomeStatuses;
  const label = (status: QaReview["snapshot"][number]["status"]) => status === "NOT_RUN" ? "Not yet tested" : outcomeLabels[status];

  async function decide(action: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await qaRequest("/api/qa/reviews", { action, id: review.id, note, waivers });
      if (action === "approve") setNotice(exceptional.length ? "Sent to QA Manager to review the exceptions." : "Sent to QA Manager for certification.");
      if (action === "release") setNotice(exceptional.length ? "Certification with exceptions released." : "Certification released.");
      setNote("");
      setWaivers({});
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update the review.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-5 print:text-black" data-qa-print-report>
    <Card><CardHeader><CardTitle>{reviewStatusLabels[review.status] ?? review.status}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>Submitted {new Date(review.submitted_at).toLocaleString()} · {review.snapshot.length} cases</p>
        {review.submission_note && <p className="whitespace-pre-wrap">Submission notes · {review.submission_note}</p>}
        {review.reviewed_at && <p>Senior decision recorded {new Date(review.reviewed_at).toLocaleString()}</p>}
        {review.review_note && <p className="whitespace-pre-wrap">Senior review notes · {review.review_note}</p>}
        {certified && review.certified_at && <p>Released by {review.manager_name} on {new Date(review.certified_at).toLocaleString()}</p>}
        {review.decision_note && <p className="whitespace-pre-wrap">Manager decision notes · {review.decision_note}</p>}
        <Button className="print:hidden" variant="outline" onClick={() => window.print()}>Print or Save PDF</Button>
      </CardContent>
    </Card>
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {displayedStatuses.map(status => <div className="rounded-md border p-3" key={status}><dt className="text-sm">{label(status)}</dt><dd className="font-semibold">{review.snapshot.filter(row => row.status === status).length}</dd></div>)}
    </dl>
    <section aria-label="Reviewed test results" className="overflow-x-auto rounded-md border">
      <table className="w-full text-left text-sm"><thead className="border-b"><tr><th scope="col" className="p-3">Case</th><th scope="col" className="p-3">Version</th><th scope="col" className="p-3">Outcome</th><th scope="col" className="p-3">Evidence and Exceptions</th></tr></thead>
      <tbody className="divide-y">{review.snapshot.map(row => <tr key={row.caseId}>
        <td className="p-3">{row.key} · {row.title}</td><td className="p-3">{row.version}</td><td className="p-3">{label(row.status)}</td>
        <td className="p-3">{row.runId ? <><Link className="underline print:hidden" href={`/projects/${review.project_id}/runs/${row.runId}`}>View Run Evidence</Link>
          <span className="hidden print:inline">{row.runId}</span></> : <span className="text-muted-foreground">No run evidence</span>}
          {review.exceptions[row.caseId] && <p className="mt-1 whitespace-pre-wrap">{review.exceptions[row.caseId]}</p>}
        </td>
      </tr>)}</tbody></table>
    </section>
    {notice && <p role="status" className="text-sm print:hidden">{notice}</p>}
    {(canClaim || canReview || canCertify) && <Card className="print:hidden"><CardHeader><CardTitle>Review Actions</CardTitle></CardHeader><CardContent className="space-y-3">
      {error && <p role="alert" className="text-red-500">{error}</p>}
      {canClaim && <Button disabled={busy} onClick={() => void decide("claim")}>Claim Review</Button>}
      {canReview && hasBlockingCases && <p className="rounded-md border p-3 text-sm">Return the project to QA to resolve failed, blocked, or errored cases before sending it to QA Manager.</p>}
      {canReview && !hasBlockingCases && notRun > 0 && <p className="rounded-md border p-3 text-sm">
        {notRun} {notRun === 1 ? "case has" : "cases have"} yet to run. Add a note to send the project to QA Manager for review.
      </p>}
      {canCertify && hasBlockingCases && <p className="rounded-md border p-3 text-sm">Return the project to QA to resolve failed, blocked, or errored cases before certification.</p>}
      {canCertify && !hasBlockingCases && exceptional.length > 0 && <p className="rounded-md border p-3 text-sm">
        Give a reason for each exception before releasing certification. The report will show each case’s recorded outcome and your reason.
      </p>}
      {(canReview || canCertify) && <label className="block space-y-1 text-sm">
        {canReview && !hasBlockingCases && exceptional.length > 0
          ? `Decision notes (explain the ${handoffNoteTopics} for QA Manager, or give a reason for returning to QA)`
          : "Decision notes (required when returning to QA)"}
        <textarea className="w-full rounded border bg-background p-2" rows={3} value={note} maxLength={2000} onChange={event => setNote(event.target.value)} />
      </label>}
      {canCertify && !hasBlockingCases && exceptional.map(row => <label className="block space-y-1 text-sm" key={row.caseId}>Exception reason for {row.key} ({label(row.status)})
        <textarea className="w-full rounded border bg-background p-2" rows={2} value={waivers[row.caseId] ?? ""} maxLength={1000}
          onChange={event => setWaivers(current => ({ ...current, [row.caseId]: event.target.value }))} />
      </label>)}
      <div className="flex flex-wrap gap-2">
        {canReview && <><Button disabled={busy || Boolean(notice) || hasBlockingCases || (exceptional.length > 0 && !note.trim())} onClick={() => void decide("approve")}>Send to QA Manager</Button>
          <Button disabled={busy || !note.trim()} variant="outline" onClick={() => void decide("senior_return")}>Return to QA</Button></>}
        {canCertify && <><Button disabled={busy || Boolean(notice) || hasBlockingCases || exceptional.some(row => !waivers[row.caseId]?.trim())} onClick={() => void decide("release")}>
          {exceptional.length ? "Release Certification with Exceptions" : "Release Certification"}</Button>
          <Button disabled={busy || !note.trim()} variant="outline" onClick={() => void decide("manager_return")}>Return to QA</Button></>}
      </div>
    </CardContent></Card>}
  </div>;
}
