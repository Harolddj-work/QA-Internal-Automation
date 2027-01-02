import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sanitizeAuditMetadata } from "../../../infrastructure/supabase/audit-metadata.ts";
import {
  evaluateCertificateReadiness,
  MAX_SIGNATURE_BYTES,
  selectCurrentCycleSignatures,
  validateSignatureDataUrl,
  type QaReviewSignatureRecord,
} from "../services/qa-signature.ts";
import {
  formatRelativeTimestamp,
  isSafeNotificationHref,
} from "../../notifications/services/notifications.ts";

function buildFakePngDataUrl(width: number, height: number, extraBytes = 32): string {
  const buf = Buffer.alloc(33 + extraBytes);
  // PNG magic bytes
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR chunk length (13) + 'IHDR'
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return `data:image/png;base64,${buf.toString("base64")}`;
}

test("validateSignatureDataUrl accepts valid PNG signatures and rejects blank, SVG, malformed, out-of-bounds, and oversized payloads", () => {
  const valid = validateSignatureDataUrl(buildFakePngDataUrl(640, 200));
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.width, 640);
    assert.equal(valid.height, 200);
  }

  assert.equal(validateSignatureDataUrl(null).ok, false);
  assert.equal(validateSignatureDataUrl("").ok, false);
  assert.equal(validateSignatureDataUrl("   ").ok, false);

  // Reject executable SVG and non-PNG formats
  assert.equal(
    validateSignatureDataUrl("data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Lz48L3N2Zz4=").ok,
    false,
  );
  assert.equal(
    validateSignatureDataUrl("data:image/jpeg;base64,/9j/4AAQSkZJRg==").ok,
    false,
  );

  // Reject spoofed PNG prefix with non-PNG bytes
  assert.equal(
    validateSignatureDataUrl(
      `data:image/png;base64,${Buffer.from("<script>alert(1)</script>1234567890").toString("base64")}`,
    ).ok,
    false,
  );

  // Reject out-of-bounds dimensions
  assert.equal(validateSignatureDataUrl(buildFakePngDataUrl(10, 10)).ok, false);
  assert.equal(validateSignatureDataUrl(buildFakePngDataUrl(4000, 200)).ok, false);

  // Reject oversized payload
  assert.equal(
    validateSignatureDataUrl(buildFakePngDataUrl(640, 200, MAX_SIGNATURE_BYTES + 1024)).ok,
    false,
  );
});

test("selectCurrentCycleSignatures hides obsolete signatures after returns and selects active cycle pairs", () => {
  const sigPng = buildFakePngDataUrl(640, 200);
  const history: QaReviewSignatureRecord[] = [
    {
      id: "sig-1",
      review_id: "rev-1",
      action: "approve",
      revision: 2,
      signer_id: "senior-1",
      signer_name: "Senior First",
      signer_role: "qa_senior",
      signature_data: sigPng,
      signed_at: "2026-12-14T08:00:00Z",
    },
    // Manager returned at rev 3, Senior re-approved at rev 4, Manager certified at rev 5
    {
      id: "sig-2",
      review_id: "rev-1",
      action: "approve",
      revision: 4,
      signer_id: "senior-1",
      signer_name: "Senior Fresh",
      signer_role: "qa_senior",
      signature_data: sigPng,
      signed_at: "2026-12-14T09:00:00Z",
    },
    {
      id: "sig-3",
      review_id: "rev-1",
      action: "release",
      revision: 5,
      signer_id: "manager-1",
      signer_name: "Manager Final",
      signer_role: "qa_manager",
      signature_data: sigPng,
      signed_at: "2026-12-14T10:00:00Z",
    },
  ];

  // Returned / in_review must NOT show obsolete prior approvals as active
  assert.deepEqual(selectCurrentCycleSignatures(history, "in_review"), {
    senior: null,
    manager: null,
  });
  assert.deepEqual(selectCurrentCycleSignatures(history, "returned"), {
    senior: null,
    manager: null,
  });

  // Certified shows latest manager signature + matching fresh senior signature (rev 4, not stale rev 2)
  const certifiedPair = selectCurrentCycleSignatures(history, "certified");
  assert.equal(certifiedPair.senior?.id, "sig-2");
  assert.equal(certifiedPair.manager?.id, "sig-3");

  // Legacy unsigned certification returns nulls gracefully
  assert.deepEqual(selectCurrentCycleSignatures([], "certified"), {
    senior: null,
    manager: null,
  });
});

test("Package 4 consolidated migration enforces signature persistence, RLS, overload removal, and certified-project protection", () => {
  const migrationPath = path.resolve(
    process.cwd(),
    "..",
    "supabase/migrations/20261215000001_qa_signatures_and_certified_protection.sql",
  );
  const sql = fs.readFileSync(migrationPath, "utf8");

  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.qa_review_signatures/);
  assert.match(sql, /UNIQUE \(review_id, revision, action\)/);
  assert.match(sql, /REVOKE INSERT, UPDATE, DELETE ON TABLE public\.qa_review_signatures FROM anon, authenticated/);
  assert.match(sql, /This project has already been certified\./);
  assert.match(sql, /DROP FUNCTION IF EXISTS public\.qa_review_action\(uuid, text, integer, text, jsonb\)/);
  assert.match(sql, /DROP FUNCTION IF EXISTS public\.qa_review_action_core\(uuid, text, integer, text, jsonb\)/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.qa_review_action_core\(uuid, text, integer, text, jsonb, text\) FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /NOTIFY pgrst, 'reload schema'/);
});

test("sanitizeAuditMetadata recursively strips nested sensitive keys and redacts secret values", () => {
  const sanitized = sanitizeAuditMetadata({
    projectId: "proj-1",
    status: "certified",
    password: "secret-value",
    nested: {
      note: "Looks good",
      temporaryPassword: "temp-password-123",
      api_key: "sk-live-123",
      signature_data: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      header: "Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      deep: [{ token: "abc", safeLabel: "ok" }],
    },
  });

  assert.equal(sanitized.projectId, "proj-1");
  assert.equal(sanitized.status, "certified");
  assert.equal("password" in sanitized, false);

  const nested = sanitized.nested as Record<string, unknown>;
  assert.equal(nested.note, "Looks good");
  assert.equal("temporaryPassword" in nested, false);
  assert.equal("api_key" in nested, false);
  assert.equal("signature_data" in nested, false);
  assert.equal(nested.header, "[Redacted]");
  assert.deepEqual(nested.deep, [{ safeLabel: "ok" }]);
});

test("evaluateCertificateReadiness distinguishes certified_signed, preliminary, legacy_unsigned, and incomplete_signatures", () => {
  const seniorPng = buildFakePngDataUrl(640, 200, 32);
  const managerPng = buildFakePngDataUrl(640, 200, 48);
  const seniorSig: QaReviewSignatureRecord = {
    id: "sig-senior",
    review_id: "rev-1",
    action: "approve",
    revision: 2,
    signer_id: "senior-1",
    signer_name: "Original Senior",
    signer_role: "qa_senior",
    signature_data: seniorPng,
    signed_at: "2026-12-20T09:00:00Z",
  };
  const managerSig: QaReviewSignatureRecord = {
    id: "sig-manager",
    review_id: "rev-1",
    action: "release",
    revision: 3,
    signer_id: "manager-1",
    signer_name: "Original Manager",
    signer_role: "qa_manager",
    signature_data: managerPng,
    signed_at: "2026-12-20T10:00:00Z",
  };

  // Certified with both valid signatures -> official certificate enabled
  const ready = evaluateCertificateReadiness({
    reviewStatus: "certified",
    signatures: [seniorSig, managerSig],
  });
  assert.equal(ready.status, "certified_signed");
  assert.equal(ready.canPrintOfficial, true);
  assert.equal(ready.canPrintPreview, true);
  assert.equal(ready.senior?.signer_name, "Original Senior");
  assert.equal(ready.senior?.signature_data, seniorPng);
  assert.equal(ready.manager?.signer_name, "Original Manager");
  assert.equal(ready.manager?.signature_data, managerPng);

  // Non-certified review -> preliminary preview only
  const preliminary = evaluateCertificateReadiness({
    reviewStatus: "approved",
    signatures: [seniorSig],
  });
  assert.equal(preliminary.status, "preliminary");
  assert.equal(preliminary.canPrintOfficial, false);
  assert.equal(preliminary.canPrintPreview, true);

  // Certified with zero signatures -> legacy unsigned record
  const legacy = evaluateCertificateReadiness({
    reviewStatus: "certified",
    signatures: [],
  });
  assert.equal(legacy.status, "legacy_unsigned");
  assert.equal(legacy.canPrintOfficial, false);
  assert.equal(legacy.canPrintPreview, true);

  // Certified with only Senior signature -> incomplete_signatures (blocks printing)
  const missingManager = evaluateCertificateReadiness({
    reviewStatus: "certified",
    signatures: [seniorSig],
  });
  assert.equal(missingManager.status, "incomplete_signatures");
  assert.equal(missingManager.canPrintOfficial, false);
  assert.equal(missingManager.canPrintPreview, false);
  assert.deepEqual(missingManager.missingRoles, ["qa_manager"]);

  // Certified with corrupted Manager PNG -> incomplete_signatures (blocks printing)
  const corruptManager = evaluateCertificateReadiness({
    reviewStatus: "certified",
    signatures: [seniorSig, { ...managerSig, signature_data: "data:image/png;base64,not-a-png" }],
  });
  assert.equal(corruptManager.status, "incomplete_signatures");
  assert.equal(corruptManager.canPrintPreview, false);
  assert.deepEqual(corruptManager.missingRoles, ["qa_manager"]);
});

test("SIG-1 to SIG-6 migration enforces notification RLS, dedupe, senior signature guard, and no fabricated certificate_issued event", () => {
  const migrationPath = path.resolve(
    process.cwd(),
    "..",
    "supabase/migrations/20261221000001_qa_notifications_and_signature_integrity.sql",
  );
  const sql = fs.readFileSync(migrationPath, "utf8");

  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.qa_notifications/);
  assert.match(sql, /CONSTRAINT qa_notifications_recipient_dedupe_unique UNIQUE \(recipient_id, dedupe_key\)/);
  assert.match(sql, /ALTER TABLE public\.qa_notifications ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /GRANT UPDATE \(read_at\) ON TABLE public\.qa_notifications TO authenticated/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.qa_create_notification/);
  assert.match(sql, /A valid QA Senior approval signature for the current revision is required before certification\./);
  assert.match(sql, /WHERE s\.review_id = item\.id/);
  assert.doesNotMatch(sql, /WHERE s\.review_id = review_id/);
  assert.match(sql, /qa_project_senior_candidates\(project\)/);
  assert.match(sql, /INSERT INTO public\.project_members \(project_id, user_id\) VALUES \(project, senior\)\s+ON CONFLICT DO NOTHING/);
  assert.match(sql, /PERFORM public\.qa_create_notification\([\s\S]*?'review_resubmitted'[\s\S]*?'review_submitted'/);
  assert.doesNotMatch(sql, /'certificate_issued'/);
  assert.match(sql, /NOTIFY pgrst, 'reload schema'/);
});

test("every local Supabase migration file has a unique version prefix", () => {
  const migrationsDir = path.resolve(process.cwd(), "..", "supabase/migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
  assert.ok(files.length > 0);

  const seenVersions = new Map<string, string>();
  for (const file of files) {
    const match = /^(\d+)_/.exec(file);
    assert.ok(match?.[1], `Migration filename must start with a numeric version prefix: ${file}`);
    const version = match[1];
    assert.equal(
      seenVersions.has(version),
      false,
      `Duplicate migration version ${version}: ${seenVersions.get(version)} and ${file}`,
    );
    seenVersions.set(version, file);
  }
});

test("POST /api/qa/reviews removes silent signature-drop env gate and fails loudly on missing migration", () => {
  const routePath = path.resolve(process.cwd(), "src/modules/reviews/routes/reviews.ts");
  const source = fs.readFileSync(routePath, "utf8");

  assert.doesNotMatch(source, /QA_SIGNATURES_MIGRATION_APPLIED/);
  assert.match(source, /signature_data:\s*validatedSignature/);
  assert.match(source, /error\.code === "PGRST202" \|\| error\.code === "42P01"/);
  assert.match(source, /status:\s*503/);
});

test("notification helpers validate safe relative hrefs and format relative timestamps deterministically", () => {
  assert.equal(isSafeNotificationHref("/projects/123/reviews/456"), true);
  assert.equal(isSafeNotificationHref("//evil.example.com"), false);
  assert.equal(isSafeNotificationHref("https://evil.example.com"), false);
  assert.equal(isSafeNotificationHref("javascript:alert(1)"), false);
  assert.equal(isSafeNotificationHref("/projects\n/bad"), false);

  const now = Date.parse("2026-12-21T10:00:00Z");
  assert.equal(formatRelativeTimestamp("2026-12-21T09:59:40Z", now), "Just now");
  assert.equal(formatRelativeTimestamp("2026-12-21T09:55:00Z", now), "5 minutes ago");
  assert.equal(formatRelativeTimestamp("2026-12-21T08:00:00Z", now), "2 hours ago");
  assert.equal(formatRelativeTimestamp("2026-12-19T10:00:00Z", now), "2 days ago");
  assert.equal(formatRelativeTimestamp("2026-12-01T10:00:00Z", now), "Dec 1, 2026");
});
