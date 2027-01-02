import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type AiPlanCacheKind = "planner" | "case_analysis" | "workbook_conversion" | "dynamic_workflow_compiler";

const MEMORY_CACHE_LIMIT = 500;
const memoryCache = new Map<string, unknown>();
const supabaseClients = new Map<string, SupabaseClient>();

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => canonicalize(item));
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    const entry = record[key];
    if (entry !== undefined) {
      sorted[key] = canonicalize(entry);
    }
  }
  return sorted;
}

export function computeAiCacheKey(parts: Record<string, unknown>): string {
  return createHash("sha256")
    .update(JSON.stringify(canonicalize(parts)))
    .digest("hex");
}

function isCacheDisabled(env: NodeJS.ProcessEnv): boolean {
  const mode = env.QA_AI_PLAN_CACHE?.trim().toLowerCase();
  return mode === "0" || mode === "off" || mode === "false" || mode === "disabled";
}

function getCacheDir(env: NodeJS.ProcessEnv): string {
  const configured = env.QA_AI_CACHE_DIR?.trim();
  if (configured) return configured;
  return path.join(os.tmpdir(), "qa-workbench-ai-plan-cache");
}

function getDiskFilePath(cacheKey: string, env: NodeJS.ProcessEnv): string {
  const safeKey = cacheKey.replace(/[^a-f0-9]/gi, "").slice(0, 64);
  return path.join(getCacheDir(env), `${safeKey}.json`);
}

function getSupabaseAdmin(env: NodeJS.ProcessEnv): SupabaseClient | null {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const secret = env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !secret) return null;
  const clientKey = `${url}\0${secret.slice(0, 12)}`;
  let client = supabaseClients.get(clientKey);
  if (!client) {
    client = createClient(url, secret, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    supabaseClients.set(clientKey, client);
  }
  return client;
}

function setMemoryEntry(cacheKey: string, value: unknown): void {
  if (memoryCache.has(cacheKey)) {
    memoryCache.delete(cacheKey);
  } else if (memoryCache.size >= MEMORY_CACHE_LIMIT) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
  }
  memoryCache.set(cacheKey, structuredClone(value));
}

export function clearAiPlanMemoryCache(): void {
  memoryCache.clear();
}

export interface ReadAiPlanCacheInput {
  cacheKey: string;
  kind: AiPlanCacheKind;
  env?: NodeJS.ProcessEnv | undefined;
}

export async function readAiPlanCache<T>(input: ReadAiPlanCacheInput): Promise<T | null> {
  const env = input.env ?? process.env;
  if (isCacheDisabled(env)) return null;

  const fromMemory = memoryCache.get(input.cacheKey);
  if (fromMemory !== undefined) {
    // Refresh LRU recency
    memoryCache.delete(input.cacheKey);
    memoryCache.set(input.cacheKey, fromMemory);
    return structuredClone(fromMemory) as T;
  }

  // Tier 2: Persistent Supabase ai_plan_cache (shared across processes/deployments)
  const supabase = getSupabaseAdmin(env);
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from("ai_plan_cache")
        .select("payload, hit_count")
        .eq("cache_key", input.cacheKey)
        .eq("kind", input.kind)
        .maybeSingle();
      if (!error && data && data.payload !== undefined && data.payload !== null) {
        setMemoryEntry(input.cacheKey, data.payload);
        // Best-effort hit count / recency bump
        void supabase
          .from("ai_plan_cache")
          .update({
            hit_count: Number(data.hit_count ?? 0) + 1,
            last_used_at: new Date().toISOString(),
          })
          .eq("cache_key", input.cacheKey)
          .then(() => undefined, () => undefined);
        return structuredClone(data.payload) as T;
      }
    } catch {
      // Ignore missing migration or transient DB errors and fall back to disk cache.
    }
  }

  // Tier 3: Local disk cache fallback (works across CLI worker runs and before DB migration)
  try {
    const raw = await fs.readFile(getDiskFilePath(input.cacheKey, env), "utf8");
    const parsed = JSON.parse(raw) as { kind?: unknown; payload?: unknown };
    if (parsed && parsed.kind === input.kind && parsed.payload !== undefined) {
      setMemoryEntry(input.cacheKey, parsed.payload);
      return structuredClone(parsed.payload) as T;
    }
  } catch {
    // Cache miss or unreadable file.
  }

  return null;
}

export interface WriteAiPlanCacheInput {
  cacheKey: string;
  kind: AiPlanCacheKind;
  projectId?: string | null | undefined;
  model: string;
  promptVersion: string;
  payload: unknown;
  env?: NodeJS.ProcessEnv | undefined;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function writeAiPlanCache(input: WriteAiPlanCacheInput): Promise<void> {
  const env = input.env ?? process.env;
  if (isCacheDisabled(env)) return;

  setMemoryEntry(input.cacheKey, input.payload);

  const nowIso = new Date().toISOString();
  const projectId = input.projectId && UUID_REGEX.test(input.projectId) ? input.projectId : null;

  // Tier 2: Persist to Supabase ai_plan_cache when available
  const supabase = getSupabaseAdmin(env);
  if (supabase) {
    try {
      await supabase
        .from("ai_plan_cache")
        .upsert(
          {
            cache_key: input.cacheKey,
            kind: input.kind,
            project_id: projectId,
            model: input.model,
            prompt_version: input.promptVersion,
            payload: input.payload,
            last_used_at: nowIso,
          },
          { onConflict: "cache_key" },
        );
    } catch {
      // Best-effort persistence: never fail execution if migration isn't applied yet.
    }
  }

  // Tier 3: Local disk cache fallback
  try {
    const filePath = getDiskFilePath(input.cacheKey, env);
    await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(
      tempPath,
      JSON.stringify({
        kind: input.kind,
        model: input.model,
        promptVersion: input.promptVersion,
        savedAt: nowIso,
        payload: input.payload,
      }),
      { encoding: "utf8", mode: 0o600 },
    );
    await fs.rename(tempPath, filePath);
  } catch {
    // Disk cache is best-effort.
  }
}
