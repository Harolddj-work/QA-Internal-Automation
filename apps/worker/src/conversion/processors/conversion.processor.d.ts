import { planTestCase } from "../ai/planner.js";
import type { PlannerResult } from "../types/conversion.types.js";
export declare function convertPipelineData(raw: unknown, onProgress?: (message: string) => void, limit?: number, plannerOverride?: (input: Parameters<typeof planTestCase>[0]) => Promise<PlannerResult>): Promise<{
    instructions: {
        testCaseId: string;
        sourceSheet: string;
        sourceRow: number;
        channel: string | null;
        actorRole: string | null;
        scenario: string | null;
        preCondition: string | null;
        sourceTestSteps: string;
        executionProfile: {
            mode: "browser" | "conversation" | "hybrid";
            conversationTransport: "text" | "webrtc" | null;
        };
        status: "NEEDS_CLARIFICATION" | "READY" | "UNSUPPORTED" | "INVALID" | "CONVERSION_ERROR";
        actions: ({
            description: string;
            type: "navigate";
            url: string;
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "click";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "fill";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            value: string;
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "select";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            value: string;
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "check";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "uncheck";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "press";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            key: string;
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "hover";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "waitFor";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            state: "visible" | "hidden" | "attached" | "detached";
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "sendMessage";
            message: string;
            transport: "text" | "webrtc" | "unknown";
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
            interfaceHint?: string | undefined;
        } | {
            description: string;
            type: "expectResponse";
            expectedText: string;
            match: "exact" | "contains";
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "unsupported";
            reason: string;
            sourceStep: string;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        })[];
        assertions: ({
            description: string;
            type: "visible";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "hidden";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "text";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            expected: string;
            match: "exact" | "contains";
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "url";
            expected: string;
            match: "exact" | "contains";
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "enabled";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "disabled";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "value";
            locator: {
                strategy: "role" | "label" | "placeholder" | "text" | "testId" | "css" | "xpath";
                value: string;
                name?: string | undefined;
                exact?: boolean | undefined;
            };
            expected: string;
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "conversationResponse";
            expectedText: string;
            match: "exact" | "contains";
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "conversationBehavior";
            expectedBehavior: string;
            evaluator: "semantic";
            evidence: "conversation_transcript";
            passCriteria: string[];
            failCriteria: string[];
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
        } | {
            description: string;
            type: "external";
            target: "zendesk_api" | "cognigy_api";
            resource: string;
            operation: "contains" | "exists" | "not_exists" | "equals";
            sourceStep?: string | undefined;
            mappingSource?: "DETERMINISTIC" | "AI" | undefined;
            correlation?: string | undefined;
            field?: string | undefined;
            expected?: string | undefined;
        })[];
        verificationRequirements: {
            target: "zendesk_api" | "cognigy_api" | "manual";
            capability: "custom" | "ticket_exists" | "protected_lookup_absent" | "handover_initiated" | "reference_value_verified";
            description: string;
            expectedOutcome: string;
            evidenceNeeded: string;
            status: "NEEDS_CLARIFICATION";
            clarificationQuestion: string;
            blocking: true;
            correlationStrategy?: string | undefined;
        }[];
        unmappableSteps: {
            step: string;
            reason: string;
        }[];
        clarificationQuestions: string[];
        notes: string[];
        defaultAssertionApplied: false;
        requiredAdapters: ("zendesk_api" | "cognigy_api" | "conversation" | "playwright" | "semantic_evaluator")[];
    }[];
    report: {
        contractVersion: number;
        sourceFile: string | null;
        sourceProcessedAt: string | null;
        generatedAt: string;
        totalPipelineCases: number;
        skippedAlreadyPassed: number;
        excludedFromPlanningManualReview: number;
        eligibleForConversion: number;
        processedThisRun: number;
        remainingEligible: number;
        convertedReady: number;
        needsClarification: number;
        unsupported: number;
        invalid: number;
        conversionErrors: number;
        aiUsage: {
            strategy: string;
            aiEnabled: boolean;
            aiMode: string;
            processedCases: number;
            totalSourceSteps: number;
            deterministicMappedSteps: number;
            unresolvedSteps: number;
            deterministicActions: number;
            deterministicAssertions: number;
            deterministicClarificationItems: number;
            deterministicCases: number;
            deterministicReviewCases: number;
            aiAssistedCases: number;
            aiCalls: number;
            aiPlannerInvocations: number;
            aiCallMetric: string;
            aiStepMetric: string;
            aiExpectedOutputMetric: string;
            aiAssistedSteps: number;
            aiAssistedExpectedOutputs: number;
            aiGeneratedActions: number;
            aiGeneratedAssertions: number;
            stepsRequiringClarification: number;
            stepDispositionCounts: {
                mapped: number;
                deferredToAi: number;
                needsClarification: number;
                coveredByClarification: number;
                contextForAssertions: number;
            };
            cases: {
                testCaseId: string;
                sourceSheet: string;
                sourceRow: number;
                planningMode: "DETERMINISTIC" | "AI_ASSISTED" | "DETERMINISTIC_REVIEW";
                aiCalls: number;
                deterministicMappedSteps: number;
                unresolvedSteps: number;
                aiAssistedSteps: number;
                aiAssistedExpectedOutput: boolean;
                deterministicActions: number;
                aiGeneratedActions: number;
                deterministicAssertions: number;
                aiGeneratedAssertions: number;
                stepDispositions: Array<{
                    sourceStep: string;
                    disposition: string;
                    reason?: string;
                }>;
            }[];
        };
        errors: {
            testCaseId: string;
            sourceSheet: string;
            sourceRow: number;
            error: string;
            status: "INVALID" | "CONVERSION_ERROR";
        }[];
        cases: {
            testCaseId: string;
            sourceSheet: string;
            sourceRow: number;
            status: "NEEDS_CLARIFICATION" | "READY" | "UNSUPPORTED" | "INVALID" | "CONVERSION_ERROR";
            executionProfile: {
                mode: "browser" | "conversation" | "hybrid";
                conversationTransport: "text" | "webrtc" | null;
            };
            requiredAdapters: ("zendesk_api" | "cognigy_api" | "conversation" | "playwright" | "semantic_evaluator")[];
            verificationRequirements: {
                target: "zendesk_api" | "cognigy_api" | "manual";
                capability: "custom" | "ticket_exists" | "protected_lookup_absent" | "handover_initiated" | "reference_value_verified";
                description: string;
                expectedOutcome: string;
                evidenceNeeded: string;
                status: "NEEDS_CLARIFICATION";
                clarificationQuestion: string;
                blocking: true;
                correlationStrategy?: string | undefined;
            }[];
            clarificationQuestions: string[];
            mapping: {
                actions: {
                    deterministic: number;
                    ai: number;
                };
                assertions: {
                    deterministic: number;
                    ai: number;
                };
            };
            stepMapping: {
                sourceStep: string;
                disposition: string;
                reason?: string;
            }[];
            issues: string[];
        }[];
    };
}>;
//# sourceMappingURL=conversion.processor.d.ts.map