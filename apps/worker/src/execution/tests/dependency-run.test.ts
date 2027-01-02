import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { parseDependencies, planDependencies, type DependencyConfig } from "../../qa/dependencies.ts";
import type { QaCaseContent } from "../../qa/contracts.ts";
import { bindComparisons, createDependencyRun, dependencyScope } from "../dependency-run.ts";
import { runBrowserCases, type InstructionCase } from "../runner.ts";
import type { CaseResult } from "../results.ts";
import type { CapturedTicketContext } from "../api-validation.ts";
import { shouldRetryAttempt } from "../attempt-policy.ts";

const ref = (caseKey: string) => ({ caseKey, version: 1 });
const node = (key: string, ...parents: string[]) => ({ key, version: 1, config: { requires: parents.map(ref) } });
const producer: DependencyConfig = { outputs: [{ name: "tries", type: "number", source: "attempt" }] };
const consumer: DependencyConfig = { requires: [{ ...ref("A"), inputs: [{ output: "tries", type: "number", assertion: 1 }] }] };
const parent = { key: "A", version: 1, config: producer };
const child = { key: "B", version: 1, config: consumer };

test("standalone order and reverse, multi-level, shared and independent groups", () => {
  assert.deepEqual(planDependencies([node("Z"), node("A")]).ordered, ["z", "a"]);
  const graph = planDependencies([node("D", "B", "C"), node("C", "a"), node("B", " A "), node("F", "E"), node("E"), node("A")]);
  assert.deepEqual(graph.ordered, ["a", "b", "c", "d", "e", "f"]);
  assert.equal(graph.errors.size, 0);
});

test("self, duplicate, mixed legacy cycles, ambiguous IDs and missing selected producers", () => {
  assert.throws(() => planDependencies([node("A"), node(" a ")]), /Duplicate/);
  assert.match(planDependencies([node("A", "A")]).errors.get("a")!, /itself/);
  assert.match(planDependencies([node("B", "A", "a")]).errors.get("b")!, /Duplicate/);
  assert.match(planDependencies([child]).errors.get("b")!, /unselected/);
  const cycle = planDependencies([node("A", "B"), { ...node("B"), linked: "A" }, node("C", "A"), node("D")]);
  assert.match(cycle.errors.get("b")!, /cycle/);
  assert.deepEqual([...cycle.errors.keys()].sort(), ["a", "b", "c"]);
  assert.deepEqual(planDependencies([{ ...node("B"), linked: "A" }, node("A")]).ordered, ["a", "b"]);
});

test("pinned versions, declared outputs and types must agree", () => {
  assert.match(planDependencies([child, { ...parent, version: 2 }]).errors.get("b")!, /Requires version 1, selected version is 2/);
  assert.match(planDependencies([child, node("A")]).errors.get("b")!, /missing/);
  assert.match(planDependencies([child, { ...parent, config: { outputs: [{ name: "tries", source: "passed", type: "boolean" }] } }]).errors.get("b")!, /incompatible/);
  assert.throws(() => parseDependencies({ outputs: [...producer.outputs!, ...producer.outputs!] }), /Duplicate/);
  assert.throws(() => parseDependencies({ requires: [{ ...ref("A"), projectId: "other" }] }), /Invalid/);
  assert.throws(() => parseDependencies({ requires: [{ ...ref("A"), version: 0 }] }), /Invalid/);
});

test("all four Sprint dependency pairs with synthetic receipt outputs and independent classification", () => {
  const id = (i: number) => "REG-S5-" + String(i).padStart(3, "0");
  const nodes = Array.from({ length: 16 }, (_, i) => {
    const n = 16 - i;
    const config: DependencyConfig = {};
    if ([3, 5, 7, 15].includes(n)) config.outputs = [{ name: "record", type: "json", source: "receipt" }];
    if ([4, 6, 8, 16].includes(n)) config.requires = [{ ...ref(id(n - 1)), inputs: [{ output: "record", type: "json" }] }];
    return { key: id(n), version: 1, config };
  });
  const items = nodes.map(n => instruction(n.key));
  const run = createDependencyRun(items, new Map(nodes.map(n => [n.key, content(n.config)])),
    dependencyScope("p", null, "r", nodes.map(n => ({ ...n, caseId: n.key }))), "QA-A012BC", new Set());
  for (const item of run.ordered) {
    assert.ok("values" in run.resolve(item));
    run.commit(item, passed(item), null);
  }
  const graph = planDependencies(nodes);
  assert.equal(graph.errors.size, 0);
  assert.equal(new Set(graph.ordered).size, 16);
  for (const n of [3, 5, 7, 15]) assert.ok(graph.ordered.indexOf(id(n).toLowerCase()) < graph.ordered.indexOf(id(n + 1).toLowerCase()));
  for (const n of [10, 11, 12]) assert.equal(graph.configs.get(id(n).toLowerCase())?.requires, undefined);
});

function instruction(testCaseId: string, origin = "https://example.invalid"): InstructionCase {
  return {
    testCaseId, sourceSheet: "Cases", sourceRow: testCaseId.charCodeAt(0), channel: "Web", actorRole: null,
    scenario: testCaseId, preCondition: null, sourceTestSteps: "Local test",
    executionProfile: { mode: "browser", conversationTransport: null }, status: "READY", requiredAdapters: ["playwright"],
    verificationRequirements: [], unmappableSteps: [], clarificationQuestions: [], notes: [], defaultAssertionApplied: false,
    actions: [{ type: "navigate", url: origin + "/" + testCaseId, description: "Visit", sourceStep: "Visit", mappingSource: "DETERMINISTIC" }],
    assertions: [{ type: "text", expected: testCaseId === "B" ? "tries" : "1", locator: { strategy: "css", value: "#value" },
      match: "exact", description: "Check", mappingSource: "DETERMINISTIC" }],
  };
}
function content(dependencies: DependencyConfig): QaCaseContent {
  return { title: "fixture", precondition: "Ready", testData: "", steps: "Visit", expected: "Check", method: "exact", assertionMethods: {}, draft: false, dependencies };
}
const selection = ["A", "B", "C", "D"].map(key => ({ key, version: 1, caseId: "id-" + key }));
const scope = (project = "p", env = "e", run = "r") => dependencyScope(project, env, run, selection);
const [a, b, c, d] = [instruction("A"), instruction("B"), instruction("C"), instruction("D")] as const;
const contents = new Map([["A", content(producer)], ["B", content(consumer)], ["C", content(node("C", "B").config)], ["D", content({})]]);
function fixture(context = scope(), data = contents, signal?: AbortSignal) {
  return createDependencyRun([c, b, a, d], data, context, "QA-A012BC", new Set(["https://example.invalid"]), signal);
}
function passed(item: InstructionCase): CaseResult {
  const identity = { testCaseId: item.testCaseId, sourceSheet: item.sourceSheet, sourceRow: item.sourceRow };
  return { ...identity, disposition: "EXECUTED", actualResult: "", remarks: "", status: "PASS",
    attempts: [{ ...identity, attempt: 1, status: "PASS", startedAt: "", finishedAt: "", actions: [], assertions: [], errors: [], runtime: {} }] };
}

test("public scalar, origin and structured inputs use only declared server facts", () => {
  for (const [source, type, expected] of [
    ["passed", "boolean", true], ["origin", "url", "https://example.invalid"],
    ["correlation", "string", "QA-A012BC"], ["receipt", "json", { passed: true, attempt: 1 }],
  ] as const) {
    const data = new Map(contents);
    data.set("A", content({ outputs: [{ name: "tries", type, source }] }));
    data.set("B", content({ requires: [{ ...ref("A"), inputs: [{ output: "tries", type, assertion: 1 }] }] }));
    const run = fixture(scope(), data);
    const result = passed(a);
    result.attempts[0]!.pageOrigin = "https://example.invalid";
    run.commit(a, result, null);
    const resolved = run.resolve(b);
    assert.ok("values" in resolved);
    assert.deepEqual(resolved.values.get(1), expected);
    if (source === "origin") {
      const different = fixture(scope(), data);
      result.attempts[0]!.pageOrigin = "https://outside.invalid";
      different.commit(a, result, null);
      assert.ok("error" in different.resolve(b));
    }
  }
});

test("only the final successful retry publishes, no mutation of the plan", () => {
  const run = fixture();
  const result = passed(a);
  const last = result.attempts[0]!;
  result.status = "FLAKY";
  result.passedAfterRetry = true;
  result.attempts = [{ ...last, status: "FAIL" }, { ...last, attempt: 2 }];
  assert.ok("error" in run.resolve(b));
  run.commit(a, result, null);
  const resolved = run.resolve(b);
  assert.ok("values" in resolved);
  assert.equal(resolved.values.get(1), 2);
  assert.equal(Reflect.get(bindComparisons(b, resolved.values).assertions[0]!, "expected"), "2");
  assert.equal(Reflect.get(b.assertions[0]!, "expected"), "tries");
  run.commit(b, passed(b), null);
  assert.ok("values" in run.resolve(c));
  run.clear();
  assert.ok("error" in run.resolve(b));
});

test("failure, timeout, review and cancellation prevent consumption and preserve unrelated eligibility", () => {
  for (const status of ["FAIL", "ERROR", "PASS"] as const) {
    const run = fixture();
    const result = passed(a);
    const last = result.attempts[0]!;
    last.status = status;
    if (status === "ERROR") last.failureReason = "Timed out";
    if (status === "PASS") last.runtime.needsReview = true;
    run.commit(a, result, null);
    assert.match(JSON.stringify(run.resolve(b)), /Prerequisite A/);
    assert.match(JSON.stringify(run.resolve(c)), /Prerequisite B/);
    assert.ok("values" in run.resolve(d));
  }
  const control = new AbortController();
  const run = fixture(scope(), contents, control.signal);
  control.abort();
  run.commit(a, passed(a), null);
  assert.ok("error" in run.resolve(b));
  assert.equal(shouldRetryAttempt({ status: "ERROR", runtime: { authFailure: true }, transientError: true }, 1), false);
});

test("project, environment, run and invocation isolation with identical case keys", () => {
  const original = fixture();
  original.commit(a, passed(a), null);
  for (const other of [scope("other"), scope("p", "other"), scope("p", "e", "other"), scope()]) {
    assert.ok("error" in fixture(other).resolve(b));
  }
  const restricted = scope();
  restricted.versions.delete("a");
  assert.ok("error" in fixture(restricted).resolve(b));
  assert.ok("error" in original.resolve(instruction("B")));
});

test("sensitive, invalid, arbitrary source and unsafe target declarations rejected", () => {
  for (const name of ["password", "sessionCookie", "accessToken", "__proto__", "{{input}}"]) {
    assert.throws(() => parseDependencies({ outputs: [{ name, type: "string", source: "correlation" }] }));
  }
  for (const source of ["runtime.password", "action.value", "document.cookie", "eval()"]) {
    assert.throws(() => parseDependencies({ outputs: [{ name: "public", type: "string", source }] }));
  }
  assert.throws(() => parseDependencies({ outputs: [{ name: "x", type: "string", source: "attempt" }] }));
  for (const field of ["selector", "url", "command"]) {
    assert.throws(() => parseDependencies({ requires: [{ ...ref("A"), inputs: [{ output: "tries", type: "number", [field]: 1 }] }] }));
  }
  const unsafe = new Map(contents);
  unsafe.set("B", { ...content(consumer), method: "regex" });
  assert.match(JSON.stringify(fixture(scope(), unsafe).resolve(b)), /exact browser/);
});

test("missing and malformed captured identifiers block the consumer without leaking capture data", () => {
  const data = new Map(contents);
  data.set("A", content({ outputs: [{ name: "tries", type: "identifier", source: "ticketId" }] }));
  data.set("B", content({ requires: [{ ...ref("A"), inputs: [{ output: "tries", type: "identifier", assertion: 1 }] }] }));
  for (const value of [null, "cookie=private", "42"]) {
    const run = fixture(scope(), data);
    const capture: CapturedTicketContext = { ticketId: value, ticketSource: "network_response", submittedEmail: null,
      submittedSubject: null, sawSubmitAction: true, attemptStartedAtMs: 1 };
    run.commit(a, passed(a), capture);
    const resolved = run.resolve(b);
    if (value === "42") assert.ok("values" in resolved && resolved.values.get(1) === "42");
    else assert.ok("error" in resolved && resolved.error.includes("tries") && !resolved.error.includes("private"));
  }
});

test("local browser binds a committed assertion and blocks a failed chain without launching descendants", async () => {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(req.url!);
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end('<p id="value">1</p>');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = "http://127.0.0.1:" + address.port;
    const plans = ["C", "B", "A", "D"].map(key => instruction(key, origin));
    const options = { origins: new Set([origin]), timeout: 10000, assertionTimeout: 1000, headless: true,
      captureText: false, allowRepeat: true, caseValidation: contents, dependencyScope: scope() };
    const first = await runBrowserCases(plans, options);
    assert.deepEqual(first.map(r => [r.testCaseId, r.status]), ["A", "B", "C", "D"].map(id => [id, "PASS"]));
    assert.equal(hits.filter(path => path === "/A").length, 1);
    hits.length = 0;
    plans[2]!.actions = [];
    const second = await runBrowserCases(plans, options);
    assert.deepEqual(second.map(r => r.status), ["CANNOT RUN", "CANNOT RUN", "CANNOT RUN", "PASS"]);
    assert.match(second[1]!.remarks, /Prerequisite A/);
    assert.match(second[2]!.remarks, /Prerequisite B/);
    assert.equal(second[1]!.attempts.length, 0);
    assert.ok(!hits.includes("/B") && !hits.includes("/C"));
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

