import { z } from "zod";
export declare const PipelineCaseSchema: z.ZodObject<{
    sourceSheet: z.ZodString;
    sourceRow: z.ZodNumber;
    testCaseId: z.ZodString;
    channel: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    actorRole: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    testScenario: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    preCondition: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    testData: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    testSteps: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    expectedOutput: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    originalStatus: z.ZodOptional<z.ZodNullable<z.ZodString>>;
    classification: z.ZodEnum<{
        SKIPPED_ALREADY_PASSED: "SKIPPED_ALREADY_PASSED";
        READY_FOR_PLANNING: "READY_FOR_PLANNING";
        NEEDS_MANUAL_REVIEW: "NEEDS_MANUAL_REVIEW";
    }>;
    issues: z.ZodOptional<z.ZodArray<z.ZodObject<{
        code: z.ZodString;
        message: z.ZodString;
        field: z.ZodOptional<z.ZodString>;
    }, z.core.$strip>>>;
}, z.core.$strip>;
export declare const PipelineInputSchema: z.ZodObject<{
    inputFile: z.ZodOptional<z.ZodString>;
    processedAt: z.ZodOptional<z.ZodString>;
    totalTestCases: z.ZodOptional<z.ZodNumber>;
    readyForPlanning: z.ZodOptional<z.ZodNumber>;
    cases: z.ZodArray<z.ZodObject<{
        sourceSheet: z.ZodString;
        sourceRow: z.ZodNumber;
        testCaseId: z.ZodString;
        channel: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        actorRole: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        testScenario: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        preCondition: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        testData: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        testSteps: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        expectedOutput: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        originalStatus: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        classification: z.ZodEnum<{
            SKIPPED_ALREADY_PASSED: "SKIPPED_ALREADY_PASSED";
            READY_FOR_PLANNING: "READY_FOR_PLANNING";
            NEEDS_MANUAL_REVIEW: "NEEDS_MANUAL_REVIEW";
        }>;
        issues: z.ZodOptional<z.ZodArray<z.ZodObject<{
            code: z.ZodString;
            message: z.ZodString;
            field: z.ZodOptional<z.ZodString>;
        }, z.core.$strip>>>;
    }, z.core.$strip>>;
}, z.core.$strip>;
export declare const ExecutionProfileSchema: z.ZodObject<{
    mode: z.ZodEnum<{
        browser: "browser";
        conversation: "conversation";
        hybrid: "hybrid";
    }>;
    conversationTransport: z.ZodNullable<z.ZodEnum<{
        text: "text";
        webrtc: "webrtc";
    }>>;
}, z.core.$strict>;
export declare const InstructionCaseSchema: z.ZodObject<{
    testCaseId: z.ZodString;
    sourceSheet: z.ZodString;
    sourceRow: z.ZodNumber;
    channel: z.ZodNullable<z.ZodString>;
    actorRole: z.ZodNullable<z.ZodString>;
    scenario: z.ZodNullable<z.ZodString>;
    preCondition: z.ZodNullable<z.ZodString>;
    sourceTestSteps: z.ZodString;
    executionProfile: z.ZodObject<{
        mode: z.ZodEnum<{
            browser: "browser";
            conversation: "conversation";
            hybrid: "hybrid";
        }>;
        conversationTransport: z.ZodNullable<z.ZodEnum<{
            text: "text";
            webrtc: "webrtc";
        }>>;
    }, z.core.$strict>;
    status: z.ZodEnum<{
        NEEDS_CLARIFICATION: "NEEDS_CLARIFICATION";
        READY: "READY";
        UNSUPPORTED: "UNSUPPORTED";
        INVALID: "INVALID";
        CONVERSION_ERROR: "CONVERSION_ERROR";
    }>;
    actions: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"navigate">;
        url: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"click">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"fill">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
        value: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"select">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
        value: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"check">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"uncheck">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"press">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
        key: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"hover">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"waitFor">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
        state: z.ZodEnum<{
            visible: "visible";
            hidden: "hidden";
            attached: "attached";
            detached: "detached";
        }>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"sendMessage">;
        message: z.ZodString;
        transport: z.ZodEnum<{
            text: "text";
            webrtc: "webrtc";
            unknown: "unknown";
        }>;
        interfaceHint: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"expectResponse">;
        expectedText: z.ZodString;
        match: z.ZodDefault<z.ZodEnum<{
            exact: "exact";
            contains: "contains";
        }>>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"unsupported">;
        reason: z.ZodString;
        sourceStep: z.ZodString;
    }, z.core.$strict>], "type">>;
    assertions: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"visible">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"hidden">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"text">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
        expected: z.ZodString;
        match: z.ZodDefault<z.ZodEnum<{
            exact: "exact";
            contains: "contains";
        }>>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"url">;
        expected: z.ZodString;
        match: z.ZodDefault<z.ZodEnum<{
            exact: "exact";
            contains: "contains";
        }>>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"enabled">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"disabled">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"value">;
        locator: z.ZodObject<{
            strategy: z.ZodEnum<{
                role: "role";
                label: "label";
                placeholder: "placeholder";
                text: "text";
                testId: "testId";
                css: "css";
                xpath: "xpath";
            }>;
            value: z.ZodString;
            name: z.ZodOptional<z.ZodString>;
            exact: z.ZodOptional<z.ZodBoolean>;
        }, z.core.$strict>;
        expected: z.ZodString;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"conversationResponse">;
        expectedText: z.ZodString;
        match: z.ZodDefault<z.ZodEnum<{
            exact: "exact";
            contains: "contains";
        }>>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"conversationBehavior">;
        expectedBehavior: z.ZodString;
        evaluator: z.ZodLiteral<"semantic">;
        evidence: z.ZodLiteral<"conversation_transcript">;
        passCriteria: z.ZodArray<z.ZodString>;
        failCriteria: z.ZodArray<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        description: z.ZodString;
        sourceStep: z.ZodOptional<z.ZodString>;
        mappingSource: z.ZodOptional<z.ZodEnum<{
            DETERMINISTIC: "DETERMINISTIC";
            AI: "AI";
        }>>;
        type: z.ZodLiteral<"external">;
        target: z.ZodEnum<{
            zendesk_api: "zendesk_api";
            cognigy_api: "cognigy_api";
        }>;
        resource: z.ZodString;
        correlation: z.ZodOptional<z.ZodString>;
        operation: z.ZodEnum<{
            contains: "contains";
            exists: "exists";
            not_exists: "not_exists";
            equals: "equals";
        }>;
        field: z.ZodOptional<z.ZodString>;
        expected: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>], "type">>;
    verificationRequirements: z.ZodArray<z.ZodObject<{
        target: z.ZodEnum<{
            zendesk_api: "zendesk_api";
            cognigy_api: "cognigy_api";
            manual: "manual";
        }>;
        capability: z.ZodEnum<{
            custom: "custom";
            ticket_exists: "ticket_exists";
            protected_lookup_absent: "protected_lookup_absent";
            handover_initiated: "handover_initiated";
            reference_value_verified: "reference_value_verified";
        }>;
        description: z.ZodString;
        expectedOutcome: z.ZodString;
        evidenceNeeded: z.ZodString;
        correlationStrategy: z.ZodOptional<z.ZodString>;
        status: z.ZodLiteral<"NEEDS_CLARIFICATION">;
        clarificationQuestion: z.ZodString;
        blocking: z.ZodLiteral<true>;
    }, z.core.$strict>>;
    unmappableSteps: z.ZodArray<z.ZodObject<{
        step: z.ZodString;
        reason: z.ZodString;
    }, z.core.$strict>>;
    clarificationQuestions: z.ZodArray<z.ZodString>;
    notes: z.ZodArray<z.ZodString>;
    defaultAssertionApplied: z.ZodLiteral<false>;
    requiredAdapters: z.ZodArray<z.ZodEnum<{
        zendesk_api: "zendesk_api";
        cognigy_api: "cognigy_api";
        conversation: "conversation";
        playwright: "playwright";
        semantic_evaluator: "semantic_evaluator";
    }>>;
}, z.core.$strip>;
export declare const PlaywrightInstructionFileSchema: z.ZodObject<{
    version: z.ZodLiteral<4>;
    contract: z.ZodLiteral<"qa-playwright-execution-v4">;
    generatedAt: z.ZodString;
    executionRules: z.ZodObject<{
        executeOnlyStatus: z.ZodLiteral<"READY">;
        maxAttempts: z.ZodLiteral<3>;
        resultClassification: z.ZodObject<{
            allPass: z.ZodLiteral<"PASS">;
            allFail: z.ZodLiteral<"FAIL">;
            mixedPassFail: z.ZodLiteral<"FLAKY">;
            executionError: z.ZodLiteral<"CANNOT RUN">;
        }, z.core.$strict>;
        adapterPreflight: z.ZodLiteral<"All required adapters must be available before an attempt starts.">;
        actionOrder: z.ZodLiteral<"Sequential; preserve array order.">;
        evidencePolicy: z.ZodLiteral<"Record evidence and runtime correlation IDs per attempt; never invent values.">;
    }, z.core.$strict>;
    testCases: z.ZodArray<z.ZodObject<{
        testCaseId: z.ZodString;
        sourceSheet: z.ZodString;
        sourceRow: z.ZodNumber;
        channel: z.ZodNullable<z.ZodString>;
        actorRole: z.ZodNullable<z.ZodString>;
        scenario: z.ZodNullable<z.ZodString>;
        preCondition: z.ZodNullable<z.ZodString>;
        sourceTestSteps: z.ZodString;
        executionProfile: z.ZodObject<{
            mode: z.ZodEnum<{
                browser: "browser";
                conversation: "conversation";
                hybrid: "hybrid";
            }>;
            conversationTransport: z.ZodNullable<z.ZodEnum<{
                text: "text";
                webrtc: "webrtc";
            }>>;
        }, z.core.$strict>;
        actions: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"navigate">;
            url: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"click">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"fill">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
            value: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"select">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
            value: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"check">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"uncheck">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"press">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
            key: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"hover">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"waitFor">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
            state: z.ZodEnum<{
                visible: "visible";
                hidden: "hidden";
                attached: "attached";
                detached: "detached";
            }>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"sendMessage">;
            message: z.ZodString;
            transport: z.ZodEnum<{
                text: "text";
                webrtc: "webrtc";
                unknown: "unknown";
            }>;
            interfaceHint: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"expectResponse">;
            expectedText: z.ZodString;
            match: z.ZodDefault<z.ZodEnum<{
                exact: "exact";
                contains: "contains";
            }>>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"unsupported">;
            reason: z.ZodString;
            sourceStep: z.ZodString;
        }, z.core.$strict>], "type">>;
        assertions: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"visible">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"hidden">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"text">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
            expected: z.ZodString;
            match: z.ZodDefault<z.ZodEnum<{
                exact: "exact";
                contains: "contains";
            }>>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"url">;
            expected: z.ZodString;
            match: z.ZodDefault<z.ZodEnum<{
                exact: "exact";
                contains: "contains";
            }>>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"enabled">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"disabled">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"value">;
            locator: z.ZodObject<{
                strategy: z.ZodEnum<{
                    role: "role";
                    label: "label";
                    placeholder: "placeholder";
                    text: "text";
                    testId: "testId";
                    css: "css";
                    xpath: "xpath";
                }>;
                value: z.ZodString;
                name: z.ZodOptional<z.ZodString>;
                exact: z.ZodOptional<z.ZodBoolean>;
            }, z.core.$strict>;
            expected: z.ZodString;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"conversationResponse">;
            expectedText: z.ZodString;
            match: z.ZodDefault<z.ZodEnum<{
                exact: "exact";
                contains: "contains";
            }>>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"conversationBehavior">;
            expectedBehavior: z.ZodString;
            evaluator: z.ZodLiteral<"semantic">;
            evidence: z.ZodLiteral<"conversation_transcript">;
            passCriteria: z.ZodArray<z.ZodString>;
            failCriteria: z.ZodArray<z.ZodString>;
        }, z.core.$strict>, z.ZodObject<{
            description: z.ZodString;
            sourceStep: z.ZodOptional<z.ZodString>;
            mappingSource: z.ZodOptional<z.ZodEnum<{
                DETERMINISTIC: "DETERMINISTIC";
                AI: "AI";
            }>>;
            type: z.ZodLiteral<"external">;
            target: z.ZodEnum<{
                zendesk_api: "zendesk_api";
                cognigy_api: "cognigy_api";
            }>;
            resource: z.ZodString;
            correlation: z.ZodOptional<z.ZodString>;
            operation: z.ZodEnum<{
                contains: "contains";
                exists: "exists";
                not_exists: "not_exists";
                equals: "equals";
            }>;
            field: z.ZodOptional<z.ZodString>;
            expected: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>], "type">>;
        verificationRequirements: z.ZodArray<z.ZodObject<{
            target: z.ZodEnum<{
                zendesk_api: "zendesk_api";
                cognigy_api: "cognigy_api";
                manual: "manual";
            }>;
            capability: z.ZodEnum<{
                custom: "custom";
                ticket_exists: "ticket_exists";
                protected_lookup_absent: "protected_lookup_absent";
                handover_initiated: "handover_initiated";
                reference_value_verified: "reference_value_verified";
            }>;
            description: z.ZodString;
            expectedOutcome: z.ZodString;
            evidenceNeeded: z.ZodString;
            correlationStrategy: z.ZodOptional<z.ZodString>;
            status: z.ZodLiteral<"NEEDS_CLARIFICATION">;
            clarificationQuestion: z.ZodString;
            blocking: z.ZodLiteral<true>;
        }, z.core.$strict>>;
        unmappableSteps: z.ZodArray<z.ZodObject<{
            step: z.ZodString;
            reason: z.ZodString;
        }, z.core.$strict>>;
        clarificationQuestions: z.ZodArray<z.ZodString>;
        notes: z.ZodArray<z.ZodString>;
        defaultAssertionApplied: z.ZodLiteral<false>;
        requiredAdapters: z.ZodArray<z.ZodEnum<{
            zendesk_api: "zendesk_api";
            cognigy_api: "cognigy_api";
            conversation: "conversation";
            playwright: "playwright";
            semantic_evaluator: "semantic_evaluator";
        }>>;
        status: z.ZodLiteral<"READY">;
    }, z.core.$strip>>;
}, z.core.$strict>;
//# sourceMappingURL=instruction.schema.d.ts.map