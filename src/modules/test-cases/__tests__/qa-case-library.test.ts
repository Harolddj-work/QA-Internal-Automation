import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { readWorkbook } from "../../../../apps/worker/src/pipeline/readWorkbook.ts";
import {
  findCompleteImportSheet,
  prepareCaseWorkbook,
  prepareCaseWorkbookFromExcel,
  prepareImportedCase,
  resolveExcelImportConflicts,
} from "../services/qa-case-import.ts";
import {
  extractCredentialsFromText,
  formatCredentialsForDisplay,
  hydrateVaultTokensInText,
  MASKED_CREDENTIAL_DISPLAY,
  maskFieldForHiddenEditing,
  redactSecretValuesInText,
  restoreHiddenMasksToTokens,
} from "../../../infrastructure/security/qa-credentials.ts";
import {
  decryptCaseCredential,
  encryptCaseCredential,
} from "../../../infrastructure/security/qa-credential-crypto.ts";
import { parseCaseContent, type LibraryCase } from "../../reviews/services/qa-workflow.ts";
import { currentCaseOutcome, indexCaseOutcomes, indexCaseRunCertifications } from "../services/qa-case-certification.ts";
import { fillCaseTemplate, getTemplateCaseChanges, parseTemplateDefinition, prefillCaseTemplateInputs } from "../services/qa-case-templates.ts";
import { mapStrictBrowserCase } from "../../../../apps/worker/src/conversion/utils/strict-browser.registry.ts";

it("saves versioned browser conversation settings and rejects a malformed check", () => {
  const turns = [
    { input: "Hello", method: "exact", answers: ["Hello!"] },
    { input: "Tell me the return policy", method: "semantic", answers: ["14 days", "Two weeks"] },
  ];
  const draft = {
    title: "Return policy", precondition: "", testData: "", steps: "", expected: "", method: "exact", draft: false,
    conversation: { url: "{{BASE_URL}}/chat", inputSelector: "#message", sendSelector: "#send", replySelector: ".reply", turns },
  };
  const content = parseCaseContent(draft);
  assert.deepEqual(content.conversation?.turns, turns);
  assert.equal(content.steps, "Navigate to {{BASE_URL}}/chat");
  assert.throws(() => parseCaseContent({ ...draft, conversation: { ...draft.conversation, turns: [
    { input: "Hello", method: "regex", answers: ["["] },
  ] } }), /Turn 1 has an invalid regular expression/);
});

describe("Case version certification", () => {
  it("keeps an earlier certificate beside a later failure and separates edited versions", () => {
    const certified = indexCaseRunCertifications([{
      root_run_id: "run-a",
      status: "certified",
      snapshot: [{ caseId: "case-1", version: 1, status: "PASS" }],
      exceptions: {},
    }]);
    const outcomes = indexCaseOutcomes([{
      caseId: "case-1", key: "TC-001", title: "Login button", version: 1, status: "FAIL", runId: "run-b",
    }]);

    assert.deepEqual(currentCaseOutcome({ id: "case-1", current_version: 1 }, outcomes), {
      version: 1, status: "FAIL", runId: "run-b",
    });
    assert.equal(currentCaseOutcome({ id: "case-1", current_version: 2 }, outcomes), undefined);
    assert.deepEqual(certified["case-1"], [{ version: 1, runId: "run-a", acceptedWithException: false }]);
  });

  it("keeps the latest certified run per version and labels only approved exceptions", () => {
    const firstRun = {
      root_run_id: "first-run", status: "certified", exceptions: {},
      snapshot: [{ caseId: "case-1", version: 1, status: "PASS" }],
    };
    const certifications = indexCaseRunCertifications([
      { ...firstRun, root_run_id: null, snapshot: [{ caseId: "project-only", version: 1, status: "PASS" }] },
      { ...firstRun, root_run_id: "pending", status: "approved", snapshot: [{ caseId: "pending", version: 1, status: "PASS" }] },
      {
        root_run_id: "newer-run", status: "certified_with_exceptions", exceptions: { "case-2": "Approved skip" },
        snapshot: [
          { caseId: "case-1", version: 2, status: "PASS" },
          { caseId: "case-2", version: 1, status: "SKIPPED" },
          { caseId: "case-3", version: 1, status: "SKIPPED" },
        ],
      },
      { ...firstRun, root_run_id: "later-certification-for-v1" },
      firstRun,
    ]);
    assert.deepEqual(certifications, {
      "case-1": [
        { version: 2, runId: "newer-run", acceptedWithException: false },
        { version: 1, runId: "later-certification-for-v1", acceptedWithException: false },
      ],
      "case-2": [{ version: 1, runId: "newer-run", acceptedWithException: true }],
    });
  });
});

describe("Test case templates", () => {
  function readEveryoneTemplates(filename: string) {
    const migration = readFileSync(new URL(`../../../../supabase/migrations/${filename}`, import.meta.url), "utf8");
    const seed = migration.match(/\$templates\$([\s\S]*?)\$templates\$/);
    assert.ok(seed?.[1]);
    return (JSON.parse(seed[1]) as Array<{ name: string; content: unknown }>)
      .map(template => parseTemplateDefinition({ ...template, scope: "team" }));
  }
  const templates = readEveryoneTemplates("20261216000003_everyone_case_templates.sql");

  it("prefills clear inputs from the selected case and leaves ambiguous and sensitive inputs for review", () => {
    const login = templates.find(item => item.name === "Log in");
    assert.ok(login);
    const current = {
      ...login.content,
      testData: [
        "Login URL: https://example.test/help?a=1;b=2",
        "Email: tester@example.test",
        "Email: other@example.test",
        "Password: {{VAULT_CRED_abcdef012345}}",
        "Email selector: #email",
        "Password selector: #password",
        "Submit selector: {{CREDENTIAL_REVIEW_REQUIRED}}",
        "Application: example-test-secret",
      ].join("\n"),
    };

    assert.deepEqual(prefillCaseTemplateInputs(login.content, current, ["example-test-secret"]), {
      login_url: "https://example.test/help?a=1;b=2",
      email_selector: "#email",
      password_selector: "#password",
    });
  });

  it("previews changes to an imported case without clearing data that the template leaves blank", () => {
    const template = templates.find(item => item.name === "Open a URL");
    assert.ok(template);
    const proposed = fillCaseTemplate(template.content, {
      page_url: "https://example.test/help",
      expected_heading: "Help Center",
    });
    const current = {
      ...proposed,
      testData: "Region: East",
      expected: "The help page opens.",
      sourceFile: "cases.xlsx",
      sourceSheet: "Help Center",
    };

    assert.deepEqual(getTemplateCaseChanges(current, proposed), [{
      key: "expected", label: "Expected result", before: "The help page opens.", after: proposed.expected,
    }]);
    assert.equal(current.testData, "Region: East");
    assert.equal(current.sourceFile, "cases.xlsx");
  });

  it("applies Open a URL to separate cases without modifying the template", () => {
    const template = templates.find(item => item.name === "Open a URL");
    assert.ok(template);
    const pages = [
      { page_url: "https://example.test/help", expected_heading: 'The "Help" Center' },
      { page_url: "https://another.test/home", expected_heading: "Welcome" },
    ];
    for (const page of pages) {
      const content = fillCaseTemplate(template.content, page);
      const plan = mapStrictBrowserCase({ testSteps: content.steps, expectedOutput: content.expected });
      assert.deepEqual(plan.clarificationQuestions, []);
      assert.equal(plan.actions[0]?.url, page.page_url);
      assert.deepEqual(plan.assertions[0]?.locator, {
        strategy: "role", value: "heading", name: page.expected_heading, exact: true,
      });
    }
    assert.match(template.content.steps, /\{\{page_url\}\}/);
    assert.throws(() => fillCaseTemplate(template.content, { page_url: pages[0]!.page_url }), /expected heading/);
  });

  it("keeps login credentials as placeholders in the template and uses the existing case vault flow", () => {
    const template = templates.find(item => item.name === "Log in");
    assert.ok(template);
    const content = fillCaseTemplate(template.content, {
      application: "QA Demo", email: "tester@example.test", password: "fake-pass-123",
      login_url: "https://example.test/login", email_selector: "#email",
      password_selector: "#password", submit_selector: "#sign-in", signed_in_selector: "#account",
    });
    const credentials = extractCredentialsFromText(content.testData, () => "abcdef012345");
    assert.equal(credentials.extracted[0]?.value, "fake-pass-123");
    assert.doesNotMatch(credentials.text, /fake-pass-123/);
    const plan = mapStrictBrowserCase({ testSteps: content.steps, testData: content.testData, expectedOutput: content.expected });
    assert.deepEqual(plan.clarificationQuestions, []);
    assert.equal(plan.actions[2]?.value, "fake-pass-123");
    assert.throws(() => parseTemplateDefinition({
      ...template, content: { ...template.content, testData: content.testData },
    }), /Use placeholders for credentials/);
    assert.throws(() => parseTemplateDefinition({
      ...template, content: { ...template.content, title: "{{password}}" },
    }), /labeled Test Data/);
  });

  it("prepares each common Everyone template using the existing browser syntax", () => {
    const common = readEveryoneTemplates("20261216000004_common_everyone_case_templates.sql");
    const values = {
      login_url: "https://example.test/login", email: "tester@example.test", incorrect_password: "fake-invalid-password",
      email_selector: "#email", password_selector: "#password", submit_selector: "#submit",
      error_message: "Sign-in failed", visibility_toggle_selector: "#visibility", password_field_selector: "#password",
      page_url: "https://example.test", link_text: "Help", destination_url: "https://example.test/help",
      search_url: "https://example.test/search", search_term: "Laptop", search_selector: "#search",
      expected_result: "Laptop results", form_url: "https://example.test/contact", field_value: "Test message",
      field_selector: "#message", confirmation_message: "Form submitted", validation_message: "This field is required",
    };
    assert.equal(common.length, 6);
    for (const template of common) {
      const content = fillCaseTemplate(template.content, values);
      const plan = mapStrictBrowserCase({ testSteps: content.steps, testData: content.testData, expectedOutput: content.expected });
      assert.deepEqual(plan.clarificationQuestions, [], template.name);
      assert.equal(plan.assertions.length, 1, template.name);
      if (template.name === "Check the password visibility toggle") {
        assert.equal(content.testData, "");
        assert.deepEqual(plan.actions.map(action => action.type), ["navigate", "click", "waitFor", "click"]);
        assert.deepEqual(plan.actions[2]?.locator, { strategy: "css", value: '#password[type="text"]' });
        assert.deepEqual(plan.assertions[0]?.locator, { strategy: "css", value: '#password[type="password"]' });
      }
    }
  });
});

it("imports Excel notes stored at absolute OOXML targets without dropping the notes", async () => {
  const workbook = await readWorkbook(Buffer.from(await buildSampleWorkbookBuffer()));
  workbook.worksheets[0]!.getCell("B2").note = "Keep this note.";
  const zip = await JSZip.loadAsync(Buffer.from(await workbook.xlsx.writeBuffer()));
  const relsPath = "xl/worksheets/_rels/sheet1.xml.rels";
  const rels = await zip.file(relsPath)!.async("string");
  zip.file("xl/comments/comment1.xml", await zip.file("xl/comments1.xml")!.async("nodebuffer"));
  zip.file("xl/drawings/commentsDrawing1.vml", await zip.file("xl/drawings/vmlDrawing1.vml")!.async("nodebuffer"));
  zip.remove("xl/comments1.xml");
  zip.remove("xl/drawings/vmlDrawing1.vml");
  zip.file(relsPath, rels
    .replace("../comments1.xml", "/xl/comments/comment1.xml")
    .replace("../drawings/vmlDrawing1.vml", "/xl/drawings/commentsDrawing1.vml"));
  const bytes = await zip.generateAsync({ type: "nodebuffer" });

  const imported = await prepareCaseWorkbookFromExcel(bytes, "Notes.xlsx", bytes.byteLength);
  assert.ok(imported.cases.length > 0);
  const reopened = await readWorkbook(bytes);
  assert.equal(reopened.worksheets[0]!.getCell("B2").note, "Keep this note.");
});

async function buildSampleWorkbookBuffer(): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();

  const sheet1 = wb.addWorksheet("Forms");
  sheet1.addRow([
    "Test Case ID",
    "Channel",
    "Actor/Role",
    "Test Scenario",
    "Pre-Condition",
    "Test Data",
    "Test Steps",
    "Expected Output",
  ]);
  sheet1.addRow([
    "TC-001",
    "Web Form",
    "Customer",
    "Submit fraud form",
    "Form is open",
    "URL: https://harayabank.zendesk.com/hc/en-us/requests/new",
    '1. Navigate to the URL in Test Data\n2. Click //*[@aria-labelledby="id:0--label"]\n3. Click button "Submit"',
    'The text "Your request was successfully submitted" is displayed',
  ]);

  const sheet2 = wb.addWorksheet("Agent Views");
  sheet2.addRow([
    "Test Case ID",
    "Channel",
    "Actor/Role",
    "Test Scenario",
    "Pre-Condition",
    "Test Data",
    "Test Steps",
    "Expected Output",
  ]);
  sheet2.addRow([
    "TC-001",
    "Web",
    "Agent",
    "Open agent dashboard",
    "Agent browser ready",
    "URL: https://example.com/login",
    "1. Navigate to the URL in Test Data",
    "URL contains https://example.com/login",
  ]);

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer);
}

describe("Custom Test Case Import & Conflict Separation", () => {
  it("identifies regression cases, skips headings, and gives incomplete identities stable draft values", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Unfiltered");
    const headers = ["Priority", "Regression ID", "Source Test Case ID", "Test Scenario", "Pre-Condition", "Test Steps", "Expected Result"];
    sheet.addRow(headers);
    sheet.mergeCells("A2:G2");
    sheet.getCell("A2").value = "Sprint 1 regression";
    sheet.addRow(["High", "REG-001", "UAT-01", "Open history", "Signed in", "Open history", "History is visible"]);
    sheet.addRow(["High", "", "", "Open settings", "Signed in", "Open settings", "Settings are visible"]);
    sheet.addRow(headers);
    sheet.addRow(["High", "REG-003", "", "", "Signed in", "Open reviews", "Reviews are visible"]);
    sheet.addRow(["", "", "", "Notes for testers"]);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    const file = "Regression.xlsx";
    const expected = [
      ["REG-001", "Open history", false],
      ["TEMP-UNFILTERED-4", "Open settings", true],
      ["REG-003", "Unfiltered row 6", true],
    ];
    const readCase = ({ key, content }: Awaited<ReturnType<typeof prepareCaseWorkbookFromExcel>>["cases"][number]) =>
      [key, content.title, content.draft];
    const imported = await prepareCaseWorkbookFromExcel(bytes, file, bytes.length, { sheetName: "Unfiltered" });
    assert.deepEqual(imported.cases.map(readCase), expected);
    assert.deepEqual(prepareCaseWorkbook(bytes, file, bytes.length, { sheetName: "Unfiltered" }).map(readCase), expected);
  });

  it("creates draft identities when the source only has explicit step and expected-result columns", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Cases");
    sheet.addRows([["Test Steps", "Expected Result"], ["Open history", "History is visible"], ["Notes only"]]);
    const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
    const result = await prepareCaseWorkbookFromExcel(bytes, "Regression.xlsx", bytes.byteLength);
    assert.equal(result.cases.length, 1);
    assert.equal(result.cases[0]?.key, "TEMP-CASES-2");
    assert.equal(result.cases[0]?.content.title, "Cases row 2");
    assert.equal(result.cases[0]?.content.draft, true);
  });

  it("chooses a single complete worksheet only when it covers every case ID within the limit", async () => {
    const bytes = await buildSampleWorkbookBuffer();
    const { cases: [first] } = await prepareCaseWorkbookFromExcel(bytes, "Haraya_UAT.xlsx", bytes.byteLength);
    assert.ok(first);
    const other = { ...first, key: "TC-002" };
    const copy = { ...first, content: { ...first.content, sourceSheet: "Filtered" } };
    assert.equal(findCompleteImportSheet([copy, first, other], 2), "Forms");
    assert.equal(findCompleteImportSheet([copy, first, other], 1), undefined);
    assert.equal(findCompleteImportSheet([first, other, { ...copy, key: "TC-003" }], 2), undefined);
  });

  it("imports selected worksheets or all worksheets while preserving sourceFile, sourceSheet, and channel", async () => {
    const bytes = await buildSampleWorkbookBuffer();

    const all = await prepareCaseWorkbookFromExcel(bytes, "Haraya_UAT.xlsx", bytes.byteLength);
    assert.deepEqual(all.availableSheets, ["Forms", "Agent Views"]);
    assert.deepEqual(all.sheetsProcessed, ["Forms", "Agent Views"]);
    assert.equal(all.cases.length, 2);
    assert.equal(all.cases[0]?.content.sourceFile, "Haraya_UAT.xlsx");
    assert.equal(all.cases[0]?.content.sourceSheet, "Forms");
    assert.equal(all.cases[0]?.content.channel, "Web Form");
    assert.equal(all.cases[1]?.content.sourceSheet, "Agent Views");

    const formsOnly = await prepareCaseWorkbookFromExcel(bytes, "Haraya_UAT.xlsx", bytes.byteLength, {
      sheetName: "Forms",
    });
    assert.equal(formsOnly.cases.length, 1);
    assert.deepEqual(formsOnly.sheetsProcessed, ["Forms"]);
    assert.equal(formsOnly.cases[0]?.key, "TC-001");

    const syncFiltered = prepareCaseWorkbook(bytes, "Haraya_UAT.xlsx", bytes.byteLength, {
      sheetName: "Agent Views",
    });
    assert.equal(syncFiltered.length, 1);
    assert.equal(syncFiltered[0]?.content.sourceSheet, "Agent Views");
  });

  it("separates cases from different Excel files and duplicate IDs across worksheets without overwriting", () => {
    const existing: Pick<LibraryCase, "case_key" | "content">[] = [
      {
        case_key: "TC-001",
        content: prepareImportedCase({
          title: "Old workbook case",
          precondition: "Ready",
          testData: "",
          steps: "1. Navigate to https://a.example.com",
          expected: "URL contains https://a.example.com",
          sourceFile: "WorkbookA.xlsx",
          sourceSheet: "Sheet1",
        }).content,
      },
    ];

    // Re-uploading SAME workbook preserves TC-001 so it versions cleanly.
    const sameFileBatch = [
      {
        key: "TC-001",
        ...prepareImportedCase({
          title: "Updated workbook A case",
          precondition: "Ready",
          testData: "",
          steps: "1. Navigate to https://a.example.com",
          expected: "URL contains https://a.example.com",
          sourceFile: "WorkbookA.xlsx",
          sourceSheet: "Sheet1",
        }),
      },
    ];
    const sameResolved = resolveExcelImportConflicts(sameFileBatch, existing, "WorkbookA.xlsx");
    assert.equal(sameResolved.separatedCount, 0);
    assert.equal(sameResolved.cases[0]?.key, "TC-001");

    // Uploading a DIFFERENT workbook separates colliding TC-001 automatically and handles duplicate sheet IDs.
    const otherFileBatch = [
      {
        key: "TC-001",
        ...prepareImportedCase({
          title: "Workbook B sheet 1",
          precondition: "Ready",
          testData: "",
          steps: "1. Navigate to https://b.example.com",
          expected: "URL contains https://b.example.com",
          sourceFile: "WorkbookB.xlsx",
          sourceSheet: "Login",
        }),
      },
      {
        key: "TC-001",
        ...prepareImportedCase({
          title: "Workbook B sheet 2",
          precondition: "Ready",
          testData: "",
          steps: "1. Navigate to https://b.example.com/checkout",
          expected: "URL contains https://b.example.com/checkout",
          sourceFile: "WorkbookB.xlsx",
          sourceSheet: "Checkout",
        }),
      },
    ];
    const otherResolved = resolveExcelImportConflicts(otherFileBatch, existing, "WorkbookB.xlsx");
    assert.equal(otherResolved.separatedCount, 2);
    assert.deepEqual(otherResolved.otherFilesDetected, ["WorkbookA.xlsx"]);
    assert.notEqual(otherResolved.cases[0]?.key, "TC-001");
    assert.notEqual(otherResolved.cases[1]?.key, "TC-001");
    assert.notEqual(otherResolved.cases[0]?.key, otherResolved.cases[1]?.key);
  });
});

describe("Encrypted Credential Vault & Frontend Masking Guardrails", () => {
  it("encrypts and decrypts credentials with AES-256-GCM and rejects AAD tampering", () => {
    const masterSecret = "super-secret-master-key-for-testing-32bytes!";
    const aad = "qa-case-credential:proj-1:abcdef1234567890abcdef12";
    const plaintext = "P@ssw0rd!2026#Secret";

    const ciphertext = encryptCaseCredential(plaintext, masterSecret, aad);
    assert.ok(ciphertext.startsWith("v1:"));
    assert.ok(!ciphertext.includes(plaintext));

    const decrypted = decryptCaseCredential(ciphertext, masterSecret, aad);
    assert.equal(decrypted, plaintext);

    assert.throws(() =>
      decryptCaseCredential(ciphertext, masterSecret, "qa-case-credential:other-proj:abcdef1234567890abcdef12"),
    );
    assert.throws(() =>
      decryptCaseCredential(ciphertext, "different-master-secret-key-32bytes!", aad),
    );
  });

  it("extracts credentials into vault tokens that satisfy existing DB regex and hydrates cleanly", () => {
    let seq = 0;
    const nextId = () => `a1b2c3d4e5f600000000000${++seq}`;

    const rawSteps = [
      "1. Navigate to https://example.com/login",
      '2. Fill #password with "MySuperSecret!99"',
      "3. Click Login",
    ].join("\n");
    const rawTestData = [
      "URL: https://example.com/login",
      "username: qa@example.com",
      "password: MySuperSecret!99",
      "api_key: sk_live_1234567890abcdef",
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      "otp_code: {{2FA_CODE}}",
    ].join("\n");

    const stepsRes = extractCredentialsFromText(rawSteps, nextId);
    const dataRes = extractCredentialsFromText(rawTestData, nextId);

    assert.equal(stepsRes.extracted.length, 1);
    assert.equal(dataRes.extracted.length, 3);
    assert.ok(!stepsRes.text.includes("MySuperSecret!99"));
    assert.ok(!dataRes.text.includes("MySuperSecret!99"));
    assert.ok(!dataRes.text.includes("sk_live_1234567890abcdef"));
    assert.ok(!dataRes.text.includes("eyJhbGciOiJIUzI1NiJ9"));
    assert.ok(dataRes.text.includes("otp_code: {{2FA_CODE}}"));

    // Existing qa_save_case SQL regexes must NOT reject vault placeholders.
    const existingDbAssignRegex =
      /(password|secret|api[_ -]?key|access[_ -]?token|otp[_ -]?code)\s*[:=]\s*[^\s{]/i;
    const existingDbBearerRegex = /Bearer\s+[a-z0-9.+/-]{8,}/i;
    assert.equal(existingDbAssignRegex.test(dataRes.text), false);
    assert.equal(existingDbBearerRegex.test(dataRes.text), false);
    assert.equal(existingDbAssignRegex.test(stepsRes.text), false);

    // parseCaseContent must also accept vault-tokenized content as non-draft ready.
    const validated = parseCaseContent({
      title: "Sign in with vaulted credentials",
      precondition: "Login page open",
      testData: dataRes.text,
      steps: stepsRes.text,
      expected: "Dashboard visible",
      method: "exact",
      assertionMethods: {},
      draft: false,
    });
    assert.equal(validated.draft, false);

    // Hydrate in memory back to original secrets for Playwright execution.
    const decryptedMap = new Map(
      [...stepsRes.extracted, ...dataRes.extracted].map((c) => [c.token, c.value]),
    );
    assert.equal(hydrateVaultTokensInText(stepsRes.text, decryptedMap), rawSteps);
    assert.equal(hydrateVaultTokensInText(dataRes.text, decryptedMap), rawTestData);

    // Log scrubbing removes any echoed secret values before saving results.
    const scrubbed = redactSecretValuesInText(
      'Filled #password with "MySuperSecret!99" using sk_live_1234567890abcdef',
      [...decryptedMap.values()],
    );
    assert.ok(!scrubbed.includes("MySuperSecret!99"));
    assert.ok(!scrubbed.includes("sk_live_1234567890abcdef"));
    assert.ok(scrubbed.includes(MASKED_CREDENTIAL_DISPLAY));
  });

  it("masks credentials with asterisks by default, toggles reveal, and preserves vault tokens during hidden edits", () => {
    const token1 = "111111111111111111111111";
    const token2 = "222222222222222222222222";
    const stored = `username: agent@example.com\npassword: {{VAULT_CRED_${token1}}}\napi_key: {{VAULT_CRED_${token2}}}`;

    // Masked display (default)
    const maskedDisplay = formatCredentialsForDisplay(stored, { revealed: false });
    assert.equal(
      maskedDisplay,
      `username: agent@example.com\npassword: ${MASKED_CREDENTIAL_DISPLAY}\napi_key: ${MASKED_CREDENTIAL_DISPLAY}`,
    );

    // Revealed display (after toggle)
    const revealedDisplay = formatCredentialsForDisplay(stored, {
      revealed: true,
      decryptedByToken: { [token1]: "SecretPass1", [token2]: "Key999" },
    });
    assert.equal(
      revealedDisplay,
      "username: agent@example.com\npassword: SecretPass1\napi_key: Key999",
    );

    // Editing another line while hidden preserves exact vault tokens without corruption.
    const { maskedText, tokenMap } = maskFieldForHiddenEditing(stored);
    assert.ok(!maskedText.includes("VAULT_CRED_"));
    assert.ok(maskedText.includes(MASKED_CREDENTIAL_DISPLAY));
    const editedWhileHidden = maskedText.replace("agent@example.com", "senior@example.com");
    const restored = restoreHiddenMasksToTokens(editedWhileHidden, tokenMap);
    assert.equal(
      restored,
      `username: senior@example.com\npassword: {{VAULT_CRED_${token1}}}\napi_key: {{VAULT_CRED_${token2}}}`,
    );
  });

  it("extracts credentials during prepareImportedCase(extractCredentials: true) without forcing draft", () => {
    const result = prepareImportedCase(
      {
        title: "Login flow",
        precondition: "User on login page",
        testData: "password: SecretLogin!2026",
        steps: '1. Fill #password with "SecretLogin!2026"\n2. Click Login',
        expected: "Dashboard loads",
      },
      { extractCredentials: true },
    );
    assert.equal(result.needsCredentialReview, false);
    assert.equal(result.content.draft, false);
    assert.equal(result.extractedCredentials.length, 2);
    assert.ok(!result.content.testData.includes("SecretLogin!2026"));
    assert.ok(!result.content.steps.includes("SecretLogin!2026"));
    assert.match(result.content.testData, /\{\{VAULT_CRED_[a-f0-9]+\}\}/);

    // Bearer assignment + trailing clause in Fill step also pass parseCaseContent without forcing draft
    const bearerResult = prepareImportedCase(
      {
        title: "API & login flow",
        precondition: "Page open",
        testData: "Access token: Bearer sample-token-0123456789",
        steps: '1. Fill #password with "SecretLogin!2026" and click Submit',
        expected: "Dashboard loads",
      },
      { extractCredentials: true },
    );
    assert.equal(bearerResult.needsCredentialReview, false);
    assert.equal(bearerResult.content.draft, false);
    assert.equal(bearerResult.extractedCredentials.length, 2);
    assert.ok(bearerResult.content.steps.endsWith(" and click Submit"));
    assert.ok(bearerResult.content.testData.startsWith("Access token: Bearer {{VAULT_CRED_"));
  });

  it("re-uploading a workbook upgrades legacy Draft · Credential review rows in place", () => {
    const legacyExisting: Pick<LibraryCase, "case_key" | "content">[] = [
      {
        case_key: "TC-100",
        content: {
          title: "Sign in",
          precondition: "Login open",
          testData: "password: {{CREDENTIAL_REVIEW_REQUIRED}}",
          steps: '1. Fill #password with "{{CREDENTIAL_REVIEW_REQUIRED}}"',
          expected: "Dashboard visible",
          method: "exact",
          assertionMethods: {},
          draft: true,
        },
      },
    ];
    const incoming = [
      {
        key: "TC-100",
        ...prepareImportedCase(
          {
            title: "Sign in",
            precondition: "Login open",
            testData: "password: RealPassword!123",
            steps: '1. Fill #password with "RealPassword!123"',
            expected: "Dashboard visible",
            sourceFile: "LoginSuite.xlsx",
            sourceSheet: "Auth",
          },
          { extractCredentials: true },
        ),
      },
    ];
    const resolved = resolveExcelImportConflicts(incoming, legacyExisting, "LoginSuite.xlsx");
    assert.equal(resolved.separatedCount, 0);
    assert.equal(resolved.cases[0]?.key, "TC-100");
    assert.equal(resolved.cases[0]?.content.draft, false);
  });
});
