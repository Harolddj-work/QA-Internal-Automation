import crypto from "node:crypto";

const ENVELOPE_VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const KEY_BYTES = 32;
const HKDF_SALT = "qa-workbench-oauth-library-salt-v1";
const HKDF_INFO = "oauth-client-secret-aes-256-gcm-v1";

/**
 * Derives a deterministic 256-bit AES key from a server secret using HKDF-SHA256.
 */
export function deriveOAuthEncryptionKey(masterSecret: string): Buffer {
  const trimmed = masterSecret.trim();
  if (!trimmed) {
    throw new Error("OAuth encryption master secret is not configured.");
  }
  const derived = crypto.hkdfSync(
    "sha256",
    Buffer.from(trimmed, "utf8"),
    Buffer.from(HKDF_SALT, "utf8"),
    Buffer.from(HKDF_INFO, "utf8"),
    KEY_BYTES,
  );
  return Buffer.from(derived);
}

/**
 * Encrypts an OAuth secret using AES-256-GCM with a fresh 96-bit random IV.
 * Envelope format: `v1:<iv_base64url>:<authTag_base64url>:<ciphertext_base64url>`.
 */
export function encryptOAuthSecretWithKey(plaintext: string, key: Buffer): string {
  if (key.length !== KEY_BYTES) {
    throw new Error("OAuth encryption key must be 32 bytes.");
  }
  const trimmed = plaintext.trim();
  if (!trimmed) {
    throw new Error("Cannot encrypt an empty OAuth secret.");
  }

  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });

  const ciphertext = Buffer.concat([
    cipher.update(trimmed, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    ENVELOPE_VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(":");
}

/**
 * Decrypts an AES-256-GCM OAuth secret envelope and verifies integrity via auth tag.
 */
export function decryptOAuthSecretWithKey(envelope: string, key: Buffer): string {
  if (key.length !== KEY_BYTES) {
    throw new Error("OAuth encryption key must be 32 bytes.");
  }

  const parts = envelope.trim().split(":");
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new Error("Unsupported or malformed encrypted OAuth secret envelope.");
  }

  const iv = Buffer.from(parts[1] ?? "", "base64url");
  const authTag = Buffer.from(parts[2] ?? "", "base64url");
  const ciphertext = Buffer.from(parts[3] ?? "", "base64url");

  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES || ciphertext.length === 0) {
    throw new Error("Corrupted encrypted OAuth secret payload.");
  }

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAuthTag(authTag);

  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");

  return plaintext;
}

/**
 * Produces a non-reversible masked preview stored alongside metadata.
 * Reveals at most the first 5 characters (only for secrets >= 8 chars) followed
 * by a fixed-length mask so neither the secret nor its exact length is exposed.
 */
export function buildStoredSecretPreview(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (!trimmed) return "";
  if (trimmed.length < 8) {
    return "••••••••••••";
  }
  return `${trimmed.slice(0, 5)}••••••••`;
}
