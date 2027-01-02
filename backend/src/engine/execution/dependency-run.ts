import { caseKey, checkBindings, planDependencies } from "../qa/dependencies.ts";
import type { QaCaseContent, QaCaseSnapshot } from "../qa/contracts.ts";
import type { InstructionCase } from "./runner.ts";
import type { CaseResult } from "./results.ts";
import type { CapturedTicketContext } from "./api-validation.ts";
import { parseSubmissionCaseDependency } from "./ticket-chaining.ts";

export function dependencyScope(projectId: string, environmentId: string | null, runId: string,
  selection: readonly Pick<QaCaseSnapshot, "key" | "version" | "caseId">[]) {
  return {
    projectId, environmentId, runId,
    versions: new Map(selection.map(c => [caseKey(c.key), { version: c.version, caseId: c.caseId }])),
  };
}
export type DependencyScope = ReturnType<typeof dependencyScope>;
type PublicValue = string | number | boolean | Readonly<Record<string, string | number | boolean>>;
type Commit = { version: number; attempt: number; values: Map<string, PublicValue> };
type Resolution = { error: string } | { values: Map<number, PublicValue> };

// This closure is allocated once per runner invocation. No global registry or external lookup.
export function createDependencyRun(
  items: readonly InstructionCase[],
  contents: ReadonlyMap<string, QaCaseContent>,
  scope: DependencyScope | undefined,
  correlation: string,
  origins: ReadonlySet<string>,
  signal?: AbortSignal,
) {
  const selected = new Map(items.map(item => [caseKey(item.testCaseId), item]));
  const nodes = items.map(item => {
    const key = caseKey(item.testCaseId);
    const content = contents.get(item.testCaseId);
    const config = content?.dependencies;
    const snapshot = scope?.versions.get(key);
    const scoped = scope?.projectId && scope.runId && scope.environmentId !== "" && snapshot?.caseId;
    return {
      key: item.testCaseId, config,
      version: scoped ? snapshot.version : 0,
      linked: parseSubmissionCaseDependency(content, item),
      unavailable: content?.draft || content?.skipReason || item.status !== "READY"
        ? "Case is not ready for execution." : undefined,
    };
  });
  const plan = planDependencies(nodes);
  for (const [key, config] of plan.configs) {
    const item = selected.get(key)!;
    const content = contents.get(item.testCaseId);
    const issue = content && checkBindings(config, item.assertions, content);
    if (issue) plan.errors.set(key, issue);
  }
  const committed = new Map<string, Commit>();
  const versions = new Map(nodes.map(n => [caseKey(n.key), n.version]));

  function resolve(item: InstructionCase): Resolution {
    const key = caseKey(item.testCaseId);
    if (selected.get(key) !== item || signal?.aborted) return { error: "Outside the active run selection." };
    const error = plan.errors.get(key);
    if (error) return { error };
    const values = new Map<number, PublicValue>();
    for (const ref of plan.configs.get(key)?.requires ?? []) {
      const record = committed.get(caseKey(ref.caseKey));
      if (!record || record.version !== ref.version)
        return { error: `Prerequisite ${ref.caseKey} did not complete successfully. Review its result and rerun the selection.` };
      for (const input of ref.inputs ?? []) {
        const value = record.values.get(input.output);
        if (value === undefined)
          return { error: `Prerequisite ${ref.caseKey} did not publish valid output ${input.output} on attempt ${record.attempt}.` };
        if (input.assertion) values.set(input.assertion, value);
      }
    }
    return { values };
  }

  function commit(item: InstructionCase, result: CaseResult, capture: CapturedTicketContext | null) {
    const key = caseKey(item.testCaseId);
    const last = result.attempts.at(-1);
    if (committed.has(key) || "error" in resolve(item) || !last ||
      result.testCaseId !== item.testCaseId || last.testCaseId !== item.testCaseId ||
      last.sourceRow !== item.sourceRow || last.sourceSheet !== item.sourceSheet ||
      !Number.isSafeInteger(last.attempt) || last.attempt < 1 ||
      result.disposition !== "EXECUTED" || last.status !== "PASS" ||
      (result.status !== "PASS" && !(result.status === "FLAKY" && result.passedAfterRetry)) ||
      result.attempts.some(a => a.runtime.needsReview || a.runtime.reviewRequired) || last.runtime.authFailure || last.runtime.twoFactorFailed ||
      (result.apiValidation && result.apiValidation.status !== "PASSED")) return;
    const values = new Map<string, PublicValue>();
    for (const out of plan.configs.get(key)?.outputs ?? []) {
      // Construct public data instead of filtering a general result object or accepting user strings.
      switch (out.source) {
        case "correlation":
          if (/^QA-[A-F0-9]{6}$/.test(correlation)) values.set(out.name, correlation);
          break;
        case "attempt": values.set(out.name, last.attempt); break;
        case "passed": values.set(out.name, true); break;
        case "receipt": values.set(out.name, Object.freeze({ passed: true, attempt: last.attempt })); break;
        case "ticketId":
          if (capture?.ticketSource === "network_response" && capture.ticketId &&
            /^[1-9]\d{0,19}$/.test(capture.ticketId)) values.set(out.name, capture.ticketId);
          break;
        case "origin":
          if (last.pageOrigin && origins.has(last.pageOrigin) && /^https?:\/\/[\w.-]+(:\d+)?$/.test(last.pageOrigin))
            values.set(out.name, last.pageOrigin);
          break;
        case "fixtureId": {
          const id = typeof last.runtime.fixtureId === "string" ? last.runtime.fixtureId.trim() : "";
          if (/^[a-zA-Z0-9_-]{1,80}$/.test(id)) values.set(out.name, id);
          break;
        }
        case "fixtureName": {
          const fname = typeof last.runtime.fixtureName === "string" ? last.runtime.fixtureName.trim() : "";
          if (fname.length >= 1 && fname.length <= 200 && !/[\r\n<>]/.test(fname)) values.set(out.name, fname);
          break;
        }
        case "parentId": {
          const pid = typeof last.runtime.parentId === "string" ? last.runtime.parentId.trim() : "";
          if (/^[a-zA-Z0-9_-]{1,80}$/.test(pid)) values.set(out.name, pid);
          break;
        }
        case "recordStatus": {
          const st = typeof last.runtime.recordStatus === "string" ? last.runtime.recordStatus.trim() : "";
          if (/^[a-zA-Z0-9 _-]{1,64}$/.test(st)) values.set(out.name, st);
          break;
        }
        case "mutationReceipt": {
          const rec = last.runtime.mutationReceipt;
          if (rec && typeof rec === "object" && !Array.isArray(rec)) {
            const safeEntries: Record<string, string | number | boolean> = {};
            for (const [k, v] of Object.entries(rec as Record<string, unknown>)) {
              if (/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(k) && (typeof v === "string" || typeof v === "number" || typeof v === "boolean")) {
                safeEntries[k] = typeof v === "string" ? v.slice(0, 120) : v;
              }
            }
            if (Object.keys(safeEntries).length > 0) values.set(out.name, Object.freeze(safeEntries));
          }
          break;
        }
        case "extractedValue": {
          const extracted = last.runtime.extractedValues;
          if (extracted && typeof extracted === "object" && !Array.isArray(extracted)) {
            const raw = (extracted as Record<string, unknown>)[out.name];
            if (typeof raw === "string") {
              const cleaned = raw.trim();
              if (cleaned.length >= 1 && cleaned.length <= 256 && !/[\r\n]/.test(cleaned)) {
                values.set(out.name, cleaned);
              }
            }
          }
          break;
        }
        case "asyncObservedState": {
          const observed = typeof last.runtime.asyncObservedState === "string"
            ? last.runtime.asyncObservedState.trim()
            : "";
          if (observed.length >= 1 && observed.length <= 256 && !/[\r\n]/.test(observed)) {
            values.set(out.name, observed);
          }
          break;
        }
      }
    }
    committed.set(key, { version: versions.get(key)!, attempt: last.attempt, values });
  }

  return {
    ordered: plan.ordered.map(key => selected.get(key)!),
    resolve, commit,
    needsTicket: (item: InstructionCase) => plan.configs.get(caseKey(item.testCaseId))?.outputs?.some(o => o.source === "ticketId") === true,
    clear: () => committed.clear(),
  };
}

export function bindComparisons(item: InstructionCase, values: ReadonlyMap<number, PublicValue>): InstructionCase {
  if (!values.size) return item;
  return { ...item, assertions: item.assertions.map((assertion, index) => {
    const value = values.get(index + 1);
    if (value === undefined) return assertion;
    if (assertion.type !== "text" && assertion.type !== "value") throw new Error("Invalid dependency target.");
    return { ...assertion, expected: typeof value === "object" ? JSON.stringify(value) : String(value) };
  }) };
}
