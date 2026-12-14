import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

export async function runWorkerCommand(
  script: "pipeline" | "conversion" | "workflow",
  argumentsList: string[],
  envOverrides?: Record<string, string>,
): Promise<void> {
  const npmExecPath = process.env.npm_execpath
    ?? (process.platform === "win32" ? findNpmCliPath() : undefined);
  const npmArguments = [
    "run",
    script,
    "--workspace=@playwright-automation/worker",
    "--",
    ...argumentsList,
  ];
  const command = npmExecPath ? process.execPath : "npm";
  const commandArguments = npmExecPath
    ? [npmExecPath, ...npmArguments]
    : npmArguments;

  console.info(
    `\n> npm run ${script} --workspace=@playwright-automation/worker -- ${argumentsList
      .map((argument) => `"${argument.replace(/"/g, '\\"')}"`)
      .join(" ")}`,
  );

  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, commandArguments, {
      cwd: process.cwd(),
      env: {
        ...process.env,
        ...envOverrides,
      },
      stdio: "inherit",
      shell: false,
    });
    child.once("error", (error) => {
      reject(new Error(`Could not start worker ${script} command: ${error.message}`));
    });
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(
        `Worker ${script} command exited with ${signal ? `signal ${signal}` : `code ${code ?? "unknown"}`}.`,
      ));
    });
  });
}

function findNpmCliPath(): string {
  for (const directory of (process.env.PATH ?? "").split(path.delimiter)) {
    const commandPath = path.join(directory, "npm.cmd");
    const cliPath = path.join(directory, "node_modules", "npm", "bin", "npm-cli.js");
    if (existsSync(commandPath) && existsSync(cliPath)) return cliPath;
  }
  throw new Error("Could not find the npm CLI. Start the workbench with npm run dev.");
}
