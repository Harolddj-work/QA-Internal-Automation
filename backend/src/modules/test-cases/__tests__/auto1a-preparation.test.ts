import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { credentialReviewMarker } from "../../../infrastructure/security/qa-credentials.ts";
import { prepareLibraryCases } from "../services/qa-preparation.ts";
import type { LibraryCase, ProjectQaPolicy } from "../../reviews/services/qa-workflow.ts";

describe("AUTO-1A Preparation Pipeline Integration", () => {
    it("prepares ordinary chat cases automatically without opening Chat Builder", async () => {
        const ordinaryCase: LibraryCase = {
            id: "auto-faq-1",
            case_key: "SHOP-001",
            current_version: 1,
            retired: false,
            content: {
                title: "Return window inquiry",
                precondition: "Store chatbot is online",
                testData: "Chat URL: https://shop.example.test/chat",
                steps: "Send chat message: What is your return window?",
                expected: "Chat reply 1 [semantic]: Items may be returned within 30 days.",
                method: "semantic",
                assertionMethods: {},
                draft: false,
            },
        };

        const [result] = await prepareLibraryCases([ordinaryCase]);
        assert.equal(result?.status, "READY");
        assert.equal(result?.readiness, "auto_ready");
        assert.equal(result?.analysis?.mode, "deterministic");
        assert.deepEqual(result?.analysis?.derivedBehaviorCheckTypes, ["empty_response"]);
        assert.equal(result?.analysis?.effectiveConversation?.turns[0]?.behaviorChecks?.[0]?.type, "empty_response");
        // Preserves exact legacy assertion text when only mandatory empty_response safeguard is auto-added
        assert.equal(result?.assertions?.[0], "Check turn 1 using semantic matching");
    });

    it("prepares mixed batches independently without letting exception cases block auto_ready cases", async () => {
        const readyCase: LibraryCase = {
            id: "batch-ready",
            case_key: "MIX-001",
            current_version: 1,
            retired: false,
            content: {
                title: "Order tracking FAQ",
                precondition: "Ready",
                testData: "Chat URL: https://retail.example.test/chat",
                steps:
                    "Send chat message: Hi, I need help with order ORD-5050\nSend chat message: What is the status?",
                expected: "Chat reply 1 [any]: Any reply\nChat reply 2 [contains]: ORD-5050",
                method: "contains",
                assertionMethods: {},
                draft: false,
            },
        };
        const warningCase: LibraryCase = {
            id: "batch-warning",
            case_key: "MIX-002",
            current_version: 2,
            retired: false,
            content: {
                title: "Optional NLU check",
                precondition: "Ready",
                testData: "Chat URL: https://retail.example.test/chat",
                steps: "Send chat message: Track order",
                expected: "Chat reply 1 [semantic]: Please share your order ID.",
                method: "semantic",
                assertionMethods: {},
                draft: false,
                conversation: {
                    url: "https://retail.example.test/chat",
                    inputSelector: '[data-qa-chat="input"]',
                    sendSelector: '[data-qa-chat="send"]',
                    replySelector: '[data-qa-chat="reply"]',
                    turns: [
                        {
                            id: "t1",
                            input: "Track order",
                            method: "semantic",
                            answers: ["Please share your order ID."],
                            nlu: { intent: "track_order", metadataPolicy: "optional" },
                        },
                    ],
                },
            },
        };
        const needsInputCase: LibraryCase = {
            id: "batch-needs-input",
            case_key: "MIX-003",
            current_version: 1,
            retired: false,
            content: {
                title: "After-hours support response",
                precondition: "Outside business hours",
                testData: "Chat URL: https://retail.example.test/chat",
                steps: "Send chat message: Can I speak to billing?",
                expected: "Chat reply 1 [semantic]: Billing is closed.",
                method: "semantic",
                assertionMethods: {},
                draft: false,
            },
        };
        const unsupportedCase: LibraryCase = {
            id: "batch-unsupported",
            case_key: "MIX-004",
            current_version: 1,
            retired: false,
            content: {
                title: "Required NLU confidence check",
                precondition: "Ready",
                testData: "Chat URL: https://retail.example.test/chat",
                steps: "Send chat message: Cancel order",
                expected: "Chat reply 1 [semantic]: Cancelled.",
                method: "semantic",
                assertionMethods: {},
                draft: false,
                conversation: {
                    url: "https://retail.example.test/chat",
                    inputSelector: '[data-qa-chat="input"]',
                    sendSelector: '[data-qa-chat="send"]',
                    replySelector: '[data-qa-chat="reply"]',
                    turns: [
                        {
                            id: "t1",
                            input: "Cancel order",
                            method: "semantic",
                            answers: ["Cancelled."],
                            nlu: { intent: "cancel_order", minConfidence: 0.85, metadataPolicy: "required" },
                        },
                    ],
                },
            },
        };
        const credentialCase: LibraryCase = {
            id: "batch-cred",
            case_key: "MIX-005",
            current_version: 1,
            retired: false,
            content: {
                title: "Inline secret review",
                precondition: "Ready",
                testData: `Chat URL: https://retail.example.test/chat\n${credentialReviewMarker}`,
                steps: "Send chat message: Hi",
                expected: "Chat reply 1 [exact]: Hello",
                method: "exact",
                assertionMethods: {},
                draft: false,
            },
        };

        const results = await prepareLibraryCases([
            readyCase,
            warningCase,
            needsInputCase,
            unsupportedCase,
            credentialCase,
        ]);
        const byId = new Map(results.map((item) => [item.id, item]));

        assert.equal(byId.get("batch-ready")?.status, "READY");
        assert.equal(byId.get("batch-ready")?.readiness, "auto_ready");
        assert.match(byId.get("batch-ready")?.assertions?.[1] ?? "", /context check/);

        assert.equal(byId.get("batch-warning")?.status, "READY");
        assert.equal(byId.get("batch-warning")?.readiness, "auto_ready_with_warnings");
        assert.equal(byId.get("batch-warning")?.analysis?.manualOverridePreserved, true);

        assert.equal(byId.get("batch-needs-input")?.status, "NEEDS_CLARIFICATION");
        assert.equal(byId.get("batch-needs-input")?.readiness, "needs_human_input");

        assert.equal(byId.get("batch-unsupported")?.status, "UNSUPPORTED");
        assert.equal(byId.get("batch-unsupported")?.readiness, "unsupported_or_unavailable");

        assert.equal(byId.get("batch-cred")?.status, "CREDENTIAL_REVIEW");
        assert.equal(byId.get("batch-cred")?.readiness, "invalid");
    });

    it("keeps project policies strictly isolated across projects", async () => {
        const businessHoursCase = (id: string, origin: string): LibraryCase => ({
            id,
            case_key: id.toUpperCase(),
            current_version: 1,
            retired: false,
            content: {
                title: "Business hours policy check",
                precondition: "After hours",
                testData: `Chat URL: ${origin}/chat`,
                steps: "Send chat message: Are you open now?",
                expected: "Chat reply 1 [semantic]: We are currently closed.",
                method: "semantic",
                assertionMethods: {},
                draft: false,
            },
        });

        const projectAPolicy: ProjectQaPolicy = {
            policyVersion: "proj-a-v1",
            businessHoursSchedule: {
                timezone: "UTC",
                windows: [{ days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "17:00" }],
            },
            permittedLanguages: ["en"],
        };

        const [projectAResult] = await prepareLibraryCases(
            [businessHoursCase("proj-a-1", "https://proj-a.example.test")],
            "project-a",
            undefined,
            { projectPolicy: projectAPolicy },
        );
        const [projectBResult] = await prepareLibraryCases(
            [businessHoursCase("proj-b-1", "https://proj-b.example.test")],
            "project-b",
        );

        assert.equal(projectAResult?.status, "READY");
        assert.equal(projectAResult?.readiness, "auto_ready");
        assert.ok(projectAResult?.analysis?.derivedBehaviorCheckTypes.includes("business_hours"));
        assert.ok(projectAResult?.analysis?.derivedBehaviorCheckTypes.includes("language"));

        assert.equal(projectBResult?.status, "NEEDS_CLARIFICATION");
        assert.equal(projectBResult?.readiness, "needs_human_input");
        assert.equal(projectBResult?.analysis?.derivedBehaviorCheckTypes.includes("business_hours"), false);
        assert.equal(projectBResult?.analysis?.derivedBehaviorCheckTypes.includes("language"), false);
    });
});
