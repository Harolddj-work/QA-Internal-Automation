import assert from "node:assert/strict";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import { prepareCaseWorkbookFromExcel } from "../services/qa-case-import.ts";
import { prepareLibraryCases } from "../services/qa-preparation.ts";
import type { LibraryCase } from "../../reviews/services/qa-workflow.ts";

describe("QA Preparation Parity with Workbook Preview", () => {
  it("prepares Web Form XPath cases identically to Workbook Preview (READY)", async () => {
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet("Forms, Macros & Views");
    sheet.addRow([
      "Test Case ID",
      "Channel",
      "Actor/Role",
      "Test Scenario",
      "Pre-Condition",
      "Test Data",
      "Test Steps",
      "Expected Output",
    ]);
    sheet.addRow([
      "UAT-FM-001",
      "Web Form",
      "Customer",
      "Submit fraud report through Help Center",
      "Web form is active",
      "URL: https://harayabank.zendesk.com/hc/en-us/requests/new",
      '1. Navigate to the URL in Test Data\n2. Click //*[@aria-labelledby="id:0--label"]\n3. Click "Report Fraud or Lost Card"\n4. Click button "Submit"',
      'The text "Your request was successfully submitted" is displayed',
    ]);

    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const parsed = await prepareCaseWorkbookFromExcel(
      bytes,
      "Haraya_Bank_UAT.xlsx",
      bytes.byteLength,
      { sheetName: "Forms, Macros & Views" },
    );
    const imported = parsed.cases[0]!;
    const libCase: LibraryCase = {
      id: "11111111-1111-4111-8111-111111111111",
      case_key: imported.key,
      current_version: 1,
      retired: false,
      content: imported.content,
    };

    const prep = await prepareLibraryCases([libCase]);
    assert.equal(prep.length, 1);
    assert.equal(prep[0]?.status, "READY", JSON.stringify(prep[0]));
  });
});
