import assert from "node:assert/strict";
import test from "node:test";
import { parseCaseContent, type LibraryCase } from "../../reviews/services/qa-workflow.ts";
import { preparedBulkSelection } from "../services/case-editor-state.ts";
import { prepareLibraryCases } from "../services/qa-preparation.ts";

function make(key: string, dependencies?: unknown): LibraryCase {
  return { id: key, case_key: key, current_version: 1, retired: false,
    content: parseCaseContent({ title: "Check field", precondition: "Public page", channel: "Web",
      testData: "", steps: "1. Navigate to https://example.com/", expected: '#value displays "tries"',
      method: "exact", draft: false, dependencies }) };
}
const a = make("A", { outputs: [{ name: "tries", source: "attempt", type: "number" }] });
const b = make("B", { requires: [{ caseKey: "a", version: 1, inputs: [{ output: "tries", type: "number", assertion: 1 }] }] });
const d = make("D");
const prepare = (items: LibraryCase[]) => prepareLibraryCases(items, undefined, undefined,
  { deterministicOnly: true, enableAiAnalysis: false });

test("structured save, deterministic comparison binding and authorized subset recheck", async () => {
  assert.throws(() => make("E", { requires: [{ caseKey: "A", version: 1, projectId: "outside" }] }));
  const cases = [b, a, d];
  const results = await prepare(cases);
  assert.ok(results.every(r => r.status === "READY"), JSON.stringify(results));
  const ready = Object.fromEntries(results.map(r => [r.id, r]));
  assert.deepEqual(preparedBulkSelection(cases, ready, ["B", "A", "D"]).selected, ["B", "A", "D"]);
  const subset = preparedBulkSelection(cases, ready, ["B", "D"]);
  assert.deepEqual(subset.selected, ["D"]);
  assert.match(subset.errors.get("b")!, /unselected/);
  assert.deepEqual(preparedBulkSelection([b, { ...a, current_version: 2 }, d], ready, ["B", "A", "D"]).selected, ["D"]);
});

test("invalid, unavailable and incompatible producers fail closed during preparation", async () => {
  for (const items of [[b], [b, { ...a, current_version: 2 }], [b, { ...a, content: { ...a.content, skipReason: "Offline" } }],
    [b, make("A", { requires: [{ caseKey: "B", version: 1 }] })],
    [{ ...b, content: { ...b.content, expected: '#value contains "tries"' } }, a]]) {
    const results = await prepare([...items, d]);
    assert.notEqual(results.find(r => r.id === "B")!.status, "READY");
    assert.equal(results.find(r => r.id === "D")!.status, "READY");
  }
});
