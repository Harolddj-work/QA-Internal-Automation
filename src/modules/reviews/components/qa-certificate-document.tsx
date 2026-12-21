"use client";

import { AlertCircle, Award, CheckCircle2, PenTool, ShieldAlert } from "lucide-react";
import { historyTimestamp } from "@/shared/components/layout/history-list";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import { cn } from "@/shared/utils/utils";
import { formatCredentialsForDisplay } from "@/infrastructure/security/qa-credentials";
import {
  formatMissingEvidenceField,
  type FailureEvidence,
  type RunEvidenceCoverageView,
} from "@/modules/automation/services/failure-evidence";
import {
  UNCLASSIFIED_CATEGORY,
  type FailureClassificationSummary,
} from "@/modules/automation/services/failure-classification";
import type { CertificateReadiness } from "@/modules/reviews/services/qa-signature";
import type { QaReview } from "@/modules/reviews/services/qa-workflow";

type SnapshotStatus = QaReview["snapshot"][number]["status"];

export interface CertificateOutcomeCount {
  status: SnapshotStatus;
  label: string;
  count: number;
}

export interface QaCertificateDocumentProps {
  projectName: string;
  review: QaReview;
  statusLabel: string;
  submittedByName?: string | null;
  reviewerName?: string | null;
  readiness: CertificateReadiness;
  outcomeCounts: CertificateOutcomeCount[];
  failureClassificationSummary: FailureClassificationSummary;
  showCertifiedLegacyNote: boolean;
  openCoverage?: RunEvidenceCoverageView | null;
  failureEvidenceByKey: Record<string, FailureEvidence>;
  printContainerRef: React.RefObject<HTMLElement | null>;
}

/**
 * Ensures the Concentrix logo and all signature PNGs inside the printable
 * certificate have finished loading and decoding before calling window.print().
 */
export async function waitForCertificateImages(
  container: HTMLElement | null,
): Promise<{ ok: boolean; error?: string }> {
  if (!container) {
    return { ok: true };
  }
  const images = Array.from(container.querySelectorAll("img"));
  if (images.length === 0) {
    return { ok: true };
  }

  for (const img of images) {
    const isSignature = img.dataset.certSignature === "true";
    try {
      if (!img.complete) {
        await new Promise<void>((resolve, reject) => {
          const onLoad = () => {
            img.removeEventListener("load", onLoad);
            img.removeEventListener("error", onError);
            resolve();
          };
          const onError = () => {
            img.removeEventListener("load", onLoad);
            img.removeEventListener("error", onError);
            reject(new Error("Image failed to load."));
          };
          img.addEventListener("load", onLoad);
          img.addEventListener("error", onError);
        });
      }
      if (img.naturalWidth === 0) {
        throw new Error("Image decoded with zero width.");
      }
      if (typeof img.decode === "function") {
        await img.decode();
      }
    } catch {
      if (isSignature) {
        return {
          ok: false,
          error:
            "One or more electronic signature images could not be decoded for printing. Refresh the page and retry.",
        };
      }
    }
  }

  return { ok: true };
}

/**
 * Owns both:
 * 1. On-screen Electronic Approval Signatures & Certificate Readiness preview.
 * 2. Formal A4 printable QA Certification (rendered in print/PDF output).
 *
 * Uses immutable approval-time signature snapshots only — never substitutes
 * current profile signatures and never renders a 3rd signature block.
 */
export function QaCertificateDocument({
  projectName,
  review,
  statusLabel,
  submittedByName,
  reviewerName,
  readiness,
  outcomeCounts,
  failureClassificationSummary,
  showCertifiedLegacyNote,
  openCoverage,
  failureEvidenceByKey,
  printContainerRef,
}: QaCertificateDocumentProps) {
  const projectReview = review.root_run_id === null;
  const certified =
    review.status === "certified" ||
    review.status === "certified_with_exceptions";
  const certificateId = `CERT-${review.id.slice(0, 8).toUpperCase()}`;
  const labelForStatus = (status: SnapshotStatus) =>
    outcomeCounts.find((entry) => entry.status === status)?.label ?? status;

  const showOnScreenCard =
    review.status === "approved" || certified;

  return (
    <>
      {/* =====================================================================
          ON-SCREEN CERTIFICATE PREVIEW & SIGNATURES (Hidden in Print / PDF)
         ===================================================================== */}
      {showOnScreenCard ? (
        <Card className="print:hidden">
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                {readiness.status === "certified_signed" ? (
                  <Award className="h-4 w-4 text-[var(--gold-primary)]" aria-hidden="true" />
                ) : (
                  <PenTool className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
                )}
                Electronic Approval Signatures
              </CardTitle>
              <p className="text-xs text-[var(--text-secondary)]">
                {certified
                  ? `Certificate Ref: ${certificateId} · Immutable approval-time sign-off records`
                  : "QA Senior sign-off recorded · Awaiting final QA Manager certification"}
              </p>
            </div>
            {readiness.status === "certified_signed" ? (
              <Badge variant="emerald" className="inline-flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                Verified &amp; Signed
              </Badge>
            ) : readiness.status === "legacy_unsigned" ? (
              <Badge variant="gold">Legacy unsigned record</Badge>
            ) : readiness.status === "incomplete_signatures" ? (
              <Badge variant="gold">Missing signature</Badge>
            ) : (
              <Badge variant="muted">Preliminary</Badge>
            )}
          </CardHeader>

          <CardContent className="space-y-4">
            {readiness.status === "incomplete_signatures" && readiness.message ? (
              <Alert variant="destructive" role="alert">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>{readiness.message}</AlertDescription>
              </Alert>
            ) : readiness.status === "legacy_unsigned" && readiness.message ? (
              <Alert variant="warning" role="status">
                <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>{readiness.message}</AlertDescription>
              </Alert>
            ) : null}

            {/* Exactly two side-by-side formal signature blocks */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  Reviewed and Approved
                </p>
                {readiness.senior ? (
                  <div className="flex h-24 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-white p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={readiness.senior.signature_data}
                      alt={`QA Senior signature by ${readiness.senior.signer_name}`}
                      className="max-h-20 max-w-full object-contain"
                    />
                  </div>
                ) : (
                  <p className="flex h-24 items-center justify-center rounded-lg border border-dashed border-[var(--border-subtle)] px-3 text-center text-xs text-[var(--text-muted)]">
                    {certified
                      ? "Legacy approval — electronic signature not recorded"
                      : "QA Senior signature pending"}
                  </p>
                )}
                <div className="space-y-0.5 text-xs text-[var(--text-secondary)]">
                  <p className="font-semibold text-[var(--text-primary)]">
                    {readiness.senior?.signer_name ?? reviewerName ?? "Unavailable"}
                  </p>
                  <p>
                    QA Senior
                    {readiness.senior?.signed_at
                      ? ` · ${historyTimestamp(readiness.senior.signed_at)} UTC`
                      : review.reviewed_at
                        ? ` · ${historyTimestamp(review.reviewed_at)} UTC`
                        : ""}
                  </p>
                </div>
              </div>

              {certified ? (
                <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-secondary)]/25 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                    Final Certification
                  </p>
                  {readiness.manager ? (
                    <div className="flex h-24 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-white p-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={readiness.manager.signature_data}
                        alt={`QA Manager signature by ${readiness.manager.signer_name}`}
                        className="max-h-20 max-w-full object-contain"
                      />
                    </div>
                  ) : (
                    <p className="flex h-24 items-center justify-center rounded-lg border border-dashed border-[var(--border-subtle)] px-3 text-center text-xs text-[var(--text-muted)]">
                      {readiness.status === "legacy_unsigned"
                        ? "Legacy certification — electronic signature not recorded"
                        : "QA Manager signature missing or invalid"}
                    </p>
                  )}
                  <div className="space-y-0.5 text-xs text-[var(--text-secondary)]">
                    <p className="font-semibold text-[var(--text-primary)]">
                      {readiness.manager?.signer_name ?? review.manager_name ?? "Unavailable"}
                    </p>
                    <p>
                      QA Manager
                      {readiness.manager?.signed_at
                        ? ` · ${historyTimestamp(readiness.manager.signed_at)} UTC`
                        : review.certified_at
                          ? ` · ${historyTimestamp(review.certified_at)} UTC`
                          : ""}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5 rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Final Certification
                  </p>
                  <p className="flex h-24 items-center justify-center rounded-lg px-3 text-center text-xs text-[var(--text-muted)]">
                    Awaiting QA Manager final certification and sign-off
                  </p>
                  <div className="space-y-0.5 text-xs text-[var(--text-muted)]">
                    <p className="font-medium text-[var(--text-secondary)]">Pending</p>
                    <p>QA Manager</p>
                  </div>
                </div>
              )}
            </div>

            {/* Submitting QA Acknowledgment (separate from formal signatories) */}
            {submittedByName ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)]/70 bg-[var(--surface-primary)] px-3.5 py-2.5 text-xs">
                <span className="text-[var(--text-secondary)]">
                  Prepared and submitted by{" "}
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {submittedByName}
                  </strong>{" "}
                  (QA Contributor)
                </span>
                <span className="tabular-nums text-[var(--text-muted)]">
                  {historyTimestamp(review.submitted_at)} UTC
                </span>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* =====================================================================
          FORMAL PRINTABLE A4 QA CERTIFICATION (Print Preview & Saved PDF)
         ===================================================================== */}
      <article
        ref={printContainerRef}
        className="hidden print:block qa-cert-document"
      >
        {/* Official Concentrix Header */}
        <header className="qa-cert-header print-avoid-break">
          <div className="qa-cert-brand-row">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/brand/concentrix-logo.png"
              alt="Concentrix"
              width={533}
              height={97}
              loading="eager"
              decoding="sync"
              className="qa-cert-logo"
            />
            <span className="qa-cert-ref-pill">{certificateId}</span>
          </div>
          <div className="qa-cert-divider" />
          <div className="qa-cert-title-block">
            <h1 className="qa-cert-title">
              {readiness.status === "certified_signed"
                ? "QUALITY ASSURANCE CERTIFICATION"
                : readiness.status === "legacy_unsigned"
                  ? "QUALITY ASSURANCE CERTIFICATION (LEGACY UNSIGNED)"
                  : "PRELIMINARY QA REVIEW REPORT"}
            </h1>
            <p className="qa-cert-project">{projectName}</p>
          </div>
        </header>

        {readiness.status !== "certified_signed" ? (
          <div className="qa-cert-preliminary-banner print-avoid-break">
            {readiness.status === "legacy_unsigned"
              ? "Legacy record: This review was certified before electronic signature persistence was enabled. No signatures were fabricated or substituted."
              : "Preliminary report: Final QA Manager certification and dual electronic sign-offs are not complete."}
          </div>
        ) : null}

        {/* Certification Information */}
        <section className="qa-cert-section print-avoid-break">
          <h2 className="qa-cert-section-heading">Certification Information</h2>
          <dl className="qa-cert-info-grid">
            <div className="qa-cert-info-item">
              <dt>Certificate Identifier</dt>
              <dd>{certificateId}</dd>
            </div>
            <div className="qa-cert-info-item">
              <dt>Project Name</dt>
              <dd>{projectName}</dd>
            </div>
            <div className="qa-cert-info-item">
              <dt>Certification Scope</dt>
              <dd>
                {projectReview
                  ? "Project Certification"
                  : `Run Certification (Run ${review.root_run_id?.slice(0, 8)})`}
              </dd>
            </div>
            <div className="qa-cert-info-item">
              <dt>Certification Status</dt>
              <dd>{statusLabel}</dd>
            </div>
            <div className="qa-cert-info-item">
              <dt>Submission Date (UTC)</dt>
              <dd>{historyTimestamp(review.submitted_at)}</dd>
            </div>
            <div className="qa-cert-info-item">
              <dt>Total Test Cases Reviewed</dt>
              <dd>{review.snapshot.length}</dd>
            </div>
            {reviewerName ? (
              <div className="qa-cert-info-item">
                <dt>Assigned QA Senior</dt>
                <dd>{readiness.senior?.signer_name ?? reviewerName}</dd>
              </div>
            ) : null}
            {review.reviewed_at ? (
              <div className="qa-cert-info-item">
                <dt>Senior Approval Date (UTC)</dt>
                <dd>{historyTimestamp(readiness.senior?.signed_at ?? review.reviewed_at)}</dd>
              </div>
            ) : null}
            {certified && (readiness.manager?.signer_name ?? review.manager_name) ? (
              <div className="qa-cert-info-item">
                <dt>Certified By (QA Manager)</dt>
                <dd>{readiness.manager?.signer_name ?? review.manager_name}</dd>
              </div>
            ) : null}
            {certified && review.certified_at ? (
              <div className="qa-cert-info-item">
                <dt>Certification Date (UTC)</dt>
                <dd>{historyTimestamp(readiness.manager?.signed_at ?? review.certified_at)}</dd>
              </div>
            ) : null}
          </dl>

          {review.submission_note ? (
            <div className="qa-cert-note">
              <h3>Submission Notes</h3>
              <p>{review.submission_note}</p>
            </div>
          ) : null}
          {review.review_note ? (
            <div className="qa-cert-note">
              <h3>Senior QA Assessment</h3>
              <p>{review.review_note}</p>
            </div>
          ) : null}
          {review.decision_note ? (
            <div className="qa-cert-note">
              <h3>QA Manager Decision Notes</h3>
              <p>{review.decision_note}</p>
            </div>
          ) : null}
        </section>

        {/* Submitting QA Acknowledgment (separate from formal signatures) */}
        {submittedByName ? (
          <section className="qa-cert-section print-avoid-break">
            <h2 className="qa-cert-section-heading">Submitting QA Acknowledgment</h2>
            <div className="qa-cert-ack-box">
              <span>
                Test execution and report prepared by <strong>{submittedByName}</strong> (Submitting QA)
              </span>
              <span>Submitted {historyTimestamp(review.submitted_at)} UTC</span>
            </div>
          </section>
        ) : null}

        {/* Test Results Summary */}
        <section className="qa-cert-section print-avoid-break">
          <h2 className="qa-cert-section-heading">Test Results Summary</h2>
          <table className="qa-cert-summary-table">
            <thead>
              <tr>
                {outcomeCounts.map(({ status, label: statusText }) => (
                  <th key={status}>{statusText}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {outcomeCounts.map(({ status, count }) => (
                  <td key={status}>{count}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </section>

        {/* Failure Classification Breakdown */}
        {failureClassificationSummary.totalFailures > 0 ? (
          <section className="qa-cert-section print-avoid-break">
            <h2 className="qa-cert-section-heading">Failure Classification Breakdown</h2>
            {showCertifiedLegacyNote ? (
              <p className="qa-cert-muted">
                {failureClassificationSummary.totalFailures} non-passing{" "}
                {failureClassificationSummary.totalFailures === 1 ? "case was" : "cases were"}{" "}
                recorded in this snapshot. Historical failure categories are not frozen in legacy
                certification snapshots; post-certification edits are omitted to preserve integrity.
              </p>
            ) : (
              <table className="qa-cert-summary-table">
                <thead>
                  <tr>
                    {failureClassificationSummary.categories.map(({ category }) => (
                      <th key={category}>{category}</th>
                    ))}
                    <th>{UNCLASSIFIED_CATEGORY}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    {failureClassificationSummary.categories.map(({ category, count }) => (
                      <td key={category}>{count}</td>
                    ))}
                    <td>{failureClassificationSummary.unclassifiedCount}</td>
                  </tr>
                </tbody>
              </table>
            )}
          </section>
        ) : null}

        {/* Failure Evidence Summary (Open Reviews Only) */}
        {!certified && openCoverage?.state === "recorded" && failureClassificationSummary.totalFailures > 0 ? (
          <section className="qa-cert-section print-avoid-break">
            <h2 className="qa-cert-section-heading">
              Failure Evidence Summary ({openCoverage.completeEvidenceCount}/{openCoverage.totalFailures} Complete · {openCoverage.coveragePercent}% Coverage)
            </h2>
            <table className="qa-cert-cases-table">
              <thead>
                <tr>
                  <th style={{ width: "14%" }}>Test Case ID</th>
                  <th style={{ width: "14%" }}>Evidence</th>
                  <th style={{ width: "36%" }}>Failed Step</th>
                  <th style={{ width: "18%" }}>Env / Build</th>
                  <th style={{ width: "18%" }}>Missing</th>
                </tr>
              </thead>
              <tbody>
                {review.snapshot
                  .filter((row) => row.runId && failureEvidenceByKey[`${row.runId}:${row.caseId}`])
                  .map((row) => {
                    const ev = failureEvidenceByKey[`${row.runId}:${row.caseId}`]!;
                    return (
                      <tr key={row.caseId}>
                        <td>{row.key}</td>
                        <td>{ev.availability.complete ? "Complete" : "Incomplete"}</td>
                        <td>{ev.failedStep.description}</td>
                        <td>
                          {ev.environment ?? "Not set"} / {ev.applicationBuild ?? "Not set"}
                        </td>
                        <td>
                          {ev.availability.missingFields.length > 0
                            ? ev.availability.missingFields.map(formatMissingEvidenceField).join(", ")
                            : "None"}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </section>
        ) : null}

        {/* Reviewed / Certified Test Cases */}
        <section className="qa-cert-section">
          <h2 className="qa-cert-section-heading">
            {certified ? "Certified Test Cases" : "Reviewed Test Cases"}
          </h2>
          <table className="qa-cert-cases-table">
            <thead>
              <tr>
                <th style={{ width: "13%" }}>Test Case ID</th>
                <th style={{ width: "37%" }}>Test Case</th>
                <th style={{ width: "9%" }}>Version</th>
                <th style={{ width: "16%" }}>Outcome</th>
                <th style={{ width: "25%" }}>Evidence / Exceptions</th>
              </tr>
            </thead>
            <tbody>
              {review.snapshot.map((row) => {
                const exceptionNote = review.exceptions[row.caseId];
                return (
                  <tr key={row.caseId}>
                    <td className="qa-cert-case-id">{row.key}</td>
                    <td>{formatCredentialsForDisplay(row.title)}</td>
                    <td className="qa-cert-center">v{row.version}</td>
                    <td>
                      <span
                        className={cn(
                          "qa-cert-outcome",
                          row.status === "PASS" && "qa-cert-outcome-pass",
                          (row.status === "FAIL" || row.status === "ERROR") && "qa-cert-outcome-fail",
                          row.status === "FLAKY" && "qa-cert-outcome-warn",
                        )}
                      >
                        {labelForStatus(row.status)}
                      </span>
                    </td>
                    <td>
                      {row.runId ? (
                        <div className="qa-cert-run-ref">Run: {row.runId.slice(0, 8)}</div>
                      ) : (
                        <div className="qa-cert-muted">No run evidence</div>
                      )}
                      {exceptionNote ? <div className="qa-cert-exception">{exceptionNote}</div> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        {/* Exactly Two Side-by-Side Formal Signature Blocks */}
        <section className="qa-cert-section print-avoid-break">
          <h2 className="qa-cert-section-heading">Approval &amp; Certification Signatures</h2>
          <div className="qa-cert-signatures-grid">
            <div className="qa-cert-sig-box">
              <p className="qa-cert-sig-label">Reviewed and Approved</p>
              <div className="qa-cert-sig-frame">
                {readiness.senior ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    data-cert-signature="true"
                    src={readiness.senior.signature_data}
                    alt={`QA Senior signature by ${readiness.senior.signer_name}`}
                    loading="eager"
                    decoding="sync"
                    className="qa-cert-sig-img"
                  />
                ) : (
                  <span className="qa-cert-muted">
                    {certified ? "Legacy unsigned approval record" : "Pending QA Senior approval"}
                  </span>
                )}
              </div>
              <div className="qa-cert-sig-meta">
                <p className="qa-cert-sig-name">
                  {readiness.senior?.signer_name ?? reviewerName ?? "Pending"}
                </p>
                <p>QA Senior</p>
                <p>
                  Signed:{" "}
                  {readiness.senior?.signed_at
                    ? `${historyTimestamp(readiness.senior.signed_at)} UTC`
                    : review.reviewed_at
                      ? `${historyTimestamp(review.reviewed_at)} UTC`
                      : "Pending"}
                </p>
              </div>
            </div>

            <div className="qa-cert-sig-box">
              <p className="qa-cert-sig-label">Final Certification</p>
              <div className="qa-cert-sig-frame">
                {readiness.manager ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    data-cert-signature="true"
                    src={readiness.manager.signature_data}
                    alt={`QA Manager signature by ${readiness.manager.signer_name}`}
                    loading="eager"
                    decoding="sync"
                    className="qa-cert-sig-img"
                  />
                ) : (
                  <span className="qa-cert-muted">
                    {certified
                      ? "Legacy unsigned certification record"
                      : "Pending QA Manager certification"}
                  </span>
                )}
              </div>
              <div className="qa-cert-sig-meta">
                <p className="qa-cert-sig-name">
                  {readiness.manager?.signer_name ??
                    (certified ? review.manager_name : null) ??
                    "Pending"}
                </p>
                <p>QA Manager</p>
                <p>
                  Signed:{" "}
                  {readiness.manager?.signed_at
                    ? `${historyTimestamp(readiness.manager.signed_at)} UTC`
                    : certified && review.certified_at
                      ? `${historyTimestamp(review.certified_at)} UTC`
                      : "Pending"}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Restrained Footer */}
        <footer className="qa-cert-footer print-avoid-break">
          <span>{projectName}</span>
          <span>
            {certificateId} · {statusLabel}
          </span>
        </footer>
      </article>
    </>
  );
}
