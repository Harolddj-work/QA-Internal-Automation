import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const CIPHER_VERSION = "v1";

function deriveAesKey(masterSecret: string): Buffer {
  return createHash("sha256")
    .update("QA workbench case credential vault v1\0")
    .update(masterSecret)
    .digest();
}

/**
 * Encrypts a single test-case credential using AES-256-GCM with authenticated
 * additional data (AAD) bound to the owning project and vault token.
 */
export function encryptCaseCredential(
  plaintext: string,
  masterSecret: string,
  aadContext: string,
): string {
  if (!masterSecret || masterSecret.length < 16) {
    throw new Error("Credential vault encryption key is not configured.");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveAesKey(masterSecret), iv);
  cipher.setAAD(Buffer.from(aadContext, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const payload = Buffer.concat([iv, authTag, encrypted]).toString("base64url");
  return `${CIPHER_VERSION}:${payload}`;
}

/**
 * Decrypts a single AES-256-GCM encrypted credential payload.
 */
export function decryptCaseCredential(
  ciphertext: string,
  masterSecret: string,
  aadContext: string,
): string {
  if (!masterSecret || masterSecret.length < 16) {
    throw new Error("Credential vault encryption key is not configured.");
  }
  const separator = ciphertext.indexOf(":");
  if (separator < 1) {
    throw new Error("Invalid encrypted credential payload format.");
  }
  const version = ciphertext.slice(0, separator);
  if (version !== CIPHER_VERSION) {
    throw new Error(`Unsupported credential cipher version "${version}".`);
  }
  const bytes = Buffer.from(ciphertext.slice(separator + 1), "base64url");
  if (bytes.length < 28) {
    throw new Error("Encrypted credential payload is truncated.");
  }
  const iv = bytes.subarray(0, 12);
  const authTag = bytes.subarray(12, 28);
  const body = bytes.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", deriveAesKey(masterSecret), iv);
  decipher.setAAD(Buffer.from(aadContext, "utf8"));
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}
