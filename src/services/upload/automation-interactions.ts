import "server-only";

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { WorkflowProgressSink } from "../../../apps/worker/src/workflow/progress.ts";

export type AutomationProgressPhase =
  | "pipeline"
  | "conversion"
  | "execution"
  | "writeback"
  | "completed";

export interface AutomationProgressSnapshot {
  phase: AutomationProgressPhase;
  phaseLabel: string;
  detail: string;
  percent: number;
  currentCaseIndex?: number;
  totalCases?: number;
  currentTestCaseId?: string;
  updatedAt: string;
}

export interface AutomationTwoFactorChallenge {
  challengeId: string;
  type: "2fa";
  testCaseId: string;
  sourceSheet: string;
  sourceRow: number;
  attempt: number;
  prompt: string;
  pageUrl: string;
  createdAt: string;
  expiresAt: string;
  timeoutMs: number;
}

interface InteractionEntry {
  userId: string;
  projectId: string;
  interactionDir: string;
  createdAt: number;
}

const REGISTRY_SYMBOL = Symbol.for("qa.automation.interaction.registry");

function getRegistry(): Map<string, InteractionEntry> {
  const globalRecord = globalThis as Record<symbol, Map<string, InteractionEntry> | undefined>;
  let map = globalRecord[REGISTRY_SYMBOL];
  if (!map) {
    map = new Map<string, InteractionEntry>();
    globalRecord[REGISTRY_SYMBOL] = map;
  }
  return map;
}

export function registerAutomationInteraction(
  interactionId: string,
  entry: Omit<InteractionEntry, "createdAt">,
): void {
  getRegistry().set(interactionId, {
    ...entry,
    createdAt: Date.now(),
  });
}

export function unregisterAutomationInteraction(interactionId: string): void {
  getRegistry().delete(interactionId);
}

function interactionProgressPath(userId: string, interactionId: string) {
  return `${userId}/interactions/${interactionId}.json`;
}

export function createSharedProgressWriter(userId: string, interactionId: string) {
  const storage = createSupabaseAdminClient().storage.from("automation-artifacts");
  const file = interactionProgressPath(userId, interactionId);
  let pending = Promise.resolve();

  const write: WorkflowProgressSink = (snapshot) => {
    pending = pending.then(async () => {
      const { error } = await storage.upload(file, JSON.stringify(snapshot), {
        contentType: "application/json",
        upsert: true,
      });
      if (error) console.error("Unable to publish automation progress.", error.message);
    }).catch((error: unknown) => {
      console.error("Unable to publish automation progress.", error);
    });
    return pending;
  };

  return {
    write,
    async close() {
      await pending;
      const { error } = await storage.remove([file]);
      if (error) console.error("Unable to remove automation progress.", error.message);
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseChallenge(raw: unknown): AutomationTwoFactorChallenge | null {
  if (
    !isRecord(raw)
    || typeof raw.challengeId !== "string"
    || raw.type !== "2fa"
    || typeof raw.testCaseId !== "string"
    || typeof raw.sourceSheet !== "string"
    || typeof raw.sourceRow !== "number"
    || typeof raw.attempt !== "number"
    || typeof raw.prompt !== "string"
    || typeof raw.pageUrl !== "string"
    || typeof raw.createdAt !== "string"
    || typeof raw.expiresAt !== "string"
    || typeof raw.timeoutMs !== "number"
  ) {
    return null;
  }
  return {
    challengeId: raw.challengeId,
    type: "2fa",
    testCaseId: raw.testCaseId,
    sourceSheet: raw.sourceSheet,
    sourceRow: raw.sourceRow,
    attempt: raw.attempt,
    prompt: raw.prompt,
    pageUrl: raw.pageUrl,
    createdAt: raw.createdAt,
    expiresAt: raw.expiresAt,
    timeoutMs: raw.timeoutMs,
  };
}

function parseProgress(raw: unknown): AutomationProgressSnapshot | null {
  if (
    !isRecord(raw)
    || typeof raw.phase !== "string"
    || !["pipeline", "conversion", "execution", "writeback", "completed"].includes(raw.phase)
    || typeof raw.phaseLabel !== "string"
    || typeof raw.detail !== "string"
    || typeof raw.percent !== "number"
    || typeof raw.updatedAt !== "string"
  ) {
    return null;
  }
  return {
    phase: raw.phase as AutomationProgressPhase,
    phaseLabel: raw.phaseLabel,
    detail: raw.detail,
    percent: raw.percent,
    ...(typeof raw.currentCaseIndex === "number" ? { currentCaseIndex: raw.currentCaseIndex } : {}),
    ...(typeof raw.totalCases === "number" ? { totalCases: raw.totalCases } : {}),
    ...(typeof raw.currentTestCaseId === "string" ? { currentTestCaseId: raw.currentTestCaseId } : {}),
    updatedAt: raw.updatedAt,
  };
}

export async function readInteractionChallenge(
  interactionId: string,
  userId: string,
): Promise<{
  active: boolean;
  challenge: AutomationTwoFactorChallenge | null;
  progress: AutomationProgressSnapshot | null;
}> {
  if (process.env.VERCEL === "1") {
    const { data, error } = await createSupabaseAdminClient().storage.from("automation-artifacts")
      .download(interactionProgressPath(userId, interactionId), {}, { cache: "no-store" });
    const progress = !error && data ? parseProgress(JSON.parse(await data.text())) : null;
    return { active: Boolean(progress), challenge: null, progress };
  }
  const entry = getRegistry().get(interactionId);
  if (!entry || entry.userId !== userId) {
    return { active: false, challenge: null, progress: null };
  }

  const challengePath = path.join(entry.interactionDir, "challenge.json");
  const progressPath = path.join(entry.interactionDir, "progress.json");

  let challenge: AutomationTwoFactorChallenge | null = null;
  try {
    const raw = JSON.parse(await readFile(challengePath, "utf8")) as unknown;
    challenge = parseChallenge(raw);
  } catch {
    challenge = null;
  }

  let progress: AutomationProgressSnapshot | null = null;
  try {
    const raw = JSON.parse(await readFile(progressPath, "utf8")) as unknown;
    progress = parseProgress(raw);
  } catch {
    progress = null;
  }

  return { active: true, challenge, progress };
}

export async function submitInteractionResponse(
  interactionId: string,
  userId: string,
  payload: { challengeId: string; code?: string; cancelled?: boolean },
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const entry = getRegistry().get(interactionId);
  if (!entry || entry.userId !== userId) {
    return { ok: false, status: 404, error: "No active automation run found for this challenge." };
  }

  const challengeId = payload.challengeId.trim();
  if (!challengeId) {
    return { ok: false, status: 400, error: "A valid challenge identifier is required." };
  }

  const cancelled = payload.cancelled === true;
  const code = typeof payload.code === "string" ? payload.code.trim() : "";

  if (!cancelled && code.length === 0) {
    return { ok: false, status: 400, error: "Enter the 2FA verification code before submitting." };
  }
  if (!cancelled && code.length > 64) {
    return { ok: false, status: 400, error: "The 2FA verification code is too long." };
  }

  await mkdir(entry.interactionDir, { recursive: true, mode: 0o700 });
  const responsePath = path.join(entry.interactionDir, "response.json");
  const tempPath = `${responsePath}.${process.pid}.${Date.now()}.tmp`;

  await writeFile(
    tempPath,
    JSON.stringify({
      challengeId,
      ...(cancelled ? { cancelled: true } : { code }),
    }),
    { encoding: "utf8", mode: 0o600 },
  );
  await rename(tempPath, responsePath);

  return { ok: true };
}
