export function toPlannerInput(testCase) {
    return {
        testCaseId: testCase.testCaseId,
        channel: testCase.channel ?? null,
        actorRole: testCase.actorRole ?? null,
        scenario: testCase.testScenario ?? null,
        preCondition: testCase.preCondition ?? null,
        testData: testCase.testData ?? null,
        testSteps: testCase.testSteps?.trim() ?? "",
        expectedOutput: testCase.expectedOutput ?? null,
    };
}
//# sourceMappingURL=test-case.mapper.js.map