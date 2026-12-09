export type PipelineClassification = "SKIPPED_ALREADY_PASSED" | "READY_FOR_PLANNING" | "NEEDS_MANUAL_REVIEW";
export interface PipelineIssue {
    code: "MISSING_REQUIRED_FIELD" | "DUPLICATE_TEST_CASE_ID";
    message: string;
    field?: string;
}
export interface NormalizedTestCase {
    sourceSheet: string;
    sourceRow: number;
    testCaseId: string;
    channel: string | null;
    actorRole: string | null;
    testScenario: string | null;
    preCondition: string | null;
    testData: string | null;
    testSteps: string | null;
    expectedOutput: string | null;
    actualResult: string | null;
    originalStatus: string | null;
    remarks: string | null;
    classification: PipelineClassification;
    issues: PipelineIssue[];
}
export interface PipelineSummary {
    inputFile: string;
    processedAt: string;
    worksheetsScanned: number;
    worksheetsExcluded: string[];
    worksheetsWithTestCases: string[];
    totalTestCases: number;
    skippedAlreadyPassed: number;
    readyForPlanning: number;
    needsManualReview: number;
    duplicateTestCaseIds: number;
    cases: NormalizedTestCase[];
}
//# sourceMappingURL=types.d.ts.map