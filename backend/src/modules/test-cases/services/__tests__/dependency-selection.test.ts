import assert from "node:assert/strict";
import test from "node:test";
import { readyDependencySelection, resolveMissingPrerequisites } from "../dependency-selection";

test("reviewing case 4 includes case 3 but never dispatches it alone unless requested", () => {
  const cases = [
    { id: "3", case_key: "REG-S5-003", current_version: 1, content: { mutation: { mode: "create" } } },
    { id: "4", case_key: "REG-S5-004", current_version: 1, content: { dependencies: { requires: [{ caseKey: "REG-S5-003" }] } } },
  ];
  assert.deepEqual(resolveMissingPrerequisites(["4"], cases).orderedIds, ["3", "4"]);
  assert.deepEqual(readyDependencySelection(["4"], ["3"], cases), []);
  assert.deepEqual(readyDependencySelection(["4"], ["4", "3"], cases), ["3", "4"]);
  assert.deepEqual(readyDependencySelection(["3", "4"], ["3"], cases), ["3"]);
});

test("resolveMissingPrerequisites discovers transitive prerequisites in topological order and flags mutating prerequisites", () => {
  const cases = [
    {
      id: "id-5",
      case_key: "REG-S5-005",
      current_version: 1,
      content: {
        steps: "1. Navigate",
        mutation: { mode: "create_test_record" },
      },
    },
    {
      id: "id-6",
      case_key: "REG-S5-006",
      current_version: 1,
      content: {
        steps: "1. Navigate",
        dependencies: { requires: [{ caseKey: "REG-S5-005" }] },
      },
    },
    {
      id: "id-15",
      case_key: "REG-S5-015",
      current_version: 1,
      content: { steps: "1. Navigate" },
    },
    {
      id: "id-16",
      case_key: "REG-S5-016",
      current_version: 1,
      content: {
        steps: "1. Navigate",
        dependencies: { requires: [{ caseKey: "REG-S5-015" }] },
      },
    },
  ];

  const r1 = resolveMissingPrerequisites(["id-6"], cases);
  assert.deepEqual(r1.missingCases.map((c) => c.case_key), ["REG-S5-005"]);
  assert.deepEqual(r1.orderedIds, ["id-5", "id-6"]);
  assert.equal(r1.includesMutatingPrerequisite, true);

  const r2 = resolveMissingPrerequisites(["id-16"], cases);
  assert.deepEqual(r2.missingCases.map((c) => c.case_key), ["REG-S5-015"]);
  assert.deepEqual(r2.orderedIds, ["id-15", "id-16"]);
  assert.equal(r2.includesMutatingPrerequisite, false);
});
