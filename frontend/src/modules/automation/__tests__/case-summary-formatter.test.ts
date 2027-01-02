import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatFriendlyCaseSummary } from "../services/case-summary-formatter.ts";

describe("formatFriendlyCaseSummary", () => {
  it("converts NEEDS_CLARIFICATION pipe dumps into clean plain-English summary and deduplicated questions", () => {
    const summary = formatFriendlyCaseSummary({
      status: "BLOCKED",
      actualResult: "Not executed.",
      remarks:
        "NEEDS_CLARIFICATION: Deterministic stage produced 1 actions and 0 assertions before any AI fallback. | Source-step dispositions: 1 mapped, 3 deferred to AI, 0 require clarification. | Mapping provenance: 1 deterministic actions, 0 AI-generated actions. | Unmapped step: 2. Click the Hana AI chat widget launcher icon. A browser click action requires a locator. | QA clarification is required. | What locator identifies the Hana AI chat widget launcher icon? | What locator identifies the opened chat window? | What locator identifies the opened chat window?",
    });

    assert.equal(summary.heading, "Needs clarification before running");
    assert.match(summary.headline, /1 step needs clearer details/i);
    assert.equal(summary.highlights.length, 2);
    assert.deepEqual(summary.highlights, [
      "What locator identifies the Hana AI chat widget launcher icon?",
      "What locator identifies the opened chat window?",
    ]);
    assert.equal(summary.friendlyActual, "Not run — waiting for clearer test steps.");
    assert.equal(summary.hasDetailedReport, true);
  });

  it("summarizes INVALID planner errors cleanly without dumping JSON schema errors", () => {
    const summary = formatFriendlyCaseSummary({
      status: "BLOCKED",
      actualResult: "Not executed.",
      remarks:
        "INVALID: Deterministic stage produced 0 actions and 0 assertions before any AI fallback. | AI generated an action for UAT-AGT-002 without an exact source-step reference to one of the unresolved steps. | The AI planner returned malformed or schema-invalid output. Correct the planner output or schema compatibility, then retry conversion.",
    });

    assert.equal(summary.heading, "Needs step adjustment");
    assert.match(summary.headline, /could not be converted/i);
    assert.equal(summary.highlights.length, 1);
    assert.match(summary.highlights[0]!, /without an exact source-step reference/i);
    assert.equal(summary.hasDetailedReport, true);
  });

  it("explains linked submission dependency blocks in plain language", () => {
    const summary = formatFriendlyCaseSummary({
      status: "BLOCKED",
      actualResult: "Not executed.",
      remarks: 'Linked submission case "UAT-INT02-002-SUBMIT" did not pass in this run.',
    });

    assert.equal(summary.heading, "Blocked by linked case");
    assert.match(summary.headline, /UAT-INT02-002-SUBMIT/);
    assert.equal(summary.highlights.length, 1);
    assert.match(summary.highlights[0]!, /Fix and re-run UAT-INT02-002-SUBMIT first/);
  });

  it("humanizes Rendered UI message v3 failures and timeout errors", () => {
    const failSummary = formatFriendlyCaseSummary({
      status: "FAIL",
      actualResult: "1: FAIL; 2: FAIL; 3: FAIL. 0 assertion checks passed across 3 attempt(s).",
      attempts: [
        {
          attempt: 1,
          status: "FAIL",
          actions: Array.from({ length: 10 }, () => ({ status: "PASS", detail: "ok" })),
          assertions: [
            {
              status: "FAIL",
              detail: "Assertion 1 (visible): Rendered UI message v3: no visible equivalent message observed.",
              validation: {
                method: "exact",
                explanation: "Rendered UI message v3: no visible equivalent message observed.",
              },
            },
          ],
        },
      ],
    });

    assert.equal(failSummary.heading, "Test failed");
    assert.equal(
      failSummary.headline,
      "The expected confirmation or message was not visible on the page.",
    );
    assert.equal(failSummary.friendlyActual, "0 of 1 check passed.");
    assert.equal(failSummary.meta, "1 attempt · 10 steps · 0/1 checks passed");

    const errSummary = formatFriendlyCaseSummary({
      status: "ERROR",
      attempts: [
        {
          attempt: 1,
          status: "ERROR",
          failureReason:
            "Operation timed out; review locator, page state or environment. | Action 8 (waitFor): Operation timed out; review locator, page state or environment.",
        },
      ],
    });

    assert.equal(errSummary.heading, "Execution error");
    assert.match(errSummary.headline, /timed out/i);
  });
});
