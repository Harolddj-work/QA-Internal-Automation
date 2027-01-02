export const WORKBOOK_HEADER_ALIASES: Record<string, string[]> = {
  testCaseId: ["test case id", "testcase id", "test case", "test id", "regression id"],
  sourceCaseId: ["source test case id", "source case id", "uat id", "uat case id", "reference id"],
  testScenario: ["test scenario", "scenario", "test case scenario", "test case title", "testcase title", "test case name"],
  preCondition: ["pre-condition", "pre condition", "precondition"],
  testData: ["test data", "data"],
  testSteps: ["test steps", "steps", "step"],
  expectedOutput: ["expected output", "expected result", "expected results"],
  actualResult: ["actual result", "actual results"],
  status: ["status", "test status", "test result"],
  remarks: ["remarks", "comments", "qa remarks"],
  channel: ["channel"],
  actorRole: ["actor/role", "actor / role", "actor", "role"],
};

export function normalizeWorkbookHeader(value: string | null): string {
  return (value ?? "").toLowerCase().replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

export function isWorkbookCaseRow(
  id: string,
  title: string,
  steps: string,
  expected: string,
): boolean {
  const headerId = WORKBOOK_HEADER_ALIASES.testCaseId!.includes(normalizeWorkbookHeader(id));
  const repeatedHeader =
    WORKBOOK_HEADER_ALIASES.testSteps!.includes(normalizeWorkbookHeader(steps)) &&
    WORKBOOK_HEADER_ALIASES.expectedOutput!.includes(normalizeWorkbookHeader(expected));
  if (headerId || repeatedHeader) return false;
  return Boolean(id || (steps && expected) || (title && (steps || expected)));
}
