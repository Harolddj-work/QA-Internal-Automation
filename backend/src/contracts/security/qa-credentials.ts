export const credentialReviewMarker = "{{CREDENTIAL_REVIEW_REQUIRED}}";
export const MASKED_CREDENTIAL_DISPLAY = "••••••••";

const reviewMarkerPattern = /\{\{\s*CREDENTIAL_REVIEW_REQUIRED\s*\}\}/gi;
export const VAULT_CREDENTIAL_TOKEN_PATTERN = /\{\{\s*VAULT_CRED_([a-f0-9]{12,36})\s*\}\}/gi;
const vaultTokenSingle = /^\{\{\s*VAULT_CRED_[a-f0-9]{12,36}\s*\}\}$/i;

const supportedPlaceholder =
  /^\{\{\s*(?:ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY|ENV_USERNAME|ENV_PASSWORD|2FA_CODE|OTP_CODE|OTP|MFA_CODE|CREDENTIAL_REVIEW_REQUIRED|VAULT_CRED_[a-f0-9]{12,36})\s*\}\}$/i;
const supportedBearerPlaceholder =
  /^Bearer[\t ]+\{\{\s*(?:ZENDESK_OAUTH_KEY|ZENDESK_OAUTH_TOKEN|OAUTH_API_KEY|OAUTH_KEY|CREDENTIAL_REVIEW_REQUIRED|VAULT_CRED_[a-f0-9]{12,36})\s*\}\}$/i;

function isSupportedPlaceholderValue(value: string): boolean {
  return supportedPlaceholder.test(value) || supportedBearerPlaceholder.test(value);
}

const credentialAssignment =
  /((?:password|passcode|pin|secret|client[_ -]?secret|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|auth[_ -]?token|otp[_ -]?code|private[_ -]?key)\s*[:=])([^\r\n]*)/gi;
const credentialFill =
  /(\bfill[\t ]+[^\r\n]*?(?:password|passcode|pin|otp|token|secret|api[_ -]?key)[^\r\n]*?[\t ]+with[\t ]+)(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\r\n]+))/gi;
const bearerValue = /(\bBearer[\t ]+)([\w.+/~=-]{8,})/gi;

const maskedValuePattern = /^[•*]{4,}(?:#\d+)?$/;

export interface ExtractedCredential {
  /** Normalized token ID (hex characters only, without braces/prefix). */
  token: string;
  /** Full placeholder string stored in qa_case_versions, e.g. `{{VAULT_CRED_<hex>}}`. */
  placeholder: string;
  /** Human-readable field label (e.g. `password`, `api_key`, `bearer_token`). */
  label: string;
  /** Raw secret value to encrypt in qa_case_credentials. */
  value: string;
}

export function formatVaultPlaceholder(tokenId: string): string {
  return `{{VAULT_CRED_${tokenId.toLowerCase()}}}`;
}

export function isVaultPlaceholder(value: string): boolean {
  return vaultTokenSingle.test(value.trim());
}

function unquote(input: string): string {
  return input.trim().replace(/^(?:"([^"]*)"|'([^']*)')[.]?$/, (_, double, single) => double ?? single);
}

function normalizeCredentialLabel(raw: string): string {
  const cleaned = raw
    .replace(/[:=]\s*$/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.slice(0, 48) || "credential";
}

function createVaultTokenId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 24);
  }
  return Array.from({ length: 24 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
}

/**
 * Legacy credential review helper retained for backward compatibility with
 * `prepareCaseWorkbook` and `parseCaseContent`. Recognizes `{{VAULT_CRED_*}}`
 * placeholders as safe, already-vaulted references.
 */
export function reviewCredentialText(text: string): { text: string; needsReview: boolean; redacted: boolean } {
  const normalized = text.replace(reviewMarkerPattern, credentialReviewMarker);
  let redacted = false;
  const mark = () => {
    redacted = true;
    return credentialReviewMarker;
  };
  const assignments = normalized.replace(credentialAssignment, (_, label: string, input: string) => {
    const value = unquote(input);
    if (!value) return `${label}${input}`;
    return `${label} ${isSupportedPlaceholderValue(value) ? value : mark()}`;
  });
  const fills = assignments.replace(
    credentialFill,
    (fullMatch, step: string, doubleQuoted?: string, singleQuoted?: string, unquotedRaw?: string) => {
      const raw = doubleQuoted ?? singleQuoted ?? unquotedRaw ?? "";
      const value = unquote(raw);
      if (!value || isSupportedPlaceholderValue(value) || /^[\w -]+ from Test Data[.]?$/i.test(value)) {
        return fullMatch;
      }
      const hadTrailingPeriod = !doubleQuoted && !singleQuoted && /\.$/.test(raw.trim());
      return `${step}"${mark()}"${hadTrailingPeriod ? "." : ""}`;
    },
  );
  const clean = fills.replace(bearerValue, (match: string, prefix: string, rawToken: string) => {
    if (isSupportedPlaceholderValue(rawToken)) return match;
    return `${prefix}${mark()}`;
  });
  return { text: clean, needsReview: clean.includes(credentialReviewMarker), redacted };
}

/**
 * Extracts inline credentials from a single text field, replacing each secret
 * with a `{{VAULT_CRED_<hex>}}` placeholder that passes the existing database's
 * `qa_save_case` validation while keeping plaintext completely out of
 * `qa_case_versions`.
 */
export function extractCredentialsFromText(
  text: string,
  generateTokenId: () => string = createVaultTokenId,
): { text: string; extracted: ExtractedCredential[] } {
  if (!text) return { text, extracted: [] };
  const extracted: ExtractedCredential[] = [];

  const register = (rawValue: string, label: string): string => {
    const token = generateTokenId().toLowerCase();
    const placeholder = formatVaultPlaceholder(token);
    extracted.push({ token, placeholder, label, value: rawValue });
    return placeholder;
  };

  // 1. Key-value credential assignments (e.g., `password: Secret123`, `api_key=abc`)
  const afterAssignments = text.replace(credentialAssignment, (fullMatch, label: string, input: string) => {
    const trimmed = input.trim();
    if (!trimmed) return fullMatch;
    // Handle `Access token: Bearer xyz` cleanly so the `Bearer ` prefix is preserved
    const bearerSubMatch = trimmed.match(/^(Bearer[\t ]+)([\w.+/~=-]{8,})$/i);
    if (bearerSubMatch) {
      const tokenVal = bearerSubMatch[2]!;
      if (supportedPlaceholder.test(tokenVal) || maskedValuePattern.test(tokenVal)) return fullMatch;
      const placeholder = register(tokenVal, normalizeCredentialLabel(label));
      return `${label} ${bearerSubMatch[1]}${placeholder}`;
    }
    const unquoted = unquote(trimmed);
    if (
      !unquoted
      || supportedPlaceholder.test(unquoted)
      || maskedValuePattern.test(unquoted)
      || /^[\w -]+ from Test Data[.]?$/i.test(unquoted)
    ) {
      return fullMatch;
    }
    // Always place placeholder immediately after `label ` starting with `{` so
    // existing `qa_save_case` regex (`[^[:space:]{]`) accepts it natively.
    const placeholder = register(unquoted, normalizeCredentialLabel(label));
    return `${label} ${placeholder}`;
  });

  // 2. Imperative fill steps targeting credential fields (e.g., `Fill #password with "Secret123"`)
  const afterFills = afterAssignments.replace(
    credentialFill,
    (fullMatch, step: string, doubleQuoted?: string, singleQuoted?: string, unquotedRaw?: string) => {
      const raw = doubleQuoted ?? singleQuoted ?? unquotedRaw ?? "";
      const trimmed = raw.trim();
      if (!trimmed) return fullMatch;
      const hadTrailingPeriod = !doubleQuoted && !singleQuoted && /\.$/.test(trimmed);
      const unquoted = unquote(trimmed);
      if (
        !unquoted
        || isSupportedPlaceholderValue(unquoted)
        || maskedValuePattern.test(unquoted)
        || /^[\w -]+ from Test Data[.]?$/i.test(unquoted)
      ) {
        return fullMatch;
      }
      const labelMatch = step.match(/(password|passcode|pin|otp|token|secret|api[_ -]?key)/i);
      const label = normalizeCredentialLabel(labelMatch?.[1] ?? "credential");
      const placeholder = register(unquoted, label);
      return `${step}"${placeholder}"${hadTrailingPeriod ? "." : ""}`;
    },
  );

  // 3. Standalone Bearer tokens (e.g., `Authorization: Bearer eyJhbG...`)
  const afterBearer = afterFills.replace(bearerValue, (fullMatch, prefix: string, rawToken: string) => {
    if (supportedPlaceholder.test(rawToken) || maskedValuePattern.test(rawToken)) {
      return fullMatch;
    }
    const placeholder = register(rawToken, "bearer_token");
    return `${prefix}${placeholder}`;
  });

  return { text: afterBearer, extracted };
}

/**
 * Extracts all unique vault credential token IDs referenced in a string.
 */
export function collectVaultTokenIdsFromText(text: string): string[] {
  if (!text || !text.includes("VAULT_CRED_")) return [];
  const tokens = new Set<string>();
  const pattern = new RegExp(VAULT_CREDENTIAL_TOKEN_PATTERN.source, "gi");
  for (const match of text.matchAll(pattern)) {
    if (match[1]) tokens.add(match[1].toLowerCase());
  }
  return Array.from(tokens);
}

/**
 * Extracts all unique vault credential token IDs across a case's text fields.
 */
export function collectVaultTokenIdsFromFields(fields: Record<string, unknown>): string[] {
  const tokens = new Set<string>();
  for (const key of ["title", "precondition", "testData", "steps", "expected", "loginGroup", "skipReason"]) {
    const value = fields[key];
    if (typeof value === "string") {
      for (const token of collectVaultTokenIdsFromText(value)) {
        tokens.add(token);
      }
    }
  }
  return Array.from(tokens);
}

/**
 * Checks whether a string contains either vault credential tokens or raw inline
 * credential assignments that should be masked in the frontend.
 */
export function containsSensitiveCredentials(text: string): boolean {
  if (!text) return false;
  if (collectVaultTokenIdsFromText(text).length > 0) return true;
  const assignMatch = new RegExp(credentialAssignment.source, "gi");
  for (const match of text.matchAll(assignMatch)) {
    const val = unquote(match[2] ?? "");
    if (val && !supportedPlaceholder.test(val) && !maskedValuePattern.test(val)) return true;
  }
  const fillMatch = new RegExp(credentialFill.source, "gi");
  for (const match of text.matchAll(fillMatch)) {
    const raw = match[2] ?? match[3] ?? match[4] ?? "";
    const val = unquote(raw);
    if (
      val
      && !isSupportedPlaceholderValue(val)
      && !maskedValuePattern.test(val)
      && !/^[\w -]+ from Test Data[.]?$/i.test(val)
    ) {
      return true;
    }
  }
  const bearerMatch = new RegExp(bearerValue.source, "gi");
  for (const match of text.matchAll(bearerMatch)) {
    const val = match[2] ?? "";
    if (val && !supportedPlaceholder.test(val) && !maskedValuePattern.test(val)) return true;
  }
  return false;
}

/**
 * Replaces vault placeholders (`{{VAULT_CRED_*}}`) with either decrypted values
 * (when explicitly revealed by the user) or asterisks (`••••••••`), AND masks
 * any raw inline credential values when `revealed` is false.
 */
export function formatCredentialsForDisplay(
  text: string,
  options?: {
    revealed?: boolean;
    decryptedByToken?: Readonly<Record<string, string>>;
    mask?: string;
  },
): string {
  if (!text) return text;
  const revealed = options?.revealed === true;
  const decryptedByToken = options?.decryptedByToken ?? {};
  const mask = options?.mask ?? MASKED_CREDENTIAL_DISPLAY;

  const withVaultResolved = text.replace(
    new RegExp(VAULT_CREDENTIAL_TOKEN_PATTERN.source, "gi"),
    (_match, rawId: string) => {
      const id = rawId.toLowerCase();
      if (revealed && Object.prototype.hasOwnProperty.call(decryptedByToken, id)) {
        return decryptedByToken[id]!;
      }
      return mask;
    },
  );

  if (revealed) {
    return withVaultResolved;
  }

  // Also mask any legacy/unsaved raw inline credentials on screen when hidden.
  const maskedAssignments = withVaultResolved.replace(
    new RegExp(credentialAssignment.source, "gi"),
    (fullMatch, label: string, input: string) => {
      const trimmed = input.trim();
      if (!trimmed) return fullMatch;
      const bearerSub = trimmed.match(/^(Bearer[\t ]+)([\w.+/~=-]{8,})$/i);
      if (bearerSub) {
        return `${label} ${bearerSub[1]}${mask}`;
      }
      const unquoted = unquote(trimmed);
      if (!unquoted || supportedPlaceholder.test(unquoted) || maskedValuePattern.test(unquoted)) {
        return fullMatch;
      }
      return `${label} ${mask}`;
    },
  );

  const maskedFills = maskedAssignments.replace(
    new RegExp(credentialFill.source, "gi"),
    (fullMatch, step: string, doubleQuoted?: string, singleQuoted?: string, unquotedRaw?: string) => {
      const raw = doubleQuoted ?? singleQuoted ?? unquotedRaw ?? "";
      const trimmed = raw.trim();
      const hadTrailingPeriod = !doubleQuoted && !singleQuoted && /\.$/.test(trimmed);
      const unquoted = unquote(trimmed);
      if (
        !unquoted
        || isSupportedPlaceholderValue(unquoted)
        || maskedValuePattern.test(unquoted)
        || /^[\w -]+ from Test Data[.]?$/i.test(unquoted)
      ) {
        return fullMatch;
      }
      return `${step}"${mask}"${hadTrailingPeriod ? "." : ""}`;
    },
  );

  return maskedFills.replace(
    new RegExp(bearerValue.source, "gi"),
    (fullMatch, prefix: string, rawToken: string) => {
      if (supportedPlaceholder.test(rawToken) || maskedValuePattern.test(rawToken)) {
        return fullMatch;
      }
      return `${prefix}${mask}`;
    },
  );
}

/**
 * Replaces `{{VAULT_CRED_<id>}}` placeholders in a string with their decrypted
 * values for server-side test preparation and Playwright execution.
 */
export function hydrateVaultTokensInText(
  text: string,
  decryptedByToken: ReadonlyMap<string, string>,
): string {
  if (!text || !text.includes("VAULT_CRED_")) return text;
  return text.replace(
    new RegExp(VAULT_CREDENTIAL_TOKEN_PATTERN.source, "gi"),
    (fullMatch, rawId: string) => {
      const resolved = decryptedByToken.get(rawId.toLowerCase());
      return resolved !== undefined ? resolved : fullMatch;
    },
  );
}

/**
 * Redacts any decrypted secret values that may have been echoed into execution
 * logs/remarks/results before saving or displaying them.
 */
export function redactSecretValuesInText(text: string, secrets: readonly string[]): string {
  if (!text || secrets.length === 0) return text;
  let output = text;
  // Sort longest-first so shorter substrings do not partially mask longer secrets.
  const ordered = [...new Set(secrets.filter((s) => s.length >= 3))].sort((a, b) => b.length - a.length);
  for (const secret of ordered) {
    if (output.includes(secret)) {
      output = output.split(secret).join(MASKED_CREDENTIAL_DISPLAY);
    }
  }
  return output;
}

/**
 * Masks vault tokens for safe editing inside a textarea while hidden.
 * - Single unique token in the field -> displays pure `••••••••`.
 * - Multiple distinct tokens in the same field -> displays `••••••••#1`,
 *   `••••••••#2`, etc. so editing or deleting one line never shifts another secret.
 */
export function maskFieldForHiddenEditing(text: string): {
  maskedText: string;
  tokenMap: Array<{ mask: string; placeholder: string }>;
} {
  const tokens = collectVaultTokenIdsFromText(text);
  if (tokens.length === 0) {
    return { maskedText: text, tokenMap: [] };
  }
  const tokenMap = tokens.map((id, index) => ({
    mask: tokens.length === 1 ? MASKED_CREDENTIAL_DISPLAY : `${MASKED_CREDENTIAL_DISPLAY}#${index + 1}`,
    placeholder: formatVaultPlaceholder(id),
  }));
  let maskedText = text;
  for (const entry of tokenMap) {
    maskedText = maskedText.replace(
      new RegExp(entry.placeholder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
      entry.mask,
    );
  }
  return { maskedText, tokenMap };
}

/**
 * Restores masked placeholders (`••••••••` / `••••••••#N`) back to their exact
 * `{{VAULT_CRED_<id>}}` tokens before submitting a case edit while hidden.
 */
export function restoreHiddenMasksToTokens(
  editedText: string,
  tokenMap: readonly { mask: string; placeholder: string }[],
): string {
  if (!editedText || tokenMap.length === 0) return editedText;
  // Replace indexed masks (`••••••••#10` before `••••••••#1`) longest-first.
  const ordered = [...tokenMap].sort((a, b) => b.mask.length - a.mask.length);
  let restored = editedText;
  for (const entry of ordered) {
    if (restored.includes(entry.mask)) {
      restored = restored.split(entry.mask).join(entry.placeholder);
    }
  }
  return restored;
}
