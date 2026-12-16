import "server-only";

import {
  buildStoredSecretPreview,
  decryptOAuthSecretWithKey,
  deriveOAuthEncryptionKey,
  encryptOAuthSecretWithKey,
} from "@/modules/oauth-library/services/oauth-crypto-core";

function resolveServerMasterSecret(): string {
  const dedicated = process.env.OAUTH_ENCRYPTION_KEY?.trim();
  if (dedicated) return dedicated;

  const supabaseSecret = process.env.SUPABASE_SECRET_KEY?.trim();
  if (supabaseSecret) return supabaseSecret;

  throw new Error(
    "OAuth encryption key is not configured. Set OAUTH_ENCRYPTION_KEY (or SUPABASE_SECRET_KEY) in server environment.",
  );
}

export function encryptOAuthSecret(plaintext: string): {
  encrypted: string;
  maskedPreview: string;
} {
  const key = deriveOAuthEncryptionKey(resolveServerMasterSecret());
  return {
    encrypted: encryptOAuthSecretWithKey(plaintext, key),
    maskedPreview: buildStoredSecretPreview(plaintext),
  };
}

export function decryptOAuthSecret(envelope: string): string {
  const key = deriveOAuthEncryptionKey(resolveServerMasterSecret());
  return decryptOAuthSecretWithKey(envelope, key);
}
