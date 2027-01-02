import type { CanonicalImportField, ImportReadiness } from "../types/import.ts";

/** Maximum accepted file size (10 MB) to keep browser parsing responsive. */
export const MAX_WORKBOOK_FILE_BYTES = 10 * 1024 * 1024;

export const ACCEPTED_IMPORT_EXTENSIONS = [".csv", ".xlsx", ".xls"] as const;

export interface CanonicalFieldDefinition {
  field: CanonicalImportField;
  label: string;
  required: boolean;
  recommended: boolean;
  description: string;
  exactNames: readonly string[];
  aliases: readonly string[];
  ambiguousAliases: readonly string[];
}

export const CANONICAL_FIELD_DEFINITIONS: readonly CanonicalFieldDefinition[] = [
  {
    field: "testCaseId",
    label: "Test Case ID",
    required: false,
    recommended: true,
    description: "Unique reference identifier for the test case",
    exactNames: ["test case id", "testcase id", "test case identifier"],
    aliases: [
      "regression id",
      "test id",
      "test case reference",
      "test case ref",
      "case id",
      "tc id",
      "tc number",
      "test case no",
      "id",
    ],
    ambiguousAliases: ["ref", "reference", "ticket id", "defect id", "bug id"],
  },
  {
    field: "title",
    label: "Test Case Title",
    required: true,
    recommended: true,
    description: "Short name describing the behavior being tested",
    exactNames: ["test case title", "testcase title"],
    aliases: [
      "title",
      "test scenario",
      "test case name",
      "case title",
      "scenario name",
      "summary",
      "test title",
    ],
    ambiguousAliases: ["scenario", "description", "name", "issue", "subject"],
  },
  {
    field: "preconditions",
    label: "Preconditions",
    required: false,
    recommended: false,
    description: "Setup conditions that must be true prior to execution",
    exactNames: ["preconditions", "precondition", "pre condition", "pre conditions"],
    aliases: ["setup", "prerequisites", "prerequisite", "initial state"],
    ambiguousAliases: ["environment", "notes", "context"],
  },
  {
    field: "steps",
    label: "Test Steps",
    required: true,
    recommended: true,
    description: "Ordered procedure or browser actions to perform",
    exactNames: ["test steps", "test step", "teststeps"],
    aliases: [
      "steps",
      "test procedure",
      "steps to reproduce",
      "reproduction steps",
      "step description",
      "procedure",
      "actions",
    ],
    ambiguousAliases: ["instructions"],
  },
  {
    field: "expectedResult",
    label: "Expected Result",
    required: true,
    recommended: true,
    description: "Intended outcome verified against actual browser behavior",
    exactNames: ["expected result", "expected results"],
    aliases: [
      "expected outcome",
      "expected outcomes",
      "expected behavior",
      "expected behaviour",
      "expected",
      "expected output",
    ],
    ambiguousAliases: ["outcome", "acceptance criteria"],
  },
  {
    field: "testData",
    label: "Test Data",
    required: false,
    recommended: false,
    description: "Input values or parameters needed by the test",
    exactNames: ["test data", "testdata"],
    aliases: ["input data", "test inputs", "test input", "inputs"],
    ambiguousAliases: ["data", "input", "parameters", "payload"],
  },
  {
    field: "priority",
    label: "Priority",
    required: false,
    recommended: false,
    description: "Business or execution priority",
    exactNames: ["priority", "test priority"],
    aliases: ["severity", "importance", "urgency"],
    ambiguousAliases: ["level", "rank"],
  },
  {
    field: "tags",
    label: "Tags",
    required: false,
    recommended: false,
    description: "Categories or labels used to group test cases",
    exactNames: ["tags", "tag", "test tags"],
    aliases: ["category", "categories", "labels", "label", "module", "feature"],
    ambiguousAliases: ["area", "group", "component", "type"],
  },
] as const;

export const REQUIRED_CANONICAL_FIELDS: readonly CanonicalImportField[] = [
  "title",
  "steps",
  "expectedResult",
] as const;

/**
 * Normalized header keywords commonly found in defect/bug tracker sheets
 * (such as the reference UAT defect tracker CSV) rather than test-case sheets.
 */
export const DEFECT_TRACKER_HEADER_MARKERS: readonly string[] = [
  "defect id",
  "bug id",
  "issue id",
  "defect description",
  "bug description",
  "actual result",
  "actual behavior",
  "actual behaviour",
  "reported by",
  "assigned to",
  "retest status",
  "defect status",
  "ticket status",
  "root cause",
  "resolution",
  "date raised",
  "date reported",
] as const;

export interface ReadinessBadgeMeta {
  label: string;
  description: string;
  className: string;
}

export const IMPORT_READINESS_META: Record<ImportReadiness, ReadinessBadgeMeta> = {
  READY_FOR_REVIEW: {
    label: "Ready for Review",
    description: "Title, test steps, and expected result are present.",
    className:
      "bg-[var(--status-pass-bg)] text-[var(--status-pass-fg)] border-[var(--status-pass-border)]",
  },
  INCOMPLETE: {
    label: "Incomplete",
    description: "Missing required test-case details for future automation.",
    className:
      "bg-[var(--status-flaky-bg)] text-[var(--status-flaky-fg)] border-[var(--status-flaky-border)]",
  },
  INVALID: {
    label: "Invalid",
    description: "Record cannot be used as a test case without correction.",
    className:
      "bg-[var(--status-fail-bg)] text-[var(--status-fail-fg)] border-[var(--status-fail-border)]",
  },
};
