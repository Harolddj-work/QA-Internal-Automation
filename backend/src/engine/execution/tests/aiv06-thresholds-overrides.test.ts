import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
    DEFAULT_QA_THRESHOLDS,
    qaOutcome,
    type QaCaseSnapshot,
    type QaThresholdConfig,
} from "../../qa/contracts.ts";
import { parseSemanticResponse } from "../../qa/semantic.ts";
import {
    applyScoreThresholds,
    classifyScoreBand,
    ensureVerdictReason,
    parseQaThresholdConfig,
    safeParseQaThresholdConfig,
    validateThresholdChangeReason,
    validateVerdictOverrideInput,
} from "../../qa/thresholds.ts";
import { writeQaWorkbook } from "../../qa/workbook.ts";
import { runWorkflow } from "../../workflow/workflow.ts";
import { redactEvidenceValue } from "../evidence.ts";
import type { CaseResult } from "../results.ts";
import { startConversationFixture } from "./fixtures/conversation-fixture.ts";

test("parseQaThresholdConfig enforces valid integer threshold bands with a Needs Review window", () => {
    assert.deepEqual(parseQaThresholdConfig(null), DEFAULT_QA_THRESHOLDS);
    assert.deepEqual(
        parseQaThresholdConfig({ passThreshold: 85, failThreshold: 55 }),
        { passThreshold: 85, failThreshold: 55 },
    );

    assert.throws(() => parseQaThresholdConfig({ passThreshold: 50, failThreshold: 50 }), /lower than Pass threshold/i);
    assert.throws(() => parseQaThresholdConfig({ passThreshold: 40, failThreshold: 60 }), /lower than Pass threshold/i);
    assert.throws(() => parseQaThresholdConfig({ passThreshold: 101, failThreshold: 50 }), /between 1 and 100/i);
    assert.throws(() => parseQaThresholdConfig({ passThreshold: 80, failThreshold: -1 }), /between 0 and 99/i);
    assert.throws(() => parseQaThresholdConfig({ passThreshold: 80.5, failThreshold: 50 }), /whole number/i);

    assert.deepEqual(safeParseQaThresholdConfig({ passThreshold: 40, failThreshold: 90 }), DEFAULT_QA_THRESHOLDS);
});

test("validateThresholdChangeReason and validateVerdictOverrideInput require non-empty plain-language reasons", () => {
    assert.equal(validateThresholdChangeReason("  Pilot calibration  "), "Pilot calibration");
    assert.throws(() => validateThresholdChangeReason(""), /between 3 and 500/i);
    assert.throws(() => validateThresholdChangeReason("ok"), /between 3 and 500/i);

    assert.deepEqual(
        validateVerdictOverrideInput({ overrideStatus: "PASS", reason: "Verified acceptable phrasing with SME." }),
        { overrideStatus: "PASS", reason: "Verified acceptable phrasing with SME." },
    );
    assert.throws(() => validateVerdictOverrideInput({ overrideStatus: "BLOCKED", reason: "Valid reason" }), /PASS or FAIL/i);
    assert.throws(() => validateVerdictOverrideInput({ overrideStatus: "PASS", reason: "  " }), /between 3 and 1000/i);
    assert.throws(() => validateVerdictOverrideInput({ overrideStatus: "FAIL" }), /reason is required/i);

    assert.equal(ensureVerdictReason("", "Fallback reason."), "Fallback reason.");
    assert.equal(ensureVerdictReason("   ", "Fallback reason."), "Fallback reason.");
    assert.equal(ensureVerdictReason("Exact match failed.", "Fallback"), "Exact match failed.");
});

test("applyScoreThresholds and parseSemanticResponse map Pass, Needs Review, and Fail bands with score and reason", () => {
    const thresholds: QaThresholdConfig = { passThreshold: 85, failThreshold: 55 };
    const refs = ["Returns are accepted within 14 days."];

    assert.equal(classifyScoreBand(90, thresholds), "pass");
    assert.equal(classifyScoreBand(85, thresholds), "pass");
    assert.equal(classifyScoreBand(84, thresholds), "needs_review");
    assert.equal(classifyScoreBand(55, thresholds), "needs_review");
    assert.equal(classifyScoreBand(54, thresholds), "fail");

    // 1. Score >= passThreshold -> PASS with score, reason, band, thresholds
    const passVerdict = parseSemanticResponse(
        JSON.stringify({ decision: "match", similarity: 92, matchedAnswerIndex: 0, reason: "Bot confirmed the 14-day return window." }),
        refs,
        thresholds,
        "gpt-6-luna",
    );
    assert.equal(passVerdict.passed, true);
    assert.equal(passVerdict.reviewRequired, false);
    assert.equal(passVerdict.needsReview, false);
    assert.equal(passVerdict.score, 92);
    assert.equal(passVerdict.thresholdBand, "pass");
    assert.deepEqual(passVerdict.appliedThresholds, thresholds);
    assert.equal(passVerdict.modelVersion, "gpt-6-luna");
    assert.match(passVerdict.explanation, /92%.*85%/);

    // 2. failThreshold <= score < passThreshold -> NEEDS_REVIEW (even if model guessed match!)
    const reviewVerdict = parseSemanticResponse(
        JSON.stringify({ decision: "match", similarity: 70, matchedAnswerIndex: 0, reason: "Reply mentioned returns without exact timeframe." }),
        refs,
        thresholds,
        "gpt-6-luna",
    );
    assert.equal(reviewVerdict.passed, false);
    assert.equal(reviewVerdict.reviewRequired, true);
    assert.equal(reviewVerdict.needsReview, true);
    assert.equal(reviewVerdict.score, 70);
    assert.equal(reviewVerdict.thresholdBand, "needs_review");
    assert.match(reviewVerdict.explanation, /Needs Review band 55%–84%/);

    // 3. score < failThreshold -> FAIL (even if model guessed uncertain!)
    const failVerdict = parseSemanticResponse(
        JSON.stringify({ decision: "uncertain", similarity: 30, matchedAnswerIndex: null, reason: "Reply stated 60 days instead of 14 days." }),
        refs,
        thresholds,
        "gpt-6-luna",
    );
    assert.equal(failVerdict.passed, false);
    assert.equal(failVerdict.reviewRequired, false);
    assert.equal(failVerdict.needsReview, false);
    assert.equal(failVerdict.score, 30);
    assert.equal(failVerdict.thresholdBand, "fail");
    assert.match(failVerdict.explanation, /below Fail threshold 55%/);

    // 4. Contradictory high score + model mismatch -> conservative NEEDS_REVIEW (never silently passes)
    const contradictory = applyScoreThresholds({
        score: 88,
        modelDecision: "mismatch",
        reason: "Negation differed from approved policy.",
        thresholds,
    });
    assert.equal(contradictory.passed, false);
    assert.equal(contradictory.needsReview, true);
    assert.equal(contradictory.thresholdBand, "needs_review");

    // 5. Missing/unparseable score -> NEEDS_REVIEW with non-empty reason
    const missingScore = parseSemanticResponse("not json", refs, thresholds);
    assert.equal(missingScore.passed, false);
    assert.equal(missingScore.needsReview, true);
    assert.ok(missingScore.explanation.trim().length > 0);
});

test("qaOutcome maps Needs Review band to NEEDS_REVIEW while preserving BLOCKED for legacy reviewRequired", () => {
    assert.equal(
        qaOutcome({
            status: "ERROR",
            disposition: "EXECUTED",
            attempts: [{ runtime: { reviewRequired: true, needsReview: true } }],
        }),
        "NEEDS_REVIEW",
    );
    assert.equal(
        qaOutcome({
            status: "ERROR",
            disposition: "EXECUTED",
            attempts: [{ runtime: { reviewRequired: true } }],
        }),
        "BLOCKED",
    );
});

test("redactEvidenceValue preserves banking FAQ prose while still redacting real credentials", () => {
    // Banking FAQ prose should NOT be falsely redacted (which would skip semantic scoring)
    const pinFaq = "How to reset your ATM PIN: Use an official PIN-management option and complete verification.";
    assert.equal(redactEvidenceValue(pinFaq), pinFaq);

    const otpFaq = "OTP: Check your mobile signal and wait before requesting another code.";
    assert.equal(redactEvidenceValue(otpFaq), otpFaq);

    const authFaq = "Pending authorization: One entry may be a temporary hold while the merchant settles.";
    assert.equal(redactEvidenceValue(authFaq), authFaq);

    // Real credentials MUST still be redacted
    assert.equal(redactEvidenceValue("Password: synthetic-workbook-password"), "Password: [redacted]");
    assert.equal(redactEvidenceValue("Password: mysecret"), "Password: [redacted]");
    assert.equal(redactEvidenceValue("password=mysecret"), "password=[redacted]");
    assert.equal(redactEvidenceValue("Your OTP: 482910"), "Your OTP: [redacted]");
    assert.equal(redactEvidenceValue("ATM PIN: 1234"), "ATM PIN: [redacted]");
    assert.equal(redactEvidenceValue('{"otp": "482910"}'), '{"otp": [redacted]}');
    const redactedAuth = redactEvidenceValue("Authorization: Bearer secretToken123");
    assert.equal(redactedAuth.includes("secretToken123"), false);
    assert.equal(redactedAuth.includes("[redacted]"), true);
});

test("AIV-06 Playwright end-to-end: semantic thresholds route Pass, Needs Review, and Fail with score & reason on every turn", { timeout: 60_000 }, async () => {
    const { server, url } = await startConversationFixture();
    const directory = await mkdtemp(path.join(tmpdir(), "qa-aiv06-"));
    try {
        const thresholds: QaThresholdConfig = { passThreshold: 85, failThreshold: 55 };
        const origin = new URL(url).origin;
        const chatUrl = url;
        const baseChat = {
            url: chatUrl,
            inputSelector: "#message",
            sendSelector: "#send",
            replySelector: ".bot-reply",
        };

        const makeCase = (key: string, title: string, input: string, expected: string): QaCaseSnapshot => ({
            caseId: key,
            key,
            version: 1,
            content: {
                title,
                precondition: "Open the local conversation fixture.",
                testData: "",
                steps: `Navigate to ${chatUrl}`,
                expected,
                method: "semantic",
                assertionMethods: {},
                draft: false,
                conversation: {
                    ...baseChat,
                    turns: [{ input, method: "semantic", answers: [expected] }],
                },
            },
        });

        const selection: QaCaseSnapshot[] = [
            makeCase("AIV06-PASS", "Score above Pass threshold", "What is the return period?", "Returns are allowed within two weeks."),
            makeCase("AIV06-REVIEW", "Score inside Needs Review band", "What is the return period?", "Returns are partially supported depending on item."),
            makeCase("AIV06-FAIL", "Score below Fail threshold", "What is the return period?", "No returns are allowed."),
        ];
        const source = path.join(directory, "aiv06.xlsx");
        await writeQaWorkbook(source, selection);

        const output = await runWorkflow({
            original: source,
            outputDir: path.join(directory, "out"),
            env: {
                ...process.env,
                QA_ALLOWED_ORIGINS: origin,
                QA_ALLOW_REPEAT: "1",
                QA_HEADLESS: "true",
                QA_TIMEOUT_MS: "5000",
                QA_ASSERTION_TIMEOUT_MS: "1500",
                QA_RETRY_DELAY_MS: "0",
            },
            validation: {
                caseValidation: new Map(selection.map((item) => [item.key, item.content])),
                semantic: async (expected) => {
                    const text = Array.isArray(expected) ? expected[0] ?? "" : expected;
                    if (text.includes("two weeks")) {
                        return applyScoreThresholds({
                            score: 94,
                            modelDecision: "match",
                            reason: "The reply confirmed the 14-day return period.",
                            matchedAnswer: text,
                            thresholds,
                            modelVersion: "test-model-v1",
                        });
                    }
                    if (text.includes("partially supported")) {
                        return applyScoreThresholds({
                            score: 68,
                            modelDecision: "uncertain",
                            reason: "Reply was partially aligned but omitted conditional terms.",
                            thresholds,
                            modelVersion: "test-model-v1",
                        });
                    }
                    return applyScoreThresholds({
                        score: 22,
                        modelDecision: "mismatch",
                        reason: "Reply contradicted the expected no-returns policy.",
                        thresholds,
                        modelVersion: "test-model-v1",
                    });
                },
            },
        });

        const manifest = JSON.parse(await readFile(output.executionResults, "utf8")) as { cases: CaseResult[] };
        const byKey = new Map(manifest.cases.map((row) => [row.testCaseId, row]));

        const passRow = byKey.get("AIV06-PASS")!;
        assert.equal(qaOutcome(passRow), "PASS");
        assert.equal(passRow.attempts[0]!.turns![0]!.score, 94);
        assert.equal(passRow.attempts[0]!.turns![0]!.thresholdBand, "pass");
        assert.ok(passRow.attempts[0]!.turns![0]!.explanation.trim().length > 0);

        const reviewRow = byKey.get("AIV06-REVIEW")!;
        assert.equal(qaOutcome(reviewRow), "NEEDS_REVIEW");
        assert.equal(reviewRow.attempts[0]!.turns![0]!.status, "REVIEW");
        assert.equal(reviewRow.attempts[0]!.turns![0]!.needsReviewBand, true);
        assert.equal(reviewRow.attempts[0]!.turns![0]!.score, 68);
        assert.equal(reviewRow.attempts[0]!.turns![0]!.thresholdBand, "needs_review");
        assert.deepEqual(reviewRow.attempts[0]!.turns![0]!.appliedThresholds, thresholds);
        assert.ok(reviewRow.attempts[0]!.turns![0]!.explanation.trim().length > 0);

        const failRow = byKey.get("AIV06-FAIL")!;
        assert.equal(qaOutcome(failRow), "FAIL");
        assert.equal(failRow.attempts[0]!.turns![0]!.score, 22);
        assert.equal(failRow.attempts[0]!.turns![0]!.thresholdBand, "fail");
        assert.ok(failRow.attempts[0]!.turns![0]!.explanation.trim().length > 0);
    } finally {
        server.close();
        await rm(directory, { recursive: true, force: true });
    }
});
