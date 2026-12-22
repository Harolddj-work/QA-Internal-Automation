"use client";

import type { RefObject } from "react";
import { cn } from "@/shared/utils/utils";
import { emptyComparisonMessage } from "@/modules/automation/services/run-comparison";
import {
  outcomeLabels,
  outcomeStatuses,
} from "@/modules/reviews/services/qa-workflow";
import {
  formatReportDuration,
  formatReportTimestampUtc,
  type RunReportModel,
} from "@/modules/automation/services/run-report";
import { conversationTurnLabels } from "../../../../apps/worker/src/qa/contracts";

export function QaRunPrintReport({
  report,
  printLogoRef,
}: {
  report: RunReportModel;
  printLogoRef: RefObject<HTMLImageElement | null>;
}) {
  const nonPassingCases = report.cases.filter(
    (item) => item.status !== "PASS" && item.status !== "SKIPPED",
  );
  const hasApiValidationCases = report.cases.some(
    (item) => item.apiValidation?.enabled,
  );
  const conversationCases = report.cases.filter((item) =>
    item.attempts.some((attempt) => attempt.turns && attempt.turns.length > 0),
  );
  const hasSuiteChain = report.suite.some(
    (item) => item.runId !== report.runId,
  );
  const comparison = report.comparison;

  return (
    <article className="hidden print:block qa-cert-document">
      {/* A. Official Concentrix Header */}
      <header className="qa-cert-header print-avoid-break">
        <div className="qa-cert-brand-row">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={printLogoRef}
            src="/brand/concentrix-logo.png"
            alt="Concentrix"
            width={533}
            height={97}
            loading="eager"
            decoding="sync"
            className="qa-cert-logo"
          />
        </div>
        <div className="qa-cert-divider" />
        <div className="qa-cert-title-block">
          <h1 className="qa-cert-title">TEST EXECUTION RUN REPORT</h1>
          <p className="qa-cert-project">{report.projectName}</p>
        </div>
      </header>

      {/* B. Run Information */}
      <section className="qa-cert-section print-avoid-break">
        <h2 className="qa-cert-section-heading">Run Information</h2>
        <dl className="qa-cert-info-grid">
          <div className="qa-cert-info-item">
            <dt>Project Name</dt>
            <dd>{report.projectName}</dd>
          </div>
          <div className="qa-cert-info-item">
            <dt>Run Status</dt>
            <dd>{report.runStatus}</dd>
          </div>
          <div className="qa-cert-info-item">
            <dt>Run ID</dt>
            <dd>{report.runId}</dd>
          </div>
          <div className="qa-cert-info-item">
            <dt>Pass Rate (Passed / Executed)</dt>
            <dd>
              {report.totals.passRatePercent.toFixed(1)}% ({report.totals.counts.PASS}{" "}
              of {report.totals.executedCases})
            </dd>
          </div>
          <div className="qa-cert-info-item">
            <dt>Started (UTC)</dt>
            <dd>{formatReportTimestampUtc(report.startedAt)}</dd>
          </div>
          <div className="qa-cert-info-item">
            <dt>Completed (UTC)</dt>
            <dd>{formatReportTimestampUtc(report.completedAt)}</dd>
          </div>
          <div className="qa-cert-info-item">
            <dt>Duration</dt>
            <dd>{formatReportDuration(report.durationMs)}</dd>
          </div>
          <div className="qa-cert-info-item">
            <dt>Total Test Cases</dt>
            <dd>{report.totals.totalCases}</dd>
          </div>
          {report.parentRunId ? (
            <div className="qa-cert-info-item">
              <dt>Previous Run Reference</dt>
              <dd>{report.parentRunId.slice(0, 8)}</dd>
            </div>
          ) : null}
          {report.rootRunId !== report.runId ? (
            <div className="qa-cert-info-item">
              <dt>Root Run Reference</dt>
              <dd>{report.rootRunId.slice(0, 8)}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      {/* B2. QA Certification Record (RPT-03) */}
      <section className="qa-cert-section print-avoid-break">
        <h2 className="qa-cert-section-heading">QA Certification</h2>
        {report.certification ? (
          <>
            <dl className="qa-cert-info-grid">
              <div className="qa-cert-info-item">
                <dt>Decision</dt>
                <dd>{report.certification.decisionLabel}</dd>
              </div>
              <div className="qa-cert-info-item">
                <dt>Certified By</dt>
                <dd>
                  {report.certification.certifiedByName ??
                    "Pending QA Manager decision"}
                </dd>
              </div>
              <div className="qa-cert-info-item">
                <dt>Certification Date (UTC)</dt>
                <dd>
                  {report.certification.certifiedAt
                    ? formatReportTimestampUtc(report.certification.certifiedAt)
                    : "Pending"}
                </dd>
              </div>
              <div className="qa-cert-info-item">
                <dt>Review Reference</dt>
                <dd>{report.certification.reviewId.slice(0, 8)}</dd>
              </div>
            </dl>
            {report.certification.decisionNote ? (
              <div className="qa-cert-note">
                <h3>Manager Decision Notes</h3>
                <p>{report.certification.decisionNote}</p>
              </div>
            ) : null}
          </>
        ) : (
          <p className="qa-cert-muted">
            No QA certification has been recorded against this run.
          </p>
        )}
      </section>

      {/* C. Outcome Summary */}
      <section className="qa-cert-section print-avoid-break">
        <h2 className="qa-cert-section-heading">Execution Totals</h2>
        <table className="qa-cert-summary-table">
          <thead>
            <tr>
              <th>Total</th>
              {outcomeStatuses.map((status) => (
                <th key={status}>{outcomeLabels[status]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{report.totals.totalCases}</td>
              {outcomeStatuses.map((status) => (
                <td key={status}>{report.totals.counts[status]}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </section>

      {/* D. Failure Classification Breakdown */}
      {report.failureBreakdown.length > 0 ? (
        <section className="qa-cert-section print-avoid-break">
          <h2 className="qa-cert-section-heading">
            Failure Classification Breakdown
          </h2>
          <table className="qa-cert-summary-table">
            <thead>
              <tr>
                {report.failureBreakdown.map((item) => (
                  <th key={item.category}>{item.category}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {report.failureBreakdown.map((item) => (
                  <td key={item.category}>{item.count}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </section>
      ) : null}

      {comparison && (
        <section className="qa-cert-section">
          <h2 className="qa-cert-section-heading">Previous Run Comparison</h2>
          <p className="qa-cert-run-ref">Previous run {comparison.previousRunId}</p>
          {comparison.rows.length > 0 ? (
            <table className="qa-cert-cases-table">
              <thead>
                <tr>
                  <th scope="col">Test case</th>
                  <th scope="col">Previous</th>
                  <th scope="col">Current</th>
                  <th scope="col">Category</th>
                </tr>
              </thead>
              <tbody>
                {comparison.rows.map((row) => (
                  <tr key={row.caseId}>
                    <td>{row.key} · {row.title}</td>
                    <td>{outcomeLabels[row.previousStatus]}</td>
                    <td>{outcomeLabels[row.status]}</td>
                    <td>{row.category}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>{emptyComparisonMessage(comparison)}</p>
          )}
        </section>
      )}

      {/* D2. QA Verdict Overrides (AIV-06) */}
      {report.overrides.length > 0 ? (
        <section className="qa-cert-section">
          <h2 className="qa-cert-section-heading">
            QA Verdict Overrides ({report.overrides.length})
          </h2>
          <table className="qa-cert-cases-table">
            <thead>
              <tr>
                <th style={{ width: "12%" }}>Case ID</th>
                <th style={{ width: "20%" }}>Test Case</th>
                <th style={{ width: "13%" }}>Original</th>
                <th style={{ width: "12%" }}>QA Override</th>
                <th style={{ width: "8%" }}>Score</th>
                <th style={{ width: "23%" }}>Override Reason</th>
                <th style={{ width: "12%" }}>Reviewer</th>
              </tr>
            </thead>
            <tbody>
              {report.overrides.map((entry) => (
                <tr key={entry.caseId}>
                  <td className="qa-cert-case-id">{entry.key}</td>
                  <td>{entry.title}</td>
                  <td>{entry.originalStatusLabel}</td>
                  <td>
                    <span
                      className={cn(
                        "qa-cert-outcome",
                        entry.overrideStatus === "PASS"
                          ? "qa-cert-outcome-pass"
                          : "qa-cert-outcome-fail",
                      )}
                    >
                      {entry.overrideStatusLabel}
                    </span>
                  </td>
                  <td className="qa-cert-center">
                    {entry.verdictScore !== null ? `${entry.verdictScore}%` : "—"}
                  </td>
                  <td className="qa-cert-evidence">{entry.reason}</td>
                  <td>
                    {entry.actorName}
                    <br />
                    <small>{formatReportTimestampUtc(entry.updatedAt)}</small>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {/* E. Complete Test Case Results Table (all cases, never truncated by pagination/filters) */}
      <section className="qa-cert-section">
        <h2 className="qa-cert-section-heading">
          Test Case Results ({report.cases.length})
        </h2>
        <table className="qa-cert-cases-table">
          <thead>
            <tr>
              <th style={{ width: "11%" }}>Case ID</th>
              <th style={{ width: "20%" }}>Test Case</th>
              <th style={{ width: "6%" }}>Ver</th>
              <th style={{ width: "10%" }}>Method</th>
              <th style={{ width: "10%" }}>Outcome</th>
              {hasApiValidationCases && (
                <th style={{ width: "14%" }}>API Validation (Beta)</th>
              )}
              <th style={{ width: "6%" }}>Tries</th>
              <th style={{ width: "10%" }}>Category</th>
              <th style={{ width: hasApiValidationCases ? "13%" : "27%" }}>Plain-Language Summary</th>
            </tr>
          </thead>
          <tbody>
            {report.cases.map((row) => (
              <tr key={row.caseId}>
                <td className="qa-cert-case-id">{row.key}</td>
                <td>{row.title}</td>
                <td className="qa-cert-center">v{row.version}</td>
                <td className="qa-cert-center">{row.matchingMethod || "—"}</td>
                <td>
                  <span
                    className={cn(
                      "qa-cert-outcome",
                      row.status === "PASS" && "qa-cert-outcome-pass",
                      (row.status === "FAIL" || row.status === "ERROR") &&
                        "qa-cert-outcome-fail",
                      (row.status === "FLAKY" ||
                        row.status === "BLOCKED" ||
                        row.status === "NEEDS_REVIEW") &&
                        "qa-cert-outcome-warn",
                    )}
                  >
                    {row.statusLabel}
                    {row.override ? " (Overridden)" : ""}
                  </span>
                </td>
                {hasApiValidationCases && (
                  <td>
                    {row.apiValidation?.enabled
                      ? `${row.apiValidation.status}${row.apiValidation.ticketId ? ` (#${row.apiValidation.ticketId})` : ""}`
                      : "—"}
                  </td>
                )}
                <td className="qa-cert-center">{row.attemptCount}</td>
                <td>
                  {row.classification ||
                    (row.status === "PASS" || row.status === "SKIPPED"
                      ? "—"
                      : "Unclassified")}
                </td>
                <td className="qa-cert-evidence">
                  {row.plainLanguageSummary || row.remarks || row.actualResult || "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* E2. Conversation Turn Log (AIV-01 & AIV-02) */}
      {conversationCases.length > 0 ? (
        <section className="qa-cert-section">
          <h2 className="qa-cert-section-heading">
            Conversation Turn Log ({conversationCases.length} case
            {conversationCases.length === 1 ? "" : "s"})
          </h2>
          <table className="qa-cert-cases-table">
            <thead>
              <tr>
                <th style={{ width: "10%" }}>Case</th>
                <th style={{ width: "7%" }}>Turn</th>
                <th style={{ width: "17%" }}>Input</th>
                <th style={{ width: "18%" }}>Expected</th>
                <th style={{ width: "18%" }}>Actual</th>
                <th style={{ width: "10%" }}>Method</th>
                <th style={{ width: "20%" }}>Result &amp; Explanation</th>
              </tr>
            </thead>
            <tbody>
              {conversationCases.flatMap((row) =>
                row.attempts.flatMap((attempt) =>
                  (attempt.turns ?? []).map((turn) => (
                    <tr key={`${row.caseId}-a${attempt.attempt}-t${turn.number}`}>
                      <td className="qa-cert-case-id">
                        {row.key} (A{attempt.attempt})
                      </td>
                      <td className="qa-cert-center">#{turn.number}</td>
                      <td>{turn.input}</td>
                      <td>{turn.expected.join(" / ")}</td>
                      <td>{turn.actual ?? "No reply captured"}</td>
                      <td className="qa-cert-center">
                        {turn.method}
                        {turn.score !== undefined ? ` (${turn.score}%)` : ""}
                      </td>
                      <td className="qa-cert-evidence">
                        <strong>{conversationTurnLabels[turn.status]}:</strong>{" "}
                        {turn.explanation}
                      </td>
                    </tr>
                  )),
                ),
              )}
            </tbody>
          </table>
        </section>
      ) : null}

      {/* F. Non-Passing Case Drill-Down */}
      {nonPassingCases.length > 0 ? (
        <section className="qa-cert-section">
          <h2 className="qa-cert-section-heading">
            Failure &amp; Exception Drill-Down ({nonPassingCases.length})
          </h2>
          <div className="qa-run-print-drilldown">
            {nonPassingCases.map((row) => (
              <div
                key={row.caseId}
                className="qa-run-print-case-card print-avoid-break"
              >
                <div className="qa-run-print-case-header">
                  <span>
                    <strong>{row.key}</strong> — {row.title} (v{row.version})
                    {row.matchingMethod ? ` · Method: ${row.matchingMethod}` : ""}
                  </span>
                  <span
                    className={cn(
                      "qa-cert-outcome",
                      (row.status === "FAIL" || row.status === "ERROR") &&
                        "qa-cert-outcome-fail",
                      (row.status === "FLAKY" || row.status === "BLOCKED") &&
                        "qa-cert-outcome-warn",
                    )}
                  >
                    {row.statusLabel}
                    {row.classification ? ` · ${row.classification}` : ""}
                  </span>
                </div>

                {row.plainLanguageSummary ? (
                  <p className="qa-run-print-case-remarks">
                    <strong>Plain-Language Summary:</strong> {row.plainLanguageSummary}
                  </p>
                ) : null}

                <dl className="qa-run-print-case-fields">
                  <div>
                    <dt>Test Input</dt>
                    <dd>{row.testData || "No test data supplied."}</dd>
                  </div>
                  <div>
                    <dt>Expected Result</dt>
                    <dd>{row.expected || "—"}</dd>
                  </div>
                  <div>
                    <dt>Actual Result</dt>
                    <dd>{row.actualResult || "—"}</dd>
                  </div>
                </dl>

                {row.remarks ? (
                  <p className="qa-run-print-case-remarks">
                    <strong>Remarks:</strong> {row.remarks}
                  </p>
                ) : null}

                {row.attempts.length > 0 ? (
                  <div className="qa-run-print-attempts">
                    {row.attempts.map((attempt) => (
                      <div key={attempt.attempt} className="qa-run-print-attempt">
                        <p className="qa-run-print-attempt-title">
                          Attempt {attempt.attempt} — {attempt.status}
                          {attempt.screenshotCount > 0
                            ? ` (${attempt.screenshotCount} screenshot${attempt.screenshotCount === 1 ? "" : "s"})`
                            : ""}
                        </p>
                        {attempt.assertions.some((assertion) => assertion.method) ? (
                          <ul className="qa-run-print-errors">
                            {attempt.assertions.map((assertion, idx) => (
                              <li key={`assert-${idx}`}>
                                {assertion.method
                                  ? `[${assertion.method}${assertion.score !== undefined ? ` · ${assertion.score}%` : ""}] `
                                  : ""}
                                {assertion.explanation || assertion.detail}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {attempt.errors.length > 0 ? (
                          <ul className="qa-run-print-errors">
                            {attempt.errors.map((err, idx) => (
                              <li key={idx}>{err}</li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* G. Combined Suite Results (when part of a rerun chain) */}
      {hasSuiteChain ? (
        <section className="qa-cert-section">
          <h2 className="qa-cert-section-heading">
            Latest Suite Results (Rerun Chain Rollup)
          </h2>
          <table className="qa-cert-cases-table">
            <thead>
              <tr>
                <th style={{ width: "16%" }}>Case ID</th>
                <th style={{ width: "44%" }}>Test Case</th>
                <th style={{ width: "10%" }}>Version</th>
                <th style={{ width: "15%" }}>Latest Outcome</th>
                <th style={{ width: "15%" }}>Source Run</th>
              </tr>
            </thead>
            <tbody>
              {report.suite.map((item) => (
                <tr key={item.caseId}>
                  <td className="qa-cert-case-id">{item.key}</td>
                  <td>{item.title}</td>
                  <td className="qa-cert-center">v{item.version}</td>
                  <td>
                    <span
                      className={cn(
                        "qa-cert-outcome",
                        item.status === "PASS" && "qa-cert-outcome-pass",
                        (item.status === "FAIL" || item.status === "ERROR") &&
                          "qa-cert-outcome-fail",
                        (item.status === "FLAKY" ||
                          item.status === "BLOCKED") &&
                          "qa-cert-outcome-warn",
                      )}
                    >
                      {item.statusLabel}
                    </span>
                  </td>
                  <td className="qa-cert-run-ref">{item.runId.slice(0, 8)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {/* H. Restrained Footer */}
      <footer className="qa-cert-footer print-avoid-break">
        <span>{report.projectName}</span>
        <span>
          Run Ref: {report.runId.slice(0, 8)} ·{" "}
          {formatReportTimestampUtc(report.generatedAt ?? report.completedAt)}
        </span>
      </footer>
    </article>
  );
}
