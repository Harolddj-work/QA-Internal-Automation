import assert from "node:assert/strict";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import { resolveBrowserConversation } from "../../../../apps/worker/src/qa/conversation-fields.ts";
import { caseUsesEnvironmentVariables } from "../../../../apps/worker/src/qa/project-environment.ts";
import { prepareCaseWorkbookFromExcel } from "../services/qa-case-import.ts";
import { prepareLibraryCases } from "../services/qa-preparation.ts";
import type { LibraryCase } from "../../reviews/services/qa-workflow.ts";

describe("QA Preparation Parity with Workbook Preview", () => {
  it("asks for chat turns when the case steps describe an unconfigured conversation", async () => {
    const testCase: LibraryCase = {
      id: "chat-import", case_key: "CHAT-001", current_version: 1, retired: false,
      content: {
        title: "Chat greeting", channel: "Text Chat", precondition: "Sandbox is available", testData: "",
        steps: 'Navigate to https://sandbox.example.test/chat\nSend message "Hello"',
        expected: 'Bot response should contain "Hello!"', method: "exact", assertionMethods: {}, draft: false,
      },
    };
    const [result] = await prepareLibraryCases([testCase]);
    assert.equal(result?.status, "NEEDS_CLARIFICATION");
    assert.match(result?.reasons[0] ?? "", /Send chat message:/);
  });

  it("imports chat checks through the existing columns and honors assertion overrides", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Regression");
    sheet.addRow(["Test Case ID", "Test Scenario", "Pre-Condition", "Test Data", "Test Steps", "Expected Output"]);
    const data = "Chat URL: https://sandbox.example.test/chat";
    const steps = "Send chat message: Hello\nSend chat message: How long is the return period?";
    const expected = "Chat reply 1: Hello!\nChat reply 2 [semantic]: 14 days\nChat reply 2: Two weeks";
    sheet.addRow(["CHAT-002", "Return period", "Sandbox available", data, steps, expected]);
    sheet.addRow(["CHAT-003", "Incomplete chat setup", "Sandbox available", data, steps, "Chat reply 1: Hello!"]);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    const imported = await prepareCaseWorkbookFromExcel(bytes, "Chat.xlsx", bytes.byteLength);
    const [configured, incomplete] = imported.cases.map(({ key, content }): LibraryCase => ({
      id: key, case_key: key, current_version: 1, retired: false, content,
    }));
    assert.equal(configured?.content.steps, steps);
    assert.equal(configured?.content.expected, expected);
    assert.ok(configured && incomplete);
    configured.content.assertionMethods["1"] = "contains";
    assert.deepEqual(resolveBrowserConversation(configured.content)?.turns, [
      { input: "Hello", method: "contains", answers: ["Hello!"] },
      { input: "How long is the return period?", method: "semantic", answers: ["14 days", "Two weeks"] },
    ]);
    const [ready, needsSetup] = await prepareLibraryCases([configured, incomplete]);
    assert.equal(ready?.status, "READY");
    assert.match(ready?.assertions?.[0] ?? "", /contains/);
    assert.equal(needsSetup?.status, "NEEDS_CLARIFICATION");
    assert.match(needsSetup?.reasons[0] ?? "", /Chat reply 2/);
  });

  it("uses shared controls for the target site and standard hooks for other chat sites", () => {
    const content = {
      testData: "Chat URL: https://sandbox.example.test/chat",
      steps: "Send chat message: Hello", expected: "Chat reply 1: Hello!",
      method: "exact" as const, assertionMethods: {},
    };
    const setting = JSON.stringify({
      "https://sandbox.example.test": { inputSelector: "#editor", sendSelector: "#send", replySelector: ".message.bot" },
    });
    assert.equal(resolveBrowserConversation(content, setting)?.inputSelector, "#editor");
    assert.equal(resolveBrowserConversation({ ...content, testData: "Chat URL: https://other.example.test/chat" }, setting)?.inputSelector, '[data-qa-chat="input"]');
    assert.equal(resolveBrowserConversation({ ...content, testData: `${content.testData}\nChat input selector: #legacy` }, setting)?.inputSelector, "#legacy");
    const zendeskPreset = resolveBrowserConversation({ ...content, testData: "Chat URL: https://harayabank.zendesk.com/hc/en-us" });
    assert.equal(zendeskPreset?.frameSelector, 'iframe[title="Messaging window"], iframe[name="Messaging window"]');
    assert.equal(zendeskPreset?.submitKey, "Enter");
    assert.match(zendeskPreset?.replySelector ?? "", /Was this helpful\?/);
  });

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

  it("allows cases without environment variables to prepare without an environment, while requiring one when variables are used", async () => {
    const literalCase: LibraryCase = {
      id: "literal-1",
      case_key: "LIT-001",
      current_version: 1,
      retired: false,
      content: {
        title: "Open literal Help Center URL",
        precondition: "Help Center is reachable",
        testData: "URL: https://harayabank.zendesk.com/hc/en-us",
        steps: "1. Navigate to the URL in Test Data",
        expected: "URL contains https://harayabank.zendesk.com/hc",
        method: "exact",
        assertionMethods: {},
        draft: false,
      },
    };
    const templatedCase: LibraryCase = {
      id: "templated-1",
      case_key: "ENV-001",
      current_version: 1,
      retired: false,
      content: {
        title: "Open base URL via environment variable",
        precondition: "Environment configured",
        testData: "URL: {{BASE_URL}}/hc/en-us",
        steps: "1. Navigate to the URL in Test Data",
        expected: "URL contains {{BASE_URL}}/hc",
        method: "exact",
        assertionMethods: {},
        draft: false,
      },
    };

    assert.equal(caseUsesEnvironmentVariables(literalCase.content), false);
    assert.equal(caseUsesEnvironmentVariables(templatedCase.content), true);

    const [literalPrep, templatedPrep] = await prepareLibraryCases([literalCase, templatedCase]);
    assert.equal(literalPrep?.status, "READY");
    assert.equal(templatedPrep?.status, "NEEDS_CLARIFICATION");
    assert.match(templatedPrep?.reasons[0] ?? "", /Select a project environment/);
  });

  it("parses numbered Customer Input N lines with prose steps and a single final Expected Output into setup + final checked turns", async () => {
    const qaChatCase: LibraryCase = {
      id: "customer-input-1",
      case_key: "CHAT-HANDOVER-001",
      current_version: 1,
      retired: false,
      content: {
        title: "Fallback escalation to Customer Care L1 after 3 unknown inputs",
        channel: "Text Chat",
        precondition: "Chat widget is active",
        testData: [
          "URL: https://harayabank.zendesk.com/hc/en-us",
          'Customer Input 1: "Could you explain my QZ-781 blue ledger service?"',
          'Customer Input 2: "It is the QZ-781 blue ledger synchronization feature at Bank Islam."',
          'Customer Input 3: "The specific service is QZ-781 blue ledger synchronization for the fictional azure vault."',
        ].join("\n"),
        steps: [
          "1. Start a new chat.",
          "2. Ask 1st question and wait for AI response.",
          "3. Ask second input and wait for AI response.",
          "4. Ask a third input and wait for handover process to trigger.",
        ].join("\n"),
        expected: "If handover is available, the conversation is transferred to Customer Care L1.",
        method: "exact",
        assertionMethods: {},
        draft: false,
      },
    };

    const resolved = resolveBrowserConversation(qaChatCase.content);
    assert.ok(resolved);
    assert.equal(resolved.url, "https://harayabank.zendesk.com/hc/en-us");
    assert.equal(resolved.turns.length, 3);
    assert.equal(resolved.turns[0]?.input, "Could you explain my QZ-781 blue ledger service?");
    assert.equal(resolved.turns[0]?.setupTurn, true);
    assert.equal(resolved.turns[1]?.setupTurn, true);
    assert.equal(resolved.turns[2]?.setupTurn, undefined);
    assert.equal(resolved.turns[2]?.method, "semantic");
    assert.deepEqual(resolved.turns[2]?.answers, [
      "If handover is available, the conversation is transferred to Customer Care L1.",
    ]);

    const [prep] = await prepareLibraryCases([qaChatCase]);
    assert.equal(prep?.status, "READY", JSON.stringify(prep));
    assert.match(prep?.assertions?.[0] ?? "", /setup turn/i);
    assert.match(prep?.assertions?.[1] ?? "", /setup turn/i);
    assert.match(prep?.assertions?.[2] ?? "", /semantic matching/i);

    const shortLabelCase: LibraryCase = {
      ...qaChatCase,
      id: "customer-short-1",
      case_key: "CHAT-HANDOVER-002",
      content: {
        ...qaChatCase.content,
        testData: [
          "URL: https://harayabank.zendesk.com/hc/en-us",
          'Customer: "Could you explain my QZ-781 blue ledger service?"',
          'Customer: "It is the QZ-781 blue ledger synchronization feature at Haraya Bank."',
          'Customer: "The specific service is QZ-781 blue ledger synchronization for the fictional azure vault. Can I talk to a live agent?"',
        ].join("\n"),
      },
    };
    const resolvedShort = resolveBrowserConversation(shortLabelCase.content);
    assert.equal(resolvedShort?.turns.length, 3);
    assert.equal(resolvedShort?.turns[0]?.input, "Could you explain my QZ-781 blue ledger service?");
    assert.equal(resolvedShort?.turns[0]?.setupTurn, true);
    assert.equal(resolvedShort?.turns[1]?.setupTurn, true);
    assert.equal(resolvedShort?.turns[2]?.method, "semantic");
    const [shortPrep] = await prepareLibraryCases([shortLabelCase]);
    assert.equal(shortPrep?.status, "READY", JSON.stringify(shortPrep));
  });
});
