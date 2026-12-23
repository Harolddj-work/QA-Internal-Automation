import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import type { ProjectQaPolicy, QaCaseContent } from "../../../../apps/worker/src/qa/contracts.ts";
import type { LibraryCase } from "../../reviews/services/qa-workflow.ts";
import {
  clearAllAnalysisCaches,
  getAnalysisCacheStats,
  invalidateProjectAnalysisCache,
} from "../../test-cases/services/case-analysis-cache.ts";
import { prepareLibraryCases } from "../../test-cases/services/qa-preparation.ts";
import {
  computeProjectPolicyHash,
  derivePolicyVersion,
  getProjectQaPolicy,
  parseProjectQaPolicy,
  type ProjectPolicySupabaseReader,
} from "../services/project-qa-policy.ts";

function makeChatCase(overrides: Partial<QaCaseContent> = {}, id = "case-1", key = "CHAT-01"): LibraryCase {
  return {
    id,
    case_key: key,
    current_version: 1,
    retired: false,
    content: {
      title: "Order status inquiry",
      precondition: "Chatbot is online",
      testData: "Chat URL: https://shop.example.test/chat",
      steps: "Send chat message: Hi, check order ORD-9001",
      expected: "Chat reply 1 [contains]: ORD-9001",
      method: "contains",
      assertionMethods: {},
      draft: false,
      ...overrides,
    },
  };
}

function makeMockSupabase(response: {
  data: unknown;
  error: { code?: string | null; message?: string | null } | null;
}): ProjectPolicySupabaseReader {
  return {
    from() {
      return {
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  return response;
                },
              };
            },
          };
        },
      };
    },
  };
}

describe("AUTO-1C Project-Level QA Policies", () => {
  beforeEach(() => {
    clearAllAnalysisCaches();
  });

  describe("parseProjectQaPolicy", () => {
    it("accepts an empty optional policy object and omits undefined keys", () => {
      const parsed = parseProjectQaPolicy({
        businessHoursSchedule: undefined,
        permittedLanguages: [],
        toneRubric: "   ",
        prohibitedTonePatterns: [],
        handoverMode: "",
        availableNluSources: [],
      });
      assert.deepEqual(parsed, {});
      assert.equal(Object.keys(parsed).length, 0);
    });

    it("parses and normalizes a complete valid project policy", () => {
      const parsed = parseProjectQaPolicy({
        businessHoursSchedule: {
          timezone: "Asia/Manila",
          windows: [
            { days: ["MON", "tue", "wed", "thu", "fri", "mon"], start: "09:00", end: "18:00" },
          ],
          holidays: ["2026-12-25", "2026-12-25"],
        },
        permittedLanguages: ["EN", "tl", "en"],
        allowMixedLanguage: true,
        toneRubric: "  Keep replies concise, polite, and helpful.  ",
        prohibitedTonePatterns: ["\\brude\\b", "\\bslang\\b"],
        handoverMode: "offer",
        availableNluSources: ["nlu-http-primary", "nlu-http-primary"],
        handoverEvidenceAvailable: false,
      });

      assert.deepEqual(parsed, {
        businessHoursSchedule: {
          timezone: "Asia/Manila",
          windows: [{ days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "18:00" }],
          holidays: ["2026-12-25"],
        },
        permittedLanguages: ["en", "tl"],
        allowMixedLanguage: true,
        toneRubric: "Keep replies concise, polite, and helpful.",
        prohibitedTonePatterns: ["\\brude\\b", "\\bslang\\b"],
        handoverMode: "offer",
        availableNluSources: ["nlu-http-primary"],
        handoverEvidenceAvailable: false,
      });
    });

    it("rejects invalid IANA timezones, malformed HH:MM windows, and identical start/end", () => {
      assert.throws(
        () =>
          parseProjectQaPolicy({
            businessHoursSchedule: {
              timezone: "Mars/Olympus_Mons",
              windows: [{ days: ["mon"], start: "09:00", end: "17:00" }],
            },
          }),
        /Invalid IANA timezone/i,
      );

      assert.throws(
        () =>
          parseProjectQaPolicy({
            businessHoursSchedule: {
              timezone: "UTC",
              windows: [{ days: ["mon"], start: "25:00", end: "17:00" }],
            },
          }),
        /HH:MM/i,
      );

      assert.throws(
        () =>
          parseProjectQaPolicy({
            businessHoursSchedule: {
              timezone: "UTC",
              windows: [{ days: ["mon"], start: "09:00", end: "09:00" }],
            },
          }),
        /identical/i,
      );
    });

    it("rejects invalid regex patterns and unsupported language codes", () => {
      assert.throws(
        () =>
          parseProjectQaPolicy({
            prohibitedTonePatterns: ["[unclosed-group"],
          }),
        /Invalid regex/i,
      );

      assert.throws(
        () =>
          parseProjectQaPolicy({
            permittedLanguages: ["xx"],
          }),
        /Unsupported language code/i,
      );
    });

    it("rejects inline credentials in toneRubric and prohibitedTonePatterns", () => {
      assert.throws(
        () =>
          parseProjectQaPolicy({
            toneRubric: "Use api_key: supersecretvalue123 when responding",
          }),
        /inline credentials/i,
      );

      assert.throws(
        () =>
          parseProjectQaPolicy({
            prohibitedTonePatterns: ["Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"],
          }),
        /inline credentials/i,
      );
    });
  });

  describe("computeProjectPolicyHash & derivePolicyVersion", () => {
    it("produces deterministic key-order-independent hashes and changes on any edit", () => {
      const policyA: ProjectQaPolicy = {
        permittedLanguages: ["en", "tl"],
        allowMixedLanguage: false,
        toneRubric: "Friendly and professional.",
        businessHoursSchedule: {
          timezone: "UTC",
          windows: [{ days: ["mon", "tue"], start: "09:00", end: "17:00" }],
        },
      };
      const policyAReordered: ProjectQaPolicy = {
        businessHoursSchedule: {
          windows: [{ end: "17:00", start: "09:00", days: ["mon", "tue"] }],
          timezone: "UTC",
        },
        toneRubric: "Friendly and professional.",
        allowMixedLanguage: false,
        permittedLanguages: ["en", "tl"],
        policyVersion: "pol-ignored",
      };
      const policyEdited: ProjectQaPolicy = {
        ...policyA,
        allowMixedLanguage: true,
      };

      const hashA = computeProjectPolicyHash(policyA);
      const hashAReordered = computeProjectPolicyHash(policyAReordered);
      const hashEdited = computeProjectPolicyHash(policyEdited);

      assert.match(hashA, /^[a-f0-9]{64}$/);
      assert.equal(hashA, hashAReordered);
      assert.notEqual(hashA, hashEdited);
      assert.equal(derivePolicyVersion(hashA), `pol-${hashA.slice(0, 10)}`);
    });
  });

  describe("getProjectQaPolicy", () => {
    it("returns empty policy with migrationPending=false when no row exists", async () => {
      const supabase = makeMockSupabase({ data: null, error: null });
      const result = await getProjectQaPolicy(supabase, "proj-empty");
      assert.deepEqual(result, {
        policy: {},
        policyVersion: undefined,
        policyHash: undefined,
        updatedAt: null,
        migrationPending: false,
      });
    });

    it("returns parsed policy, version, hash, and updatedAt when a row exists", async () => {
      const policy: ProjectQaPolicy = { permittedLanguages: ["en"], allowMixedLanguage: false };
      const policyHash = computeProjectPolicyHash(policy);
      const policyVersion = derivePolicyVersion(policyHash);
      const supabase = makeMockSupabase({
        data: {
          policy,
          policy_version: policyVersion,
          policy_hash: policyHash,
          updated_at: "2026-12-22T08:00:00.000Z",
        },
        error: null,
      });

      const result = await getProjectQaPolicy(supabase, "proj-existing");
      assert.deepEqual(result, {
        policy,
        policyVersion,
        policyHash,
        updatedAt: "2026-12-22T08:00:00.000Z",
        migrationPending: false,
      });
    });

    it("falls back gracefully with migrationPending=true on 42P01 missing relation", async () => {
      const supabase = makeMockSupabase({
        data: null,
        error: { code: "42P01", message: 'relation "public.qa_project_policies" does not exist' },
      });
      const result = await getProjectQaPolicy(supabase, "proj-pending");
      assert.deepEqual(result, {
        policy: {},
        policyVersion: undefined,
        policyHash: undefined,
        updatedAt: null,
        migrationPending: true,
      });
    });
  });

  describe("policy inheritance, cache invalidation, and cross-project isolation in prepareLibraryCases", () => {
    it("applies business_hours and language selectively, and respects explicit workbook and manual overrides", async () => {
      const policy = parseProjectQaPolicy({
        businessHoursSchedule: {
          timezone: "Asia/Manila",
          windows: [{ days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "18:00" }],
        },
        permittedLanguages: ["en"],
      });
      const policyHash = computeProjectPolicyHash(policy);
      const policyVersion = derivePolicyVersion(policyHash);

      const businessHoursCase = makeChatCase(
        {
          title: "After-hours support inquiry",
          steps: "Send chat message: Are you open outside business hours?",
          expected: "Chat reply 1 [contains]: business hours",
        },
        "case-bh",
        "CHAT-BH",
      );
      const unrelatedCase = makeChatCase(
        {
          title: "Simple order status lookup",
          steps: "Send chat message: Check my order ORD-444",
          expected: "Chat reply 1 [contains]: ORD-444",
        },
        "case-unrelated",
        "CHAT-UNREL",
      );
      const explicitLanguageCase = makeChatCase(
        {
          title: "Spanish reply requirement",
          steps: "Send chat message: Hola, necesito ayuda",
          expected: "Chat reply 1 [contains]: Reply in Spanish with order details",
        },
        "case-lang-explicit",
        "CHAT-LANG-EXP",
      );
      const manualOverrideCase = makeChatCase(
        {
          title: "Manual language override",
          steps: "Send chat message: Bonjour",
          expected: "Chat reply 1 [contains]: Bonjour",
          conversation: {
            url: "https://shop.example.test/chat",
            inputSelector: '[data-qa-chat="input"]',
            sendSelector: '[data-qa-chat="send"]',
            replySelector: '[data-qa-chat="reply"]',
            turns: [{ id: "t1", input: "Bonjour", method: "contains", answers: ["Bonjour"] }],
            behaviorChecks: [
              {
                type: "language",
                policy: "required",
                method: "deterministic",
                stage: "turn",
                expectedLanguages: ["fr"],
              },
            ],
          },
        },
        "case-manual",
        "CHAT-MANUAL",
      );

      const prepared = await prepareLibraryCases(
        [businessHoursCase, unrelatedCase, explicitLanguageCase, manualOverrideCase],
        "proj-policy-test",
        undefined,
        { projectPolicy: policy, policyVersion, policyHash, enableAiAnalysis: false },
      );

      const byId = new Map(prepared.map((item) => [item.id, item]));

      // 1. Business hours case inherits project schedule and is auto_ready (not blocked)
      const bh = byId.get("case-bh");
      assert.equal(bh?.readiness, "auto_ready");
      assert.ok(bh?.analysis?.derivedBehaviorCheckTypes.includes("business_hours"));
      assert.ok(
        bh?.analysis?.provenance.some(
          (p) => p.field === "behaviorChecks.business_hours" && p.source === "project_policy",
        ),
      );

      // 2. Unrelated case does NOT trigger business_hours even though policy has a schedule
      const unrel = byId.get("case-unrelated");
      assert.equal(unrel?.readiness, "auto_ready");
      assert.equal(unrel?.analysis?.derivedBehaviorCheckTypes.includes("business_hours"), false);
      assert.ok(unrel?.analysis?.derivedBehaviorCheckTypes.includes("language"));

      // 3. Explicit workbook language ("Spanish") takes precedence over project policy ("en")
      const expLang = byId.get("case-lang-explicit");
      const expLangCheck = expLang?.analysis?.effectiveConversation?.behaviorChecks?.find(
        (c) => c.type === "language",
      );
      assert.deepEqual(expLangCheck?.expectedLanguages, ["es"]);

      // 4. Manual override ("fr") takes precedence over project policy ("en")
      const manual = byId.get("case-manual");
      const manualLangCheck = manual?.analysis?.effectiveConversation?.behaviorChecks?.find(
        (c) => c.type === "language",
      );
      assert.deepEqual(manualLangCheck?.expectedLanguages, ["fr"]);
      assert.equal(manual?.analysis?.manualOverridePreserved, true);
    });

    it("invalidates cache when policy hash changes or invalidateProjectAnalysisCache is called", async () => {
      const testCase = makeChatCase({}, "case-cache", "CHAT-CACHE");
      const policyV1 = parseProjectQaPolicy({ permittedLanguages: ["en"] });
      const hashV1 = computeProjectPolicyHash(policyV1);
      const versionV1 = derivePolicyVersion(hashV1);

      const first = await prepareLibraryCases([testCase], "proj-cache", undefined, {
        projectPolicy: policyV1,
        policyVersion: versionV1,
        policyHash: hashV1,
        enableAiAnalysis: false,
      });
      assert.equal(first[0]?.analysis?.cacheHit, false);

      const second = await prepareLibraryCases([testCase], "proj-cache", undefined, {
        projectPolicy: policyV1,
        policyVersion: versionV1,
        policyHash: hashV1,
        enableAiAnalysis: false,
      });
      assert.equal(second[0]?.analysis?.cacheHit, true);

      // Changing policy hash triggers a cache miss with updated policy results
      const policyV2 = parseProjectQaPolicy({ permittedLanguages: ["en", "tl"] });
      const hashV2 = computeProjectPolicyHash(policyV2);
      const versionV2 = derivePolicyVersion(hashV2);

      const third = await prepareLibraryCases([testCase], "proj-cache", undefined, {
        projectPolicy: policyV2,
        policyVersion: versionV2,
        policyHash: hashV2,
        enableAiAnalysis: false,
      });
      assert.equal(third[0]?.analysis?.cacheHit, false);
      assert.equal(third[0]?.analysis?.policyHash, hashV2);

      // Explicit project cache invalidation forces recomputation even for the same policy hash
      invalidateProjectAnalysisCache("proj-cache");
      const fourth = await prepareLibraryCases([testCase], "proj-cache", undefined, {
        projectPolicy: policyV2,
        policyVersion: versionV2,
        policyHash: hashV2,
        enableAiAnalysis: false,
      });
      assert.equal(fourth[0]?.analysis?.cacheHit, false);
    });

    it("isolates policies and analysis caches across projects (project-a never leaks to project-b)", async () => {
      const sharedCase = makeChatCase(
        {
          title: "After-hours inquiry",
          steps: "Send chat message: Are you open right now outside business hours?",
          expected: "Chat reply 1 [contains]: hours",
        },
        "case-shared",
        "CHAT-SHARED",
      );
      const policyA = parseProjectQaPolicy({
        businessHoursSchedule: {
          timezone: "America/New_York",
          windows: [{ days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "17:00" }],
        },
        permittedLanguages: ["en"],
      });
      const hashA = computeProjectPolicyHash(policyA);
      const versionA = derivePolicyVersion(hashA);

      const resA = await prepareLibraryCases([sharedCase], "project-a", undefined, {
        projectPolicy: policyA,
        policyVersion: versionA,
        policyHash: hashA,
        enableAiAnalysis: false,
      });
      const resB = await prepareLibraryCases([sharedCase], "project-b", undefined, {
        enableAiAnalysis: false,
      });

      assert.equal(resA[0]?.readiness, "auto_ready");
      assert.equal(resA[0]?.analysis?.policyHash, hashA);

      // Project B has no policy — must NOT inherit project-a's businessHoursSchedule or cache entry
      assert.equal(resB[0]?.readiness, "needs_human_input");
      assert.equal(resB[0]?.analysis?.policyHash, undefined);
      assert.equal(resB[0]?.analysis?.cacheHit, false);

      // Invalidating project-a does not evict project-b
      invalidateProjectAnalysisCache("project-a");
      const stats = getAnalysisCacheStats();
      assert.equal(stats.byProject["project-a"], undefined);
      assert.equal(stats.byProject["project-b"], 1);
    });
  });
});
