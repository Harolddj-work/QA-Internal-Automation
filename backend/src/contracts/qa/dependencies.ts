import { z } from "zod";
import { assertUniqueCaseIds } from "../pipeline/workbook-integrity.ts";

// Only server-owned and explicitly validated adapter facts. No arbitrary DOM scraping or raw result paths.
const sourceTypes = {
  correlation: "string", attempt: "number", passed: "boolean",
  ticketId: "identifier", origin: "url", receipt: "json",
  fixtureId: "identifier", fixtureName: "string", parentId: "identifier",
  recordStatus: "string", mutationReceipt: "json", extractedValue: "string",
  asyncObservedState: "string",
} as const;
const type = z.enum(["string", "number", "boolean", "identifier", "url", "json"]);
const name = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/)
  .refine(s => !/password|passwd|secret|credential|token|cookie|session|authorization|apikey|api_key|constructor|prototype/i.test(s));
const version = z.number().int().positive();
const output = z.strictObject({ name, type, source: z.enum(Object.keys(sourceTypes) as (keyof typeof sourceTypes)[]) })
  .refine(o => sourceTypes[o.source] === o.type, "Output source and type must match.");
const requirement = z.strictObject({
  caseKey: z.string().trim().min(1).max(150).regex(/^[^{}\r\n]+$/),
  version,
  inputs: z.array(z.strictObject({
    output: name, type, assertion: z.number().int().min(1).max(99).optional(),
  })).max(32).optional(),
});
const schema = z.strictObject({
  requires: z.array(requirement).max(500).optional(),
  outputs: z.array(output).max(32).optional(),
});
export type DependencyConfig = z.infer<typeof schema>;
export const caseKey = (id: string) => id.trim().toLowerCase();

export function parseDependencies(value: unknown): DependencyConfig {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(`Invalid dependency configuration at ${result.error.issues[0]?.path.join(".") || "root"}. Check names, sources, types and pinned versions.`);
  }
  const config = result.data;
  const unique = (names: string[], label: string) => {
    if (new Set(names.map(caseKey)).size !== names.length) throw new Error("Duplicate " + label + " declaration.");
  };
  unique((config.outputs ?? []).map(o => o.name), "output");
  unique((config.requires ?? []).map(r => r.caseKey), "prerequisite");
  const targets: string[] = [];
  for (const r of config.requires ?? []) {
    unique((r.inputs ?? []).map(i => i.output), "required output");
    for (const i of r.inputs ?? []) if (i.assertion) targets.push(String(i.assertion));
  }
  unique(targets, "assertion binding");
  return config;
}

export interface DependencyNode {
  key: string;
  version: number;
  config?: DependencyConfig | undefined;
  linked?: string | null | undefined;
  unavailable?: string | undefined;
}

// Validate only the authorized selection. Never fetch or append a missing case.
export function planDependencies(nodes: readonly DependencyNode[]) {
  assertUniqueCaseIds(nodes.map((node, index) => ({
    testCaseId: node.key, sourceSheet: "Selection", sourceRow: index + 1,
  })));
  const selected = new Map(nodes.map(n => [caseKey(n.key), n]));
  const errors = new Map<string, string>();
  const configs = new Map<string, DependencyConfig>();
  for (const [key, node] of selected) {
    if (!key || !version.safeParse(node.version).success) errors.set(key, "Missing case identity or snapshot version.");
    if (node.unavailable) errors.set(key, node.unavailable);
    try {
      configs.set(key, parseDependencies(node.config === undefined ? {} : node.config));
    } catch (error) {
      errors.set(key, error instanceof Error ? error.message : "Invalid dependency configuration.");
    }
  }

  const ordered: string[] = [];
  const done = new Set<string>();
  const path: string[] = [];
  function visit(key: string) {
    if (done.has(key)) return;
    const cycle = path.indexOf(key);
    if (cycle >= 0) {
      const keys = path.slice(cycle);
      const reason = "Dependency cycle: " + [...keys, key].map(k => selected.get(k)!.key).join(" -> ");
      for (const k of keys) errors.set(k, reason);
      return;
    }
    path.push(key);
    const node = selected.get(key)!;
    const refs = configs.get(key)?.requires ?? [];
    const parents = new Set(refs.map(r => caseKey(r.caseKey)));
    if (node.linked) parents.add(caseKey(node.linked));
    for (const parent of parents) {
      const ref = refs.find(r => caseKey(r.caseKey) === parent);
      const producer = selected.get(parent);
      let reason: string | undefined;
      if (parent === key) reason = "A case cannot depend on itself.";
      else if (!producer) reason = "Missing or unselected prerequisite. Select it in this project and run.";
      else {
        visit(parent);
        if (errors.has(parent)) reason = "Prerequisite is blocked. Resolve its setup first.";
        else if (ref && producer.version !== ref.version)
          reason = `Requires version ${ref.version}, selected version is ${producer.version}. Review the dependency.`;
        else for (const input of ref?.inputs ?? []) {
          const declared = configs.get(parent)?.outputs?.find(o => o.name === input.output);
          if (declared?.type !== input.type) {
            reason = `Required output ${input.output} is missing or incompatible. Expected ${input.type}.`;
            break;
          }
        }
      }
      if (reason && !errors.has(key)) errors.set(key, `Prerequisite ${producer?.key ?? ref?.caseKey ?? node.linked}: ${reason}`);
    }
    path.pop();
    done.add(key);
    ordered.push(key);
  }
  for (const key of selected.keys()) visit(key);
  return { ordered, errors, configs };
}

interface AssertionTarget {
  type: string;
  expected?: unknown;
  match?: unknown;
}

// Bind only a whole exact comparison operand. Never interpolate into an executable field.
export function checkBindings(
  config: DependencyConfig | undefined,
  assertions: readonly AssertionTarget[],
  content: { method: string; assertionMethods: Record<string, string>; conversation?: unknown },
): string | undefined {
  for (const ref of config?.requires ?? []) {
    for (const input of ref.inputs ?? []) {
      if (!input.assertion) continue;
      const target = assertions[input.assertion - 1];
      const method = content.assertionMethods[String(input.assertion)] ?? content.method;
      if (content.conversation || method !== "exact" || !target ||
        !(target.type === "value" || (target.type === "text" && target.match === "exact")) ||
        target.expected !== input.output) {
        return `Bind ${input.output} only to an exact browser text or field comparison at assertion ${input.assertion} with that literal expected value.`;
      }
    }
  }
  return undefined;
}

