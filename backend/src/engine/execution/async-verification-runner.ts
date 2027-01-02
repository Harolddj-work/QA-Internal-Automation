import { setTimeout as sleep } from "node:timers/promises";
import type { AsyncVerificationSource, CaseAsyncVerificationConfig } from "../qa/async-verification.ts";
import { safeObservation } from "../qa/matching.ts";

export interface AsyncProbeContext {
  projectId: string;
  environmentId: string | null;
  runId: string;
  correlationId: string | null;
  target: string;
  expectedField: CaseAsyncVerificationConfig["expectedField"];
  attempt: number;
  signal?: AbortSignal | undefined;
}

export type AsyncProbeResponse =
  | {
      kind: "observed";
      recordId?: string | null;
      value: string | null;
      state?: string | null;
      missing?: boolean;
      projectId?: string;
      environmentId?: string | null;
    }
  | { kind: "rate_limited"; retryAfterMs?: number; detail?: string }
  | { kind: "auth_failed"; httpStatus?: number; detail: string }
  | { kind: "transient_error"; detail: string }
  | { kind: "unavailable"; detail: string }
  | { kind: "malformed"; detail: string };

export interface AsyncVerificationAdapter {
  readonly source: AsyncVerificationSource;
  readonly readOnly: true;
  probe(ctx: AsyncProbeContext): Promise<AsyncProbeResponse>;
}

export type AsyncVerificationClassification =
  | "confirmed_expected"
  | "confirmed_unexpected_terminal"
  | "pending_timeout"
  | "missing_capability"
  | "auth_failed"
  | "environment_error"
  | "rate_limited"
  | "cancelled"
  | "invalid_config";

export interface AsyncPollingObservation {
  attempt: number;
  elapsedMs: number;
  kind: AsyncProbeResponse["kind"];
  observedValue?: string | null;
  state?: string | null;
  note: string;
}

export interface AsyncVerificationEvidence {
  source: AsyncVerificationSource;
  target: string;
  expectedField: string;
  expectedState: string;
  observedState: string | null;
  correlationRef: string | null;
  attempts: number;
  elapsedMs: number;
  classification: AsyncVerificationClassification;
  detail: string;
  environmentId: string | null;
  observations: AsyncPollingObservation[];
}

export interface AsyncVerificationResult {
  passed: boolean;
  classification: AsyncVerificationClassification;
  authFailure?: boolean;
  reviewRequired?: boolean;
  observedValue: string | null;
  evidence: AsyncVerificationEvidence;
}

export type AsyncAdapterRegistry = ReadonlyMap<AsyncVerificationSource, AsyncVerificationAdapter>;

export function createAsyncAdapterRegistry(
  adapters: readonly AsyncVerificationAdapter[] = [],
): AsyncAdapterRegistry {
  const map = new Map<AsyncVerificationSource, AsyncVerificationAdapter>();
  for (const adapter of adapters) {
    if (adapter.readOnly !== true) {
      throw new Error(`Async verification adapter "${adapter.source}" must be read-only.`);
    }
    map.set(adapter.source, adapter);
  }
  return map;
}

const MAX_STORED_OBSERVATIONS = 10;

function matchesExpected(observed: string, expected: string, match: "exact" | "contains"): boolean {
  const left = observed.trim();
  const right = expected.trim();
  return match === "contains" ? left.toLowerCase().includes(right.toLowerCase()) : left.toLowerCase() === right.toLowerCase();
}

function inStateList(value: string | null | undefined, list?: readonly string[]): boolean {
  if (!value || !list?.length) return false;
  const normalized = value.trim().toLowerCase();
  return list.some((entry) => entry.trim().toLowerCase() === normalized);
}

/**
 * Executes a bounded, read-only asynchronous verification poll against an
 * allowlisted adapter. Never busy-waits, never retries mutations, enforces
 * correlation & project/environment isolation, and redacts sensitive data.
 */
export async function runAsyncVerification(params: {
  config: CaseAsyncVerificationConfig;
  registry?: AsyncAdapterRegistry | undefined;
  projectId: string;
  environmentId: string | null;
  runId: string;
  correlationId?: string | null | undefined;
  matchTopicLeaf?: boolean;
  sensitiveValues?: readonly string[] | undefined;
  signal?: AbortSignal | undefined;
  sleepFn?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
}): Promise<AsyncVerificationResult> {
  const {
    config,
    registry,
    projectId,
    environmentId,
    runId,
    correlationId = null,
    sensitiveValues = [],
    signal,
  } = params;
  const wait = params.sleepFn ?? (async (ms: number, sig?: AbortSignal) => {
    await sleep(ms, undefined, sig ? { signal: sig } : undefined);
  });

  const startedAt = Date.now();
  const observations: AsyncPollingObservation[] = [];
  const scrub = (text: string) => safeObservation(text, sensitiveValues);

  const buildResult = (
    classification: AsyncVerificationClassification,
    detail: string,
    attempts: number,
    observedValue: string | null,
    extra?: { passed?: boolean; authFailure?: boolean; reviewRequired?: boolean },
  ): AsyncVerificationResult => {
    const safeObserved = observedValue !== null ? scrub(observedValue) : null;
    const safeDetail = scrub(detail);
    return {
      passed: extra?.passed === true,
      classification,
      ...(extra?.authFailure ? { authFailure: true } : {}),
      ...(extra?.reviewRequired ? { reviewRequired: true } : {}),
      observedValue: safeObserved,
      evidence: {
        source: config.source,
        target: config.target,
        expectedField: config.expectedField,
        expectedState: scrub(config.expectedState),
        observedState: safeObserved,
        correlationRef: correlationId ? scrub(correlationId) : null,
        attempts,
        elapsedMs: Math.max(0, Date.now() - startedAt),
        classification,
        detail: safeDetail,
        environmentId,
        observations: observations.slice(-MAX_STORED_OBSERVATIONS),
      },
    };
  };

  if (signal?.aborted) {
    return buildResult("cancelled", "Asynchronous verification was cancelled before starting.", 0, null);
  }

  const adapter = registry?.get(config.source);
  if (!adapter) {
    return buildResult(
      "missing_capability",
      `Verification source "${config.source}" is not configured or unavailable in this environment.`,
      0,
      null,
      { reviewRequired: true },
    );
  }

  let attempts = 0;
  let lastObserved: string | null = null;
  let lastPendingReason = `Workflow remained pending after ${config.maxWaitMs}ms.`;
  let lastFailureKind: "pending" | "rate_limited" | "transient" = "pending";

  while (attempts < config.maxAttempts) {
    if (signal?.aborted) {
      return buildResult("cancelled", "Asynchronous verification was cancelled during polling.", attempts, lastObserved);
    }

    attempts += 1;
    let response: AsyncProbeResponse;
    try {
      response = await adapter.probe({
        projectId,
        environmentId,
        runId,
        correlationId,
        target: config.target,
        expectedField: config.expectedField,
        attempt: attempts,
        signal,
      });
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) {
        return buildResult("cancelled", "Asynchronous verification was cancelled.", attempts, lastObserved);
      }
      response = {
        kind: "transient_error",
        detail: error instanceof Error ? error.message : "Unexpected adapter probe error.",
      };
    }

    const elapsedMs = Math.max(0, Date.now() - startedAt);
    const pushObs = (note: string, val?: string | null, st?: string | null) => {
      observations.push({
        attempt: attempts,
        elapsedMs,
        kind: response.kind,
        ...(val !== undefined ? { observedValue: val !== null ? scrub(val) : null } : {}),
        ...(st !== undefined ? { state: st !== null ? scrub(st) : null } : {}),
        note: scrub(note),
      });
    };

    if (response.kind === "auth_failed") {
      pushObs(response.detail);
      return buildResult(
        "auth_failed",
        `Authentication Required: ${response.detail}`,
        attempts,
        lastObserved,
        { authFailure: true },
      );
    }

    if (response.kind === "unavailable") {
      pushObs(response.detail);
      return buildResult("missing_capability", response.detail, attempts, lastObserved, { reviewRequired: true });
    }

    if (response.kind === "malformed") {
      pushObs(response.detail);
      return buildResult("environment_error", `Malformed adapter response: ${response.detail}`, attempts, lastObserved, {
        reviewRequired: true,
      });
    }

    let delayMs = config.pollIntervalMs;

    if (response.kind === "rate_limited") {
      lastFailureKind = "rate_limited";
      const retryAfter = response.retryAfterMs && response.retryAfterMs > 0
        ? Math.min(response.retryAfterMs, Math.max(config.pollIntervalMs, config.maxWaitMs - elapsedMs))
        : config.pollIntervalMs;
      delayMs = retryAfter;
      lastPendingReason = response.detail ?? "Adapter rate limit reached (HTTP 429).";
      pushObs(lastPendingReason);
    } else if (response.kind === "transient_error") {
      lastFailureKind = "transient";
      lastPendingReason = response.detail;
      pushObs(`Transient error: ${response.detail}`);
    } else if (response.kind === "observed") {
      // Enforce strict project, environment, and record correlation boundaries.
      if (response.projectId && response.projectId !== projectId) {
        pushObs("Rejected cross-project verification response.");
        return buildResult(
          "invalid_config",
          "Cross-project isolation violation: adapter returned data belonging to a different project.",
          attempts,
          null,
          { reviewRequired: true },
        );
      }
      if (response.environmentId !== undefined && response.environmentId !== environmentId) {
        pushObs("Rejected cross-environment verification response.");
        return buildResult(
          "invalid_config",
          "Cross-environment isolation violation: adapter returned data from a different environment.",
          attempts,
          null,
          { reviewRequired: true },
        );
      }
      if (correlationId && response.recordId && response.recordId.trim() !== correlationId.trim()) {
        pushObs(`Correlation mismatch: expected ${correlationId}, got ${response.recordId}.`);
        return buildResult(
          "invalid_config",
          `Record correlation mismatch: expected "${correlationId}" but adapter returned "${response.recordId}".`,
          attempts,
          null,
          { reviewRequired: true },
        );
      }

      const observed = response.value;
      const stateLabel = response.state ?? observed;
      lastObserved = observed;

      if (response.missing || observed === null) {
        pushObs("Target field/record not yet available.", null, stateLabel);
        if (config.missingDataPolicy === "fail_fast") {
          return buildResult(
            "confirmed_unexpected_terminal",
            `Expected "${config.expectedState}" for ${config.expectedField}, but target data was missing.`,
            attempts,
            null,
          );
        }
        if (config.missingDataPolicy === "blocked") {
          return buildResult(
            "pending_timeout",
            `Verification blocked: required data for "${config.expectedField}" is unavailable.`,
            attempts,
            null,
            { reviewRequired: true },
          );
        }
        lastFailureKind = "pending";
        lastPendingReason = `Target "${config.expectedField}" remained missing after ${attempts} attempt(s).`;
      } else {
        const candidate = params.matchTopicLeaf && config.expectedField === "assigned_topic"
          ? observed.split("::").at(-1)!.trim() : observed;
        const isExpected = matchesExpected(candidate, config.expectedState, config.match)
          || inStateList(stateLabel, config.terminalSuccessStates);
        if (isExpected) {
          pushObs("Confirmed expected terminal state.", observed, stateLabel);
          return buildResult(
            "confirmed_expected",
            `Verified ${config.expectedField}="${observed}" on ${config.source}/${config.target} after ${attempts} attempt(s).`,
            attempts,
            observed,
            { passed: true },
          );
        }

        if (inStateList(stateLabel, config.terminalFailureStates)) {
          pushObs(`Confirmed unexpected terminal state "${stateLabel}".`, observed, stateLabel);
          return buildResult(
            "confirmed_unexpected_terminal",
            `Expected ${config.expectedField}="${config.expectedState}", but workflow reached terminal failure state "${stateLabel}".`,
            attempts,
            observed,
          );
        }

        if (inStateList(stateLabel, config.pendingStates)) {
          lastFailureKind = "pending";
          lastPendingReason = `Workflow remained in pending state "${stateLabel}" after ${attempts} attempt(s).`;
          pushObs(`Pending state "${stateLabel}".`, observed, stateLabel);
        } else if (params.matchTopicLeaf && attempts < config.maxAttempts && Date.now() - startedAt < config.maxWaitMs) {
          // The first classification can change. Recheck this same ticket only.
          lastFailureKind = "pending";
          lastPendingReason = `Observed "${observed}" while awaiting "${config.expectedState}".`;
          pushObs(lastPendingReason, observed, stateLabel);
        } else if (!params.matchTopicLeaf && !config.pendingStates?.length && !config.terminalFailureStates?.length) {
          // If no pending states are declared, keep polling until timeout in case
          // background processing overwrites an initial default value.
          lastFailureKind = "pending";
          lastPendingReason = `Observed "${observed}" did not yet match expected "${config.expectedState}".`;
          pushObs(`Observed "${observed}", awaiting "${config.expectedState}".`, observed, stateLabel);
        } else {
          // Explicit pendingStates were declared, and the observed state is NOT pending
          // and NOT expected -> confirmed unexpected terminal state.
          pushObs(`Unexpected non-pending terminal state "${stateLabel}".`, observed, stateLabel);
          return buildResult(
            "confirmed_unexpected_terminal",
            `Expected ${config.expectedField}="${config.expectedState}", but observed terminal state "${stateLabel}".`,
            attempts,
            observed,
          );
        }
      }
    }

    const remainingMs = config.maxWaitMs - (Date.now() - startedAt);
    if (attempts >= config.maxAttempts || remainingMs <= 0) {
      break;
    }

    try {
      await wait(Math.min(delayMs, remainingMs), signal);
    } catch {
      return buildResult("cancelled", "Asynchronous verification was cancelled while waiting.", attempts, lastObserved);
    }
  }

  if (lastFailureKind === "rate_limited") {
    return buildResult("rate_limited", lastPendingReason, attempts, lastObserved, { reviewRequired: true });
  }
  if (lastFailureKind === "transient") {
    return buildResult("environment_error", lastPendingReason, attempts, lastObserved, { reviewRequired: true });
  }
  return buildResult("pending_timeout", lastPendingReason, attempts, lastObserved, { reviewRequired: true });
}
