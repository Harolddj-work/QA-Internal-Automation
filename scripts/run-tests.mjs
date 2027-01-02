import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const IGNORED_DIRS = new Set(["node_modules", "dist", ".next", ".git", "coverage"]);
const TEST_FILE_PATTERN = /\.test\.tsx?$/;

function collectTests(rootDir) {
  const results = [];
  if (!fs.existsSync(rootDir)) return results;
  if (fs.statSync(rootDir).isFile()) {
    return TEST_FILE_PATTERN.test(rootDir) ? [rootDir] : [];
  }

  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          stack.push(path.join(current, entry.name));
        }
        continue;
      }
      if (entry.isFile() && TEST_FILE_PATTERN.test(entry.name)) {
        results.push(path.join(current, entry.name));
      }
    }
  }

  return results.sort((a, b) => a.localeCompare(b));
}

function findWorkspaceRoot(filePath) {
  let dir = path.dirname(filePath);
  while (true) {
    if (fs.existsSync(path.join(dir, "tsconfig.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return process.cwd();
    dir = parent;
  }
}

const rawArgs = process.argv.slice(2);
const separatorIndex = rawArgs.indexOf("--");
const dirArgs = separatorIndex === -1 ? rawArgs : rawArgs.slice(0, separatorIndex);
const extraNodeTestArgs = separatorIndex === -1 ? [] : rawArgs.slice(separatorIndex + 1);
const targetDirs = dirArgs.length > 0 ? dirArgs : ["src"];

const testFiles = targetDirs.flatMap((dir) => collectTests(path.resolve(process.cwd(), dir)));

if (testFiles.length === 0) {
  console.error(`No test files found in: ${targetDirs.join(", ")}`);
  process.exit(1);
}

// Group discovered tests by workspace root so tsx resolves each workspace's tsconfig paths (@/*).
const groups = new Map();
for (const file of testFiles) {
  const ws = findWorkspaceRoot(file);
  if (!groups.has(ws)) groups.set(ws, []);
  groups.get(ws).push(file);
}

let exitCode = 0;
for (const [workspaceRoot, files] of groups.entries()) {
  const result = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--import", "tsx", "--test", ...extraNodeTestArgs, ...files],
    { cwd: workspaceRoot, stdio: "inherit" },
  );
  if ((result.status ?? 1) !== 0) {
    exitCode = result.status ?? 1;
  }
}

process.exit(exitCode);
