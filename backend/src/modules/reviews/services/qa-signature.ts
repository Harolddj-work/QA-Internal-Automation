export const MAX_SIGNATURE_BYTES = 150 * 1024; // 150 KB
export const MAX_SIGNATURE_DATA_URL_LENGTH = 220_000;
export const MIN_SIGNATURE_WIDTH = 100;
export const MAX_SIGNATURE_WIDTH = 2000;
export const MIN_SIGNATURE_HEIGHT = 40;
export const MAX_SIGNATURE_HEIGHT = 800;

export type SignatureAction = "approve" | "release";
export type SignerRole = "qa_senior" | "qa_manager";

export interface QaReviewSignatureRecord {
  id: string;
  review_id: string;
  action: SignatureAction;
  revision: number;
  signer_id: string;
  signer_name: string;
  signer_role: SignerRole;
  signature_data: string;
  signed_at: string;
}

export type SignatureValidationResult =
  | {
      ok: true;
      dataUrl: string;
      width: number;
      height: number;
      bytes: number;
    }
  | {
      ok: false;
      error: string;
    };

const PNG_DATA_URL_PREFIX = "data:image/png;base64,";
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function decodeBase64ToBytes(base64: string): Uint8Array | null {
  try {
    if (typeof Buffer !== "undefined") {
      return Uint8Array.from(Buffer.from(base64, "base64"));
    }
    if (typeof atob === "function") {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes;
    }
    return null;
  } catch {
    return null;
  }
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) * 0x1000000) +
    (((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0))
  );
}

/**
 * Validates a handwritten electronic signature PNG data URL.
 * Rejects blank, malformed, SVG/HTML, oversized, or out-of-bounds payloads.
 */
export function validateSignatureDataUrl(
  value: unknown,
): SignatureValidationResult {
  if (typeof value !== "string") {
    return { ok: false, error: "A handwritten signature is required." };
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return { ok: false, error: "A handwritten signature is required." };
  }

  if (trimmed.length > MAX_SIGNATURE_DATA_URL_LENGTH) {
    return {
      ok: false,
      error: "Signature image is too large. Clear and sign again.",
    };
  }

  if (!trimmed.startsWith(PNG_DATA_URL_PREFIX)) {
    return {
      ok: false,
      error: "Unsupported signature format. Only PNG signatures are accepted.",
    };
  }

  const base64Payload = trimmed.slice(PNG_DATA_URL_PREFIX.length);
  if (!base64Payload || base64Payload.length % 4 !== 0 || !BASE64_PATTERN.test(base64Payload)) {
    return {
      ok: false,
      error: "Signature payload is malformed. Clear and sign again.",
    };
  }

  const bytes = decodeBase64ToBytes(base64Payload);
  if (!bytes || bytes.length < 33) {
    return {
      ok: false,
      error: "Signature image is incomplete. Clear and sign again.",
    };
  }

  if (bytes.length > MAX_SIGNATURE_BYTES) {
    return {
      ok: false,
      error: "Signature image exceeds the maximum allowed size.",
    };
  }

  for (let i = 0; i < PNG_MAGIC_BYTES.length; i += 1) {
    if (bytes[i] !== PNG_MAGIC_BYTES[i]) {
      return {
        ok: false,
        error: "Invalid PNG signature header.",
      };
    }
  }

  // Verify IHDR chunk marker ('I','H','D','R') at bytes 12..15.
  if (
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    return {
      ok: false,
      error: "Invalid PNG metadata.",
    };
  }

  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);

  if (
    width < MIN_SIGNATURE_WIDTH ||
    width > MAX_SIGNATURE_WIDTH ||
    height < MIN_SIGNATURE_HEIGHT ||
    height > MAX_SIGNATURE_HEIGHT
  ) {
    return {
      ok: false,
      error: "Signature dimensions are outside the supported bounds.",
    };
  }

  return {
    ok: true,
    dataUrl: trimmed,
    width,
    height,
    bytes: bytes.length,
  };
}

/**
 * Selects the authoritative current-cycle QA Senior and QA Manager signatures
 * so obsolete signatures from prior returned cycles are never displayed as active.
 */
export function selectCurrentCycleSignatures(
  signatures: readonly QaReviewSignatureRecord[],
  reviewStatus: string,
): {
  senior: QaReviewSignatureRecord | null;
  manager: QaReviewSignatureRecord | null;
} {
  if (!signatures.length) {
    return { senior: null, manager: null };
  }

  // When a review is in_review, submitted, or returned, any prior approval
  // belongs to a previous cycle and must not appear as the current approval.
  if (
    reviewStatus !== "approved" &&
    reviewStatus !== "certified" &&
    reviewStatus !== "certified_with_exceptions"
  ) {
    return { senior: null, manager: null };
  }

  const sortedDesc = [...signatures].sort((a, b) => {
    if (b.revision !== a.revision) return b.revision - a.revision;
    return Date.parse(b.signed_at) - Date.parse(a.signed_at);
  });

  if (reviewStatus === "approved") {
    const latestSenior =
      sortedDesc.find((sig) => sig.action === "approve") ?? null;
    return { senior: latestSenior, manager: null };
  }

  const latestManager =
    sortedDesc.find((sig) => sig.action === "release") ?? null;
  const latestSenior = latestManager
    ? (sortedDesc.find(
        (sig) =>
          sig.action === "approve" && sig.revision < latestManager.revision,
      ) ?? null)
    : (sortedDesc.find((sig) => sig.action === "approve") ?? null);

  return { senior: latestSenior, manager: latestManager };
}

export type CertificateReadinessStatus =
  | "certified_signed"
  | "legacy_unsigned"
  | "incomplete_signatures"
  | "preliminary";

export interface CertificateReadiness {
  status: CertificateReadinessStatus;
  canPrintOfficial: boolean;
  canPrintPreview: boolean;
  senior: QaReviewSignatureRecord | null;
  manager: QaReviewSignatureRecord | null;
  message: string | null;
  missingRoles: SignerRole[];
}

/**
 * Evaluates whether a review's certificate is ready for official printing/export
 * using strict current-cycle signature validation.
 * - certified_signed: certified + valid Senior QA & QA Manager PNG signatures.
 * - legacy_unsigned: certified pre-migration record with zero signature records.
 * - incomplete_signatures: certified but missing one signature or invalid image data.
 * - preliminary: non-certified review (preview only, not an official certificate).
 */
export function evaluateCertificateReadiness({
  reviewStatus,
  signatures,
}: {
  reviewStatus: string;
  signatures: readonly QaReviewSignatureRecord[];
  certifiedAt?: string | null;
}): CertificateReadiness {
  const isCertified =
    reviewStatus === "certified" ||
    reviewStatus === "certified_with_exceptions";
  const pair = selectCurrentCycleSignatures(signatures, reviewStatus);

  if (!isCertified) {
    return {
      status: "preliminary",
      canPrintOfficial: false,
      canPrintPreview: true,
      senior: pair.senior,
      manager: pair.manager,
      message: "Preliminary report — final certification has not been released.",
      missingRoles: [],
    };
  }

  if (!pair.senior && !pair.manager) {
    return {
      status: "legacy_unsigned",
      canPrintOfficial: false,
      canPrintPreview: true,
      senior: null,
      manager: null,
      message:
        "Legacy certified record — electronic signatures were not recorded prior to signature enforcement.",
      missingRoles: ["qa_senior", "qa_manager"],
    };
  }

  const seniorValid = Boolean(
    pair.senior && validateSignatureDataUrl(pair.senior.signature_data).ok,
  );
  const managerValid = Boolean(
    pair.manager && validateSignatureDataUrl(pair.manager.signature_data).ok,
  );

  if (seniorValid && managerValid) {
    return {
      status: "certified_signed",
      canPrintOfficial: true,
      canPrintPreview: true,
      senior: pair.senior,
      manager: pair.manager,
      message: null,
      missingRoles: [],
    };
  }

  const missingRoles: SignerRole[] = [];
  if (!seniorValid) missingRoles.push("qa_senior");
  if (!managerValid) missingRoles.push("qa_manager");

  const missingLabels = missingRoles.map((role) =>
    role === "qa_senior" ? "QA Senior" : "QA Manager",
  );

  return {
    status: "incomplete_signatures",
    canPrintOfficial: false,
    canPrintPreview: false,
    senior: seniorValid ? pair.senior : null,
    manager: managerValid ? pair.manager : null,
    message: `Certificate cannot be generated because the required ${missingLabels.join(" and ")} signature ${missingLabels.length === 1 ? "is" : "are"} missing or invalid.`,
    missingRoles,
  };
}
