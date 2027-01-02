import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import ExcelJS from "exceljs";
import {
    isTransientError,
    MAX_ATTEMPTS,
    retryBackoffMs,
    shouldRetryAttempt,
} from "../attempt-policy.js";
import {
    classify,
    summarize,
    type AttemptResult,
    type StepStatus,
} from "../results.js";
import { runBrowserCases, type InstructionCase } from "../runner.js";
import {
    applyResults,
    embedScreenshots,
    formatWorkbookStatus,
    prepareWorkbook,
    saveWorkbook,
} from "../../excel-update/update.js";

const id = { testCaseId: "EXE03-1", sourceSheet: "QA", sourceRow: 2 };

function makeAttempt(
    attempt: 1 | 2 | 3 | 4,
    status: StepStatus,
    overrides: Partial<AttemptResult> = {},
): AttemptResult {
    return {
        ...id,
        attempt,
        status,
        startedAt: "2026-12-16T00:00:00.000Z",
        finishedAt: "2026-12-16T00:00:01.000Z",
        actions: [],
        assertions: [],
        runtime: {},
        errors: [],
        ...overrides,
    };
}

test("EXE-03 classifies transient technical glitches vs non-transient errors accurately", () => {
    assert.equal(isTransientError(new Error("page.goto: net::ERR_CONNECTION_RESET")), true);
    assert.equal(isTransientError(new Error("Timeout 15000ms exceeded")), true);
    assert.equal(isTransientError(new Error("HTTP 503 Service Unavailable")), true);
    assert.equal(isTransientError(new Error("Target page, context or browser has been closed")), true);
    assert.equal(isTransientError(new Error("Execution context was destroyed")), true);

    assert.equal(isTransientError(new Error("2FA verification timed out after 120 seconds.")), false);
    assert.equal(isTransientError(new Error("Navigation violated the approved-origin policy.")), false);
    assert.equal(isTransientError(new Error("strict mode violation: locator resolved to 3 elements")), false);
    assert.equal(isTransientError(new Error("Missing Zendesk OAuth token")), false);

    assert.equal(shouldRetryAttempt({ status: "ERROR", transientError: true }, 1), true);
    assert.equal(shouldRetryAttempt({ status: "ERROR", transientError: false }, 1), false);
    assert.equal(shouldRetryAttempt({ status: "FAIL" }, 1), true);
    assert.equal(shouldRetryAttempt({ status: "FAIL" }, MAX_ATTEMPTS as 3), false);
    assert.equal(shouldRetryAttempt({ status: "PASS" }, 1), false);
    assert.equal(shouldRetryAttempt({ status: "FAIL", runtime: { twoFactorFailed: true } }, 1), false);
    assert.equal(retryBackoffMs(1, 500), 500);
    assert.equal(retryBackoffMs(4, 1000), 2000);
    assert.equal(retryBackoffMs(1, 0), 0);
});

test("EXE-03 marks recovered transient errors as Passed after retry and records every failed attempt reason", () => {
    const a1 = makeAttempt(1, "ERROR", {
        transientError: true,
        runtime: { transientError: true },
        errors: ["Browser network/navigation error."],
        failureReason: "Browser network/navigation error.",
    });
    const a2 = makeAttempt(2, "ERROR", {
        transientError: true,
        runtime: { transientError: true },
        errors: ["Operation timed out; review locator, page state or environment."],
        failureReason: "Operation timed out; review locator, page state or environment.",
    });
    const a3 = makeAttempt(3, "PASS", {
        assertions: [{ index: 0, status: "PASS", detail: "Assertion 1 (url): Matched." }],
    });

    assert.equal(classify([a1, a2, a3]), "FLAKY");
    const summary = summarize(id, [a1, a2, a3]);
    assert.equal(summary.status, "FLAKY");
    assert.equal(summary.passedAfterRetry, true);
    assert.equal(summary.retryCount, 2);
    assert.equal(formatWorkbookStatus(summary), "Passed after retry");
    assert.match(summary.actualResult, /Passed after retry \(Attempt 3\/3\)/);
    assert.equal(summary.attemptFailureReasons?.length, 2);
    assert.equal(summary.attemptFailureReasons?.[0]?.attempt, 1);
    assert.equal(summary.attemptFailureReasons?.[0]?.transient, true);
    assert.match(summary.attemptFailureReasons?.[0]?.reason ?? "", /network\/navigation error/i);
    assert.equal(summary.attemptFailureReasons?.[1]?.attempt, 2);
    assert.match(summary.attemptFailureReasons?.[1]?.reason ?? "", /timed out/i);
    assert.match(summary.remarks, /Attempt 1 \(ERROR - transient\): Browser network\/navigation error/);
    assert.match(summary.remarks, /Attempt 2 \(ERROR - transient\): Operation timed out/);
    assert.match(summary.remarks, /Passed after retry/);
});

test("EXE-03 retries transient browser glitches visibly, isolates failures, and writes 'Passed after retry' to Excel", { timeout: 45_000 }, async () => {
    let flakyHits = 0;
    const fixture = createServer((request, response) => {
        if (request.url === "/always-fail") {
            response.writeHead(200, { "Content-Type": "text/html" }).end("<h1>Wrong Page</h1>");
            return;
        }
        if (request.url === "/flaky-network") {
            flakyHits += 1;
            if (flakyHits === 1) {
                // Simulate a transient network glitch (abrupt socket drop) on Attempt 1.
                request.socket.destroy();
                return;
            }
            response.writeHead(200, { "Content-Type": "text/html" }).end("<h1>Recovered OK</h1>");
            return;
        }
        response.writeHead(200, { "Content-Type": "text/html" }).end("<h1>Clean Pass</h1>");
    });

    const ready = once(fixture, "listening");
    fixture.listen(0, "127.0.0.1");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-exe03-"));
    const screenshotDir = path.join(dir, "screenshots");
    await fs.mkdir(screenshotDir, { recursive: true });

    try {
        await ready;
        const address = fixture.address();
        assert.ok(address && typeof address === "object");
        const origin = `http://127.0.0.1:${address.port}`;

        const makePlan = (testCaseId: string, row: number, route: string, expectedText: string): InstructionCase => ({
            testCaseId,
            sourceSheet: "QA",
            sourceRow: row,
            channel: "Web",
            actorRole: null,
            scenario: testCaseId,
            preCondition: "Fresh context",
            sourceTestSteps: `Navigate to ${origin}${route}`,
            executionProfile: { mode: "browser", conversationTransport: null },
            status: "READY",
            requiredAdapters: ["playwright"],
            verificationRequirements: [],
            unmappableSteps: [],
            clarificationQuestions: [],
            notes: [],
            defaultAssertionApplied: false,
            actions: [
                {
                    type: "navigate",
                    url: `${origin}${route}`,
                    description: `Open ${route}`,
                    sourceStep: `Navigate to ${origin}${route}`,
                    mappingSource: "DETERMINISTIC",
                },
            ],
            assertions: [
                {
                    type: "text",
                    locator: { strategy: "css", value: "h1", exact: false },
                    expected: expectedText,
                    match: "contains",
                    description: `Heading contains ${expectedText}`,
                    mappingSource: "DETERMINISTIC",
                },
            ],
        });

        const plans: InstructionCase[] = [
            makePlan("TC-FAIL-1", 2, "/always-fail", "Expected Missing Text"),
            makePlan("TC-TRANSIENT-2", 3, "/flaky-network", "Recovered OK"),
            makePlan("TC-CLEAN-3", 4, "/clean-pass", "Clean Pass"),
        ];

        const progressLog: string[] = [];
        const results = await runBrowserCases(
            plans,
            {
                origins: new Set([origin]),
                timeout: 4000,
                assertionTimeout: 250,
                headless: true,
                captureText: false,
                allowRepeat: true,
                retryDelayMs: 0,
                screenshotDirectory: screenshotDir,
            },
            (message) => progressLog.push(message),
        );

        // One failure must NOT stop the run: all 3 cases complete.
        assert.equal(results.length, 3);

        const [failCase, flakyCase, passCase] = results;
        assert.equal(failCase?.status, "FAIL");
        assert.equal(failCase?.attempts.length, MAX_ATTEMPTS);
        assert.equal(failCase?.attemptFailureReasons?.length, MAX_ATTEMPTS);

        // Transient network error on Attempt 1 visibly retried and passed on Attempt 2.
        assert.equal(flakyCase?.status, "FLAKY");
        assert.equal(flakyCase?.passedAfterRetry, true);
        assert.equal(flakyCase?.attempts.length, 2);
        assert.equal(flakyCase?.attempts[0]?.status, "ERROR");
        assert.equal(flakyCase?.attempts[0]?.transientError, true);
        assert.ok(flakyCase?.attempts[0]?.failureReason);
        assert.equal(flakyCase?.attempts[1]?.status, "PASS");
        assert.equal(flakyCase?.attemptFailureReasons?.length, 1);
        assert.equal(flakyCase?.attemptFailureReasons?.[0]?.attempt, 1);
        assert.equal(flakyCase?.attemptFailureReasons?.[0]?.transient, true);
        assert.match(flakyCase?.actualResult ?? "", /Passed after retry/);
        assert.match(flakyCase?.remarks ?? "", /Attempt 1 \(ERROR - transient\):/);

        // Retry was visibly emitted in the execution progress log.
        assert.ok(
            progressLog.some((line) => new RegExp(`QA:3.*transient error.*scheduling visible retry 2/${MAX_ATTEMPTS}`, "i").test(line)),
            `Expected visible retry log entry, got: ${progressLog.join(" || ")}`,
        );

        // Case 3 ran cleanly after earlier failures/retries.
        assert.equal(passCase?.status, "PASS");
        assert.equal(passCase?.passedAfterRetry, false);
        assert.equal(passCase?.attempts.length, 1);

        // Verify Excel writeback outputs "Passed after retry" and embeds screenshots without error.
        const inputXlsx = path.join(dir, "input.xlsx");
        const outputXlsx = path.join(dir, "output.xlsx");
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet("QA");
        ws.addRow(["Test Case ID", "Test Scenario", "Pre-Condition", "Test Steps", "Expected Output", "Actual Result", "Status", "Remarks"]);
        ws.addRow(["TC-FAIL-1", "Fails", "Fresh", "Nav", "Text", "", "Not Run", ""]);
        ws.addRow(["TC-TRANSIENT-2", "Flaky", "Fresh", "Nav", "Text", "", "Not Run", ""]);
        ws.addRow(["TC-CLEAN-3", "Pass", "Fresh", "Nav", "Text", "", "Not Run", ""]);
        await wb.xlsx.writeFile(inputXlsx);

        const prepared = await prepareWorkbook(inputXlsx);
        applyResults(prepared, results);
        await embedScreenshots(prepared, results, screenshotDir);
        await saveWorkbook(prepared, outputXlsx);

        const reopened = new ExcelJS.Workbook();
        await reopened.xlsx.readFile(outputXlsx);
        const sheet = reopened.getWorksheet("QA")!;
        assert.equal(sheet.getCell("G2").value, "Failed");
        assert.equal(sheet.getCell("G3").value, "Passed after retry");
        assert.equal(sheet.getCell("G4").value, "Passed");
        assert.match(String(sheet.getCell("H3").value), /Attempt 1 \(ERROR - transient\):/);
    } finally {
        await new Promise<void>(resolve => fixture.close(() => resolve()));
        await fs.rm(dir, { recursive: true, force: true });
    }
});
