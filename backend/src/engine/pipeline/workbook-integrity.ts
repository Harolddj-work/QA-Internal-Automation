import type { Workbook } from "exceljs";
import { eligibleSheets } from "@qa/backend/contracts/pipeline/workbook-integrity";

export {
  WorkbookIntegrityError,
  eligibleSheets,
  assertUniqueCaseIds,
  type CaseLocation,
} from "@qa/backend/contracts/pipeline/workbook-integrity";

const headers = [
  "test case id", "channel", "actor/role", "test scenario", "pre-condition",
  "test data", "test steps", "expected output", "actual result", "status", "remarks",
];

export function executableWorksheets(book: Workbook) {
  const sheets = new Map(book.worksheets.map(sheet => [sheet.name, sheet]));
  const names = eligibleSheets([...sheets.keys()], name => {
    const row = sheets.get(name)!.findRow(1);
    return headers.map((_, i) => row?.findCell(i + 1)?.text ?? "");
  });
  return names.map(name => sheets.get(name)!);
}
