import { z } from "zod";
export declare const LocatorSchema: z.ZodObject<{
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
export declare const MappingSourceSchema: z.ZodEnum<{
    DETERMINISTIC: "DETERMINISTIC";
    AI: "AI";
}>;
export type MappingSource = z.infer<typeof MappingSourceSchema>;
export declare const ActionSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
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
}, z.core.$strict>], "type">;
export declare const AssertionSchema: z.ZodDiscriminatedUnion<[z.ZodObject<{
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
}, z.core.$strict>], "type">;
export declare const VerificationRequirementSchema: z.ZodObject<{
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
}, z.core.$strict>;
export declare const PlannerResultSchema: z.ZodObject<{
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
}, z.core.$strict>;
export type Locator = z.infer<typeof LocatorSchema>;
export type PlannedAction = z.infer<typeof ActionSchema>;
export type PlannedAssertion = z.infer<typeof AssertionSchema>;
export type VerificationRequirement = z.infer<typeof VerificationRequirementSchema>;
export type PlannerResult = z.infer<typeof PlannerResultSchema>;
//# sourceMappingURL=conversion.types.d.ts.map