import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { convertPipelineData } from "../processors/conversion.processor.js";
import { writeConversionOutputs } from "../outputs/instruction.compiler.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/golden-input-v1.pipeline.json", import.meta.url), "utf8"));

test("strict browser integration: golden READY, malformed excluded, no AI, v4 export", async () => {
  const previousBrowser = process.env.CONVERSION_BROWSER_MODE;
  const previousAi = process.env.CONVERSION_AI_MODE;
  const directory = await mkdtemp(join(tmpdir(), "qa-strict-browser-"));
  process.env.CONVERSION_BROWSER_MODE = "strict";
  process.env.CONVERSION_AI_MODE = "assisted";
  let calls = 0;
  try {
    const bad = {
      ...fixture.cases[0],
      sourceSheet: "Negative Cases", // intentionally same ID on another sheet
      testSteps: "1. Navigate to https://example.com/\n2. Authenticate with valid credentials",
    };
    const { instructions, report } = await convertPipelineData({ cases: [...fixture.cases, bad] }, undefined, undefined, async () => {
      calls++;
      throw new Error("Strict browser conversion must not call AI");
    });
    assert.equal(report.convertedReady, 12);
    assert.equal(report.needsClarification, 1);
    assert.equal(calls, 0);
    assert.equal(report.aiUsage.aiPlannerInvocations, 0);
    assert.equal(report.browserMode, "STRICT_REGISTRY_V1");
    assert.equal(report.cases.at(-1)?.stepMapping.at(-1)?.disposition, "NEEDS_CLARIFICATION");
    assert.equal(instructions.at(-1)?.status, "NEEDS_CLARIFICATION");
    const files = await writeConversionOutputs(directory, "strict-golden", instructions, report);
    const exported = JSON.parse(await readFile(files.instructionFile, "utf8"));
    assert.equal(exported.version, 4);
    assert.equal(exported.testCases.length, 12);
    assert.ok(exported.testCases.every((item: { status: string }) => item.status === "READY"));
  } finally {
    if (previousBrowser === undefined) delete process.env.CONVERSION_BROWSER_MODE;
    else process.env.CONVERSION_BROWSER_MODE = previousBrowser;
    if (previousAi === undefined) delete process.env.CONVERSION_AI_MODE;
    else process.env.CONVERSION_AI_MODE = previousAi;
    await rm(directory, { recursive: true, force: true });
  }
});
