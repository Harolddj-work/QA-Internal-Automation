import { createHash } from "node:crypto";
import {
  DETERMINISTIC_ANALYZER_VERSION,
  sanitizeConversationForSnapshot,
} from "../../../../apps/worker/src/qa/case-analyzer.ts";
import type {
  CaseAnalysisSummary,
  QaCaseContent,
} from "../../../../apps/worker/src/qa/contracts.ts";

const CREDENTIAL_REVIEW_MARKER = "{{CREDENTIAL_REVIEW_REQUIRED}}";
const DEFAULT_MAX_ENTRIES_PER_PROJECT = 250;

export type CacheableCaseContent = Pick<
  QaCaseContent,
  | "title"
  | "precondition"
  | "testData"
  | "steps"
  | "expected"
  | "method"
  | "assertionMethods"
  | "conversation"
  | "channel"
  | "actorRole"
>;

export interface AnalysisCacheKeyInput {
  projectId: string;
  caseId: string;
  caseVersion: number;
  content: CacheableCaseContent;
  policyVersion?: string | undefined;
  policyHash?: string | undefined;
  analyzerVersion?: string | undefined;
  aiEnabled?: boolean | undefined;
  aiModel?: string | undefined;
  promptVersion?: string | undefined;
  environmentId?: string | undefined;
  availableNluSources?: readonly string[] | undefined;
  handoverEvidenceAvailable?: boolean | undefined;
}

export interface GetOrComputeCaseAnalysisParams extends AnalysisCacheKeyInput {
  signal?: AbortSignal | undefined;
  compute: () => CaseAnalysisSummary | Promise<CaseAnalysisSummary>;
  maxEntriesPerProject?: number | undefined;
}

export interface AnalysisCacheStats {
  projectCount: number;
  totalEntries: number;
  inFlightCount: number;
  hits: number;
  misses: number;
  byProject: Record<string, number>;
}

const projectCaches = new Map<string, Map<string, CaseAnalysisSummary>>();
const inFlightRequests = new Map<string, Promise<CaseAnalysisSummary>>();
let totalHits = 0;
let totalMisses = 0;

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort();
  const normalized: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    const entry = record[key];
    if (entry !== undefined) {
      normalized[key] = canonicalize(entry);
    }
  }
  return normalized;
}

function canonicalStringify(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function normalizeContentForKey(content: CacheableCaseContent): Record<string, unknown> {
  return {
    title: content.title,
    precondition: content.precondition,
    testData: content.testData,
    steps: content.steps,
    expected: content.expected,
    method: content.method,
    assertionMethods: content.assertionMethods,
    ...(content.conversation !== undefined ? { conversation: content.conversation } : {}),
    ...(content.channel !== undefined ? { channel: content.channel } : {}),
    ...(content.actorRole !== undefined ? { actorRole: content.actorRole } : {}),
  };
}

function contentHasCredentialReviewMarker(content: CacheableCaseContent): boolean {
  const fields = [
    content.title,
    content.precondition,
    content.testData,
    content.steps,
    content.expected,
  ];
  return fields.some((field) => field.includes(CREDENTIAL_REVIEW_MARKER));
}

function isCacheableAnalysis(
  content: CacheableCaseContent,
  analysis: CaseAnalysisSummary,
): boolean {
  if (contentHasCredentialReviewMarker(content)) return false;
  if (analysis.readiness === "invalid") return false;
  if (
    analysis.missingRequirements.some(
      (req) => req.code === "CREDENTIAL_REVIEW_REQUIRED",
    )
  ) {
    return false;
  }
  return true;
}

function cloneSummary(summary: CaseAnalysisSummary): CaseAnalysisSummary {
  return structuredClone(summary);
}

function sanitizeSummaryForCache(summary: CaseAnalysisSummary): CaseAnalysisSummary {
  const cloned = cloneSummary(summary);
  if (cloned.effectiveConversation) {
    cloned.effectiveConversation = sanitizeConversationForSnapshot(
      cloned.effectiveConversation,
    );
  }
  return cloned;
}

function getOrCreateProjectCache(projectId: string): Map<string, CaseAnalysisSummary> {
  let cache = projectCaches.get(projectId);
  if (!cache) {
    cache = new Map<string, CaseAnalysisSummary>();
    projectCaches.set(projectId, cache);
  }
  return cache;
}

function setLruEntry(
  projectId: string,
  cacheKey: string,
  value: CaseAnalysisSummary,
  maxEntries: number,
): void {
  const limit = Math.max(1, maxEntries);
  const cache = getOrCreateProjectCache(projectId);
  if (cache.has(cacheKey)) {
    cache.delete(cacheKey);
  } else if (cache.size >= limit) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(cacheKey, value);
}

export function computeAnalysisCacheKey(input: AnalysisCacheKeyInput): string {
  const sortedNluSources = [...(input.availableNluSources ?? [])]
    .map((entry) => entry.trim())
    .filter(Boolean)
    .sort();
  const payload = {
    projectId: input.projectId,
    caseId: input.caseId,
    caseVersion: input.caseVersion,
    content: normalizeContentForKey(input.content),
    policyVersion: input.policyVersion ?? null,
    policyHash: input.policyHash ?? null,
    analyzerVersion: input.analyzerVersion ?? DETERMINISTIC_ANALYZER_VERSION,
    aiEnabled: Boolean(input.aiEnabled),
    aiModel: input.aiModel ?? null,
    promptVersion: input.promptVersion ?? null,
    environmentId: input.environmentId ?? null,
    availableNluSources: sortedNluSources,
    handoverEvidenceAvailable: Boolean(input.handoverEvidenceAvailable),
  };
  return createHash("sha256").update(canonicalStringify(payload)).digest("hex");
}

export async function getOrComputeCaseAnalysis(
  params: GetOrComputeCaseAnalysisParams,
): Promise<CaseAnalysisSummary> {
  params.signal?.throwIfAborted();
  const projectId = params.projectId || "__default__";
  const cacheKey = computeAnalysisCacheKey({ ...params, projectId });
  const maxEntries = params.maxEntriesPerProject ?? DEFAULT_MAX_ENTRIES_PER_PROJECT;

  const projectCache = projectCaches.get(projectId);
  const cached = projectCache?.get(cacheKey);
  if (cached && projectCache) {
    // Refresh LRU recency
    projectCache.delete(cacheKey);
    projectCache.set(cacheKey, cached);
    totalHits += 1;
    return {
      ...cloneSummary(cached),
      cacheKey,
      cacheHit: true,
    };
  }

  const inFlightKey = `${projectId}\0${cacheKey}`;
  // A cancellable request must not abort other callers sharing this cache key.
  const existingInFlight = params.signal ? undefined : inFlightRequests.get(inFlightKey);
  if (existingInFlight) {
    const resolved = await existingInFlight;
    return {
      ...cloneSummary(resolved),
      cacheKey,
      cacheHit: false,
    };
  }

  totalMisses += 1;
  const pending = Promise.resolve()
    .then(() => params.compute())
    .then((computed) => {
      params.signal?.throwIfAborted();
      const enriched: CaseAnalysisSummary = {
        ...computed,
        cacheKey,
        cacheHit: false,
        ...(params.policyVersion && !computed.policyVersion
          ? { policyVersion: params.policyVersion }
          : {}),
        ...(params.policyHash && !computed.policyHash
          ? { policyHash: params.policyHash }
          : {}),
      };
      const safeForStorage = sanitizeSummaryForCache(enriched);
      if (isCacheableAnalysis(params.content, safeForStorage)) {
        setLruEntry(projectId, cacheKey, safeForStorage, maxEntries);
      }
      return safeForStorage;
    })
    .finally(() => {
      if (!params.signal) inFlightRequests.delete(inFlightKey);
    });

  if (!params.signal) inFlightRequests.set(inFlightKey, pending);
  const result = await pending;
  return {
    ...cloneSummary(result),
    cacheKey,
    cacheHit: false,
  };
}

export function invalidateProjectAnalysisCache(projectId: string): void {
  projectCaches.delete(projectId);
}

export function clearAllAnalysisCaches(): void {
  projectCaches.clear();
  inFlightRequests.clear();
  totalHits = 0;
  totalMisses = 0;
}

export function getAnalysisCacheStats(): AnalysisCacheStats {
  const byProject: Record<string, number> = {};
  let totalEntries = 0;
  for (const [projectId, cache] of projectCaches.entries()) {
    byProject[projectId] = cache.size;
    totalEntries += cache.size;
  }
  return {
    projectCount: projectCaches.size,
    totalEntries,
    inFlightCount: inFlightRequests.size,
    hits: totalHits,
    misses: totalMisses,
    byProject,
  };
}
