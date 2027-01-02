import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { BACKEND_ROOT } from "../platform/paths.ts";

function walkTsFiles(dir: string): string[] {
  const files: string[] = [];
  if (!fs.existsSync(dir)) return files;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!["node_modules", "dist", ".next"].includes(entry.name)) {
          stack.push(fullPath);
        }
      } else if (/\.tsx?$/.test(entry.name)) {
        files.push(fullPath);
      }
    }
  }
  return files;
}

test("backend/src/contracts stays 100% browser-safe (no Node/Playwright/OpenAI/ExcelJS/Hono runtime imports)", () => {
  const contractsRoot = path.join(BACKEND_ROOT, "src", "contracts");
  const forbidden =
    /^\s*import\s+(?!type\b).*from\s+["'](?:node:|playwright|exceljs|openai|@supabase|@aws-sdk|jszip|ws|dotenv|@sparticuz|hono|next\/)/m;
  const violations: string[] = [];

  for (const file of walkTsFiles(contractsRoot)) {
    const content = fs.readFileSync(file, "utf8");
    if (forbidden.test(content)) {
      violations.push(path.relative(BACKEND_ROOT, file));
    }
  }

  assert.deepEqual(
    violations,
    [],
    `backend/src/contracts must stay 100% browser-safe: ${violations.join(", ")}`,
  );
});

test("backend/src never imports next/* or server-only", () => {
  const srcRoot = path.join(BACKEND_ROOT, "src");
  const violations: string[] = [];

  for (const file of walkTsFiles(srcRoot)) {
    if (file.includes("__tests__") || /\.test\.tsx?$/.test(file)) continue;
    const content = fs.readFileSync(file, "utf8");
    if (/from\s+["']next\/|^\s*import\s+["']server-only["']/m.test(content)) {
      violations.push(path.relative(BACKEND_ROOT, file));
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Backend Hono monolith must stay decoupled from Next.js: ${violations.join(", ")}`,
  );
});

test("backend/src/modules forms a strict DAG with zero circular module dependencies", () => {
  const modulesRoot = path.join(BACKEND_ROOT, "src", "modules");
  const adj = new Map<string, Set<string>>();

  for (const file of walkTsFiles(modulesRoot)) {
    if (file.includes("__tests__") || /\.test\.tsx?$/.test(file)) continue;
    const fromMod = path.relative(modulesRoot, file).split(path.sep)[0]!;
    if (!adj.has(fromMod)) adj.set(fromMod, new Set());
    const content = fs.readFileSync(file, "utf8");
    for (const match of content.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)) {
      const spec = match[1]!;
      let toMod: string | null = null;
      if (spec.startsWith("@/modules/")) {
        toMod = spec.split("/")[2] ?? null;
      } else if (spec.startsWith(".")) {
        const resolved = path.resolve(path.dirname(file), spec);
        if (resolved.startsWith(modulesRoot + path.sep)) {
          toMod = path.relative(modulesRoot, resolved).split(path.sep)[0] ?? null;
        }
      }
      if (toMod && toMod !== fromMod) {
        adj.get(fromMod)!.add(toMod);
      }
    }
  }

  const state = new Map<string, "visiting" | "visited">();
  const stack: string[] = [];
  const cycles: string[] = [];

  function dfs(node: string) {
    state.set(node, "visiting");
    stack.push(node);
    for (const next of adj.get(node) ?? []) {
      const nextState = state.get(next);
      if (nextState === "visiting") {
        const start = stack.indexOf(next);
        cycles.push([...stack.slice(start), next].join(" -> "));
      } else if (!nextState) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, "visited");
  }

  for (const node of [...adj.keys()].sort()) {
    if (!state.has(node)) dfs(node);
  }

  assert.deepEqual(
    cycles,
    [],
    `Detected circular dependencies between backend modules: ${cycles.join("; ")}`,
  );
});
