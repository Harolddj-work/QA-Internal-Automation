import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { diffExcelImportAgainstExisting, type PreparedImportCase } from "../services/qa-case-import.ts";
import type { LibraryCase } from "../../reviews/services/qa-workflow.ts";

function makeCaseContent(overrides: Partial<LibraryCase["content"]> = {}): LibraryCase["content"] {
  return {
    title: "Verify login",
    precondition: "User has an account",
    testData: "email: user@example.test",
    steps: "1. Open https://example.test\n2. Click Sign In",
    expected: "Dashboard is visible",
    method: "exact",
    assertionMethods: {},
    sourceFile: "suite.xlsx",
    sourceSheet: "Sheet1",
    channel: "Web",
    actorRole: "Customer",
    draft: false,
    ...overrides,
  };
}

describe("diffExcelImportAgainstExisting", () => {
  it("classifies unchanged, modified, and newly added cases accurately", () => {
    const existing: Array<Pick<LibraryCase, "case_key" | "retired" | "content">> = [
      { case_key: "TC-001", retired: false, content: makeCaseContent() },
      { case_key: "TC-002", retired: false, content: makeCaseContent({ title: "Old title" }) },
      { case_key: "TC-003", retired: true, content: makeCaseContent({ title: "Retired case" }) },
    ];

    const incoming: PreparedImportCase[] = [
      {
        key: "TC-001",
        needsCredentialReview: false,
        content: makeCaseContent({ sourceFile: "suite-reupload.xlsx" }),
      },
      {
        key: "TC-002",
        needsCredentialReview: false,
        content: makeCaseContent({ title: "Updated title" }),
      },
      {
        key: "TC-003",
        needsCredentialReview: false,
        content: makeCaseContent({ title: "Retired case" }),
      },
      {
        key: "TC-004",
        needsCredentialReview: false,
        content: makeCaseContent({ title: "Brand new case" }),
      },
    ];

    const diff = diffExcelImportAgainstExisting(incoming, existing);
    assert.equal(diff.totalIncoming, 4);
    assert.equal(diff.unchangedCount, 1);
    assert.deepEqual(diff.unchangedKeys, ["TC-001"]);
    assert.equal(diff.modifiedCount, 1);
    assert.deepEqual(diff.modifiedKeys, ["TC-002"]);
    assert.equal(diff.addedCount, 2);
    assert.deepEqual(diff.addedKeys, ["TC-003", "TC-004"]);
  });

  it("treats rows with newly extracted credentials as modified so secret updates are never skipped", () => {
    const existing: Array<Pick<LibraryCase, "case_key" | "retired" | "content">> = [
      { case_key: "TC-010", retired: false, content: makeCaseContent() },
    ];
    const incoming: PreparedImportCase[] = [
      {
        key: "TC-010",
        needsCredentialReview: false,
        extractedCredentials: [
          {
            token: "abc123def456",
            label: "password",
            value: "new-secret",
            placeholder: "{{VAULT_CRED_abc123def456}}",
          },
        ],
        content: makeCaseContent(),
      },
    ];

    const diff = diffExcelImportAgainstExisting(incoming, existing);
    assert.equal(diff.unchangedCount, 0);
    assert.equal(diff.modifiedCount, 1);
    assert.deepEqual(diff.modifiedKeys, ["TC-010"]);
  });
});
