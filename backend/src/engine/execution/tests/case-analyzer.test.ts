import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    analyzeConversationCase,
    DETERMINISTIC_ANALYZER_VERSION,
    resolveAvailableNluSourcesForUrl,
} from "../../qa/case-analyzer.ts";
import type {
    BrowserConversation,
    BusinessHoursScheduleConfig,
    ProjectQaPolicy,
    QaCaseContent,
} from "../../qa/contracts.ts";

function makeContent(overrides: Partial<QaCaseContent> = {}): QaCaseContent {
    return {
        title: "Customer FAQ inquiry",
        precondition: "Sandbox chatbot is online",
        testData: "Chat URL: https://shop.example.test/chat",
        steps: "Send chat message: What is your return policy?",
        expected: "Chat reply 1 [semantic]: Returns are accepted within 14 days.",
        method: "semantic",
        assertionMethods: {},
        draft: false,
        ...overrides,
    };
}

function makeConversation(overrides: Partial<BrowserConversation> = {}): BrowserConversation {
    return {
        url: "https://shop.example.test/chat",
        inputSelector: '[data-qa-chat="input"]',
        sendSelector: '[data-qa-chat="send"]',
        replySelector: '[data-qa-chat="reply"]',
        turns: [
            {
                input: "What is your return policy?",
                method: "semantic",
                answers: ["Returns are accepted within 14 days."],
            },
        ],
        ...overrides,
    };
}

const sampleSchedule: BusinessHoursScheduleConfig = {
    timezone: "Asia/Manila",
    windows: [{ days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "18:00" }],
};

describe("AUTO-1A Deterministic Case Analyzer", () => {
    it("marks an ordinary single-turn FAQ case auto_ready with only mandatory empty_response safeguard", () => {
        const result = analyzeConversationCase({
            content: makeContent(),
            conversation: makeConversation(),
        });

        assert.equal(result.analyzerVersion, DETERMINISTIC_ANALYZER_VERSION);
        assert.equal(result.mode, "deterministic");
        assert.equal(result.readiness, "auto_ready");
        assert.equal(result.manualOverridePreserved, false);
        assert.deepEqual(result.derivedBehaviorCheckTypes, ["empty_response"]);
        assert.equal(result.effectiveConversation?.behaviorChecks, undefined);
        assert.deepEqual(result.effectiveConversation?.turns[0]?.behaviorChecks, [
            { type: "empty_response", policy: "required", method: "deterministic", stage: "turn" },
        ]);
        // Explicit workbook assertion is untouched
        assert.equal(result.effectiveConversation?.turns[0]?.method, "semantic");
        assert.deepEqual(result.effectiveConversation?.turns[0]?.answers, [
            "Returns are accepted within 14 days.",
        ]);
    });

    it("extracts grounded customer details only from turn.input and never from testData-only values", () => {
        const content = makeContent({
            title: "Multi-turn order status and recall check",
            testData:
                "Chat URL: https://retail.example.test/chat\nOrder ID: ORD-TESTDATA-ONLY-999\nEmail: hidden@example.test\nName: Ignored Testdata",
            steps:
                "Send chat message: My name is Maria Santos and my order ORD-44551 was paid $125.50 via credit card on 2026-12-10. Email: maria@example.test, phone: +63 917 555 0192, ref #REF-8821, account ACCT-778899.\nSend chat message: Can you check the status?",
            expected:
                "Chat reply 1 [any]: Any non-empty bot reply\nChat reply 2 [contains]: ORD-44551",
        });
        const conversation = makeConversation({
            url: "https://retail.example.test/chat",
            turns: [
                {
                    id: "t1",
                    input:
                        "My name is Maria Santos and my order ORD-44551 was paid $125.50 via credit card on 2026-12-10. Email: maria@example.test, phone: +63 917 555 0192, ref #REF-8821, account ACCT-778899.",
                    method: "regex",
                    answers: ["\\S+"],
                    setupTurn: true,
                },
                {
                    id: "t2",
                    input: "Can you check the status?",
                    method: "contains",
                    answers: ["ORD-44551"],
                },
            ],
        });

        const result = analyzeConversationCase({ content, conversation });
        assert.equal(result.readiness, "auto_ready");

        const bySlot = new Map(result.extractedCustomerDetails.map((item) => [item.slot, item]));
        assert.equal(bySlot.get("customer_name")?.displayValue, "Maria Santos");
        assert.equal(bySlot.get("order_id")?.displayValue, "ORD-44551");
        assert.equal(bySlot.get("reference_number")?.displayValue, "REF-8821");
        assert.equal(bySlot.get("transaction_amount")?.displayValue, "$125.50");
        assert.equal(bySlot.get("transaction_date")?.displayValue, "2026-12-10");
        assert.equal(bySlot.get("transaction_method")?.displayValue, "credit card");
        assert.equal(bySlot.get("customer_name")?.sourceTurnIndex, 0);
        assert.equal(bySlot.get("customer_name")?.sourceTurnId, "t1");

        // Sensitive values must be redacted in analysis summary and recall assertions
        assert.equal(bySlot.get("customer_email")?.sensitive, true);
        assert.equal(bySlot.get("customer_email")?.displayValue, "[redacted]");
        assert.equal(bySlot.get("phone_number")?.sensitive, true);
        assert.equal(bySlot.get("phone_number")?.displayValue, "[redacted]");
        assert.equal(bySlot.get("account_number")?.sensitive, true);
        assert.equal(bySlot.get("account_number")?.displayValue, "[redacted]");

        // TestData-only values must NEVER appear
        assert.equal(
            result.extractedCustomerDetails.some((item) => item.displayValue.includes("ORD-TESTDATA-ONLY-999")),
            false,
        );
        assert.equal(
            result.effectiveConversation?.turns[0]?.suppliesContext?.some(
                (supply) => supply.value === "ORD-TESTDATA-ONLY-999",
            ),
            false,
        );

        // Multi-turn + early supplied slot auto-enables repeated-request detection
        assert.equal(result.effectiveConversation?.contextValidation?.detectRepeatedRequests, true);
        assert.equal(result.effectiveConversation?.contextValidation?.policy, "required");

        // Explicit recall derived because title includes "recall"
        assert.ok(result.derivedRecallAssertions.length >= 6);
        assert.equal(
            result.derivedRecallAssertions.find((item) => item.slot === "order_id")?.expectedDisplayValue,
            "ORD-44551",
        );
        assert.equal(
            result.derivedRecallAssertions.find((item) => item.slot === "customer_email")?.expectedDisplayValue,
            "[redacted]",
        );
    });

    it("enforces 5-tier precedence and distinguishes absent vs explicitly disabled optional checks", () => {
        const policy: ProjectQaPolicy = {
            policyVersion: "pol-v2",
            permittedLanguages: ["es"],
            toneRubric: "Always remain concise and empathetic.",
        };
        const content = makeContent({
            title: "Greeting check with explicit override",
            steps: "Send chat message: Hello",
            expected: "Chat reply 1 [exact]: Hello! How may I help?",
            conversation: makeConversation({
                disabledAutoBehaviorChecks: ["empty_response", "greeting"],
                contextValidation: { detectRepeatedRequests: false },
                turns: [
                    {
                        id: "turn-1",
                        input: "My name is Alex Rivera and order ORD-1001",
                        method: "exact",
                        answers: ["Hello! How may I help?"],
                    },
                    {
                        id: "turn-2",
                        input: "Where is it?",
                        method: "exact",
                        answers: ["On the way."],
                    },
                ],
            }),
        });

        const result = analyzeConversationCase({
            content,
            conversation: content.conversation!,
            projectPolicy: policy,
        });

        assert.equal(result.manualOverridePreserved, true);
        // Tier 1 safeguard cannot be disabled
        assert.ok(result.warnings.some((warning) => /empty_response/i.test(warning)));
        assert.ok(
            result.effectiveConversation?.turns[0]?.behaviorChecks?.some(
                (check) => check.type === "empty_response" && check.policy === "required",
            ),
        );
        // Explicit disable respected for optional greeting check
        assert.equal(result.derivedBehaviorCheckTypes.includes("greeting"), false);
        assert.ok(
            result.provenance.some(
                (entry) =>
                    entry.field === "behaviorChecks.greeting"
                    && entry.source === "manual_override"
                    && entry.explicitDisabled === true,
            ),
        );
        // Explicit disable respected for detectRepeatedRequests
        assert.equal(result.effectiveConversation?.contextValidation?.detectRepeatedRequests, false);
        assert.ok(
            result.provenance.some(
                (entry) =>
                    entry.field === "contextValidation.detectRepeatedRequests"
                    && entry.source === "manual_override"
                    && entry.explicitDisabled === true,
            ),
        );
        // Tier 3 explicit workbook exact matching preserved
        assert.equal(result.effectiveConversation?.turns[0]?.method, "exact");
        // Tier 4 project policy applied for unset language/tone checks
        assert.ok(result.derivedBehaviorCheckTypes.includes("language"));
        assert.ok(result.derivedBehaviorCheckTypes.includes("tone"));
        assert.ok(
            result.provenance.some(
                (entry) => entry.field === "behaviorChecks.language" && entry.source === "project_policy",
            ),
        );
    });

    it("handles business_hours without fabricating schedules and applies project policy when configured", () => {
        const content = makeContent({
            title: "After-hours support inquiry",
            expected: "Chat reply 1 [semantic]: Support is currently closed.",
        });
        const conversation = makeConversation();

        const withoutPolicy = analyzeConversationCase({ content, conversation });
        assert.equal(withoutPolicy.readiness, "needs_human_input");
        assert.ok(
            withoutPolicy.missingRequirements.some((req) => req.code === "MISSING_BUSINESS_HOURS_SCHEDULE"),
        );
        assert.equal(withoutPolicy.derivedBehaviorCheckTypes.includes("business_hours"), false);

        const withPolicy = analyzeConversationCase({
            content,
            conversation,
            projectPolicy: { businessHoursSchedule: sampleSchedule },
        });
        assert.equal(withPolicy.readiness, "auto_ready");
        const bhCheck = withPolicy.effectiveConversation?.behaviorChecks?.find(
            (check) => check.type === "business_hours",
        );
        assert.deepEqual(bhCheck?.schedule, sampleSchedule);
    });

    it("selectively derives greeting, fallback, data_capture, language, tone, and handover checks", () => {
        const content = makeContent({
            title: "Initial greeting and out-of-scope fallback in Tagalog",
            precondition: "Ask the customer for email and use a polite tone.",
            expected: "Chat reply 1 [semantic]: Kumusta! Maaari ko bang makuha ang iyong email?",
        });
        const result = analyzeConversationCase({
            content,
            conversation: makeConversation({
                turns: [
                    {
                        input: "asdfghjkl",
                        method: "semantic",
                        answers: ["Kumusta! Maaari ko bang makuha ang iyong email?"],
                    },
                ],
            }),
        });

        assert.equal(result.readiness, "auto_ready");
        assert.ok(result.derivedBehaviorCheckTypes.includes("empty_response"));
        assert.ok(result.derivedBehaviorCheckTypes.includes("greeting"));
        assert.ok(result.derivedBehaviorCheckTypes.includes("fallback"));
        assert.ok(result.derivedBehaviorCheckTypes.includes("data_capture"));
        assert.ok(result.derivedBehaviorCheckTypes.includes("language"));
        assert.ok(result.derivedBehaviorCheckTypes.includes("tone"));
        assert.equal(result.derivedBehaviorCheckTypes.includes("business_hours"), false);
        assert.equal(result.derivedBehaviorCheckTypes.includes("handover"), false);

        const langCheck = result.effectiveConversation?.behaviorChecks?.find(
            (check) => check.type === "language",
        );
        assert.deepEqual(langCheck?.expectedLanguages, ["tl"]);

        const greetingCheck = result.effectiveConversation?.behaviorChecks?.find(
            (check) => check.type === "greeting",
        );
        assert.equal(greetingCheck?.stage, "initial_greeting");
    });

    it("refuses to invent conditional branches and marks ambiguous branching prose as needs_human_input", () => {
        const content = makeContent({
            title: "Conditional routing",
            steps:
                "Send chat message: Check my claim\nIf the bot asks for ID then go to turn 2, otherwise end.",
        });
        const result = analyzeConversationCase({
            content,
            conversation: makeConversation(),
        });

        assert.equal(result.readiness, "needs_human_input");
        assert.ok(
            result.missingRequirements.some((req) => req.code === "AMBIGUOUS_CONDITIONAL_BRANCH"),
        );
        assert.equal(result.effectiveConversation?.turns[0]?.branches, undefined);
    });

    it("preserves required vs optional AIV-03 native NLU evidence and never fabricates Pass", () => {
        const requiredConversation = makeConversation({
            turns: [
                {
                    input: "Track my package",
                    method: "semantic",
                    answers: ["Sure, please share your tracking number."],
                    nlu: { intent: "track_order", minConfidence: 0.8, metadataPolicy: "required" },
                },
            ],
        });
        const requiredUnavailable = analyzeConversationCase({
            content: makeContent({ conversation: requiredConversation }),
            conversation: requiredConversation,
            availableNluSources: [],
        });
        assert.equal(requiredUnavailable.readiness, "unsupported_or_unavailable");
        assert.deepEqual(requiredUnavailable.requiredUnavailableChecks, ["Turn 1 native NLU metadata"]);
        assert.ok(
            requiredUnavailable.missingRequirements.some(
                (req) => req.code === "REQUIRED_NLU_METADATA_UNAVAILABLE" && req.requiredEvidence === true,
            ),
        );

        const requiredAvailable = analyzeConversationCase({
            content: makeContent({ conversation: requiredConversation }),
            conversation: requiredConversation,
            availableNluSources: ["nlu-api-v1"],
        });
        assert.equal(requiredAvailable.readiness, "auto_ready");

        const optionalConversation = makeConversation({
            turns: [
                {
                    input: "Track my package",
                    method: "semantic",
                    answers: ["Sure, please share your tracking number."],
                    nlu: { intent: "track_order", metadataPolicy: "optional" },
                },
            ],
        });
        const optionalUnavailable = analyzeConversationCase({
            content: makeContent({ conversation: optionalConversation }),
            conversation: optionalConversation,
            availableNluSources: [],
        });
        assert.equal(optionalUnavailable.readiness, "auto_ready_with_warnings");
        assert.deepEqual(optionalUnavailable.optionalUnavailableChecks, ["Turn 1 native NLU metadata"]);
        assert.equal(optionalUnavailable.requiredUnavailableChecks.length, 0);
    });

    it("reports required confirmed_transfer handover unavailable when environment lacks handover evidence", () => {
        const content = makeContent({
            title: "Confirmed transfer to live agent",
            expected: "Chat reply 1 [semantic]: Transfer confirmed to queue.",
        });
        const unavailable = analyzeConversationCase({
            content,
            conversation: makeConversation(),
        });
        assert.equal(unavailable.readiness, "unsupported_or_unavailable");
        assert.ok(unavailable.requiredUnavailableChecks.includes("handover (confirmed_transfer)"));

        const available = analyzeConversationCase({
            content,
            conversation: makeConversation(),
            projectPolicy: { handoverEvidenceAvailable: true },
        });
        assert.equal(available.readiness, "auto_ready");
    });

    it("blocks credential review markers and invalid branching graphs as invalid", () => {
        const credResult = analyzeConversationCase({
            content: makeContent({
                testData: "Chat URL: https://shop.example.test/chat\n{{CREDENTIAL_REVIEW_REQUIRED}}",
            }),
            conversation: makeConversation(),
        });
        assert.equal(credResult.readiness, "invalid");
        assert.ok(credResult.missingRequirements.some((req) => req.code === "CREDENTIAL_REVIEW_REQUIRED"));

        const brokenGraph = makeConversation({
            turns: [
                {
                    id: "t1",
                    input: "Hi",
                    method: "exact",
                    answers: ["Hello"],
                    branches: [{ when: { replyMatch: { method: "contains", expected: "Hello" } }, nextTurnId: "missing-turn" }],
                },
            ],
        });
        const graphResult = analyzeConversationCase({
            content: makeContent({ conversation: brokenGraph }),
            conversation: brokenGraph,
        });
        assert.equal(graphResult.readiness, "invalid");
        assert.ok(graphResult.missingRequirements.some((req) => req.code === "INVALID_CONVERSATION_GRAPH"));
    });

    it("resolves allowlisted NLU sources strictly by origin without inventing sources for invalid config", () => {
        const raw = JSON.stringify([
            {
                id: "clinic-nlu",
                type: "http_json",
                origin: "https://clinic.example.test",
                confidenceScale: "0_1",
                paths: { intentPath: "nlu.intent" },
            },
        ]);
        assert.deepEqual(
            resolveAvailableNluSourcesForUrl("https://clinic.example.test/chat", raw),
            ["clinic-nlu"],
        );
        assert.deepEqual(
            resolveAvailableNluSourcesForUrl("https://other.example.test/chat", raw),
            [],
        );
        assert.deepEqual(
            resolveAvailableNluSourcesForUrl("https://clinic.example.test/chat", "{bad json"),
            [],
        );
    });
});
