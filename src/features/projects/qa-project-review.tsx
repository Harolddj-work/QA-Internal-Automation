"use client";

import { useId, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { qaRequest, reviewStatusLabels, type QaProjectReviewEvent, type QaReviewCase } from "@/services/projects/qa-workflow";

const stages = ["QA", "QA Senior", "QA Manager", "Certified"];
const eventLabels: Record<string, string> = {
  "qa.review_submitted": "Submitted by", "qa.review_claim": "Review started by", "qa.review_approve": "Approved by",
  "qa.review_senior_return": "Returned by", "qa.review_manager_return": "Returned by", "qa.review_release": "Certified by",
  "qa.project_reviewer_changed": "Reviewer changed by",
};

export function QaProjectReview({ projectId, current, snapshot, assignee, seniors, candidates, events, canSubmit, canAssign, viewerId, children }: {
  projectId: string;
  current: { id: string; status: string; submitted_by: string | null } | null;
  snapshot: QaReviewCase[];
  assignee: string | null;
  seniors: { id: string; name: string }[];
  candidates: { id: string; name: string; email: string }[];
  events: QaProjectReviewEvent[];
  canSubmit: boolean;
  canAssign: boolean;
  viewerId: string;
  children?: ReactNode;
}) {
  const router = useRouter();
  const fieldId = useId();
  const [showSubmit, setShowSubmit] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState("");
  const [selectedSenior, setSelectedSenior] = useState(assignee ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const status = current?.status;
  const stage = status === "certified" || status === "certified_with_exceptions" ? 3 : status === "approved" ? 2 : status === "submitted" || status === "in_review" ? 1 : 0;
  const inProgress = stage === 1 || stage === 2;
  const notPassed = snapshot.filter(item => item.status !== "PASS").length;
  const notRun = snapshot.filter(item => item.status === "NOT_RUN").length;
  const assignedSenior = seniors.find(senior => senior.id === assignee);
  const seniorReviewOpen = stage === 1;
  const eligibleCandidates = candidates.filter(senior => !seniorReviewOpen || senior.id !== current?.submitted_by);
  const canSend = Boolean(assignedSenior && assignedSenior.id !== viewerId);
  const canSave = selectedSenior
    ? eligibleCandidates.some(senior => senior.id === selectedSenior) && (selectedSenior !== assignee || !assignedSenior)
    : Boolean(assignee && !seniorReviewOpen);

  const handoffReason = !assignedSenior
    ? "Assign an active QA Senior before sending this project for review."
    : "The person submitting the project needs a different QA Senior to review it.";

  async function act(action: "submit_project" | "assign_senior") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { id } = await qaRequest<{ id: string }>("/api/qa/reviews", action === "submit_project"
        ? { action, id: projectId, note, confirmIncomplete: confirmed }
        : { action, id: projectId, senior: selectedSenior || null });
      if (action === "submit_project") {
        setShowSubmit(false);
        router.push(`/projects/${projectId}/reviews/${id}`);
      } else {
        setNotice(selectedSenior ? "QA Senior assigned and project access saved." : "QA Senior assignment cleared.");
        router.refresh();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update the project review.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return <>
    <section id="project-review" className="scroll-mt-24 space-y-4" aria-label="Project review">
      <Card>
        <CardHeader><CardTitle>Project Progress</CardTitle></CardHeader>
        <CardContent className="space-y-5">
          <div>
            <p className="mb-2 text-sm font-medium">{status ? reviewStatusLabels[status] ?? stages[stage] : "QA testing"}</p>
            <progress className="block h-2 w-full accent-[var(--primary)]" max={3} value={stage} aria-label="Project review progress" aria-valuetext={stages[stage]} />
            <ol className="mt-2 grid grid-cols-4 gap-1 text-xs sm:text-sm">
              {stages.map((label, index) => <li key={label} aria-current={index === stage ? "step" : undefined}
                className={`${index <= stage ? "font-semibold" : "text-muted-foreground"} ${index === 0 ? "text-left" : index === 3 ? "text-right" : "text-center"}`}>{label}</li>)}
            </ol>
          </div>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-1 text-sm">
              <p>Assigned QA Senior <span className="font-medium">{assignedSenior?.name ?? (assignee ? "Unavailable" : "Unassigned")}</span></p>
              <p className="text-muted-foreground">{snapshot.length - notPassed} of {snapshot.length} active cases passed{notRun ? ` · ${notRun} not yet tested` : ""}.</p>
              {seniorReviewOpen && (!assignedSenior || assignedSenior.id === current?.submitted_by) &&
                <p className="mt-2 text-muted-foreground">{canAssign ? "Assign an active QA Senior to route this submission to their queue." : "Ask the project owner to assign an active QA Senior to this submission."}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {current && <Button asChild variant="outline"><Link href={`/projects/${projectId}/reviews/${current.id}`}>Open Project Review</Link></Button>}
            </div>
          </div>
          {canAssign && <form className="space-y-2" onSubmit={event => { event.preventDefault(); if (canSave && !busy) void act("assign_senior"); }}>
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0 space-y-1 text-sm"><label className="block" htmlFor={`${fieldId}-reviewer`}>Assign QA Senior</label>
                <select id={`${fieldId}-reviewer`} className="block h-10 max-w-full rounded-md border border-input bg-background px-3" value={selectedSenior}
                  aria-describedby={`${fieldId}-access-help`} onChange={event => setSelectedSenior(event.currentTarget.value)} disabled={busy}>
                  <option value="" disabled={seniorReviewOpen}>Unassigned</option>
                  {assignee && !eligibleCandidates.some(senior => senior.id === assignee) && <option disabled value={assignee}>Previously assigned QA Senior unavailable</option>}
                  {eligibleCandidates.map(senior => <option key={senior.id} value={senior.id}>
                    {senior.name === senior.email ? senior.name : `${senior.name} (${senior.email})`}
                  </option>)}
                </select>
              </div>
              <Button type="submit" variant="outline" disabled={busy || !canSave}>Save Reviewer</Button>
            </div>
            <p id={`${fieldId}-access-help`} className="text-sm text-muted-foreground">
              {eligibleCandidates.length ? "Saving gives the selected QA Senior access to this project and its evidence." : "No eligible QA Seniors are available. Ask an admin to check their role and account setup."}
            </p>
          </form>}
          {notice && <p role="status" className="text-sm">{notice}</p>}
          {error && !showSubmit && <p role="alert" className="text-sm text-red-500">{error}</p>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Review History</CardTitle></CardHeader>
        <CardContent>{events.length ? <ol className="divide-y text-sm">
          {events.map(event => <li className="space-y-1 py-3 first:pt-0 last:pb-0" key={event.id}>
            <div className="flex flex-wrap justify-between gap-2">
              <p><span className="font-semibold">{eventLabels[event.action] ?? "Updated by"}:</span> {event.actor}</p>
              <time className="text-muted-foreground" dateTime={event.created_at} suppressHydrationWarning>{new Date(event.created_at).toLocaleString()}</time>
            </div>
            {event.action === "qa.project_reviewer_changed" ? <p>Assigned QA Senior: {event.reason ?? "Unassigned"}</p>
              : event.reason && <p className="whitespace-pre-wrap"><span className="font-semibold">{event.action.endsWith("_return") ? "Reason" : "Notes"}:</span> {event.reason}</p>}
            {event.review_id && <Link className="underline" href={`/projects/${projectId}/reviews/${event.review_id}`}>View review</Link>}
          </li>)}
        </ol> : <p className="text-sm text-muted-foreground">No review activity yet.</p>}</CardContent>
      </Card>
    </section>
    {children}
    {canSubmit && !inProgress && <div className="flex flex-wrap items-center justify-end gap-3">
      {!canSend && <p id={`${fieldId}-handoff-reason`} className="text-sm text-muted-foreground">
        {handoffReason}{" "}
        {canAssign ? <a className="underline" href={`#${fieldId}-reviewer`}>Assign QA Senior</a> : "Ask the project owner to update the assignment."}
      </p>}
      <Button type="button" disabled={!canSend || !snapshot.length || busy} aria-describedby={!canSend ? `${fieldId}-handoff-reason` : undefined} onClick={() => {
        setConfirmed(false);
        setNote("");
        setError("");
        setShowSubmit(true);
      }}>Send Project to QA Senior</Button>
    </div>}
    <Dialog open={showSubmit} onOpenChange={open => { if (!busy) setShowSubmit(open); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Send the whole project to QA Senior?</DialogTitle>
          <DialogDescription>The review will include all {snapshot.length} active test cases and the latest results for their current versions.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); void act("submit_project"); }}>
          {notPassed > 0 && <label className="flex items-start gap-2 rounded-md border p-3 text-sm">
            <input className="mt-0.5" type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.currentTarget.checked)} required />
            <span>I want to send this project for review even though {notPassed} {notPassed === 1 ? "case has" : "cases have"} yet to pass.</span>
          </label>}
          <div className="space-y-1 text-sm"><label className="block" htmlFor={`${fieldId}-notes`}>Notes for QA Senior (optional)</label>
            <textarea id={`${fieldId}-notes`} className="block w-full rounded-md border bg-background p-2" value={note} onChange={event => setNote(event.currentTarget.value)} maxLength={2000} rows={3} />
          </div>
          {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
          <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setShowSubmit(false)}>Cancel</Button>
            <Button type="submit" disabled={!canSend || busy || (notPassed > 0 && !confirmed)}>{busy ? "Sending…" : "Send for Review"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
