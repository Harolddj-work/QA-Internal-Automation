import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import {
    AI_VALIDATION_SHEET_NAME,
    CONVERSATION_TURN_LOG_HEADERS,
    escapeExcelFormula,
    writeConversationTurnLogSheet,
    type ConversationTurnLogEntry,
} from "../conversation-log.ts";
import { applyResults, maskWorkbookEvidence, prepareWorkbook, saveWorkbook } from "../update.ts";
import type { CaseResult, ConversationExecutionTrace } from "../../execution/results.ts";

const SAMPLE_OUTPUT_PATH = process.env.PACKAGE4C_SAMPLE_XLSX_PATH;

function buildScenarioEntries(): ConversationTurnLogEntry[] {
    const failedGreetingTrace: ConversationExecutionTrace = {
        executedTurnIds: ["turn-1"],
        executedTurnCount: 1,
        maxExecutedTurns: 10,
        terminatedReason: "completed",
        activeSlots: [],
        initialGreetingValidation: {
            status: "FAIL",
            hardFailure: true,
            requiresReview: false,
            summary: "Required initial greeting was missing before customer input.",
            checks: [
                {
                    type: "greeting",
                    policy: "required",
                    method: "deterministic",
                    expected: "Welcome greeting message",
                    observed: null,
                    evidenceAvailable: true,
                    status: "FAIL",
                    hardFailure: true,
                    requiresReview: false,
                    reason: "No proactive greeting bubble rendered before Turn 1.",
                },
            ],
        },
    };

    return [
        // 1. Ordinary successful FAQ
        {
            testCaseId: "TC-FAQ-01",
            attempt: 1,
            turn: {
                number: 1,
                input: "What are your support hours?",
                expected: ["Monday to Friday, 9 AM to 6 PM"],
                actual: "Our support hours are Monday to Friday, 9 AM to 6 PM.",
                method: "contains",
                status: "PASS",
                score: 100,
                matchedAnswer: "Monday to Friday, 9 AM to 6 PM",
                explanation: "Reply contains the approved support hours.",
                intentAlignment: {
                    expectedIntent: "support_hours_inquiry",
                    intentSource: "explicit_config",
                    score: 98,
                    decision: "aligned",
                    explanation: "Reply directly answers the customer's support hours question.",
                    evidenceSource: "ai_intent_evaluator",
                    evaluatorVersion: "1.0.0",
                    available: true,
                    reusedSemanticEvaluation: false,
                    thresholdPolicy: "reporting_only_pending_aiv06_calibration",
                    controlsVerdict: false,
                },
                nluValidation: {
                    status: "PASS",
                    metadataPolicy: "optional",
                    metadataAvailable: true,
                    hardFailure: false,
                    requiresReview: false,
                    source: "http_json",
                    observedIntent: "support_hours_inquiry",
                    observedConfidence: 0.94,
                    checks: [
                        {
                            field: "intent",
                            status: "PASS",
                            expected: "support_hours_inquiry",
                            observed: "support_hours_inquiry",
                            reason: "Observed intent matched expected intent.",
                        },
                    ],
                    summary: "Native NLU intent and confidence passed.",
                },
                branchDecision: {
                    matchedRuleId: "rule-faq-end",
                    destinationTurnId: null,
                    terminated: true,
                    usedDefault: false,
                    ambiguous: false,
                    reason: "FAQ answered; conversation ended cleanly.",
                },
            },
        },
        // 2. Semantic matching score (95% -> numeric 0.95 with 0% numFmt)
        {
            testCaseId: "TC-SEM-02",
            attempt: 1,
            turn: {
                number: 1,
                input: "How long do refunds take?",
                expected: ["Refunds are processed within 5 to 7 business days."],
                actual: "You will receive your refund in 5–7 business days.",
                method: "semantic",
                status: "PASS",
                score: 95,
                matchedAnswer: "Refunds are processed within 5 to 7 business days.",
                explanation: "Semantic similarity 95% met the approval threshold.",
                intentAlignment: {
                    expectedIntent: "refund_timeline",
                    intentSource: "auto_derived",
                    score: 95,
                    decision: "aligned",
                    explanation: "Reused semantic alignment confirms refund timeline was answered.",
                    evidenceSource: "reused_semantic",
                    evaluatorVersion: "1.0.0",
                    available: true,
                    reusedSemanticEvaluation: true,
                    thresholdPolicy: "reporting_only_pending_aiv06_calibration",
                    controlsVerdict: false,
                },
            },
        },
        // 3. Independent intent alignment score
        {
            testCaseId: "TC-INTENT-03",
            attempt: 1,
            turn: {
                number: 1,
                input: "I want to cancel my subscription immediately.",
                expected: ["cancel", "subscription"],
                actual: "I can help you cancel your subscription right now. Please confirm your email.",
                method: "keyword",
                status: "PASS",
                score: 100,
                explanation: "All required keywords found in reply.",
                intentAlignment: {
                    expectedIntent: "cancel_subscription",
                    intentSource: "explicit_config",
                    score: 91,
                    decision: "aligned",
                    explanation: "Independent evaluator confirmed subscription cancellation intent handling.",
                    evidenceSource: "ai_intent_evaluator",
                    evaluatorVersion: "1.0.0",
                    available: true,
                    reusedSemanticEvaluation: false,
                    thresholdPolicy: "reporting_only_pending_aiv06_calibration",
                    controlsVerdict: false,
                },
            },
        },
        // 4. Non-applicable intent evaluation (setup turn — NEVER 100%!)
        {
            testCaseId: "TC-SETUP-04",
            attempt: 1,
            turn: {
                number: 1,
                input: "Hello",
                expected: ["Any non-empty reply"],
                actual: "Hi there! How can I help you today?",
                method: "contains",
                status: "PASS",
                explanation: "Setup turn received a non-empty reply.",
                intentAlignment: {
                    expectedIntent: null,
                    score: 100, // Even if erroneously populated upstream, not_applicable MUST never render 100%
                    decision: "not_applicable",
                    explanation: "Setup turn excluded from customer intent alignment scoring.",
                    evidenceSource: "deterministic_rule",
                    evaluatorVersion: "1.0.0",
                    available: false,
                    reusedSemanticEvaluation: false,
                    thresholdPolicy: "reporting_only_pending_aiv06_calibration",
                    controlsVerdict: false,
                },
            },
        },
        // 5. Missing native NLU metadata (Unavailable, NEVER Passed!)
        {
            testCaseId: "TC-NLU-05",
            attempt: 1,
            turn: {
                number: 1,
                input: "Check my order status",
                expected: ["Please provide your order number."],
                actual: "Please provide your order number.",
                method: "exact",
                status: "REVIEW",
                score: 100,
                explanation: "Reply matched, but required native NLU metadata was unavailable.",
                nluValidation: {
                    status: "UNAVAILABLE",
                    metadataPolicy: "required",
                    metadataAvailable: false,
                    hardFailure: false,
                    requiresReview: true,
                    observedIntent: null,
                    observedConfidence: null,
                    checks: [
                        {
                            field: "intent",
                            status: "UNAVAILABLE",
                            expected: "order_status",
                            observed: null,
                            reason: "No NLU payload captured within capture window.",
                        },
                    ],
                    summary: "Native NLU metadata was unavailable from the chat platform.",
                },
            },
        },
        // 6. Failed context recall
        {
            testCaseId: "TC-CTX-06",
            attempt: 1,
            turn: {
                number: 2,
                input: "Can you check the billing address on file?",
                expected: ["Manila"],
                actual: "Could you please provide your account number again?",
                method: "contains",
                status: "FAIL",
                score: 0,
                explanation: "Bot failed to recall previously supplied customer details and re-asked for account number.",
                contextValidation: {
                    status: "FAIL",
                    policy: "required",
                    hardFailure: true,
                    requiresReview: false,
                    activeSlots: [
                        {
                            slot: "account_number",
                            suppliedAtTurn: 1,
                            sensitive: true,
                            displayValue: "[redacted]",
                        },
                    ],
                    findings: [
                        {
                            slot: "account_number",
                            suppliedAtTurn: 1,
                            classification: "PROHIBITED_REPEAT",
                            reason: "Bot asked for account_number again after Turn 1.",
                        },
                    ],
                    recallChecks: [
                        {
                            slot: "city",
                            sourceTurnIndex: 1,
                            status: "FAIL",
                            policy: "required",
                            sensitive: false,
                            expectedDisplay: "Manila",
                            reason: "Reply did not recall city supplied in Turn 1.",
                        },
                    ],
                    summary: "Context recall failed for city and prohibited repeat detected for account_number.",
                },
            },
        },
        // 7. Failed greeting despite 100% Match Score
        {
            testCaseId: "TC-GREET-07",
            attempt: 1,
            trace: failedGreetingTrace,
            turn: {
                number: 1,
                input: "Where is my invoice?",
                expected: ["You can download your invoice from the Billing portal."],
                actual: "You can download your invoice from the Billing portal.",
                method: "exact",
                status: "FAIL",
                score: 100,
                explanation: "Turn reply matched 100%, but required initial greeting check failed.",
            },
        },
        // 8. Failed behavior despite high intent alignment
        {
            testCaseId: "TC-BEH-08",
            attempt: 1,
            turn: {
                number: 1,
                input: "Transfer me to a human agent please.",
                expected: ["agent", "transfer"],
                actual: "Sure, I understand you want a human agent, but I cannot transfer you right now.",
                method: "keyword",
                status: "FAIL",
                score: 100,
                explanation: "Required handover behavior failed despite high intent alignment.",
                intentAlignment: {
                    expectedIntent: "human_handover",
                    intentSource: "explicit_config",
                    score: 95,
                    decision: "aligned",
                    explanation: "Reply acknowledged the customer's handover request.",
                    evidenceSource: "ai_intent_evaluator",
                    evaluatorVersion: "1.0.0",
                    available: true,
                    reusedSemanticEvaluation: false,
                    thresholdPolicy: "reporting_only_pending_aiv06_calibration",
                    controlsVerdict: false,
                },
                behaviorValidation: {
                    status: "FAIL",
                    hardFailure: true,
                    requiresReview: false,
                    summary: "Required live-agent handover did not occur.",
                    checks: [
                        {
                            type: "handover",
                            policy: "required",
                            method: "deterministic",
                            expected: "Confirm transfer to live agent queue",
                            observed: "cannot transfer you right now",
                            evidenceAvailable: true,
                            status: "FAIL",
                            hardFailure: true,
                            requiresReview: false,
                            reason: "Bot refused handover instead of escalating to an agent.",
                        },
                    ],
                },
            },
        },
        // 9. Historical run without newer evidence ("Not recorded", never 0% or 100%)
        {
            testCaseId: "TC-HIST-09",
            attempt: 1,
            turn: {
                number: 1,
                input: "Legacy test prompt",
                expected: ["Legacy expected answer"],
                actual: "Legacy expected answer",
                method: "exact",
                status: "PASS",
                explanation: "Legacy exact match passed.",
            },
        },
        // 10. Formula injection payloads & sensitive values
        {
            testCaseId: "TC-SEC-10",
            attempt: 1,
            sensitiveValues: ["TopSecretPass99!"],
            turn: {
                number: 1,
                input: '=HYPERLINK("http://evil.test","Click") password=TopSecretPass99!',
                expected: ["+1+1 safe response"],
                actual: "@SUM(A1:A5) Bearer superSecretToken123456",
                method: "contains",
                status: "FAIL",
                score: 10,
                explanation: "-2+3 payload did not match; secret TopSecretPass99! must be masked.",
                intentAlignment: {
                    expectedIntent: "=CMD|' /C calc'!A0",
                    intentSource: "explicit_config",
                    score: 15,
                    decision: "misaligned",
                    explanation: "Payload did not align with expected intent.",
                    evidenceSource: "ai_intent_evaluator",
                    evaluatorVersion: "1.0.0",
                    available: true,
                    reusedSemanticEvaluation: false,
                    thresholdPolicy: "reporting_only_pending_aiv06_calibration",
                    controlsVerdict: false,
                },
            },
        },
    ];
}

test("escapeExcelFormula prefixes dangerous leading characters after trimStart and raw tabs/CRs", () => {
    assert.equal(escapeExcelFormula('=HYPERLINK("http://x")'), '\'=HYPERLINK("http://x")');
    assert.equal(escapeExcelFormula("   +1+1"), "'   +1+1");
    assert.equal(escapeExcelFormula("-2+3"), "'-2+3");
    assert.equal(escapeExcelFormula("@SUM(A1)"), "'@SUM(A1)");
    assert.equal(escapeExcelFormula("\t=1+1"), "'\t=1+1");
    assert.equal(escapeExcelFormula("\r+cmd"), "'\r+cmd");
    assert.equal(escapeExcelFormula("Normal text"), "Normal text");
    assert.equal(escapeExcelFormula(""), "");
});

test("writes dynamic AI Validation sheet covering all active pillars (18 columns when all pillars present) and saves sample workbook", async () => {
    const entries = buildScenarioEntries();
    const workbook = new ExcelJS.Workbook();
    const sheet = writeConversationTurnLogSheet(workbook, AI_VALIDATION_SHEET_NAME, entries);

    // Header & sheet structure verification (all 5 dynamic pillars present -> 18 columns with unified Details)
    assert.equal(sheet.name, "AI Validation");
    assert.equal(sheet.columnCount, 18);
    const headerValues = CONVERSATION_TURN_LOG_HEADERS.map((_, idx) => sheet.getRow(1).getCell(idx + 1).value);
    assert.deepEqual(headerValues, [...CONVERSATION_TURN_LOG_HEADERS]);
    assert.equal(sheet.autoFilter, "A1:R1");
    assert.deepEqual(sheet.views, [{ state: "frozen", ySplit: 1 }]);
    const headerFill = sheet.getRow(1).getCell(1).fill as ExcelJS.FillPattern;
    assert.equal(headerFill.fgColor?.argb, "FF003D5B");
    assert.equal(sheet.getRow(1).getCell(1).font?.bold, true);
    assert.equal(sheet.getRow(1).getCell(1).font?.color?.argb, "FFFFFFFF");

    // Save .xlsx to temp directory for read-back verification (also mirror to scratch if writable)
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-p4c-sample-"));
    try {
        const outputPath = path.join(dir, "package4c-sample-report.xlsx");
        await workbook.xlsx.writeFile(outputPath);

        if (SAMPLE_OUTPUT_PATH) {
            await fs.mkdir(path.dirname(SAMPLE_OUTPUT_PATH), { recursive: true });
            await fs.copyFile(outputPath, SAMPLE_OUTPUT_PATH);
        }

        const reloaded = new ExcelJS.Workbook();
        await reloaded.xlsx.readFile(outputPath);
        const readSheet = reloaded.getWorksheet(AI_VALIDATION_SHEET_NAME)!;
        assert.ok(readSheet, "Reloaded workbook must contain AI Validation sheet");

        const rowByCaseId = new Map<string, ExcelJS.Row>();
        for (let r = 2; r <= readSheet.rowCount; r += 1) {
            const row = readSheet.getRow(r);
            rowByCaseId.set(String(row.getCell(1).value), row);
        }

        // 1. Ordinary successful FAQ
        const faq = rowByCaseId.get("TC-FAQ-01")!;
        assert.equal(faq.getCell(8).value, 1);
        assert.equal(faq.getCell(8).numFmt, "0%");
        assert.equal(faq.getCell(9).value, "Passed");
        assert.equal(faq.getCell(10).value, "support_hours_inquiry");
        assert.equal(faq.getCell(11).value, 0.98);
        assert.equal(faq.getCell(11).numFmt, "0%");
        assert.equal(faq.getCell(12).value, "Passed");
        assert.equal(faq.getCell(13).value, 0.94);
        assert.equal(faq.getCell(13).numFmt, "0%");
        assert.equal(faq.getCell(14).value, "Passed");
        assert.equal(faq.getCell(17).value, "Passed");
        assert.equal((faq.getCell(9).fill as ExcelJS.FillPattern).fgColor?.argb, "FFDCFCE7");

        // 2. Semantic matching score (95% numeric 0.95, numFmt "0%")
        const sem = rowByCaseId.get("TC-SEM-02")!;
        assert.equal(sem.getCell(8).value, 0.95);
        assert.equal(sem.getCell(8).numFmt, "0%");
        assert.equal(sem.getCell(9).value, "Passed");
        assert.equal(sem.getCell(10).value, "refund_timeline");
        assert.equal(sem.getCell(11).value, 0.95);
        assert.equal(sem.getCell(11).numFmt, "0%");
        assert.equal(sem.getCell(12).value, "Passed");
        assert.match(String(sem.getCell(18).value), /reused semantic evaluation/i);

        // 3. Independent intent alignment score & reporting-only disclosure
        const intent = rowByCaseId.get("TC-INTENT-03")!;
        assert.equal(intent.getCell(8).value, 1);
        assert.equal(intent.getCell(10).value, "cancel_subscription");
        assert.equal(intent.getCell(11).value, 0.91);
        assert.equal(intent.getCell(11).numFmt, "0%");
        assert.equal(intent.getCell(12).value, "Passed");
        assert.match(String(intent.getCell(18).value), /reporting-only; does not override verdict/i);

        // 4. Setup turn — NEVER 100% for Intent Score; Native NLU not recorded
        const setup = rowByCaseId.get("TC-SETUP-04")!;
        assert.equal(setup.getCell(10).value, "Not applicable");
        assert.equal(setup.getCell(11).value, "Not applicable");
        assert.equal(setup.getCell(12).value, "Not applicable");
        assert.equal(setup.getCell(13).value, "Not recorded");
        assert.equal(setup.getCell(14).value, "Not recorded");

        // 5. Missing native NLU metadata (Unavailable, NEVER Passed; REVIEW -> "Needs Review")
        const nluMissing = rowByCaseId.get("TC-NLU-05")!;
        assert.equal(nluMissing.getCell(9).value, "Needs Review");
        assert.equal((nluMissing.getCell(9).fill as ExcelJS.FillPattern).fgColor?.argb, "FFFEF3C7");
        assert.equal(nluMissing.getCell(13).value, "Unavailable");
        assert.equal(nluMissing.getCell(14).value, "Unavailable");
        assert.notEqual(nluMissing.getCell(14).value, "Passed");
        assert.equal((nluMissing.getCell(14).fill as ExcelJS.FillPattern).fgColor?.argb, "FFF1F5F9");
        assert.match(String(nluMissing.getCell(18).value), /metadata unavailable/i);

        // 6. Failed context recall
        const ctxFail = rowByCaseId.get("TC-CTX-06")!;
        assert.equal(ctxFail.getCell(9).value, "Failed");
        assert.equal(ctxFail.getCell(15).value, "Failed");
        assert.equal((ctxFail.getCell(15).fill as ExcelJS.FillPattern).fgColor?.argb, "FFFEE2E2");
        assert.match(String(ctxFail.getCell(18).value), /Recall \[city from Turn 1\]: FAIL/);
        assert.match(String(ctxFail.getCell(18).value), /PROHIBITED_REPEAT/);

        // 7. Failed greeting despite 100% Match Score
        const greetFail = rowByCaseId.get("TC-GREET-07")!;
        assert.equal(greetFail.getCell(8).value, 1);
        assert.equal(greetFail.getCell(8).numFmt, "0%");
        assert.equal(greetFail.getCell(16).value, "Failed");
        assert.equal(greetFail.getCell(9).value, "Failed");
        assert.match(String(greetFail.getCell(18).value), /Initial greeting: Failed/);
        assert.match(String(greetFail.getCell(18).value), /hard validation failures take precedence/i);

        // 8. Failed behavior despite 100% Match Score and 95% Intent Score
        const behFail = rowByCaseId.get("TC-BEH-08")!;
        assert.equal(behFail.getCell(8).value, 1);
        assert.equal(behFail.getCell(8).numFmt, "0%");
        assert.equal(behFail.getCell(11).value, 0.95);
        assert.equal(behFail.getCell(11).numFmt, "0%");
        assert.equal(behFail.getCell(12).value, "Passed");
        assert.equal(behFail.getCell(16).value, "Failed");
        assert.equal(behFail.getCell(9).value, "Failed");
        assert.match(String(behFail.getCell(18).value), /\[handover\] FAIL/);

        // 9. Historical run without newer evidence ("Not recorded", never 0% or 100%)
        const hist = rowByCaseId.get("TC-HIST-09")!;
        assert.equal(hist.getCell(8).value, "Not recorded");
        assert.equal(hist.getCell(10).value, "Not recorded");
        assert.equal(hist.getCell(11).value, "Not recorded");
        assert.equal(hist.getCell(12).value, "Not recorded");
        assert.equal(hist.getCell(13).value, "Not recorded");
        assert.equal(hist.getCell(14).value, "Not recorded");
        assert.equal(hist.getCell(15).value, "Not recorded");
        assert.equal(hist.getCell(16).value, "Not recorded");
        assert.equal(hist.getCell(17).value, "Not recorded");

        // 10. Formula injection escaped & sensitive values redacted
        const sec = rowByCaseId.get("TC-SEC-10")!;
        const inputCell = String(sec.getCell(4).value);
        const expectedCell = String(sec.getCell(5).value);
        const actualCell = String(sec.getCell(6).value);
        const expectedIntentCell = String(sec.getCell(10).value);
        const detailsCell = String(sec.getCell(18).value);

        assert.ok(inputCell.startsWith("'="), `Expected leading '= in ${inputCell}`);
        assert.ok(expectedCell.startsWith("'+"), `Expected leading '+ in ${expectedCell}`);
        assert.ok(actualCell.startsWith("'@"), `Expected leading '@ in ${actualCell}`);
        assert.ok(expectedIntentCell.startsWith("'="), `Expected leading '= in ${expectedIntentCell}`);
        assert.ok(detailsCell.startsWith("'-"), `Expected leading '- in ${detailsCell}`);

        for (const cellText of [inputCell, expectedCell, actualCell, expectedIntentCell, detailsCell]) {
            assert.equal(cellText.includes("TopSecretPass99!"), false);
            assert.equal(cellText.includes("superSecretToken123456"), false);
        }
        assert.match(actualCell, /Bearer \[redacted\]/);
    } finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
});

test("applyResults writes 19-column AI Validation sheet for chat runs and omits it for non-chat runs", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qa-p4c-"));
    try {
        const inputPath = path.join(dir, "input.xlsx");
        const outputPath = path.join(dir, "output.xlsx");
        const nonChatOutputPath = path.join(dir, "non-chat-output.xlsx");
        const wb = new ExcelJS.Workbook();
        const casesSheet = wb.addWorksheet("Test Cases");
        casesSheet.addRow([
            "Test Case ID",
            "Test Scenario",
            "Pre-Condition",
            "Test Steps",
            "Expected Output",
            "Actual Result",
            "Status",
            "Remarks",
        ]);
        casesSheet.addRow([
            "TC-GREET-07",
            "Invoice inquiry with greeting check",
            "Chat widget active",
            "Send chat message: Where is my invoice?",
            "1. You can download your invoice from the Billing portal.",
            "",
            "Not Run",
            "Original QA note",
        ]);
        await wb.xlsx.writeFile(inputPath);

        const prepared = await prepareWorkbook(inputPath);
        const greetEntry = buildScenarioEntries().find((e) => e.testCaseId === "TC-GREET-07")!;
        const caseResult: CaseResult = {
            testCaseId: "TC-GREET-07",
            sourceSheet: "Test Cases",
            sourceRow: 2,
            status: "FAIL",
            disposition: "EXECUTED",
            actualResult: "Turn 1 reply matched, but initial greeting failed.",
            remarks: "Initial greeting check failed.",
            attempts: [
                {
                    testCaseId: "TC-GREET-07",
                    sourceSheet: "Test Cases",
                    sourceRow: 2,
                    attempt: 1,
                    startedAt: "2026-12-22T09:00:00.000Z",
                    finishedAt: "2026-12-22T09:00:05.000Z",
                    status: "FAIL",
                    actions: [],
                    assertions: [],
                    turns: [greetEntry.turn],
                    conversationTrace: greetEntry.trace,
                    runtime: {},
                    errors: [],
                },
            ],
        };

        applyResults(prepared, [caseResult]);
        maskWorkbookEvidence(prepared, []);
        await saveWorkbook(prepared, outputPath);

        const saved = new ExcelJS.Workbook();
        await saved.xlsx.readFile(outputPath);

        // Original Test Cases sheet columns preserved
        const savedCases = saved.getWorksheet("Test Cases")!;
        assert.equal(savedCases.getCell("F2").value, "Turn 1 reply matched, but initial greeting failed.");
        assert.equal(savedCases.getCell("G2").value, "Failed");
        assert.match(String(savedCases.getCell("H2").value), /Original QA note/);

        // Dynamic AI Validation sheet added: TC-GREET-07 only has Behavior (initialGreetingValidation),
        // so it includes 10 core columns + Behavior Result = 11 columns (no empty Intent/NLU/Context/Flow columns)
        const turnSheet = saved.getWorksheet(AI_VALIDATION_SHEET_NAME)!;
        assert.ok(turnSheet);
        assert.equal(saved.getWorksheet("Conversation Turn Log"), undefined);
        assert.equal(turnSheet.columnCount, 11);
        assert.equal(turnSheet.autoFilter, "A1:K1");
        assert.equal(turnSheet.getRow(1).getCell(10).value, "Behavior Result");
        assert.equal(turnSheet.getRow(1).getCell(11).value, "Details");
        assert.equal(turnSheet.getRow(2).getCell(8).value, 1);
        assert.equal(turnSheet.getRow(2).getCell(8).numFmt, "0%");
        assert.equal(turnSheet.getRow(2).getCell(10).value, "Failed");
        assert.equal(turnSheet.getRow(2).getCell(9).value, "Failed");

        // Non-conversational run MUST NOT generate an empty AI Validation sheet
        const nonChatPrepared = await prepareWorkbook(inputPath);
        applyResults(nonChatPrepared, [
            {
                testCaseId: "TC-GREET-07",
                sourceSheet: "Test Cases",
                sourceRow: 2,
                status: "PASS",
                disposition: "EXECUTED",
                actualResult: "Web page loaded successfully.",
                remarks: "Passed.",
                attempts: [
                    {
                        testCaseId: "TC-GREET-07",
                        sourceSheet: "Test Cases",
                        sourceRow: 2,
                        attempt: 1,
                        startedAt: "2026-12-22T09:00:00.000Z",
                        finishedAt: "2026-12-22T09:00:05.000Z",
                        status: "PASS",
                        actions: [],
                        assertions: [],
                        runtime: {},
                        errors: [],
                    },
                ],
            },
        ]);
        await saveWorkbook(nonChatPrepared, nonChatOutputPath);

        const savedNonChat = new ExcelJS.Workbook();
        await savedNonChat.xlsx.readFile(nonChatOutputPath);
        assert.deepEqual(
            savedNonChat.worksheets.map((ws) => ws.name),
            ["Test Cases"],
        );
    } finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
});
