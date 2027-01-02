import type { Workbook } from "exceljs";

export class WorkbookIntegrityError extends Error {}

const normalize = (value: string) => value.trim().toLowerCase();
const headers = [
  "test case id", "channel", "actor/role", "test scenario", "pre-condition",
  "test data", "test steps", "expected output", "actual result", "status", "remarks",
];

// An Examples name alone is not a template signature. Keep ordinary multi-tab imports.
export function eligibleSheets(names: string[], firstRow: (name: string) => string[]): string[] {
  const byName = new Set(names.map(normalize));
  const inputs = names.filter(name => normalize(name) === "test cases");
  const refs = ["guide", "terms registry", "examples"].filter(name => byName.has(name));
  const marked = names.some(name => {
    const label = normalize(firstRow(name)[0] ?? "");
    return label === "reference only" || /^(?:a\s*\/\s*)?golden input\b/.test(label);
  });
  if (marked || refs.length === 3 || (inputs.length > 0 && refs.length >= 2)) {
    const row = inputs.length === 1 ? firstRow(inputs[0]!) : [];
    if (headers.some((header, i) => normalize(row[i] ?? "") !== header)) {
      throw new WorkbookIntegrityError("Golden Input requires one Test Cases sheet with the 11 template headers in row 1. Restore the template before importing.");
    }
    return inputs;
  }
  return names.filter(name => !["faqs", "terms registry", "qa metadata"].includes(normalize(name)));
}

export function executableWorksheets(book: Workbook) {
  const sheets = new Map(book.worksheets.map(sheet => [sheet.name, sheet]));
  const names = eligibleSheets([...sheets.keys()], name => {
    const row = sheets.get(name)!.findRow(1);
    return headers.map((_, i) => row?.findCell(i + 1)?.text ?? "");
  });
  return names.map(name => sheets.get(name)!);
}

export type CaseLocation = { testCaseId: string; sourceSheet: string; sourceRow: number };

export function assertUniqueCaseIds(rows: readonly CaseLocation[]) {
  const seen = new Map<string, CaseLocation>();
  for (const row of rows) {
    const key = normalize(row.testCaseId);
    if (!key) continue;
    const previous = seen.get(key);
    if (previous) {
      throw new WorkbookIntegrityError(
        `Duplicate Test Case ID "${row.testCaseId.trim()}" in "${row.sourceSheet}" row ${row.sourceRow} and "${previous.sourceSheet}" row ${previous.sourceRow}. Use a unique ID for each case.`,
      );
    }
    seen.set(key, row);
  }
}
