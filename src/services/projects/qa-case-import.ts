import { reviewCredentialText } from "./qa-credentials.ts";
import { parseCaseContent } from "./qa-workflow.ts";
import { parseWorkbookBuffer, processParsedWorksheet } from "../upload/workbook-parser.ts";

export function prepareImportedCase(fields: { title: string; precondition: string; testData: string; steps: string; expected: string }) {
  const title = reviewCredentialText(fields.title);
  const precondition = reviewCredentialText(fields.precondition);
  const testData = reviewCredentialText(fields.testData);
  const steps = reviewCredentialText(fields.steps);
  const expected = reviewCredentialText(fields.expected);
  const needsCredentialReview = [title, precondition, testData, steps, expected].some(field => field.needsReview);
  return { needsCredentialReview, content: parseCaseContent({
    title: title.text, precondition: precondition.text, testData: testData.text, steps: steps.text, expected: expected.text,
    method: "exact", draft: needsCredentialReview || !fields.precondition.trim() || !fields.steps.trim() || !fields.expected.trim(),
  }) };
}

export function prepareCaseWorkbook(bytes: ArrayBuffer | Uint8Array, fileName: string, fileSize: number) {
  const parsed = parseWorkbookBuffer(bytes, fileName, fileSize);
  return parsed.sheetNames.filter(name => !["faqs", "terms registry"].includes(name.trim().toLowerCase())).flatMap(sheetName => {
    const sheet = processParsedWorksheet(parsed, { sheetName });
    return sheet.records.flatMap(row => row.testCaseId && row.title ? [{
      key: row.testCaseId,
      ...prepareImportedCase({
        title: row.title, precondition: row.preconditions ?? "", testData: row.testData ?? "", steps: row.stepsOriginal,
        expected: row.expectedResult,
      }),
    }] : []);
  });
}
