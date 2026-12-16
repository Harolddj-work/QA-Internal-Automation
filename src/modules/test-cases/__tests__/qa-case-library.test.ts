import assert from "node:assert/strict";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import {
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
