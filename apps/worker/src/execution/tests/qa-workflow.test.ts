import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import ExcelJS from "exceljs";
import { evaluateMatch, safeObservation } from "../../qa/matching.ts";
import { openResponse, sealResponse } from "../../qa/sealed-response.ts";
import { qaOutcome, type QaCaseContent, type QaCaseSnapshot } from "../../qa/contracts.ts";
import { writeQaWorkbook } from "../../qa/workbook.ts";
import { runWorkflow } from "../../workflow/workflow.ts";
import { runBrowserCases, type InstructionCase } from "../runner.ts";
import type { CaseResult } from "../results.ts";

test("results workbooks redact credentials while the source workbook keeps its input", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "qa-export-redaction-"));
    try {
        const marker = "synthetic-workbook-password";
        const content: QaCaseContent = {
            title: "Verify login", precondition: "Open a browser", testData: "Password: " + marker,
            steps: "Navigate to https://example.test/login", expected: "Page loads",
            method: "exact", assertionMethods: {}, draft: false, skipReason: "Offline evidence test",
        };
        const original = path.join(directory, "source.xlsx");
        await writeQaWorkbook(original, [{ caseId: "QA-1", key: "QA-1", version: 1, content }]);
        const workflow = await runWorkflow({
            original, outputDir: directory, env: {},
            validation: { caseValidation: new Map([["QA-1", content]]) },
        });
        const exported = new ExcelJS.Workbook();
        const input = new ExcelJS.Workbook();
        await exported.xlsx.readFile(workflow.outputWorkbook);
        await input.xlsx.readFile(original);
        assert.equal(input.worksheets[0]?.getCell("D2").text, "Password: " + marker);
        assert.equal(exported.worksheets[0]?.getCell("D2").text, "Password: [redacted]");
        const files = await fs.readdir(path.dirname(workflow.outputWorkbook));
        assert.ok(!files.some(file => file.includes(".original.") || file.includes(".pipeline.")));
    } finally {
        await fs.rm(directory, { recursive: true, force: true });
    }
});

test("configured matching and credential redaction",
    () => {
        assert.equal(evaluateMatch("Order Accepted", "Order Accepted", "exact"), true);
        assert.equal(evaluateMatch("Order Accepted", "Order", "exact"), false);
        assert.equal(evaluateMatch("Order Accepted", "Accepted", "contains"), true);
        assert.equal(evaluateMatch("Order Accepted", "accepted order", "keyword"), true);
        assert.equal(evaluateMatch("Order Accepted", "accept", "keyword"), false);
        assert.equal(evaluateMatch("QA-123", "^QA-\\d+$", "regex"), true);
        assert.equal(safeObservation("Bearer abcdef; code 123456; ?token=auth", ["123456"]), "Bearer [redacted]; code [redacted]; ?token=[redacted]");
    });

test("verification response encryption binds each response to its run and challenge", () => {
    const sealed = sealResponse("sample-otp", "worker key", "run-id:challenge-id");
    assert.ok(!sealed.includes("sample-otp"));
    assert.equal(openResponse(sealed, "worker key", "run-id:challenge-id"), "sample-otp");
    assert.throws(() => openResponse(sealed, "worker key", "different-run:challenge-id"));
    assert.throws(() => openResponse(sealed, "different key", "run-id:challenge-id"));
});

test("a managed verification timeout blocks its login group while independent cases continue", { timeout: 30_000 }, async () => {
    const fixture = createServer((request, response) => response.writeHead(200, { "Content-Type": "text/html" }).end(request.url === "/login"
        ? '<label for="code">Verification code</label><input id="code" autocomplete="one-time-code"><button>Verify</button>'
        : "<h1>Ready</h1>"));
    const ready = once(fixture, "listening");
    fixture.listen(0, "127.0.0.1");
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "qa-managed-2fa-"));
    try {
        await ready;
        const address = fixture.address();
        assert.ok(address && typeof address === "object");
        const origin = `http://127.0.0.1:${address.port}`;
        const cases = ["timeout", "dependent", "independent"];
        const plans: InstructionCase[] = cases.map((testCaseId, index) => ({
            testCaseId, sourceSheet: "QA", sourceRow: index + 2, channel: "Web", actorRole: null, scenario: testCaseId,
            preCondition: index === 0 ? "Sign in" : null, sourceTestSteps: "Visit the local fixture",
            executionProfile: { mode: "browser", conversationTransport: null }, status: "READY", requiredAdapters: ["playwright"],
            verificationRequirements: [], unmappableSteps: [], clarificationQuestions: [], notes: [], defaultAssertionApplied: false,
            actions: [{ type: "navigate", description: "Open fixture", sourceStep: "Visit the local fixture", mappingSource: "DETERMINISTIC", url: `${origin}/${index === 0 ? "login" : "ready"}` }],
            assertions: [{ type: "url", description: "Confirm fixture loaded", mappingSource: "DETERMINISTIC", expected: `${origin}/ready`, match: "exact" }],
        }));
        const validation = new Map(cases.map((id, index) => [id, {
            title: id, precondition: "Open browser", testData: "", steps: "", expected: "", method: "exact" as const, assertionMethods: {}, draft: false,
            ...(index < 2 ? { loginGroup: "account-a" } : {}),
        }]));
        const results = await runBrowserCases(plans, {
            origins: new Set([origin]), timeout: 10000, assertionTimeout: 300, headless: true, captureText: false,
            allowRepeat: true, interactionDirectory: directory, screenshotDirectory: directory,
            twoFactorTimeoutMs: 160, caseValidation: validation,
        });
        assert.deepEqual(results.map(qaOutcome), ["ERROR", "BLOCKED", "PASS"]);
        assert.match(results[0]?.attempts[0]?.errors[0] ?? "", /2FA verification timed out/);
        assert.match(results[1]?.remarks ?? "", /depends on a login/);
        assert.deepEqual(results[0]?.screenshots, []);
        assert.match(results[0]?.screenshotWarnings?.[0] ?? "", /ended on a verification challenge/);
        assert.equal(results[2]?.screenshots?.length, 1);
    } finally {
        await new Promise<void>(resolve => fixture.close(() => resolve()));
        await fs.rm(directory, { recursive: true, force: true });
    }
});

test("a managed 50-case workbook runs in Chromium and exports the correct statuses", { timeout: 120_000 }, async () => {
    const fixture = createServer((_, response) => response.writeHead(200, { "Content-Type": "text/html" }).end("<h1>Ready</h1>"));
    const ready = once(fixture, "listening");
    fixture.listen(0, "127.0.0.1");
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "qa-managed-pilot-"));
    const previousAi = process.env.CONVERSION_AI_MODE;
    const previousBrowser = process.env.CONVERSION_BROWSER_MODE;
    process.env.CONVERSION_AI_MODE = "disabled";
    process.env.CONVERSION_BROWSER_MODE = "strict";
    try {
        await ready;
        const address = fixture.address();
        assert.ok(address && typeof address === "object");
        const origin = `http://127.0.0.1:${address.port}`;
        const caseValidation = new Map<string, QaCaseContent>();
        const selection: QaCaseSnapshot[] = [];
        for (let index = 1; index <= 50; index++) {
            const key = `QA-${index}`;
            const content: QaCaseContent = {
                title: `Check page ${index}`, precondition: "Open a browser", testData: "",
                steps: `1. Navigate to ${origin}/ready`, expected: `URL equals ${origin}/${index === 49 ? "incorrect" : "ready"}`,
                method: "exact", assertionMethods: {}, draft: false,
                ...(index === 50 ? { skipReason: "Outside the pilot scope" } : {}),
            };
            caseValidation.set(key, content);
            selection.push({ caseId: key, key, version: 1, content });
        }
        const source = path.join(directory, "pilot.xlsx");
        await writeQaWorkbook(source, selection);
        const workflow = await runWorkflow({ original: source, outputDir: directory, validation: { caseValidation }, env: {
            ...process.env, QA_ALLOWED_ORIGINS: origin, QA_ALLOW_REPEAT: "1", QA_HEADLESS: "true", QA_ASSERTION_TIMEOUT_MS: "150", QA_INTERACTION_DIR: "",
        } });
        const manifest = JSON.parse(await fs.readFile(workflow.executionResults, "utf8")) as { cases: CaseResult[] };
        assert.equal(manifest.cases.length, 50);
        assert.deepEqual(manifest.cases.map(qaOutcome), [...Array.from({ length: 48 }, () => "PASS"), "FAIL", "SKIPPED"]);
        assert.deepEqual(manifest.cases[48]?.attempts.map((attempt) => attempt.attempt), [1, 2, 3]);
        assert.deepEqual(manifest.cases[48]?.screenshots?.map(shot => shot.attempt), [3]);
        assert.equal(manifest.cases[0]?.attempts[0]?.assertions[0]?.validation?.observed, `${origin}/ready`);
        assert.match(manifest.cases[49]?.remarks ?? "", /Outside the pilot scope/);
        const updated = new ExcelJS.Workbook();
        await updated.xlsx.readFile(workflow.outputWorkbook);
        assert.equal(updated.worksheets[0]?.getCell("H2").text, "Passed");
        assert.equal(updated.worksheets[0]?.getCell("H50").text, "Failed");
        assert.equal(updated.worksheets[0]?.getCell("H51").text, "Skipped");
    } finally {
        if (previousAi === undefined) delete process.env.CONVERSION_AI_MODE;
        else process.env.CONVERSION_AI_MODE = previousAi;
        if (previousBrowser === undefined) delete process.env.CONVERSION_BROWSER_MODE;
        else process.env.CONVERSION_BROWSER_MODE = previousBrowser;
        await new Promise<void>(resolve => fixture.close(() => resolve()));
        await fs.rm(directory, { recursive: true, force: true });
    }
});
