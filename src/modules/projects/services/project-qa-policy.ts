import { createHash } from "node:crypto";
import {
  behaviorDaysOfWeek,
  handoverExpectationModes,
  type BehaviorDayOfWeek,
  type BusinessHoursScheduleConfig,
  type BusinessHoursWindow,
  type HandoverExpectationMode,
  type ProjectQaPolicy,
} from "../../../../apps/worker/src/qa/contracts.ts";
import { reviewCredentialText } from "../../../infrastructure/security/qa-credentials.ts";

export const SUPPORTED_POLICY_LANGUAGES = [
  "en",
  "tl",
  "es",
  "fr",
  "de",
  "id",
  "ms",
  "pt",
  "ja",
  "ko",
  "zh",
  "ar",
  "ru",
] as const;

const SUPPORTED_LANGUAGE_SET = new Set<string>(SUPPORTED_POLICY_LANGUAGES);
const DAY_OF_WEEK_SET = new Set<string>(behaviorDaysOfWeek);
const HANDOVER_MODE_SET = new Set<string>(handoverExpectationModes);

const TIME_HH_MM_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_POLICY_SERIALIZED_BYTES = 16000;
const MAX_BUSINESS_HOURS_WINDOWS = 21;
const MAX_HOLIDAYS = 60;
const MAX_PERMITTED_LANGUAGES = 10;
const MAX_TONE_RUBRIC_LENGTH = 500;
const MAX_PROHIBITED_TONE_PATTERNS = 20;
const MAX_TONE_PATTERN_LENGTH = 300;
const MAX_NLU_SOURCES = 10;
const MAX_NLU_SOURCE_LENGTH = 64;

export interface ProjectQaPolicyState {
  policy: ProjectQaPolicy;
  policyVersion: string | undefined;
  policyHash: string | undefined;
  updatedAt: string | null;
  migrationPending: boolean;
}

export interface ProjectPolicySupabaseError {
  code?: string | null | undefined;
  message?: string | null | undefined;
}

export interface ProjectPolicySupabaseReader {
  from(table: never): unknown;
}

interface QueryBuilderChain {
  select(columns: string): {
    eq(column: string, value: string): {
      maybeSingle(): PromiseLike<{
        data: unknown;
        error: ProjectPolicySupabaseError | null;
      }>;
    };
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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

function isValidIsoCalendarDate(value: string): boolean {
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year
    && probe.getUTCMonth() === month - 1
    && probe.getUTCDate() === day
  );
}

function assertValidIanaTimezone(timeZone: string): void {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone });
  } catch {
    throw new Error(`Invalid IANA timezone "${timeZone}".`);
  }
}

function assertNoInlineCredentials(value: string, fieldLabel: string): void {
  const reviewed = reviewCredentialText(value);
  if (reviewed.needsReview || reviewed.redacted) {
    throw new Error(`${fieldLabel} must not contain inline credentials or secrets.`);
  }
}

function parseBusinessHoursSchedule(raw: unknown): BusinessHoursScheduleConfig {
  if (!isPlainRecord(raw)) {
    throw new Error("businessHoursSchedule must be an object.");
  }

  if (typeof raw.timezone !== "string" || !raw.timezone.trim()) {
    throw new Error("businessHoursSchedule.timezone must be a valid IANA timezone.");
  }
  const timezone = raw.timezone.trim();
  if (timezone.length > 100) {
    throw new Error("businessHoursSchedule.timezone is too long.");
  }
  assertValidIanaTimezone(timezone);

  if (!Array.isArray(raw.windows) || raw.windows.length < 1 || raw.windows.length > MAX_BUSINESS_HOURS_WINDOWS) {
    throw new Error(`businessHoursSchedule.windows must contain between 1 and ${MAX_BUSINESS_HOURS_WINDOWS} windows.`);
  }

  const windows: BusinessHoursWindow[] = raw.windows.map((entry, idx) => {
    if (!isPlainRecord(entry)) {
      throw new Error(`businessHoursSchedule.windows[${idx}] must be an object.`);
    }
    if (!Array.isArray(entry.days) || entry.days.length < 1) {
      throw new Error(`businessHoursSchedule.windows[${idx}].days must include at least one day of week.`);
    }
    const daysSet = new Set<BehaviorDayOfWeek>();
    for (const rawDay of entry.days) {
      if (typeof rawDay !== "string") {
        throw new Error(`businessHoursSchedule.windows[${idx}].days must contain valid day names.`);
      }
      const normalizedDay = rawDay.trim().toLowerCase();
      if (!DAY_OF_WEEK_SET.has(normalizedDay)) {
        throw new Error(`Invalid day of week "${rawDay}" in businessHoursSchedule.windows[${idx}].`);
      }
      daysSet.add(normalizedDay as BehaviorDayOfWeek);
    }

    const start = typeof entry.start === "string" ? entry.start.trim() : "";
    const end = typeof entry.end === "string" ? entry.end.trim() : "";
    if (!TIME_HH_MM_PATTERN.test(start)) {
      throw new Error(`businessHoursSchedule.windows[${idx}].start must match HH:MM (24-hour).`);
    }
    if (!TIME_HH_MM_PATTERN.test(end)) {
      throw new Error(`businessHoursSchedule.windows[${idx}].end must match HH:MM (24-hour).`);
    }
    if (start === end) {
      throw new Error(`businessHoursSchedule.windows[${idx}] start and end times cannot be identical.`);
    }

    return {
      days: Array.from(daysSet),
      start,
      end,
    };
  });

  let holidays: string[] | undefined;
  if (raw.holidays !== undefined && raw.holidays !== null) {
    if (!Array.isArray(raw.holidays)) {
      throw new Error("businessHoursSchedule.holidays must be an array of YYYY-MM-DD dates.");
    }
    if (raw.holidays.length > MAX_HOLIDAYS) {
      throw new Error(`businessHoursSchedule.holidays supports at most ${MAX_HOLIDAYS} dates.`);
    }
    const holidaySet = new Set<string>();
    for (const item of raw.holidays) {
      if (typeof item !== "string" || !isValidIsoCalendarDate(item.trim())) {
        throw new Error(`Invalid holiday date "${String(item)}". Expected YYYY-MM-DD.`);
      }
      holidaySet.add(item.trim());
    }
    if (holidaySet.size > 0) {
      holidays = Array.from(holidaySet);
    }
  }

  return {
    timezone,
    windows,
    ...(holidays ? { holidays } : {}),
  };
}

/**
 * Strictly validates and normalizes an optional project-level QA policy.
 * Returns a clean object with undefined/empty optional keys omitted.
 */
export function parseProjectQaPolicy(raw: unknown): ProjectQaPolicy {
  if (!isPlainRecord(raw)) {
    throw new Error("Project QA policy must be a JSON object.");
  }

  const parsed: ProjectQaPolicy = {};

  if (raw.businessHoursSchedule !== undefined && raw.businessHoursSchedule !== null) {
    parsed.businessHoursSchedule = parseBusinessHoursSchedule(raw.businessHoursSchedule);
  }

  if (raw.permittedLanguages !== undefined && raw.permittedLanguages !== null) {
    if (!Array.isArray(raw.permittedLanguages)) {
      throw new Error("permittedLanguages must be an array of 2-letter ISO language codes.");
    }
    if (raw.permittedLanguages.length > MAX_PERMITTED_LANGUAGES) {
      throw new Error(`permittedLanguages supports at most ${MAX_PERMITTED_LANGUAGES} language codes.`);
    }
    const languages = new Set<string>();
    for (const entry of raw.permittedLanguages) {
      if (typeof entry !== "string") {
        throw new Error("permittedLanguages entries must be strings.");
      }
      const code = entry.trim().toLowerCase();
      if (!SUPPORTED_LANGUAGE_SET.has(code)) {
        throw new Error(`Unsupported language code "${entry}". Supported codes: ${SUPPORTED_POLICY_LANGUAGES.join(", ")}.`);
      }
      languages.add(code);
    }
    if (languages.size > 0) {
      parsed.permittedLanguages = Array.from(languages);
    }
  }

  if (raw.allowMixedLanguage !== undefined && raw.allowMixedLanguage !== null) {
    if (typeof raw.allowMixedLanguage !== "boolean") {
      throw new Error("allowMixedLanguage must be a boolean.");
    }
    parsed.allowMixedLanguage = raw.allowMixedLanguage;
  }

  if (raw.toneRubric !== undefined && raw.toneRubric !== null) {
    if (typeof raw.toneRubric !== "string") {
      throw new Error("toneRubric must be a string.");
    }
    const trimmed = raw.toneRubric.trim();
    if (trimmed.length > MAX_TONE_RUBRIC_LENGTH) {
      throw new Error(`toneRubric must be at most ${MAX_TONE_RUBRIC_LENGTH} characters.`);
    }
    if (trimmed.length > 0) {
      assertNoInlineCredentials(trimmed, "toneRubric");
      parsed.toneRubric = trimmed;
    }
  }

  if (raw.prohibitedTonePatterns !== undefined && raw.prohibitedTonePatterns !== null) {
    if (!Array.isArray(raw.prohibitedTonePatterns)) {
      throw new Error("prohibitedTonePatterns must be an array of regex strings.");
    }
    if (raw.prohibitedTonePatterns.length > MAX_PROHIBITED_TONE_PATTERNS) {
      throw new Error(`prohibitedTonePatterns supports at most ${MAX_PROHIBITED_TONE_PATTERNS} patterns.`);
    }
    const patterns = new Set<string>();
    for (const entry of raw.prohibitedTonePatterns) {
      if (typeof entry !== "string") {
        throw new Error("prohibitedTonePatterns entries must be strings.");
      }
      const trimmed = entry.trim();
      if (!trimmed) {
        throw new Error("prohibitedTonePatterns must not contain empty strings.");
      }
      if (trimmed.length > MAX_TONE_PATTERN_LENGTH) {
        throw new Error(`Each prohibited tone pattern must be at most ${MAX_TONE_PATTERN_LENGTH} characters.`);
      }
      assertNoInlineCredentials(trimmed, "prohibitedTonePatterns");
      try {
        new RegExp(trimmed, "u");
      } catch (err) {
        throw new Error(
          `Invalid regex in prohibitedTonePatterns ("${trimmed}"): ${err instanceof Error ? err.message : "invalid pattern"}`,
        );
      }
      patterns.add(trimmed);
    }
    if (patterns.size > 0) {
      parsed.prohibitedTonePatterns = Array.from(patterns);
    }
  }

  if (raw.handoverMode !== undefined && raw.handoverMode !== null && raw.handoverMode !== "") {
    if (typeof raw.handoverMode !== "string" || !HANDOVER_MODE_SET.has(raw.handoverMode)) {
      throw new Error(`handoverMode must be one of: ${handoverExpectationModes.join(", ")}.`);
    }
    parsed.handoverMode = raw.handoverMode as HandoverExpectationMode;
  }

  if (raw.availableNluSources !== undefined && raw.availableNluSources !== null) {
    if (!Array.isArray(raw.availableNluSources)) {
      throw new Error("availableNluSources must be an array of strings.");
    }
    if (raw.availableNluSources.length > MAX_NLU_SOURCES) {
      throw new Error(`availableNluSources supports at most ${MAX_NLU_SOURCES} sources.`);
    }
    const sources = new Set<string>();
    for (const entry of raw.availableNluSources) {
      if (typeof entry !== "string") {
        throw new Error("availableNluSources entries must be strings.");
      }
      const trimmed = entry.trim();
      if (!trimmed) {
        throw new Error("availableNluSources entries must not be empty.");
      }
      if (trimmed.length > MAX_NLU_SOURCE_LENGTH) {
        throw new Error(`Each NLU source name must be at most ${MAX_NLU_SOURCE_LENGTH} characters.`);
      }
      assertNoInlineCredentials(trimmed, "availableNluSources");
      sources.add(trimmed);
    }
    if (sources.size > 0) {
      parsed.availableNluSources = Array.from(sources);
    }
  }

  if (raw.handoverEvidenceAvailable !== undefined && raw.handoverEvidenceAvailable !== null) {
    if (typeof raw.handoverEvidenceAvailable !== "boolean") {
      throw new Error("handoverEvidenceAvailable must be a boolean.");
    }
    parsed.handoverEvidenceAvailable = raw.handoverEvidenceAvailable;
  }

  const serialized = JSON.stringify(parsed);
  if (serialized.length > MAX_POLICY_SERIALIZED_BYTES) {
    throw new Error(`Project QA policy exceeds the maximum size of ${MAX_POLICY_SERIALIZED_BYTES} bytes.`);
  }

  return parsed;
}

/**
 * Computes a deterministic, key-order-independent SHA-256 hex digest of a
 * project QA policy (excluding any derived `policyVersion` metadata).
 */
export function computeProjectPolicyHash(policy: ProjectQaPolicy): string {
  const { policyVersion: _ignored, ...rest } = policy;
  const canonicalJson = JSON.stringify(canonicalize(rest));
  return createHash("sha256").update(canonicalJson).digest("hex");
}

/**
 * Derives a compact, deterministic policy version identifier from a policy hash.
 */
export function derivePolicyVersion(policyHash: string, _updatedAt?: string): string {
  return `pol-${policyHash.slice(0, 10)}`;
}

export function isPolicyMigrationMissingError(error: ProjectPolicySupabaseError | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  if (
    code === "42P01"
    || code === "PGRST205"
    || code === "PGRST204"
    || code === "PGRST202"
    || code === "42883"
  ) {
    return true;
  }
  const msg = error.message ?? "";
  return /qa_project_policies|qa_save_project_policy|qa_delete_project_policy/i.test(msg)
    && /does not exist|could not find|not found/i.test(msg);
}

/**
 * Reads the optional project-level QA policy for `projectId`.
 * Never throws when the migration has not been applied yet (`42P01` / `PGRST205` / `PGRST204`).
 */
export async function getProjectQaPolicy(
  supabase: ProjectPolicySupabaseReader,
  projectId: string,
): Promise<ProjectQaPolicyState> {
  try {
    const query = (supabase.from as (table: string) => QueryBuilderChain)("qa_project_policies");
    const { data, error } = await query
      .select("policy,policy_version,policy_hash,updated_at")
      .eq("project_id", projectId)
      .maybeSingle();

    if (error) {
      if (isPolicyMigrationMissingError(error)) {
        return {
          policy: {},
          policyVersion: undefined,
          policyHash: undefined,
          updatedAt: null,
          migrationPending: true,
        };
      }
      return {
        policy: {},
        policyVersion: undefined,
        policyHash: undefined,
        updatedAt: null,
        migrationPending: false,
      };
    }

    if (!data || !isPlainRecord(data)) {
      return {
        policy: {},
        policyVersion: undefined,
        policyHash: undefined,
        updatedAt: null,
        migrationPending: false,
      };
    }

    let policy: ProjectQaPolicy = {};
    try {
      policy = parseProjectQaPolicy(data.policy ?? {});
    } catch {
      policy = {};
    }

    const storedHash =
      typeof data.policy_hash === "string" && /^[a-f0-9]{64}$/.test(data.policy_hash)
        ? data.policy_hash
        : computeProjectPolicyHash(policy);
    const storedVersion =
      typeof data.policy_version === "string" && data.policy_version.trim()
        ? data.policy_version.trim()
        : derivePolicyVersion(storedHash);
    const updatedAt = typeof data.updated_at === "string" ? data.updated_at : null;

    return {
      policy,
      policyVersion: storedVersion,
      policyHash: storedHash,
      updatedAt,
      migrationPending: false,
    };
  } catch {
    return {
      policy: {},
      policyVersion: undefined,
      policyHash: undefined,
      updatedAt: null,
      migrationPending: true,
    };
  }
}
