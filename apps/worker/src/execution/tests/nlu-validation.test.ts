import test from "node:test";
import assert from "node:assert/strict";
import {
    hasNluExpectation,
    isValidConfidenceScore,
    mapNluOutcomeToExecutionVerdict,
    normalizeIntentName,
    validateTurnNlu,
} from "../../qa/nlu-validation.ts";
import {
    qaOutcome,
    type ConversationTurn,
    type NluExpectation,
    type PlatformNluSnapshot,
} from "../../qa/contracts.ts";

test("1. Intent matching supports normalization and detects mismatches", () => {
    assert.equal(normalizeIntentName("  Order-Status  Check  "), "order_status_check");
    assert.equal(normalizeIntentName("billing---refund__request"), "billing_refund_request");

    const passResult = validateTurnNlu(
        { intent: "order_status_check" },
        { intent: "  Order-Status Check ", source: "dialogflow" } satisfies PlatformNluSnapshot,
    );
    assert.ok(passResult);
    assert.equal(passResult.status, "PASS");
    assert.equal(passResult.hardFailure, false);
    assert.equal(passResult.requiresReview, false);
    assert.equal(passResult.metadataAvailable, true);
    assert.equal(passResult.source, "dialogflow");
    assert.equal(passResult.observedIntent, "Order-Status Check");
    assert.equal(passResult.checks.length, 1);
    assert.equal(passResult.checks[0]?.status, "PASS");

    const failResult = validateTurnNlu(
        { intent: "cancel_subscription" },
        { intent: "billing_inquiry" } satisfies PlatformNluSnapshot,
    );
    assert.ok(failResult);
    assert.equal(failResult.status, "FAIL");
    assert.equal(failResult.hardFailure, true);
    assert.equal(failResult.checks[0]?.status, "FAIL");
    assert.equal(failResult.checks[0]?.expected, "cancel_subscription");
    assert.equal(failResult.checks[0]?.observed, "billing_inquiry");
});

test("2. Confidence threshold evaluates above, equal to, and below minConfidence", () => {
    const above = validateTurnNlu({ minConfidence: 0.8 }, { confidence: 0.92 });
    assert.ok(above);
    assert.equal(above.status, "PASS");
    assert.equal(above.observedConfidence, 0.92);
    assert.equal(above.checks[0]?.status, "PASS");

    const equal = validateTurnNlu({ minConfidence: 0.8 }, { confidence: 0.8 });
    assert.ok(equal);
    assert.equal(equal.status, "PASS");
    assert.equal(equal.observedConfidence, 0.8);
    assert.equal(equal.checks[0]?.status, "PASS");

    const below = validateTurnNlu({ minConfidence: 0.8 }, { confidence: 0.799 });
    assert.ok(below);
    assert.equal(below.status, "FAIL");
    assert.equal(below.hardFailure, true);
    assert.equal(below.observedConfidence, 0.799);
    assert.equal(below.checks[0]?.status, "FAIL");
});

test("3. Invalid confidence values and out-of-range scales are handled deterministically", () => {
    assert.equal(isValidConfidenceScore(0), true);
    assert.equal(isValidConfidenceScore(1), true);
    assert.equal(isValidConfidenceScore(0.5), true);
    assert.equal(isValidConfidenceScore(85), false);
    assert.equal(isValidConfidenceScore(-0.1), false);
    assert.equal(isValidConfidenceScore(1.2), false);
    assert.equal(isValidConfidenceScore(Number.NaN), false);
    assert.equal(isValidConfidenceScore(Number.POSITIVE_INFINITY), false);
    assert.equal(isValidConfidenceScore("0.9"), false);

    for (const invalidConfig of [85, -0.1, 1.2, Number.NaN, Number.POSITIVE_INFINITY]) {
        const res = validateTurnNlu({ minConfidence: invalidConfig }, { confidence: 0.9 });
        assert.ok(res);
        assert.equal(res.status, "FAIL");
        assert.equal(res.hardFailure, true);
        assert.match(res.checks[0]?.reason ?? "", /0\.\.1/);
    }

    for (const invalidObserved of [85, -0.1, 1.2, Number.NaN, "0.9"]) {
        const res = validateTurnNlu({ minConfidence: 0.75 }, { confidence: invalidObserved });
        assert.ok(res);
        assert.equal(res.status, "UNAVAILABLE");
        assert.equal(res.hardFailure, false);
        assert.equal(res.observedConfidence, null);
        assert.equal(res.checks[0]?.status, "UNAVAILABLE");
    }
});

test("4. Entity checks handle exact, mismatch, confirmed absence, presence-only, multi-value, and case-insensitive keys", () => {
    const passRes = validateTurnNlu(
        {
            entities: {
                OrderId: "ORD-100",
                Category: ["Billing", "Refund"],
                SessionRef: { presenceOnly: true },
            },
        },
        {
            entities: {
                orderid: "  ord-100  ",
                CATEGORY: ["refund", "extra", "billing"],
                sessionref: "abc-999",
            },
        } satisfies PlatformNluSnapshot,
    );
    assert.ok(passRes);
    assert.equal(passRes.status, "PASS");
    assert.equal(passRes.checks.length, 3);
    assert.ok(passRes.checks.every((check) => check.status === "PASS"));

    const partialMismatch = validateTurnNlu(
        {
            entities: {
                tags: ["urgent", "vip"],
            },
        },
        {
            entities: {
                tags: ["urgent", "standard"],
            },
        },
    );
    assert.ok(partialMismatch);
    assert.equal(partialMismatch.status, "FAIL");
    assert.equal(partialMismatch.hardFailure, true);
    assert.match(partialMismatch.checks[0]?.reason ?? "", /vip/);

    const confirmedAbsent = validateTurnNlu(
        {
            entities: {
                order_id: "ORD-100",
                empty_str: "val",
                empty_arr: "val",
                null_val: "val",
            },
        },
        {
            entities: {
                empty_str: "   ",
                empty_arr: [],
                null_val: null,
            },
        },
    );
    assert.ok(confirmedAbsent);
    assert.equal(confirmedAbsent.status, "FAIL");
    assert.equal(confirmedAbsent.hardFailure, true);
    assert.equal(confirmedAbsent.checks.length, 4);
    assert.ok(confirmedAbsent.checks.every((check) => check.status === "FAIL"));
    assert.ok(confirmedAbsent.checks.every((check) => /absent/i.test(check.reason)));

    const emptyEntitiesObject = validateTurnNlu(
        { entities: { region: "us-east" } },
        { entities: {} },
    );
    assert.ok(emptyEntitiesObject);
    assert.equal(emptyEntitiesObject.status, "FAIL");
    assert.equal(emptyEntitiesObject.hardFailure, true);
    assert.equal(emptyEntitiesObject.metadataAvailable, true);
});

test("5. Sensitive entity redaction prevents raw secrets from leaking into checks or summary", () => {
    const secretOtp = "987654";
    const secretEmail = "alice.secret@example.com";
    const explicitSecret = "CUSTOM-SECRET-VAL-99";
    const envSecret = "TOP-SECRET-TOKEN-XYZ";

    const result = validateTurnNlu(
        {
            intent: "verify_account",
            entities: {
                otp: secretOtp,
                user_email: secretEmail,
                custom_field: { values: [explicitSecret], sensitive: true },
                note: `Contains ${envSecret}`,
            },
        },
        {
            intent: "verify_account",
            entities: {
                otp: "000000",
                user_email: "wrong.secret@example.com",
                custom_field: "WRONG-SECRET-VAL-88",
                note: `Contains ${envSecret}`,
            },
        },
        { sensitiveValues: [envSecret] },
    );

    assert.ok(result);
    assert.equal(result.status, "FAIL");

    const serialized = JSON.stringify(result);
    assert.equal(serialized.includes(secretOtp), false);
    assert.equal(serialized.includes("000000"), false);
    assert.equal(serialized.includes(secretEmail), false);
    assert.equal(serialized.includes("wrong.secret@example.com"), false);
    assert.equal(serialized.includes(explicitSecret), false);
    assert.equal(serialized.includes("WRONG-SECRET-VAL-88"), false);
    assert.equal(serialized.includes(envSecret), false);

    const otpCheck = result.checks.find((c) => c.entityName === "otp");
    assert.equal(otpCheck?.expected, "[redacted]");
    assert.equal(otpCheck?.observed, "[redacted]");
});

test("6. Completely unavailable metadata returns UNAVAILABLE and never fabricates data", () => {
    for (const missingSnapshot of [null, undefined]) {
        const res = validateTurnNlu(
            { intent: "greet", minConfidence: 0.7, entities: { name: "Alex" } },
            missingSnapshot,
        );
        assert.ok(res);
        assert.equal(res.status, "UNAVAILABLE");
        assert.equal(res.metadataAvailable, false);
        assert.equal(res.hardFailure, false);
        assert.equal(res.observedIntent, null);
        assert.equal(res.observedConfidence, null);
        assert.equal(res.checks.length, 3);
        assert.ok(res.checks.every((check) => check.status === "UNAVAILABLE"));
    }
});

test("7. Partially available metadata returns UNAVAILABLE, never PASS", () => {
    const res = validateTurnNlu(
        {
            intent: "track_order",
            minConfidence: 0.75,
            entities: { order_id: "ORD-1" },
        },
        {
            intent: "track_order",
            unavailableReason: "Confidence and entities not exposed by widget",
        } satisfies PlatformNluSnapshot,
    );
    assert.ok(res);
    assert.equal(res.status, "UNAVAILABLE");
    assert.equal(res.metadataAvailable, true);
    assert.equal(res.hardFailure, false);
    assert.equal(res.checks[0]?.status, "PASS");
    assert.equal(res.checks[1]?.status, "UNAVAILABLE");
    assert.equal(res.checks[2]?.status, "UNAVAILABLE");
    assert.match(res.checks[1]?.reason ?? "", /Confidence and entities not exposed/);

    const mapping = mapNluOutcomeToExecutionVerdict(res);
    assert.equal(mapping.countsAsPass, false);
    assert.equal(mapping.directive, "UNAVAILABLE_OPTIONAL");
});

test("8. Required vs optional metadataPolicy maps UNAVAILABLE to BLOCKED_REVIEW vs UNAVAILABLE_OPTIONAL", () => {
    const requiredRes = validateTurnNlu(
        { intent: "reset_password", metadataPolicy: "required" },
        null,
    );
    assert.ok(requiredRes);
    assert.equal(requiredRes.status, "UNAVAILABLE");
    assert.equal(requiredRes.metadataPolicy, "required");
    assert.equal(requiredRes.requiresReview, true);

    const requiredMapping = mapNluOutcomeToExecutionVerdict(requiredRes);
    assert.equal(requiredMapping.directive, "BLOCKED_REVIEW");
    assert.equal(requiredMapping.blocksTurn, true);
    assert.equal(requiredMapping.failsTurn, false);
    assert.equal(requiredMapping.countsAsPass, false);

    const optionalRes = validateTurnNlu(
        { intent: "reset_password" },
        null,
    );
    assert.ok(optionalRes);
    assert.equal(optionalRes.status, "UNAVAILABLE");
    assert.equal(optionalRes.metadataPolicy, "optional");
    assert.equal(optionalRes.requiresReview, false);

    const optionalMapping = mapNluOutcomeToExecutionVerdict(optionalRes);
    assert.equal(optionalMapping.directive, "UNAVAILABLE_OPTIONAL");
    assert.equal(optionalMapping.blocksTurn, false);
    assert.equal(optionalMapping.failsTurn, false);
    assert.equal(optionalMapping.countsAsPass, false);
});

test("9. No NLU configuration returns null and maps to NOT_CONFIGURED", () => {
    const emptyCases: Array<NluExpectation | null | undefined> = [
        undefined,
        null,
        {},
        { intent: "   " },
        { entities: {} },
        { intent: "", entities: {}, metadataPolicy: "required" },
    ];

    for (const config of emptyCases) {
        assert.equal(hasNluExpectation(config), false);
        const res = validateTurnNlu(config, { intent: "anything", confidence: 0.99 });
        assert.equal(res, null);
        const mapping = mapNluOutcomeToExecutionVerdict(res);
        assert.equal(mapping.directive, "NOT_CONFIGURED");
        assert.equal(mapping.failsTurn, false);
        assert.equal(mapping.blocksTurn, false);
        assert.equal(mapping.countsAsPass, false);
    }
});

test("10. Confirmed hard failure combined with unavailable metadata always resolves to FAIL", () => {
    const res = validateTurnNlu(
        {
            intent: "cancel_order",
            minConfidence: 0.8,
            entities: { order_id: "ORD-42" },
            metadataPolicy: "required",
        },
        {
            intent: "greet",
            confidence: null,
            entities: null,
        } satisfies PlatformNluSnapshot,
    );
    assert.ok(res);
    assert.equal(res.status, "FAIL");
    assert.equal(res.hardFailure, true);
    assert.equal(res.requiresReview, false);

    const mapping = mapNluOutcomeToExecutionVerdict(res);
    assert.equal(mapping.directive, "FAIL");
    assert.equal(mapping.failsTurn, true);
    assert.equal(mapping.blocksTurn, false);
    assert.equal(mapping.countsAsPass, false);
});

test("11. Malformed or unexpected runtime metadata never throws and returns UNAVAILABLE", () => {
    const malformedSnapshots: unknown[] = [
        "raw-string",
        42,
        true,
        ["array-payload"],
        { intent: 123, confidence: { score: 0.9 }, entities: ["not-an-object"] },
        { intent: "   ", confidence: "high", entities: { item: 999 } },
        { intent: "buy", entities: { item: [123, null, {}] } },
    ];

    for (const snapshot of malformedSnapshots) {
        const res = validateTurnNlu(
            { intent: "buy", minConfidence: 0.5, entities: { item: "shoe" } },
            snapshot,
        );
        assert.ok(res);
        assert.equal(res.hardFailure, false);
        assert.equal(res.status, "UNAVAILABLE");
    }
});

test("12. Backward compatibility with existing AIV-01/AIV-02 contracts and verdict mapping", () => {
    const legacyTurn: ConversationTurn = {
        input: "What are your hours?",
        method: "semantic",
        answers: ["We are open 9am to 5pm."],
    };
    assert.equal(legacyTurn.nlu, undefined);
    assert.equal(validateTurnNlu(legacyTurn.nlu, undefined), null);
    assert.equal(mapNluOutcomeToExecutionVerdict(null).directive, "NOT_CONFIGURED");

    assert.equal(qaOutcome({ status: "PASS", disposition: "EXECUTED" }), "PASS");
    assert.equal(
        qaOutcome({ status: "PASS", disposition: "EXECUTED", attempts: [{ runtime: { reviewRequired: true } }] }),
        "BLOCKED",
    );

    // Hard NLU failure forces failsTurn: true independent of semantic match
    const hardFail = validateTurnNlu(
        { intent: "refund_request" },
        { intent: "general_faq", confidence: 0.95 },
    );
    const verdict = mapNluOutcomeToExecutionVerdict(hardFail);
    assert.equal(verdict.directive, "FAIL");
    assert.equal(verdict.failsTurn, true);
    assert.equal(verdict.countsAsPass, false);

    // Passing NLU maps to PASS with countsAsPass: true
    const fullPass = validateTurnNlu(
        { intent: "refund_request", minConfidence: 0.8 },
        { intent: "refund_request", confidence: 0.95 },
    );
    const passVerdict = mapNluOutcomeToExecutionVerdict(fullPass);
    assert.equal(passVerdict.directive, "PASS");
    assert.equal(passVerdict.failsTurn, false);
    assert.equal(passVerdict.blocksTurn, false);
    assert.equal(passVerdict.countsAsPass, true);
});
