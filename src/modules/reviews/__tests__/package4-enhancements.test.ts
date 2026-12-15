import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sanitizeAuditMetadata } from "../../../infrastructure/supabase/audit-metadata.ts";
import {
  MAX_SIGNATURE_BYTES,
  selectCurrentCycleSignatures,
  validateSignatureDataUrl,
  type QaReviewSignatureRecord,
} from "../services/qa-signature.ts";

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
